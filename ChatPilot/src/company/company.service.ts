import {
  forwardRef,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common'
import { PrismaService } from 'src/prisma/prisma.service'
import { ConfigsService } from 'src/config/config.service'
import { CreateCompanyDto } from './dto/create-company.dto'
import { companies } from '@prisma/client'
import { Company } from 'src/utils/constants/types'
import { WhatsBaileyService } from 'src/utils/services/whats-bailey.service'
import { StorageService } from 'src/utils/services/storage.service'
import { AiRoutingService } from 'src/ai-routing/ai-routing.service'
import { AiWorkload } from 'src/ai-routing/ai-routing.types'
import { decryptMessagesInPlace } from 'src/common/crypto/message-crypto'
import { verifyInternalServiceKey, verifySignedMediaKey } from 'src/common/media-access'
import {
  decryptContactFields,
  decryptContactsInPlace,
} from 'src/common/crypto/contact-crypto'
import { trustedMediaUrl, readTrustedMedia, trySignCompanyMedia } from 'src/common/trusted-media'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import AdmZip from 'adm-zip'
import { InjectQueue } from '@nestjs/bullmq'
import { Queue } from 'bullmq'
import { BackgroundQueue } from 'src/utils/constants/background.constants'
import { createOtpCode, hashOtp, verifyOtpHash } from 'src/common/otp'

const OTP_TTL_MS = 5 * 60 * 1000
const OTP_RESEND_COOLDOWN_MS = 60 * 1000
const OTP_MAX_ATTEMPTS = 5
const COMPANY_DELETE_PURPOSE = 'company_delete'
const MAX_PDF_BYTES = 60 * 1024 * 1024
const execFileAsync = promisify(execFile)

@Injectable()
export class CompanyService {
  private readonly logger = new Logger(CompanyService.name)

  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => WhatsBaileyService))
    private readonly whatsBaileyService: WhatsBaileyService,
    private readonly storageService: StorageService,
    private readonly aiRouting: AiRoutingService,
    @InjectQueue(BackgroundQueue.CONTENT)
    private readonly contentQueue: Queue,
    @Optional() private readonly configsService?: ConfigsService,
  ) {}

  async findByPhone(targetPhone: number | string | bigint) {
    const digits = String(targetPhone).replace(/\D/g, '')
    if (!digits) return null

    const candidates = new Set<string>([digits])
    if (digits.startsWith('234') && digits.length === 13) {
      candidates.add(digits.slice(3))
      candidates.add(`0${digits.slice(3)}`)
    } else if (digits.startsWith('0') && digits.length === 11) {
      candidates.add(digits.slice(1))
      candidates.add(`234${digits.slice(1)}`)
    } else if (digits.length === 10) {
      candidates.add(`0${digits}`)
      candidates.add(`234${digits}`)
    }

    return await this.prisma.companies.findFirst({
      where: {
        OR: Array.from(candidates).map(phone => ({ phone: BigInt(phone) })),
      },
    })
  }

  async findBySessionId(sessionId: string) {
    return await this.prisma.companies.findFirst({
      where: { session_id: sessionId },
    })
  }

  async findById(id: number): Promise<Company | null> {
    return (await this.prisma.companies.findFirst({
      where: { id: Number(id) },
    })) as Company
  }

  async createCompany(createCompanyDto: CreateCompanyDto) {
    return await this.prisma.companies.create({
      data: {
        ...createCompanyDto,
      },
    })
  }

  async createSession(
    companyId: number,
    usePairingCode?: boolean,
    phoneNumber?: string,
  ) {
    const company = await this.findById(companyId)
    if (!company) throw new UnprocessableEntityException('company not found')

    if (usePairingCode && !phoneNumber) {
      throw new UnprocessableEntityException(
        'Phone number is required when using pairing code',
      )
    }

    if (usePairingCode) {
      phoneNumber = phoneNumber!.replace(/\D/g, '')
      if (phoneNumber.length < 8 || phoneNumber.length > 15) {
        throw new UnprocessableEntityException(
          'Enter the WhatsApp number with country code, using 8 to 15 digits and no leading +',
        )
      }
    }

    // If session already exists, check if truly active
    if (company.session_id) {
      const sessionStatus =
        await this.whatsBaileyService.getSessionStatus(company)
      if (sessionStatus.success) {
        throw new UnprocessableEntityException(sessionStatus.message)
      }
      if (sessionStatus.error === 'gateway_unavailable') {
        throw new ServiceUnavailableException(sessionStatus.message)
      }
      // Remove stale session so fresh QR is generated
      try {
        await this.whatsBaileyService.removeSession(company)
      } catch {
        /* ignore */
      }
      await this.updateCompany(company.id, {
        session_id: null,
        whatsapp_connection_status: false,
      } as any)
    }

    const session = await this.whatsBaileyService.startSession(
      company,
      usePairingCode,
      phoneNumber,
    )
    this.logger.log(`${session.success}`, 'company service')
    if (!session.success) {
      throw new UnprocessableEntityException(session.message)
    }

    await this.updateCompany(company.id, {
      session_id: companyId.toString(),
    })

    const result: any = {
      success: true,
      message: 'Session initiated successfully',
    }
    if (session.pairingCode) {
      result.pairingCode = session.pairingCode
    }
    return result
  }

  async getPairingCode(companyId: number) {
    const company = await this.findById(companyId)
    if (!company) throw new UnprocessableEntityException('company not found')
    if (!company.session_id) {
      throw new UnprocessableEntityException('no active session found')
    }
    return await this.whatsBaileyService.getPairingCode(company)
  }

  async updateCompany(
    companyId: number,
    updateCompanyDto: Partial<companies>,
  ): Promise<Company> {
    return (await this.prisma.companies.update({
      where: { id: companyId },
      data: updateCompanyDto as any,
    })) as Company
  }

  async setBotActivation(
    companyId: number,
    isActive: boolean,
  ): Promise<Company> {
    if (!isActive) {
      return this.updateCompany(companyId, { is_bot_activated: false } as any)
    }

    const [company] = await this.prisma.$transaction([
      this.prisma.companies.update({
        where: { id: companyId },
        data: { is_bot_activated: true },
      }),
      this.prisma.contacts.updateMany({
        where: { company_id: companyId },
        data: {
          is_bot_activated: true,
          is_replies_activated: true,
        },
      }),
      this.prisma.leads.updateMany({
        where: { company_id: companyId },
        data: { is_bot_activated: true },
      }),
    ])

    return company as Company
  }
  async getSessionQrCode(res, companyId: number) {
    const company = await this.findById(companyId)
    if (!company) throw new UnprocessableEntityException('company not found')
    if (!company.session_id) {
      res.setHeader('Content-Type', 'application/json')
      return res.send({
        statusCode: 200,
        data: null,
        message: 'No active session. Please create a session first.',
      })
    }
    return await this.whatsBaileyService.getSessionQrCode(res, company)
  }
  async getSessionStatus(companyId: number) {
    const company = await this.findById(companyId)
    if (!company) throw new UnprocessableEntityException('company not found')
    if (!company.session_id) {
      return {
        success: false,
        state: 'DISCONNECTED',
        message: 'No active session',
      }
    }
    return await this.whatsBaileyService.getSessionStatus(company)
  }

  async syncAllSessionStatus() {
    const companies = await this.prisma.companies.findMany({
      where: {
        session_id: { not: null },
      },
      orderBy: {
        id: 'asc',
      },
    })

    for (const company of companies) {
      const sessionResult = await this.whatsBaileyService.getSessionStatus(
        company as Company,
      )
      const status = sessionResult.state === 'CONNECTED'

      company.whatsapp_connection_status = (
        await this.updateCompany(company.id, {
          whatsapp_connection_status: status,
        })
      ).whatsapp_connection_status

      this.logger.log(
        `Connection status for companyId:${company.id} session:${company.session_id} status:${company.whatsapp_connection_status}`,
      )
    }
    return companies.map(company => ({
      id: company.id,
      whatsapp_connection_status: company.whatsapp_connection_status,
      session_id: company.session_id,
      phone: company.phone,
    }))
  }

  async removeSession(companyId: number) {
    const company = await this.findById(companyId)
    if (!company) throw new UnprocessableEntityException('company not found')
    if (!company.session_id) {
      return { success: true, message: 'No active session to remove' }
    }

    const result = await this.whatsBaileyService.removeSession(company)

    if (result.success) {
      await this.updateCompany(companyId, {
        session_id: null,
        whatsapp_connection_status: false,
      } as any)
    }

    return result
  }

  async userOwnsCompany(userId: number, companyId: number): Promise<boolean> {
    const user = await this.prisma.users.findFirst({
      where: { id: userId, company_id: companyId },
      select: { id: true },
    })
    return !!user
  }

  async updateBusinessDetails(companyId: number, details: Record<string, any>) {
    const company = await this.prisma.companies.findUnique({
      where: { id: companyId },
      select: { business_details: true },
    })
    if (!company) throw new UnprocessableEntityException('Company not found')

    const existing =
      company.business_details && typeof company.business_details === 'object'
        ? (company.business_details as Record<string, any>)
        : {}

    return await this.prisma.companies.update({
      where: { id: companyId },
      data: { business_details: { ...existing, ...details } },
    })
  }

  async generatePrompt(companyId: number) {
    const company = await this.prisma.companies.findUnique({
      where: { id: companyId },
      include: { assistant_instructions: true },
    })

    if (!company) throw new UnprocessableEntityException('Company not found')

    const details = company.business_details as Record<string, any> | null
    if (!details?.description) {
      throw new UnprocessableEntityException(
        'Please save business details first',
      )
    }

    const { text: generatedPrompt } = await this.aiRouting.generate({
      workload: AiWorkload.Prompt,
      companyId,
      prompt: `You are an expert at creating WhatsApp business chatbot system prompts. Based on the following business description, generate a comprehensive system prompt for a WhatsApp AI assistant. The prompt should define the bot's personality, knowledge, and behavior.

Business Description:
${details.description}

Generate ONLY the system prompt text, no explanations.`,
      maxOutputTokens: 1600,
    })

    if (company.assistant_id) {
      await this.prisma.assistant_instructions.update({
        where: { id: company.assistant_id },
        data: { system_prompt: generatedPrompt },
      })
    } else {
      const instructions = await this.prisma.assistant_instructions.create({
        data: { system_prompt: generatedPrompt },
      })
      await this.prisma.companies.update({
        where: { id: companyId },
        data: { assistant_id: instructions.id },
      })
    }

    return { success: true }
  }

  async getDashboardStats(companyId: number) {
    const [contactsCount, messagesCount, botMessagesCount, company] =
      await Promise.all([
        this.prisma.contacts.count({
          where: { company_id: companyId },
        }),
        this.prisma.messages.count({
          where: { contacts: { company_id: companyId } },
        }),
        this.prisma.messages.count({
          where: {
            contacts: { company_id: companyId },
            author_type: 'bot',
          },
        }),
        this.findById(companyId),
      ])

    let connectionStatus = company?.whatsapp_connection_status ?? false
    try {
      if (company?.session_id) {
        const status = await this.whatsBaileyService.getSessionStatus(
          company as Company,
        )
        connectionStatus = status.state === 'CONNECTED'
        if (company.whatsapp_connection_status !== connectionStatus) {
          this.updateCompany(company.id, {
            whatsapp_connection_status: connectionStatus,
          } as any).catch(() => {})
        }
      }
    } catch {
      connectionStatus = company?.whatsapp_connection_status ?? false
    }

    return {
      contacts_count: contactsCount,
      messages_count: messagesCount,
      bot_messages_count: botMessagesCount,
      is_bot_activated: company?.is_bot_activated ?? false,
      whatsapp_connected: connectionStatus,
    }
  }

  async getContacts(
    companyId: number,
    page: number,
    limit: number,
    search?: string,
    filters?: {
      needs_review?: string
      bot_activated?: string
      has_appointment?: string
      active_within?: string
    },
  ) {
    const skip = (page - 1) * limit
    const where: any = {
      company_id: companyId,
    }

    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { whatsapp_profile_name: { contains: search, mode: 'insensitive' } },
      ]
    }

    if (filters?.needs_review === 'true') {
      where.needs_review = true
    }

    if (filters?.bot_activated === 'true') {
      where.is_bot_activated = true
    } else if (filters?.bot_activated === 'false') {
      where.is_bot_activated = false
    }

    if (filters?.has_appointment === 'true') {
      where.crm_appointment_id = { not: null }
    }

    if (filters?.active_within === '24h') {
      where.last_message_received = {
        gte: new Date(Date.now() - 24 * 60 * 60 * 1000),
      }
    } else if (filters?.active_within === '7d') {
      where.last_message_received = {
        gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
      }
    }

    const [contacts, total] = await Promise.all([
      this.prisma.contacts.findMany({
        where,
        orderBy: { last_message_received: 'desc' },
        skip,
        take: limit,
        include: {
          messages: {
            orderBy: { sent_at: 'desc' },
            take: 1,
          },
          automation_events: {
            orderBy: { started_at: 'desc' },
            take: 1,
          },
        },
      }),
      this.prisma.contacts.count({ where }),
    ])

    // Decrypt the latest-message preview on each contact so the dashboard
    // "Recent conversations" and the Contacts list show real text, not ciphertext.
    for (const contact of contacts) {
      if (contact.messages?.length) {
        decryptMessagesInPlace(contact.messages)
      }
    }

    decryptContactsInPlace(contacts)

    return {
      data: contacts,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    }
  }

  async getContactMessages(companyId: number, contactId: number) {
    const contact = await this.prisma.contacts.findFirst({
      where: { id: contactId, company_id: companyId },
    })
    if (!contact) throw new UnprocessableEntityException('Contact not found')

    const messages = await this.prisma.messages.findMany({
      where: { contact_id: contactId },
      orderBy: { sent_at: 'asc' },
    })

    return {
      contact: decryptContactFields(contact),
      messages: decryptMessagesInPlace(messages),
    }
  }

  async sendDeleteOtp(companyId: number) {
    const company = await this.findById(companyId)
    if (!company) throw new UnprocessableEntityException('Company not found')
    if (!this.configsService) {
      throw new ServiceUnavailableException('OTP delivery is not configured')
    }

    const user = await this.prisma.users.findFirst({
      where: { company_id: companyId, role: 'owner', status: 'active' },
      orderBy: { created_at: 'asc' },
      select: { id: true, phone: true },
    })
    if (!user) {
      throw new UnprocessableEntityException('No active owner found for this company')
    }

    const now = new Date()
    const otp = createOtpCode()
    // Lock the owner row so concurrent resend requests share one cooldown.
    const challenge = await this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${user.id} FOR UPDATE`
      const recent = await tx.auth_challenges.findFirst({
        where: {
          user_id: user.id,
          purpose: COMPANY_DELETE_PURPOSE,
          consumed_at: null,
          created_at: { gte: new Date(now.getTime() - OTP_RESEND_COOLDOWN_MS) },
        },
        select: { id: true },
      })
      if (recent) {
        throw new ConflictException('Please wait before requesting another verification code')
      }

      await tx.auth_challenges.updateMany({
        where: {
          user_id: user.id,
          purpose: COMPANY_DELETE_PURPOSE,
          consumed_at: null,
        },
        data: { consumed_at: now },
      })

      return tx.auth_challenges.create({
        data: {
          user_id: user.id,
          purpose: COMPANY_DELETE_PURPOSE,
          code_hash: hashOtp(otp, this.configsService!.otpHashSecret),
          expires_at: new Date(now.getTime() + OTP_TTL_MS),
          max_attempts: OTP_MAX_ATTEMPTS,
        },
        select: { id: true },
      })
    })

    try {
      const deliveryCompany = await this.findById(
        this.configsService.otpDeliveryCompanyId,
      )
      if (!deliveryCompany) throw new Error('OTP delivery is not configured')
      await this.whatsBaileyService.sendMessage(
        deliveryCompany,
        Number(user.phone),
        `Your ChatPilot company deletion code is: *${otp}*\n\nThis code expires in 5 minutes. Do not share it with anyone.`,
      )
    } catch {
      await this.prisma.auth_challenges.updateMany({
        where: { id: challenge.id, consumed_at: null },
        data: { consumed_at: new Date() },
      })
      throw new ServiceUnavailableException('OTP delivery is temporarily unavailable')
    }

    return { success: true, message: 'OTP sent to the company owner WhatsApp number' }
  }

  async deleteCompany(companyId: number, otp: string) {
    const company = await this.findById(companyId)
    if (!company) throw new UnprocessableEntityException('Company not found')
    if (!this.configsService) {
      throw new ServiceUnavailableException('OTP verification is not configured')
    }

    const user = await this.prisma.users.findFirst({
      where: { company_id: companyId, role: 'owner', status: 'active' },
      orderBy: { created_at: 'asc' },
      select: { id: true },
    })
    if (!user) throw new UnauthorizedException('Invalid or expired OTP')

    const now = new Date()
    const challenge = await this.prisma.auth_challenges.findFirst({
      where: {
        user_id: user.id,
        purpose: COMPANY_DELETE_PURPOSE,
        consumed_at: null,
        expires_at: { gt: now },
        attempts: { lt: OTP_MAX_ATTEMPTS },
      },
      orderBy: { created_at: 'desc' },
    })
    if (!challenge) throw new UnauthorizedException('Invalid or expired OTP')

    if (!verifyOtpHash(otp, challenge.code_hash, this.configsService.otpHashSecret)) {
      await this.prisma.auth_challenges.updateMany({
        where: {
          id: challenge.id,
          consumed_at: null,
          attempts: { lt: OTP_MAX_ATTEMPTS },
        },
        data: { attempts: { increment: 1 } },
      })
      throw new UnauthorizedException('Invalid or expired OTP')
    }

    // Consume conditionally before destructive work; a replay cannot delete twice.
    const consumed = await this.prisma.auth_challenges.updateMany({
      where: {
        id: challenge.id,
        user_id: user.id,
        purpose: COMPANY_DELETE_PURPOSE,
        code_hash: challenge.code_hash,
        consumed_at: null,
        expires_at: { gt: now },
        attempts: { lt: OTP_MAX_ATTEMPTS },
      },
      data: { consumed_at: now },
    })
    if (consumed.count !== 1) {
      throw new UnauthorizedException('Invalid or expired OTP')
    }

    if (company.session_id) {
      try {
        await this.whatsBaileyService.removeSession(company)
      } catch {
        // Do not log session credentials or provider payloads.
        this.logger.warn('WhatsApp session cleanup failed during company deletion')
      }
    }

    const assistantId = company.assistant_id

    await this.prisma.$transaction(async tx => {
      const contacts = await tx.contacts.findMany({
        where: { company_id: companyId },
        select: { id: true },
      })
      const contactIds = contacts.map(c => c.id)

      if (contactIds.length > 0) {
        await tx.messages.deleteMany({
          where: { contact_id: { in: contactIds } },
        })
      }

      await tx.contacts.deleteMany({
        where: { company_id: companyId },
      })

      await tx.companies.delete({
        where: { id: companyId },
      })

      if (assistantId) {
        const otherCompany = await tx.companies.findFirst({
          where: { assistant_id: assistantId },
          select: { id: true },
        })
        if (!otherCompany) {
          await tx.assistant_instructions.delete({
            where: { id: assistantId },
          })
        }
      }
    })

    return {
      success: true,
      message: 'Company and all related data deleted successfully',
    }
  }

  // ─── Company Assets (File Upload) ──────────────────────────────

  async uploadAsset(
    companyId: number,
    file: { originalname: string; buffer: Buffer; mimetype: string },
    description?: string,
  ) {
    const fileType = this.getFileType(file.mimetype, file.originalname)
    const isDocument =
      file.mimetype === 'application/pdf' ||
      /\.(pdf|docx?|xlsx?|pptx?)$/i.test(file.originalname)
    if (
      isDocument ||
      ['pdf', 'doc', 'xls', 'ppt', 'document', 'spreadsheet', 'presentation'].includes(fileType)
    ) {
      throw new UnprocessableEntityException(
        'Documents must be uploaded through the private media library',
      )
    }

    const fileUrl = await this.storageService.uploadCompanyAsset(
      companyId,
      file.originalname,
      file.buffer,
      file.mimetype,
    )

    if (!fileUrl) {
      throw new UnprocessableEntityException('Failed to upload file')
    }

    const asset = await this.prisma.company_assets.create({
      data: {
        company_id: companyId,
        file_url: fileUrl,
        file_type: fileType,
        file_name: file.originalname,
        description: description || null,
        mime_type: file.mimetype || null,
        content_hash: createHash('sha256').update(file.buffer).digest('hex'),
      },
    })

    const extracted = await this.extractDocumentImages(
      companyId,
      asset.id,
      file.originalname,
      file.buffer,
      fileType,
    )

    if (fileType === 'pdf') {
      await this.queueDocumentIndex(asset.id, companyId)
    }

    return {
      ...asset,
      extracted_images: extracted,
      property_indexing: fileType === 'pdf' ? 'queued' : 'not_applicable',
    }
  }

  async canAccessPrivateMedia(key: string): Promise<boolean> {
    const match = /^companies\/(\d+)\/[A-Za-z0-9._-]+$/.exec(key || '')
    if (!match) return false
    const companyId = Number(match[1])
    if (!Number.isSafeInteger(companyId) || companyId <= 0) return false

    const asset = await this.prisma.company_assets.findFirst({
      where: {
        company_id: companyId,
        source: 'media-library',
        source_ref: key,
        file_type: 'pdf',
      },
      select: { id: true },
    })
    return Boolean(asset)
  }

  async canAccessMedia(
    key: string,
    expiresAt?: string,
    signature?: string,
    serviceKey?: string,
  ): Promise<{ allowed: boolean; is_public: boolean }> {
    const match = /^(?:companies|uploads\/company-assets)\/(\d+)\/[A-Za-z0-9._-]+$/.exec(key || '')
    if (key?.includes('..')) return { allowed: false, is_public: false }
    if (!match) return { allowed: false, is_public: false }
    const companyId = Number(match[1])
    if (!Number.isSafeInteger(companyId) || companyId <= 0) {
      return { allowed: false, is_public: false }
    }
    const asset = await this.prisma.company_assets.findFirst({
      where: {
        company_id: companyId,
        OR: [{ source_ref: key }, { file_url: { endsWith: key } }],
      },
      select: { id: true, is_public: true, file_type: true, mime_type: true },
    })
    if (!asset) return { allowed: false, is_public: false }
    const isDocument = /\.pdf$/i.test(key) || asset.file_type === 'pdf' ||
      asset.mime_type?.toLowerCase() === 'application/pdf'
    if (asset.is_public && !isDocument) return { allowed: true, is_public: true }
    const secret = this.configsService?.chatPilotApiKey
    return {
      allowed:
        verifyInternalServiceKey(serviceKey, secret) ||
        verifySignedMediaKey(key, expiresAt, signature, secret),
      is_public: false,
    }
  }

  async createPreviewUrls(companyId: number, urls: string[]) {
    const uniqueUrls = [...new Set((urls || []).filter(Boolean))].slice(0, 100)
    if (!uniqueUrls.length) return { preview_urls: {}, public_urls: [] }
    const assets = await this.prisma.company_assets.findMany({
      where: { company_id: companyId, file_url: { in: uniqueUrls } },
      select: { file_url: true, is_public: true },
    })
    const secret = this.configsService?.chatPilotApiKey
    return {
      preview_urls: Object.fromEntries(
        assets.flatMap(asset => {
          const preview = trySignCompanyMedia(asset.file_url, companyId, secret)
          return preview ? [[asset.file_url, preview]] : []
        }),
      ),
      public_urls: assets.filter(asset => asset.is_public &&
        !/\.pdf$/i.test(asset.file_url) &&
        trySignCompanyMedia(asset.file_url, companyId, secret)).map(asset => asset.file_url),
    }
  }

  async registerExternalMedia(
    companyId: number,
    input: {
      url: string
      name: string
      contentType: string
      key?: string
      size?: number
    },
  ) {
    const parsed = trustedMediaUrl(input.url, companyId, true)
    if (parsed.search || !input.name || typeof input.name !== 'string' ||
        typeof input.contentType !== 'string' ||
        !/^(application\/pdf|image\/(jpeg|png|webp|gif)|video\/(mp4|quicktime|webm))$/.test(input.contentType)) {
      throw new UnprocessableEntityException('Invalid media registration')
    }
    const key = decodeURIComponent(parsed.pathname.slice('/media/'.length))
    if (input.key !== undefined && input.key !== key) {
      throw new UnprocessableEntityException('Media key does not match URL')
    }
    const fileType =
      input.contentType === 'application/pdf'
        ? 'pdf'
        : input.contentType.startsWith('video/')
          ? 'video'
          : 'image'
    const asset = await this.prisma.company_assets.upsert({
      where: {
        company_id_file_url: { company_id: companyId, file_url: input.url },
      },
      create: {
        company_id: companyId,
        file_url: input.url,
        file_type: fileType,
        file_name: input.name.slice(0, 255),
        mime_type: input.contentType.slice(0, 120),
        source: 'media-library',
        source_ref: input.key?.slice(0, 120) || null,
      },
      update: {
        file_name: input.name.slice(0, 255),
        mime_type: input.contentType.slice(0, 120),
        source: 'media-library',
        source_ref: input.key?.slice(0, 120) || null,
      },
    })
    if (fileType === 'pdf') {
      const extractedChildren = await this.prisma.company_assets.count({
        where: {
          company_id: companyId,
          source: 'document-extract',
          source_ref: String(asset.id),
        },
      })
      if (!extractedChildren) {
        try {
          const buffer = await readTrustedMedia(input.url, this.configsService?.chatPilotApiKey, MAX_PDF_BYTES, 20_000, companyId)
          await this.extractDocumentImages(companyId, asset.id, asset.file_name, buffer, 'pdf')
        } catch (error) {
          this.logger.warn(
            `Could not extract R2 PDF images for asset ${asset.id}: ${error?.message}`,
          )
        }
      }
      await this.queueDocumentIndex(asset.id, companyId)
    }
    return asset
  }

  async registerExternalMediaBatch(
    companyId: number,
    items: Array<{
      url: string
      name: string
      contentType: string
      key?: string
      size?: number
    }>,
  ) {
    const safe = items
      .slice(0, 100)
      .filter(item => /^https:\/\//i.test(item.url))
    const registered: unknown[] = []
    for (const item of safe) {
      registered.push(await this.registerExternalMedia(companyId, item))
    }
    return { registered: registered.length }
  }

  async unregisterExternalMedia(companyId: number, url: string) {
    const asset = await this.prisma.company_assets.findFirst({
      where: {
        company_id: companyId,
        file_url: url,
        source: 'media-library',
      },
      select: { id: true, is_public: true },
    })
    if (asset?.is_public) {
      throw new ConflictException(
        'This asset has been published and cannot be deleted while a public post may reference it.',
      )
    }
    const deleted = await this.prisma.company_assets.deleteMany({
      where: {
        company_id: companyId,
        file_url: url,
        source: 'media-library',
      },
    })
    return { deleted: deleted.count }
  }

  /**
   * Backfills deterministic page renders for an existing PDF. The content
   * worker calls this before AI indexing, so old uploads and future retries
   * use the same reliable page/property relationship.
   */
  async ensurePdfPageImages(
    assetId: number,
    expectedCompanyId?: number,
    forceRebuild: boolean = false,
  ): Promise<number> {
    const document = await this.prisma.company_assets.findFirst({
      where: {
        id: assetId,
        file_type: 'pdf',
        ...(expectedCompanyId ? { company_id: expectedCompanyId } : {}),
      },
    })
    if (!document) return 0

    const renderedPages = await this.prisma.company_assets.count({
      where: {
        company_id: document.company_id,
        source: 'document-extract',
        source_ref: String(document.id),
        description: { startsWith: 'Rendered page ' },
      },
    })
    if (renderedPages && !forceRebuild) return renderedPages

    const buffer = await readTrustedMedia(document.file_url, this.configsService?.chatPilotApiKey, MAX_PDF_BYTES, 30_000, document.company_id)

    return this.extractDocumentImages(
      document.company_id,
      document.id,
      document.file_name,
      buffer,
      'pdf',
    )
  }

  private async extractDocumentImages(
    companyId: number,
    parentId: number,
    fileName: string,
    buffer: Buffer,
    fileType: string,
  ): Promise<number> {
    const candidates: Array<{
      name: string
      buffer: Buffer
      mime: string
      description?: string
    }> = []

    if (['doc', 'ppt', 'xls'].includes(fileType) && /x$/i.test(fileName)) {
      try {
        const archive = new AdmZip(buffer)
        for (const entry of archive.getEntries()) {
          if (!/(?:word|ppt|xl)\/media\//i.test(entry.entryName)) continue
          if (entry.isDirectory) continue
          const ext = entry.entryName.split('.').pop()?.toLowerCase() || ''
          const mime =
            ext === 'png'
              ? 'image/png'
              : ext === 'webp'
                ? 'image/webp'
                : ['jpg', 'jpeg'].includes(ext)
                  ? 'image/jpeg'
                  : ''
          if (!mime) continue
          const image = entry.getData()
          if (image.length >= 8_000) {
            candidates.push({ name: entry.entryName, buffer: image, mime })
          }
          if (candidates.length >= 8) break
        }
      } catch (error) {
        this.logger.warn(
          `Could not extract images from ${fileName}: ${error?.message}`,
        )
      }
    }

    if (fileType === 'pdf') {
      const pages = await this.renderPdfPages(buffer)
      candidates.push(...pages)

      // Keep a raw-JPEG fallback for unusual PDFs when Poppler cannot render.
      // Page renders are preferred because PDF object order is not page order.
      if (!pages.length) {
        let offset = 0
        while (candidates.length < 8) {
          const start = buffer.indexOf(Buffer.from([0xff, 0xd8, 0xff]), offset)
          if (start < 0) break
          const end = buffer.indexOf(Buffer.from([0xff, 0xd9]), start + 3)
          if (end < 0) break
          const image = buffer.subarray(start, end + 2)
          if (image.length >= 12_000) {
            candidates.push({
              name: `pdf-image-${candidates.length + 1}.jpg`,
              buffer: image,
              mime: 'image/jpeg',
              description: `Embedded image extracted from ${fileName}`,
            })
          }
          offset = end + 2
        }
      }
    }

    if (fileType === 'pdf' && candidates.length) {
      // Preserve old assets for audit/recovery while removing unreliable raw
      // mappings from the active document index.
      await this.prisma.company_assets.updateMany({
        where: {
          company_id: companyId,
          source: 'document-extract',
          source_ref: String(parentId),
        },
        data: { source: 'document-legacy' },
      })
    }

    let created = 0
    const seen = new Set<string>()
    for (const [index, candidate] of candidates.entries()) {
      const hash = createHash('sha256').update(candidate.buffer).digest('hex')
      if (seen.has(hash)) continue
      seen.add(hash)
      const duplicate = await this.prisma.company_assets.findFirst({
        where: {
          company_id: companyId,
          content_hash: hash,
          source_ref: String(parentId),
          source: { in: ['document-extract', 'document-legacy'] },
        },
        select: { id: true },
      })
      const description =
        candidate.description || `Image extracted from ${fileName}`
      if (duplicate) {
        await this.prisma.company_assets.update({
          where: { id: duplicate.id },
          data: {
            source: 'document-extract',
            source_ref: String(parentId),
            description,
          },
        })
        created++
        continue
      }
      const ext =
        candidate.mime === 'image/png'
          ? 'png'
          : candidate.mime === 'image/webp'
            ? 'webp'
            : 'jpg'
      const label = candidate.name.startsWith('pdf-page-')
        ? `page-${index + 1}`
        : `image-${index + 1}`
      const extractedName = `${fileName.replace(/\.[^.]+$/, '')}-${label}.${ext}`
      const url = await this.storageService.uploadCompanyAsset(
        companyId,
        extractedName,
        candidate.buffer,
        candidate.mime,
      )
      if (!url) continue
      await this.prisma.company_assets.create({
        data: {
          company_id: companyId,
          file_url: url,
          file_type: 'image',
          file_name: extractedName,
          description,
          mime_type: candidate.mime,
          source: 'document-extract',
          source_ref: String(parentId),
          content_hash: hash,
        },
      })
      created++
    }
    return created
  }

  private async renderPdfPages(buffer: Buffer): Promise<
    Array<{
      name: string
      buffer: Buffer
      mime: string
      description: string
    }>
  > {
    const directory = await mkdtemp(join(tmpdir(), 'chatpilot-pdf-'))
    const input = join(directory, 'document.pdf')
    const outputPrefix = join(directory, 'page')
    try {
      await writeFile(input, buffer)
      await execFileAsync(
        'pdftoppm',
        [
          '-jpeg',
          '-jpegopt',
          'quality=72',
          '-r',
          '82',
          '-f',
          '1',
          '-l',
          '20',
          input,
          outputPrefix,
        ],
        { timeout: 120_000, maxBuffer: 2 * 1024 * 1024 },
      )
      const names = (await readdir(directory))
        .filter(name => /^page-\d+\.jpg$/i.test(name))
        .sort((a, b) =>
          a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }),
        )
        .slice(0, 20)
      let embeddedPageText: string[] = []
      try {
        const extracted = await execFileAsync(
          'pdftotext',
          ['-layout', input, '-'],
          { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 },
        )
        embeddedPageText = String(extracted.stdout || '').split('\f')
      } catch (error) {
        this.logger.warn(`Could not extract PDF page text: ${error?.message}`)
      }

      // Await every page before the finally block removes the temporary
      // directory. Returning the promise directly lets finally run first,
      // which deletes the JPEGs while Tesseract is still reading them.
      return await Promise.all(
        names.map(async (name, index) => {
          const imagePath = join(directory, name)
          let pageText = String(embeddedPageText[index] || '').trim()
          if (pageText.length < 40) {
            try {
              const ocr = await execFileAsync(
                'tesseract',
                [imagePath, 'stdout', '-l', 'eng'],
                { timeout: 90_000, maxBuffer: 4 * 1024 * 1024 },
              )
              pageText = String(ocr.stdout || '').trim()
            } catch (error) {
              this.logger.warn(
                `Could not OCR PDF page ${index + 1}: ${error?.message}`,
              )
            }
          }
          const normalizedText = pageText
            .replace(/\u0000/g, ' ')
            .replace(/[ \t]+/g, ' ')
            .replace(/\n{3,}/g, '\n\n')
            .trim()
            .slice(0, 5_000)
          return {
            name: `pdf-page-${index + 1}.jpg`,
            buffer: await readFile(imagePath),
            mime: 'image/jpeg',
            description: `Rendered page ${index + 1} from PDF${
              normalizedText ? `\nPage text:\n${normalizedText}` : ''
            }`,
          }
        }),
      )
    } catch (error) {
      this.logger.warn(`Could not render PDF pages: ${error?.message}`)
      return []
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }

  private async queueDocumentIndex(assetId: number, companyId: number) {
    await this.contentQueue.add(
      'index-document',
      { assetId, companyId },
      {
        jobId: `index-document-${assetId}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    )
  }

  async getAssets(companyId: number) {
    const assets = await this.prisma.company_assets.findMany({
      where: { company_id: companyId },
      orderBy: { created_at: 'desc' },
    })
    const secret = this.configsService?.chatPilotApiKey
    return assets.map(asset => ({
      ...asset,
      preview_url: trySignCompanyMedia(asset.file_url, companyId, secret),
    }))
  }

  async deleteAsset(companyId: number, assetId: number) {
    const asset = await this.prisma.company_assets.findFirst({
      where: { id: assetId, company_id: companyId },
    })

    if (!asset) {
      throw new UnprocessableEntityException('Asset not found')
    }

    // Delete from local storage
    await this.storageService.deleteCompanyAsset(asset.file_url)

    // Delete from DB
    await this.prisma.company_assets.delete({
      where: { id: assetId },
    })

    return { success: true }
  }

  async updateAssetDescription(
    companyId: number,
    assetId: number,
    description: string,
  ) {
    const asset = await this.prisma.company_assets.findFirst({
      where: { id: assetId, company_id: companyId },
    })

    if (!asset) {
      throw new UnprocessableEntityException('Asset not found')
    }

    return this.prisma.company_assets.update({
      where: { id: assetId },
      data: { description },
    })
  }

  private getFileType(mimetype: string, filename: string): string {
    if (mimetype.startsWith('image/')) return 'image'
    if (mimetype.startsWith('video/')) return 'video'
    if (mimetype === 'application/pdf') return 'pdf'
    if (mimetype.includes('word') || mimetype.includes('document')) return 'doc'
    if (mimetype.includes('excel') || mimetype.includes('spreadsheet')) {
      return 'xls'
    }
    if (mimetype.includes('powerpoint') || mimetype.includes('presentation')) {
      return 'ppt'
    }

    // Fallback to extension
    const ext = filename.split('.').pop()?.toLowerCase() || ''
    if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) return 'image'
    if (['mp4', 'mov', '3gp'].includes(ext)) return 'video'
    if (ext === 'pdf') return 'pdf'
    if (['doc', 'docx'].includes(ext)) return 'doc'

    return ext || 'file'
  }
}
