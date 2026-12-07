// webhook.service.ts
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common'
import { ContactService } from '../contact/contact.service'
import { ReplyService } from 'src/background-tasks/services/reply.service'
import { CompanyService } from 'src/company/company.service'
import { AUTHOR_TYPE, ORIGINAL_MESSAGE_TYPE } from 'src/utils/constants/types'
import { StorageService } from 'src/utils/services/storage.service'
import { AiRoutingService } from 'src/ai-routing/ai-routing.service'
import { WhatsBaileyDto } from './dto/whats-bailey.dto'
import { WbConnectionUpdateDto } from './dto/wb-connection-update.dto'
import { SocialAttributionService } from 'src/social/services/social-attribution.service'
import { ChatLifecycleService } from 'src/contact/chat-lifecycle.service'
import { IntentTriageService } from 'src/contact/intent-triage.service'

const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic']

function isImageMediaRef(url?: string | null, mimeType?: string | null) {
  const mime = (mimeType || '').split(';')[0].trim().toLowerCase()
  if (mime.startsWith('image/')) return true
  if (mime) return false
  const clean = (url || '').split('?')[0].split('#')[0]
  const ext = clean.split('.').pop()?.toLowerCase() ?? ''
  return IMAGE_EXTENSIONS.includes(ext)
}

@Injectable()
export class WebhookService {
  private readonly logger = new Logger(WebhookService.name)
  constructor(
    private readonly contactService: ContactService,
    private readonly replyService: ReplyService,
    private readonly companyService: CompanyService,
    private readonly storageService: StorageService,
    private readonly socialAttribution: SocialAttributionService,
    private readonly aiRouting: AiRoutingService,
    private readonly chatLifecycle: ChatLifecycleService,
    private readonly intentTriage: IntentTriageService,
  ) {}

