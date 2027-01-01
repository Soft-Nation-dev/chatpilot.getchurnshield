import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { InjectQueue } from '@nestjs/bullmq'
import { Queue } from 'bullmq'
import { PrismaService } from '../../prisma/prisma.service'
import {
  BUYER_FINDER_QUEUE,
  BuyerFinderJobKind,
  buyerFinderGloballyEnabled,
  buyerFinderPublicDiscoveryEnabled,
} from '../buyer-finder.constants'
import { BuyerFinderConnectedSourceService } from './buyer-finder-connected-source.service'
import { reviewBuyerComment } from '../buyer-finder-policy'

@Injectable()
export class BuyerFinderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly connectedSource: BuyerFinderConnectedSourceService,
    @InjectQueue(BUYER_FINDER_QUEUE) private readonly queue: Queue,
  ) {}

  async getSettings(companyId: number, syncSources = true) {
    const settings = await this.prisma.buyer_finder_settings.upsert({
      where: { company_id: companyId },
      create: { company_id: companyId },
      update: {},
    })
    if (syncSources)
      await this.connectedSource.sync([
        {
          company_id: companyId,
          target_states: settings.target_states,
        },
      ])
    const sources = await this.connectedSource.status(companyId)
    return {
      ...settings,
      global_enabled: buyerFinderGloballyEnabled(),
      public_fallback_enabled: buyerFinderPublicDiscoveryEnabled(),
      public_discovery: {
        mode: 'alongside',
        enabled: buyerFinderPublicDiscoveryEnabled(),
        credential_configured: Boolean(process.env.APIFY_TOKEN?.trim()),
        free_only: process.env.BUYER_FINDER_APIFY_ALLOW_PAID !== 'true',
        scheduled: process.env.BUYER_FINDER_APIFY_SCHEDULED === 'true',
      },
      sources,
      operating_mode: !settings.enabled
        ? 'off'
        : settings.shadow_mode
          ? 'shadow'
          : 'live',
    }
  }

  async updateSettings(
    companyId: number,
    input: {
      enabled?: boolean
      shadow_mode?: boolean
      target_states?: string[]
      exclusivity_limit?: number
      min_intent_score?: number
      daily_outreach_limit?: number
    },
  ) {
    const targetStates = input.target_states
      ? [...new Set(input.target_states.map(value => value.trim()))]
      : undefined
    if (targetStates && !targetStates.length) {
      throw new BadRequestException('Select at least one target state')
    }
    // Never spread an untrusted request body into a tenant-scoped Prisma write.
    const safeInput = {
      enabled: input.enabled,
      shadow_mode: true,
      exclusivity_limit: input.exclusivity_limit,
      min_intent_score: input.min_intent_score,
      daily_outreach_limit: input.daily_outreach_limit,
    }
    return this.prisma.buyer_finder_settings.upsert({
      where: { company_id: companyId },
      create: {
        company_id: companyId,
        ...safeInput,
        ...(targetStates ? { target_states: targetStates } : {}),
      },
      update: {
        ...safeInput,
        ...(targetStates ? { target_states: targetStates } : {}),
      },
    })
  }

  async feed(
    companyId: number,
    filters: { channel?: string; status?: string; limit?: number },
  ) {
    const rows = await this.prisma.buyer_finder_allocations.findMany({
      where: {
        company_id: companyId,
        ...(filters.status && filters.status !== 'all'
          ? { status: filters.status }
          : {}),
        candidate: {
          is_high_intent: true,
          status: 'qualified',
          ...(filters.channel && filters.channel !== 'all'
            ? { channel: filters.channel }
            : {}),
        },
      },
      include: {
        candidate: {
          include: {
            comment: {
              include: { post: { include: { account: true } } },
            },
          },
        },
        events: { orderBy: { created_at: 'desc' }, take: 5 },
      },
      orderBy: { allocated_at: 'desc' },
      take: filters.limit || 50,
    })
    return rows
      .filter(row => reviewBuyerComment(row.candidate.comment).eligible)
      .map(row => ({
        id: row.id,
        status: row.status,
        allocated_at: row.allocated_at,
        contacted_at: row.contacted_at,
        lead_id: row.lead_id,
        prospect: {
          name: row.candidate.comment.author_name,
          handle: row.candidate.comment.author_handle,
          profile_url:
            row.candidate.profile_url ||
            row.candidate.comment.author_profile_url,
          phone: row.candidate.phone_normalized,
        },
        channel: row.candidate.channel,
        location_state: row.candidate.location_state,
        intent_score: row.candidate.intent_score,
        intent_reason: row.candidate.intent_reason,
        dm_script: row.candidate.dm_script,
        whatsapp_script: row.candidate.whatsapp_script,
        comment: row.candidate.comment.comment_text,
        post: {
          url: row.candidate.comment.post.post_url,
          caption: row.candidate.comment.post.caption,
          property_type: row.candidate.comment.post.property_type,
          specific_location: row.candidate.comment.post.specific_location,
          published_at: row.candidate.comment.post.published_at,
        },
        source: {
          type: row.candidate.comment.post.account?.source || 'public',
          name: row.candidate.comment.post.account?.display_name || null,
          platform: row.candidate.comment.post.platform,
        },
        events: row.events,
      }))
  }

  async usage(companyId: number) {
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    const settings = await this.getSettings(companyId)
    const sent = await this.prisma.buyer_finder_outreach_events.count({
      where: {
        allocation: { company_id: companyId },
        action: { in: ['whatsapp_opened', 'contacted'] },
        created_at: { gte: start },
      },
    })
    return {
      used: sent,
      limit: settings.daily_outreach_limit,
      remaining: Math.max(0, settings.daily_outreach_limit - sent),
    }
  }

  async status(companyId: number) {
    const settings = await this.getSettings(companyId, false)
    // Runs and queue counts are system-wide, not tenant-scoped.
    // Do not disclose their summaries, errors or activity to tenant users.
    return {
      last_successful_scan: settings.last_scan_at,
      queue: null,
      sources: settings.sources,
      recent_runs: [],
      scan: await this.scanFeedback(companyId, settings),
    }
  }

  private async scanFeedback(
    companyId: number,
    settings: {
      manual_scan_job_id?: string | null
      manual_scan_requested_at?: Date | null
      target_states?: string[]
    },
  ) {
    if (!settings.manual_scan_job_id || !settings.manual_scan_requested_at)
      return null
    const job = await this.queue.getJob(settings.manual_scan_job_id)
    const state = job ? await job.getState() : 'unknown'
    const progress = job?.progress as { stage?: string } | undefined
    const stages = ['discovering', 'scanning', 'qualifying']
    const completed = state === 'completed'
    const skipped = completed && job?.returnvalue?.skipped
    const stage = skipped
      ? 'paused'
      : completed
        ? 'completed'
        : state === 'failed'
          ? 'failed'
          : state === 'unknown'
            ? 'unavailable'
            : state === 'delayed'
              ? 'retrying'
              : state === 'active'
                ? stages.includes(progress?.stage || '')
                  ? progress!.stage!
                  : 'starting'
                : 'queued'
    // Only allocations owned by this tenant are counted. Never expose shared
    // source names, job payloads, provider errors or other companies' counters.
    const opportunities = await this.prisma.buyer_finder_allocations.count({
      where: {
        company_id: companyId,
        candidate: { is_high_intent: true, status: 'qualified' },
        allocated_at: {
          gte: settings.manual_scan_requested_at,
          ...(job?.finishedOn ? { lte: new Date(job.finishedOn) } : {}),
        },
      },
    })
    const rawLocations =
      job?.returnvalue?.locations ||
      (job?.progress as any)?.locations ||
      job?.data?.locations
    const count = (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value)
        ? Math.max(0, Math.min(100000, Math.floor(value)))
        : 0
    const locations = Array.isArray(rawLocations)
      ? rawLocations
          .filter(
            row =>
              row &&
              typeof row.state === 'string' &&
              settings.target_states?.includes(row.state),
          )
          .slice(0, 37)
          .map(row => ({
            state: row.state,
            posts: count(row.posts),
            comments: count(row.comments),
            cached: row.cached === true,
            budget_deferred: row.budgetDeferred === true,
            errors: count(row.errors),
          }))
      : []
    return {
      stage:
        stage === 'completed' &&
        locations.some(row => row.budget_deferred || row.errors > 0)
          ? 'limited'
          : stage,
      active: !['completed', 'failed', 'paused', 'unavailable'].includes(stage),
      requested_at: settings.manual_scan_requested_at,
      finished_at: job?.finishedOn ? new Date(job.finishedOn) : null,
      attempt: job
        ? Math.min(
            (job.attemptsMade || 0) + (state === 'active' ? 1 : 0),
            Number(job.opts.attempts) || 1,
          )
        : 0,
      max_attempts: Number(job?.opts.attempts) || 3,
      new_opportunities: opportunities,
      locations,
    }
  }

  async requestScan(companyId: number) {
    const settings = await this.getSettings(companyId)
    if (!buyerFinderGloballyEnabled()) {
      throw new BadRequestException('Buyer Finder production switch is off')
    }
    if (!settings.enabled) {
      throw new BadRequestException(
        'Enable Buyer Finder before requesting a scan',
      )
    }
    if (settings.manual_scan_job_id) {
      const existing = await this.queue.getJob(settings.manual_scan_job_id)
      if (
        existing &&
        !['completed', 'failed', 'unknown'].includes(await existing.getState())
      ) {
        return {
          queued: true,
          reused: true,
          scan: await this.scanFeedback(companyId, settings),
        }
      }
    }
    const queuedJob = await this.queue.add(
      BuyerFinderJobKind.SCAN,
      { requestedByCompanyId: companyId },
      {
        jobId: `buyer-finder-manual-${Math.floor(Date.now() / 300_000)}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    )
    const job = (await this.queue.getJob(String(queuedJob.id))) || queuedJob
    // The shared five-minute job coalesces repeat clicks across tenants. Persist
    // each tenant's association so refreshes can resume authorized tracking.
    const updated = await this.prisma.buyer_finder_settings.update({
      where: { company_id: companyId },
      data: {
        manual_scan_job_id: String(job.id),
        manual_scan_requested_at:
          settings.manual_scan_job_id === String(job.id)
            ? settings.manual_scan_requested_at
            : new Date(job.timestamp),
      },
    })
    return { queued: true, scan: await this.scanFeedback(companyId, updated) }
  }

  async recordAction(
    companyId: number,
    allocationId: number,
    input: { action: string; script?: string },
  ) {
    if (
      process.env.COLD_OUTREACH_ENABLED !== 'true' &&
      ['whatsapp_opened', 'contacted'].includes(input.action)
    ) {
      throw new ForbiddenException('Cold outreach is disabled')
    }
    const allocation = await this.prisma.buyer_finder_allocations.findFirst({
      where: { id: allocationId, company_id: companyId },
      include: { candidate: true },
    })
    if (!allocation) throw new NotFoundException('Buyer Finder lead not found')
    if (
      allocation.status === 'shadow' &&
      ['whatsapp_opened', 'contacted'].includes(input.action)
    ) {
      throw new BadRequestException(
        'Outreach is disabled while Buyer Finder is in shadow mode',
      )
    }

    const now = new Date()
    const allocationUpdate =
      input.action === 'contacted'
        ? { status: 'contacted', contacted_at: now }
        : input.action === 'dismissed'
          ? { status: 'dismissed', dismissed_at: now }
          : input.action === 'do_not_contact'
            ? { status: 'suppressed', dismissed_at: now }
            : input.action === 'wrong_match'
              ? { status: 'wrong_match', dismissed_at: now }
              : null

    const operations: any[] = [
      this.prisma.buyer_finder_outreach_events.create({
        data: {
          allocation_id: allocation.id,
          action: input.action,
          channel: allocation.candidate.channel,
          script: input.script?.trim() || null,
          metadata:
            input.action === 'wrong_match'
              ? { feedback: 'user_marked_wrong_match' }
              : input.action === 'do_not_contact'
                ? { feedback: 'do_not_contact' }
                : undefined,
        },
      }),
    ]
    if (allocationUpdate) {
      operations.push(
        this.prisma.buyer_finder_allocations.update({
          where: { id: allocation.id },
          data: allocationUpdate,
        }),
      )
    }
    if (allocation.lead_id && input.action === 'contacted') {
      operations.push(
        this.prisma.leads.updateMany({
          where: { id: allocation.lead_id, company_id: companyId },
          data: { status: 'contacted', last_contact_at: now },
        }),
      )
    }
    await this.prisma.$transaction(operations)
    return {
      success: true,
      status: allocationUpdate?.status || allocation.status,
    }
  }
}
