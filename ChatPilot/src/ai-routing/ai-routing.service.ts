import { decryptMessage, encryptMessage } from 'src/common/crypto/message-crypto'
import { createHash } from 'node:crypto'
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common'
import { generateText, stepCountIs, ToolSet } from 'ai'
import { PrismaService } from 'src/prisma/prisma.service'
import {
  candidatesForWorkload,
  estimateCloudflareNeurons,
  isBackgroundWorkload,
  isQuotaError,
  isTransientError,
  statusCodeFromError,
} from './ai-routing.policy'
import {
  AiProviderName,
  AiWorkload,
  ProviderCandidate,
  RoutedGenerateOptions,
  RoutedGenerateResult,
} from './ai-routing.types'
import { AiProviderAdapterService } from './ai-provider-adapter.service'
import { sanitizeCustomerOutput } from './customer-output-guard'

type StickyRoute = { provider: AiProviderName; expiresAt: number }
type ToolExecution = { name: string; result: unknown; key?: string }

const STICKY_TTL_MS = 15 * 60 * 1000

@Injectable()
export class AiRoutingService {
  private readonly logger = new Logger(AiRoutingService.name)
  private readonly circuits = new Map<AiProviderName, number>()
  private readonly stickyRoutes = new Map<string, StickyRoute>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly providers: AiProviderAdapterService,
  ) {}

  async generate(
    options: RoutedGenerateOptions,
  ): Promise<RoutedGenerateResult> {
    const candidates = this.orderCandidates(
      candidatesForWorkload(options.workload),
      options.routingKey,
    )
    const executedTools: ToolExecution[] = []
    const toolExecutionCache = new Map<string, Promise<unknown>>()
    let lastError: unknown = null

    for (let index = 0; index < candidates.length; index++) {
      const candidate = candidates[index]
      if (!this.providers.isConfigured(candidate.provider)) continue
      if (this.isCircuitOpen(candidate.provider)) continue
      if (!(await this.isWithinBudget(candidate, options.workload))) continue

      const startedAt = Date.now()
      try {
        const model = this.providers.createModel(candidate)
        const tools = executedTools.length
          ? this.toolsForProviderRetry(options.tools, executedTools, toolExecutionCache, options.inboundMessageId)
          : this.trackToolExecutions(options.tools, executedTools, toolExecutionCache, options.inboundMessageId)
        const completedActions = executedTools.length
          ? `\n\nActions already completed during this turn. Do not repeat them or call more tools. Respond naturally using these results:\n${executedTools
              .map(
                action => `- ${action.name}: ${JSON.stringify(action.result)}`,
              )
              .join('\n')}`
          : ''

        const result = await generateText({
          model,
          system: `${options.system || ''}${completedActions}`,
          ...(options.prompt === undefined ? {} : { prompt: options.prompt }),
          ...(options.messages === undefined
            ? {}
            : { messages: options.messages }),
          ...(tools === undefined ? {} : { tools }),
          temperature: options.temperature,
          maxOutputTokens: options.maxOutputTokens,
          stopWhen: options.maxSteps
            ? stepCountIs(options.maxSteps)
            : undefined,
          abortSignal: AbortSignal.timeout(candidate.timeoutMs),
        } as any)

        const generatedText = [
          AiWorkload.LiveChat,
          AiWorkload.MultimodalChat,
        ].includes(options.workload)
          ? sanitizeCustomerOutput(result.text)
          : result.text?.trim()
        const customerText =
          generatedText || this.customerReplyFromToolResults(executedTools)
        if (!customerText) {
          throw new Error('Provider returned no customer-facing response')
        }

        await this.recordAttempt({
          options,
          candidate,
          status: 'success',
          latencyMs: Date.now() - startedAt,
          fallbackIndex: index,
          usage: result.usage,
        })
        this.closeCircuit(candidate.provider)
        this.rememberStickyRoute(options.routingKey, candidate.provider)

        return {
          text: customerText,
          usage: result.usage,
          provider: candidate.provider,
          model: candidate.model,
          fallbackIndex: index,
        }
      } catch (error) {
        lastError = error
        const statusCode = statusCodeFromError(error)
        await this.recordAttempt({
          options,
          candidate,
          status: 'failed',
          latencyMs: Date.now() - startedAt,
          fallbackIndex: index,
          errorCode: statusCode ? String(statusCode) : 'unknown',
        })

        if (isQuotaError(error)) {
          this.openCircuit(
            candidate.provider,
            this.quotaCooldown(candidate.provider),
          )
        } else if (isTransientError(error)) {
          this.openCircuit(candidate.provider, 60_000)
        }

        this.logger.warn(
          JSON.stringify({
            event: 'ai_provider_failed',
            provider: candidate.provider,
            model: candidate.model,
            workload: options.workload,
            fallbackIndex: index,
            statusCode,
            reason: this.providers.safeErrorReason(error),
            toolExecutions: executedTools.length,
          }),
        )

        const recoveredText = this.customerReplyFromToolResults(executedTools)
        if (recoveredText) {
          this.closeCircuit(candidate.provider)
          return {
            text: recoveredText,
            usage: {
              inputTokens: 0,
              outputTokens: 0,
              totalTokens: 0,
            } as any,
            provider: candidate.provider,
            model: candidate.model,
            fallbackIndex: index,
          }
        }
      }
    }

    this.logger.error(
      JSON.stringify({
        event: 'ai_all_providers_failed',
        workload: options.workload,
        companyId: options.companyId,
        contactId: options.contactId,
        reason: lastError ? this.providers.safeErrorReason(lastError) : 'unavailable',
      }),
    )
    throw new ServiceUnavailableException(
      'AI providers are temporarily unavailable. Please try again shortly.',
    )
  }

  async transcribeAudio(
    buffer: Buffer,
    mimeType: string,
    metadata: { companyId?: number; contactId?: number } = {},
  ): Promise<string> {
    const geminiConfigured = this.providers.isConfigured('google')
    if (geminiConfigured && !this.isCircuitOpen('google')) {
      try {
        const result = await this.generate({
          workload: AiWorkload.Transcription,
          companyId: metadata.companyId,
          contactId: metadata.contactId,
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: 'Transcribe this audio exactly. Return only the transcription text, nothing else.',
                },
                { type: 'file', data: buffer, mediaType: mimeType },
              ],
            },
          ],
          maxOutputTokens: 1000,
        })
        return result.text
      } catch {
        // Groq Whisper below is the final transcription fallback.
      }
    }

    const groqKey = process.env.GROQ_API_KEY
    if (!groqKey) {
      throw new ServiceUnavailableException(
        'Audio transcription is unavailable',
      )
    }

    const form = new FormData()
    form.append(
      'model',
      process.env.GROQ_TRANSCRIPTION_MODEL || 'whisper-large-v3-turbo',
    )
    form.append('response_format', 'json')
    form.append(
      'file',
      new Blob([new Uint8Array(buffer)], { type: mimeType }),
      'voice-message.ogg',
    )
    const response = await fetch(
      'https://api.groq.com/openai/v1/audio/transcriptions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${groqKey}` },
        body: form,
        signal: AbortSignal.timeout(20_000),
      },
    )
    if (!response.ok) {
      throw new ServiceUnavailableException(
        'Audio transcription is unavailable',
      )
    }
    const body = (await response.json()) as { text?: string }
    if (!body.text?.trim()) {
      throw new ServiceUnavailableException(
        'Audio transcription returned no text',
      )
    }
    return body.text.trim()
  }

  private orderCandidates(
    candidates: ProviderCandidate[],
    routingKey?: string,
  ): ProviderCandidate[] {
    if (!routingKey) return candidates
    const sticky = this.stickyRoutes.get(routingKey)
    if (!sticky || sticky.expiresAt <= Date.now()) {
      this.stickyRoutes.delete(routingKey)
      return candidates
    }
    const selected = candidates.find(item => item.provider === sticky.provider)
    return selected
      ? [selected, ...candidates.filter(item => item !== selected)]
      : candidates
  }

  private rememberStickyRoute(
    routingKey: string | undefined,
    provider: AiProviderName,
  ) {
    if (!routingKey) return
    this.stickyRoutes.set(routingKey, {
      provider,
      expiresAt: Date.now() + STICKY_TTL_MS,
    })
  }

  private trackToolExecutions(
    tools: ToolSet | undefined,
    executions: ToolExecution[],
    cache: Map<string, Promise<unknown>> = new Map(),
    inboundMessageId?: number,
  ): ToolSet | undefined {
    if (!tools) return undefined
    return Object.fromEntries(
      Object.entries(tools).map(([name, tool]: [string, any]) => {
        if (typeof tool.execute !== 'function') return [name, tool]
        return [
          name,
          {
            ...tool,
            execute: async (args: unknown, callOptions: unknown) => {
              const serializedArgs = JSON.stringify(args ?? null, (_key, value) => {
                if (!value || typeof value !== 'object' || Array.isArray(value)) return value
                return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
              })
              const key = `${name}:${createHash('sha256').update(serializedArgs).digest('hex')}`
              let pending = cache.get(key)
              if (!pending) {
                // Keep rejected promises in this per-turn cache too: a tool
                // whose external side effect may have succeeded must not be
                // executed a second time after an ambiguous failure.
                const execute = () => tool.execute(args, callOptions)
                const durable = inboundMessageId && ['book_appointment', 'cancel_appointment', 'send_property_media'].includes(name)
                pending = durable
                  ? this.runRecordedAction(inboundMessageId, key, execute)
                  : Promise.resolve().then(execute)
                cache.set(key, pending)
              }
              const result = await pending
              if (!executions.some(execution => execution.key === key)) {
                executions.push({ name, key, result })
              }
              return result
            },
          },
        ]
      }),
    ) as ToolSet
  }

  private async runRecordedAction(messageId: number, key: string, execute: () => Promise<unknown>) {
    const identity = { message_id: messageId, action_key: key }
    const where = { message_id_action_key: identity }
    const claimed = await this.prisma.ai_action_receipts.createMany({
      data: [identity], skipDuplicates: true,
    })
    if (claimed.count === 0) {
      const receipt = await this.prisma.ai_action_receipts.findUniqueOrThrow({ where })
      if (!receipt.result_ciphertext) {
        throw new ServiceUnavailableException('Previous action requires confirmation before retry')
      }
      const result = decryptMessage(receipt.result_ciphertext)
      if (result === receipt.result_ciphertext) {
        throw new ServiceUnavailableException('Recorded action result is unavailable')
      }
      return JSON.parse(result)
    }
    // External execution happens only after the unique claim has committed.
    // A crash or unknown provider outcome leaves the claim pending for review.
    const result = await execute()
    await this.prisma.ai_action_receipts.update({
      where, data: { result_ciphertext: encryptMessage(JSON.stringify(result ?? null)) },
    })
    return result
  }

  private toolsForProviderRetry(
    tools: ToolSet | undefined,
    executions: ToolExecution[],
    cache: Map<string, Promise<unknown>> = new Map(),
    inboundMessageId?: number,
  ): ToolSet | undefined {
    if (!tools || !executions.length) return undefined

    // An inventory search is read-only. If one provider fails after searching,
    // the next provider may use that verified result to send its media. Never
    // expose mutation tools after a side effect has already run, which avoids
    // duplicate bookings, messages, or state changes during failover.
    if (
      executions.every(execution => execution.name === 'search_inventory') &&
      tools.send_property_media
    ) {
      return this.trackToolExecutions(
        { send_property_media: tools.send_property_media } as ToolSet,
        executions,
        cache,
        inboundMessageId,
      )
    }
    return undefined
  }

  private customerReplyFromToolResults(
    executions: ToolExecution[],
  ): string | null {
    const last = executions[executions.length - 1]
    if (!last) return null
    const serialized =
      typeof last.result === 'string'
        ? last.result
        : JSON.stringify(last.result || '')

    if (/"state":"awaiting_human"/.test(serialized)) {
      return 'I’ve saved your inspection request. Our team is confirming the available time and will get back to you shortly.'
    }
    if (last.name === 'book_appointment') {
      return /booked successfully/i.test(serialized)
        ? serialized
        : 'I’ve saved your inspection request. Our team will confirm the booking shortly.'
    }
    if (last.name === 'cancel_appointment') {
      return /cancelled successfully/i.test(serialized)
        ? serialized
        : 'I’ve saved your cancellation request. Our team will confirm it shortly.'
    }
    if (last.name === 'send_property_media') {
      return /^Sent\s+\d+\s+verified image/i.test(serialized)
        ? 'I’ve sent the property pictures. Let me know which detail you would like me to clarify.'
        : null
    }
    // search_inventory is read-only. A provider failure after a search must
    // fail over to another model (which may call send_property_media), not emit
    // a generic database summary that ignores the customer's actual request.
    if (last.name === 'search_inventory') return null
    if (last.name !== 'get_available_slots') return null

    try {
      const parsed = JSON.parse(serialized)
      if (!parsed?.success || !parsed?.slots) return null
      const times = Object.values(parsed.slots)
        .flatMap((slots: any) => slots)
        .map((slot: any) => slot?.time || slot?.start)
        .filter(Boolean)
        .slice(0, 6)
      if (!times.length) {
        return 'I couldn’t find an open inspection time in that range. What other day would work for you?'
      }
      return `These inspection times are available:\n${times
        .map((time: string) => `• ${time}`)
        .join('\n')}\nWhich one works best for you?`
    } catch {
      return null
    }
  }

  private isCircuitOpen(provider: AiProviderName): boolean {
    const until = this.circuits.get(provider) || 0
    if (until <= Date.now()) {
      this.circuits.delete(provider)
      return false
    }
    return true
  }

  private openCircuit(provider: AiProviderName, durationMs: number) {
    this.circuits.set(provider, Date.now() + durationMs)
  }

  private closeCircuit(provider: AiProviderName) {
    this.circuits.delete(provider)
  }

  private quotaCooldown(provider: AiProviderName): number {
    if (provider === 'google') return 60 * 60 * 1000
    if (provider === 'cloudflare') return 15 * 60 * 1000
    return 10 * 60 * 1000
  }

  private async isWithinBudget(
    candidate: ProviderCandidate,
    workload: AiWorkload,
  ): Promise<boolean> {
    const since = new Date()
    since.setUTCHours(0, 0, 0, 0)
    const rows = await this.prisma.ai_usage_events.findMany({
      where: { provider: candidate.provider, created_at: { gte: since } },
      select: {
        workload: true,
        status: true,
        total_tokens: true,
        estimated_units: true,
      },
    })
    const background = isBackgroundWorkload(workload)
    const mediaRows = rows.filter(row => row.workload === AiWorkload.MediaIndex)

    if (candidate.provider === 'google') {
      if (workload === AiWorkload.MediaIndex) {
        return (
          mediaRows.length <
          this.numberEnv('AI_GEMINI_MEDIA_INDEX_DAILY_REQUEST_BUDGET', 40)
        )
      }
      const attempts = rows.length
      const dailyLimit = this.numberEnv('AI_GEMINI_DAILY_REQUEST_BUDGET', 20)
      const backgroundLimit = this.numberEnv(
        'AI_GEMINI_BACKGROUND_REQUEST_BUDGET',
        Math.max(0, dailyLimit - 6),
      )
      return attempts < (background ? backgroundLimit : dailyLimit)
    }
    if (candidate.provider === 'groq') {
      const tokens = rows.reduce((sum, row) => sum + (row.total_tokens || 0), 0)
      const dailyLimit = this.numberEnv('AI_GROQ_DAILY_TOKEN_BUDGET', 195_000)
      const backgroundLimit = this.numberEnv(
        'AI_GROQ_BACKGROUND_TOKEN_BUDGET',
        120_000,
      )
      return tokens < (background ? backgroundLimit : dailyLimit)
    }
    if (workload === AiWorkload.MediaIndex) {
      return (
        mediaRows.length <
        this.numberEnv('AI_CLOUDFLARE_MEDIA_INDEX_DAILY_REQUEST_BUDGET', 120)
      )
    }
    const neurons = rows.reduce(
      (sum, row) => sum + (row.estimated_units || 0),
      0,
    )
    const dailyLimit = this.numberEnv(
      'AI_CLOUDFLARE_DAILY_NEURON_BUDGET',
      9_900,
    )
    const backgroundLimit = this.numberEnv(
      'AI_CLOUDFLARE_BACKGROUND_NEURON_BUDGET',
      8_000,
    )
    return neurons < (background ? backgroundLimit : dailyLimit)
  }

  private numberEnv(name: string, fallback: number): number {
    const value = Number(process.env[name])
    return Number.isFinite(value) && value >= 0 ? value : fallback
  }

  private async recordAttempt(input: {
    options: RoutedGenerateOptions
    candidate: ProviderCandidate
    status: string
    latencyMs: number
    fallbackIndex: number
    usage?: {
      inputTokens?: number
      outputTokens?: number
      totalTokens?: number
    }
    errorCode?: string
  }) {
    const inputTokens = input.usage?.inputTokens || 0
    const outputTokens = input.usage?.outputTokens || 0
    const estimatedUnits =
      input.candidate.provider === 'cloudflare'
        ? estimateCloudflareNeurons(
            input.candidate.model,
            inputTokens,
            outputTokens,
          )
        : 0
    try {
      await this.prisma.ai_usage_events.create({
        data: {
          company_id: input.options.companyId ?? null,
          contact_id: input.options.contactId ?? null,
          workload: input.options.workload,
          provider: input.candidate.provider,
          model: input.candidate.model,
          status: input.status,
          input_tokens: inputTokens,
          output_tokens: outputTokens,
          total_tokens:
            input.usage?.totalTokens || inputTokens + outputTokens || 0,
          estimated_units: estimatedUnits,
          latency_ms: input.latencyMs,
          fallback_index: input.fallbackIndex,
          error_code: input.errorCode ?? null,
        },
      })
    } catch (error) {
      this.logger.warn(`AI usage logging failed: ${error?.message}`)
    }
  }
}