  private async processWebhook({
    sessionId,
    message,
    userPhone,
    companyPhone,
    photoUrl,
    fromMe,
    originalMessageType,
    senderName,
    userlid,
    isFromLid,
    wbId,
    mediaUrl,
  }: {
    sessionId?: string
    message: string
    userPhone: bigint | null
    companyPhone: bigint
    photoUrl: string | null
    fromMe: boolean
    originalMessageType: ORIGINAL_MESSAGE_TYPE
    senderName?: string
    userlid?: bigint | null
    isFromLid?: boolean
    wbId?: string | null
    mediaUrl?: string | null
  }): Promise<boolean> {
    try {
      const company =
        (sessionId
          ? await this.companyService.findBySessionId(sessionId)
          : null) ?? (await this.companyService.findByPhone(companyPhone))

      if (!company) {
        this.logger.log('Company not found', {
          companyPhone,
          sessionId,
        })
        return false
      }

      const contact = await this.contactService.getOrCreateContact(
        company,
        userPhone !== null ? Number(userPhone) : null,
        !fromMe ? senderName : null,
        userlid ?? null,
        isFromLid ?? false,
      )
      if (!contact) {
        return false
      }
      if (photoUrl) {
        const updateContactPicture = await this.contactService.updateContact(
          contact.id,
          { photo_url: photoUrl },
        )
        contact.photo_url = updateContactPicture.photo_url
      }

      if (fromMe) {
        // Save  OutGoing Message from Company itself
        this.logger.log('message is from company staff, deactivate bot', {
          contact,
        })
        await Promise.all([
          this.contactService.saveOutgoingMessage(
            contact,
            message,
            null,
            AUTHOR_TYPE.USER_WHATSAPP,
            originalMessageType,
            wbId ?? null,
          ),
          this.chatLifecycle.setReviewMode(contact.id, 'SOFT_REVIEW', {
            reason:
              'A team member replied from WhatsApp; AI is watching for a clear new business enquiry',
            actor: 'team',
            humanMessageAt: new Date(),
          }),
        ])
      } else {
        if (!contact.whatsapp_profile_name) {
          this.contactService.updateContact(contact.id, {
            whatsapp_profile_name: senderName,
          })
        }
        // incoming Message

        const saved = await this.contactService.saveIncomingMessage(
          contact,
          message,
          originalMessageType,
          wbId ?? null,
          mediaUrl ?? null,
        )
        if (!saved) {
          this.logger.log('Ignoring duplicate WhatsApp event', {
            contactId: contact.id,
            wbId,
          })
          return true
        }
        await this.contactService.resetFollowUps(contact.id)

        let automationAllowed = true
        const state = (contact as any).chat_state || 'NEW'
        const reviewMode = (contact as any).review_mode || 'ACTIVE'
        if (!company.is_bot_activated) {
          automationAllowed = false
          await this.chatLifecycle.recordAutomation({
            companyId: company.id,
            contactId: contact.id,
            jobType: 'intent_gate',
            status: 'blocked',
            details: { reason: 'company_automation_paused', state, reviewMode },
          })
        } else if (reviewMode === 'HARD_TAKEOVER') {
          automationAllowed = false
          await this.chatLifecycle.recordAutomation({
            companyId: company.id,
            contactId: contact.id,
            jobType: 'intent_gate',
            status: 'blocked',
            details: { reason: 'hard_takeover', state, reviewMode },
          })
        } else if (state === 'NEW') {
          const triage = this.intentTriage.classify(message)
          if (triage.state === 'HUMAN_TAKEOVER') {
            await this.chatLifecycle.setReviewMode(
              contact.id,
              'HARD_TAKEOVER',
              {
                reason: triage.reason,
                actor: 'customer',
              },
            )
            ;(contact as any).review_mode = 'HARD_TAKEOVER'
            ;(contact as any).is_replies_activated = false
          } else {
            await this.chatLifecycle.transition(contact.id, triage.state, {
              reason: triage.reason,
              actor: 'customer',
            })
          }
          ;(contact as any).chat_state = triage.state
          automationAllowed = triage.automate
        } else if (
          reviewMode === 'SOFT_REVIEW' ||
          ['HUMAN_TAKEOVER', 'CONCLUDED_CLOSED', 'COLD_LEAD'].includes(state)
        ) {
          const verdict = await this.intentTriage.classifyReengagement(
            message,
            { companyId: company.id, contactId: contact.id },
          )
          if (verdict.shouldResume) {
            const result = await this.chatLifecycle.autoResumeForIntent(
              contact.id,
              {
                reason: verdict.reason,
                intent: verdict.intent,
                confidence: verdict.confidence,
                classifier: verdict.classifier,
              },
            )
            automationAllowed = result.resumed
            if (result.resumed) {
              Object.assign(contact as any, result.contact, {
                chat_state: 'QUALIFYING',
                review_mode: 'ACTIVE',
                is_bot_activated: true,
                is_replies_activated: true,
              })
            } else {
              await this.chatLifecycle.recordAutomation({
                companyId: company.id,
                contactId: contact.id,
                jobType: 'intent_gate',
                status: 'blocked',
                details: {
                  reason: result.reason,
                  intent: verdict.intent,
                  confidence: verdict.confidence,
                  classifier: verdict.classifier,
                },
              })
            }
          } else {
            automationAllowed = false
            await this.chatLifecycle.recordAutomation({
              companyId: company.id,
              contactId: contact.id,
              jobType: 'intent_gate',
              status: 'blocked',
              details: {
                reason: verdict.reason,
                intent: verdict.intent,
                confidence: verdict.confidence,
                classifier: verdict.classifier,
              },
            })
          }
        }

        this.socialAttribution
          .attachIfSocialRef(contact, message)
          .catch(() => undefined)

        const shouldProcessMessage =
          (message.toLowerCase() === '/reset' &&
            (contact as any).review_mode !== 'HARD_TAKEOVER') ||
          (automationAllowed &&
            company.is_bot_activated &&
            contact.is_bot_activated &&
            contact.is_replies_activated)

        if (shouldProcessMessage) {
          await this.replyService.addReplyTask({
            clientId: contact.id,
            message,
            contactPhone: userPhone ?? userlid ?? BigInt(0),
            companyId: company.id,
            companyPhone,
            fromMe,
            originalMessageType,
            senderName,
          })
        } else {
          await this.contactService.markUnread(contact)
        }
      }
      return true
    } catch (error) {
      this.logger.error('Error in processWebhook:', error)
      throw error
    }
  }

  private normalizeAudioMediaType(mimeType?: string | null): string {
    const allowed = [
      'audio/ogg',
      'audio/mpeg',
      'audio/mp4',
      'audio/m4a',
      'audio/amr',
      'audio/wav',
      'audio/aac',
      'audio/webm',
    ]
    const normalized = (mimeType || '').split(';')[0].trim().toLowerCase()
    return allowed.includes(normalized) ? normalized : 'audio/ogg'
  }

  async transcribeMessage(buffer: Buffer, mimeType?: string) {
    try {
      return await this.aiRouting.transcribeAudio(
        buffer,
        this.normalizeAudioMediaType(mimeType),
      )
    } catch (error) {
      console.error('Error:', error)
      throw error
    }
  }

  async updateConnectionStatus(
    statusDto: WbConnectionUpdateDto,
  ): Promise<string> {
    this.logger.log(
      'Connection status webhook received',
      JSON.stringify(statusDto),
    )

    const company = await this.companyService.findBySessionId(
      statusDto.sessionId,
    )
    if (!company) {
      this.logger.warn('Company not found for session', {
        sessionId: statusDto.sessionId,
      })
      return 'company not found'
    }

    const connectedPhone = (statusDto.phoneNumber || '').replace(/\D/g, '')
    await this.companyService.updateCompany(company.id, {
      whatsapp_connection_status: statusDto.status,
      ...(connectedPhone.length >= 7 && connectedPhone.length <= 15
        ? { wa_inbound_phone: BigInt(connectedPhone) }
        : {}),
    } as any)

    this.logger.log(
      `Updated whatsapp_connection_status for company ${company.id} to ${statusDto.status} - ${statusDto.message}`,
    )

    return 'success'
  }

  async uploadMedia(body: {
    mediaBuffer: any
    mimeType: string
    companyPhone: string
    contactPhone: string
  }): Promise<{ success: boolean; mediaUrl: string | null }> {
    try {
      const buffer = Buffer.from(body.mediaBuffer)
      const mediaUrl = await this.storageService.uploadMedia(
        buffer,
        body.mimeType,
        body.companyPhone,
        body.contactPhone,
      )

      if (mediaUrl) {
        this.logger.log(`Media uploaded: ${mediaUrl}`)
        return { success: true, mediaUrl }
      }

      return { success: false, mediaUrl: null }
    } catch (error) {
      this.logger.error('uploadMedia failed', { error: error.message })
      return { success: false, mediaUrl: null }
    }
  }

  async whatsBaileyWebhook(baileyDto: WhatsBaileyDto): Promise<string> {
    this.logger.verbose('Bailey webhook received', { baileyDto })
    this.logger.log('baileyDto', baileyDto)

    // Determine message type
    const isImageMedia =
      !!baileyDto.hasMedia &&
      !baileyDto.isAudio &&
      !!baileyDto.mediaUrl &&
      isImageMediaRef(
        baileyDto.mediaUrl,
        baileyDto.mediaType ?? baileyDto.mimeType,
      )

    if (baileyDto.isAudio) {
      baileyDto['originalMessageType'] = ORIGINAL_MESSAGE_TYPE.AUDIO
    } else if (isImageMedia) {
      baileyDto['originalMessageType'] = ORIGINAL_MESSAGE_TYPE.IMAGE
    } else {
      baileyDto['originalMessageType'] = ORIGINAL_MESSAGE_TYPE.TEXT
    }

    if (baileyDto.isAudio) {
      baileyDto.text = await this.transcribeMessage(
        Buffer.from(baileyDto.mediaBuffer),
        baileyDto.mediaType ?? baileyDto.mimeType,
      )
    }

    // If message has media with a URL (image/video/doc), include it in the text
    if (baileyDto.hasMedia && !baileyDto.isAudio && baileyDto.mediaUrl) {
      const mediaNote = `[Media: ${baileyDto.mediaUrl}]`
      baileyDto.text = baileyDto.text
        ? `${baileyDto.text}\n${mediaNote}`
        : mediaNote
    }

    if (baileyDto.hasLocation && baileyDto.location) {
      baileyDto.text = `/location  latitude:${baileyDto.location.latitude}, longitude: ${baileyDto.location.longitude}`
    }

    if (!baileyDto?.text) {
      this.logger.log('message does not contain text', { baileyDto })
      return 'message does not contain text'
    }

    if (!/^\d+$/.test(baileyDto.companyPhone)) {
      this.logger.error(
        'companyPhone number not numeric' + baileyDto.companyPhone,
      )
      return 'Phone number not numeric'
    }

    const isFromLid = baileyDto.isFromLid ?? false

    // When isFromLid, phone is null - contact identified by LID only
    if (!isFromLid && !/^\d+$/.test(baileyDto.userPhone)) {
      this.logger.error('userPhone number not numeric' + baileyDto.userPhone)
      return 'Phone number not numeric'
    }

    const messageInfo = {
      sessionId: baileyDto.sessionId,
      message: baileyDto.text,
      userPhone: isFromLid ? null : BigInt(baileyDto.userPhone),
      companyPhone: BigInt(baileyDto.companyPhone),
      photoUrl: null,
      fromMe: baileyDto.fromMe,
      originalMessageType: baileyDto['originalMessageType'],
      senderName: baileyDto.fromMe
        ? ''
        : baileyDto['senderName'] || 'PUSH NAME',
      userlid: baileyDto.userlid ? BigInt(baileyDto.userlid) : null,
      isFromLid,
      wbId: baileyDto.id ?? null,
      mediaUrl: isImageMedia ? baileyDto.mediaUrl : null,
    }

    if (!messageInfo.message) {
      return 'success'
    }

    const accepted = await this.processWebhook(messageInfo)
    if (!accepted) {
      throw new ServiceUnavailableException('WhatsApp message was not accepted')
    }

    return 'success'
  }

  async updateMessageStatus(body: {
    sessionId?: string
    id?: string
    status?: string
  }): Promise<string> {
    if (!body.id || !body.sessionId) return 'ignored'
    const status = String(body.status || '').toLowerCase()
    if (!['sent', 'delivered', 'read'].includes(status)) return 'ignored'
    await this.contactService.markOutgoingMessageStatus(
      body.sessionId,
      body.id,
      status as 'sent' | 'delivered' | 'read',
    )
    return 'success'
  }
}
