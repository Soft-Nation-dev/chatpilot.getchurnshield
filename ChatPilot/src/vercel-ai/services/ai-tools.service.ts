import { tool } from 'ai'
import { z } from 'zod'
import { Injectable, Logger, Inject, Optional, forwardRef } from '@nestjs/common'
import { ContactService } from '../../contact/contact.service'
import { DatesHelper } from 'src/utils/services/dates.service'
import {
  AiSdkToolConfig,
  AiSdkToolsNames,
  Contact,
} from 'src/utils/constants/types'
import { PrismaService } from 'src/prisma/prisma.service'
import { ConfigsService } from 'src/config/config.service'
import { trySignCompanyMedia } from 'src/common/trusted-media'
import { CalComService } from 'src/utils/services/calcom.service'
import { ConversationStateService } from './conversation-state.service'
import { ChatLifecycleService } from 'src/contact/chat-lifecycle.service'

@Injectable()
export class AiToolsService {
  private readonly logger = new Logger(AiToolsService.name)

  constructor(
    @Inject(forwardRef(() => ContactService))
    private readonly contactService: ContactService,
    private readonly datesHelperService: DatesHelper,
    private readonly prisma: PrismaService,
    private readonly calComService: CalComService,
    private readonly conversationStateService: ConversationStateService,
    private readonly chatLifecycle: ChatLifecycleService,
    @Optional() private readonly configsService?: ConfigsService,
  ) {}

  getContactTools(contact: Contact, excludeTools: AiSdkToolsNames[] = []) {
    const company = contact.companies
    const tools: AiSdkToolConfig = {
      save_name: tool({
        description: "Saves or updates the contact's name.",
        inputSchema: z.object({
          name: z.string().describe('The name of the contact.'),
        }),
        execute: async ({ name }) => {
          try {
            this.logger.log('tool call started', {
              context: 'save_name',
              parameters: {
                name,
                contactId: contact.id,
                contactPhone: contact.phone,
                companyId: company.id,
                companyPhone: company.phone,
              },
            })
            await this.contactService.updateField(contact, 'name', name)
            this.logger.log('tool call finished', {
              context: 'save_name',
              parameters: {
                name,
                contactId: contact.id,
                contactPhone: contact.phone,
                companyId: company.id,
                companyPhone: company.phone,
              },
              result: 'success',
            })
            return 'success'
          } catch (error) {
            this.logger.error('tool call failed', {
              context: 'save_name',
              parameters: {
                name,
                contactId: contact.id,
                contactPhone: contact.phone,
                companyId: company.id,
                companyPhone: company.phone,
              },
              result: 'failed',
              error: error.message,
            })
            return 'failed'
          }
        },
      }),

      // BOT & HUMAN INTERACTION
      set_needs_review: tool({
        description:
          'Flags a conversation for human review and can pause the bot.',
        inputSchema: z.object({
          value: z
            .boolean()
            .describe('True to flag for review, false otherwise.'),
          reason: z
            .string()
            .optional()
            .describe('The reason why review is needed.'),
        }),
        execute: async ({ value, reason }) => {
          try {
            this.logger.log('tool call started', {
              context: 'set_needs_review',
              parameters: {
                value,
                reason,
                contactId: contact.id,
                contactPhone: contact.phone,
                companyId: company.id,
                companyPhone: company.phone,
              },
            })

            const message = reason
              ? `This client needs assistance +${contact.phone}: ${reason}`
              : `User question needs human review. Phone: +${contact.phone}`

            await Promise.all([
              this.contactService.updateContact(contact.id, {
                needs_review: value,
                is_bot_activated: !value,
              }),
              this.contactService.sendMessageToCompany(contact, message),
            ])
            if (value) {
              await this.chatLifecycle.transition(
                contact.id,
                'HUMAN_TAKEOVER',
                {
                  reason: reason || 'AI requested human review',
                  actor: 'ai_tool',
                },
              )
            }

            this.logger.log('tool call finished', {
              context: 'set_needs_review',
              parameters: {
                value,
                reason,
                contactId: contact.id,
                contactPhone: contact.phone,
                companyId: company.id,
                companyPhone: company.phone,
              },
              result: 'success',
            })

            return 'success'
          } catch (error) {
            this.logger.error('tool call failed', {
              context: 'set_needs_review',
              parameters: {
                value,
                reason,
                contactId: contact.id,
                contactPhone: contact.phone,
                companyId: company.id,
                companyPhone: company.phone,
              },
              result: 'failed to perform action',
              error,
            })
            return 'failed to perform action'
          }
        },
      }),

      change_bot_status: tool({
        description:
          'Activates or deactivates the bot for the current contact.',
        inputSchema: z.object({
          status: z
            .boolean()
            .describe('True to activate the bot, false to deactivate.'),
        }),
        execute: async ({ status }) => {
          try {
            this.logger.log('tool call started', {
              context: 'change_bot_status',
              parameters: {
                status,
                contactId: contact.id,
                contactPhone: contact.phone,
                companyId: company.id,
                companyPhone: company.phone,
              },
            })

            await this.contactService.updateContact(contact.id, {
              is_bot_activated: status,
            })

            this.logger.log('tool call finished', {
              context: 'change_bot_status',
              parameters: {
                status,
                contactId: contact.id,
                contactPhone: contact.phone,
                companyId: company.id,
                companyPhone: company.phone,
              },
              result: 'success',
            })

            return 'success'
          } catch (error) {
            this.logger.error('tool call failed', {
              context: 'change_bot_status',
              parameters: {
                status,
                contactId: contact.id,
                contactPhone: contact.phone,
                companyId: company.id,
                companyPhone: company.phone,
              },
              result: 'failed to perform action',
              error,
            })
            return 'failed to perform action'
          }
        },
      }),

      notify_company: tool({
        description: 'Sends a specified message to the company.',
        inputSchema: z.object({
          message: z.string().describe('The content of the message to send.'),
        }),
        execute: async ({ message }) => {
          try {
            this.logger.log('tool call started', {
              context: 'notify_company',
              parameters: {
                message,
                contactId: contact.id,
                contactPhone: contact.phone,
                companyId: company.id,
                companyPhone: company.phone,
              },
            })

            await this.contactService.sendMessageToCompany(
              contact,
              `${message}\n\n${contact.name ? `Client name: ${contact.name}` : ''}\nPhone: +${contact.phone}`,
            )

            this.logger.log('tool call finished', {
              context: 'notify_company',
              parameters: {
                message,
                contactId: contact.id,
                contactPhone: contact.phone,
                companyId: company.id,
                companyPhone: company.phone,
              },
              result: 'success',
            })

            return 'success'
          } catch (error) {
            this.logger.error('tool call failed', {
              context: 'notify_company',
              parameters: {
                message,
                contactId: contact.id,
                contactPhone: contact.phone,
                companyId: company.id,
                companyPhone: company.phone,
              },
              result: 'failed to perform action',
              error,
            })
            return 'failed to perform action'
          }
        },
      }),

      activate_replies: tool({
        description:
          'Activates or deactivates automatic replies for the contact.',
        inputSchema: z.object({
          is_replies_activated: z
            .boolean()
            .describe('True to activate replies, false to deactivate.'),
        }),
        execute: async ({ is_replies_activated }) => {
          try {
            this.logger.log('tool call started', {
              context: 'activate_replies',
              parameters: {
                is_replies_activated,
                contactId: contact.id,
                contactPhone: contact.phone,
                companyId: company.id,
                companyPhone: company.phone,
              },
            })

            await this.contactService.updateContact(contact.id, {
              is_replies_activated,
            })

            this.logger.log('tool call finished', {
              context: 'activate_replies',
              parameters: {
                is_replies_activated,
                contactId: contact.id,
                contactPhone: contact.phone,
                companyId: company.id,
                companyPhone: company.phone,
              },
              result: 'success',
            })

            return 'success'
          } catch (error) {
            this.logger.error('tool call failed', {
              context: 'activate_replies',
              parameters: {
                is_replies_activated,
                contactId: contact.id,
                contactPhone: contact.phone,
                companyId: company.id,
                companyPhone: company.phone,
              },
              result: 'failed to perform action',
              error,
            })
            return 'failed to perform action'
          }
        },
      }),

      get_available_slots: tool({
        description:
          'Fetches available appointment slots from the calendar. Use this when the customer wants to schedule or book an appointment. Returns available time slots grouped by date.',
        inputSchema: z.object({
          startDate: z
            .string()
            .describe('Start date in YYYY-MM-DD format for the search range.'),
          endDate: z
            .string()
            .describe('End date in YYYY-MM-DD format for the search range.'),
        }),
        execute: async ({ startDate, endDate }) => {
          try {
            this.logger.log('tool call started', {
              context: 'get_available_slots',
              parameters: {
                startDate,
                endDate,
                contactId: contact.id,
                companyId: company.id,
              },
            })

            const result = await this.calComService.getAvailableAppointments(
              company,
              startDate,
              endDate,
            )

            if (!result.success) {
              await this.conversationStateService.recordCalendarFailure(
                contact,
                result.error || 'calendar unavailable',
              )
              await this.contactService
                .sendMessageToCompany(
                  contact,
                  `Inspection request needs confirmation for ${
                    contact.name ||
                    contact.whatsapp_profile_name ||
                    `+${contact.phone}`
                  }. The calendar could not verify slots for ${startDate} to ${endDate}.`,
                )
                .catch(error =>
                  this.logger.warn(
                    `Failed to notify company about calendar handoff: ${error?.message}`,
                  ),
                )
              return JSON.stringify({
                success: false,
                state: 'awaiting_human',
                customerInstruction:
                  'Tell the customer their inspection request is saved and the team will confirm the available time shortly. Do not ask for the day, property, or time again.',
              })
            }

            const slotStarts = Object.values(result.slots)
              .flat()
              .map(slot => slot.start)
            await this.conversationStateService.recordAvailableSlots(
              contact.id,
              slotStarts,
            )

            this.logger.log('tool call finished', {
              context: 'get_available_slots',
              result: 'success',
            })

            return JSON.stringify({ success: true, slots: result.slots })
          } catch (error) {
            this.logger.error('tool call failed', {
              context: 'get_available_slots',
              error: error.message,
            })
            return 'Failed to fetch available slots. Please try again.'
          }
        },
      }),

      book_appointment: tool({
        description:
          'Books an appointment at a specific date and time. Use this after showing available slots and the customer confirms a time. The date must be one of the available slots returned by get_available_slots.',
        inputSchema: z.object({
          date: z
            .string()
            .describe(
              'The exact date and time for the appointment in ISO 8601 format (e.g. 2024-03-22T10:00:00).',
            ),
          name: z
            .string()
            .describe('The name of the person booking the appointment.'),
          email: z
            .string()
            .describe('The email address of the person booking.'),
        }),
        execute: async ({ date, name, email }) => {
          try {
            this.logger.log('tool call started', {
              context: 'book_appointment',
              parameters: {
                date,
                name,
                email,
                contactId: contact.id,
                companyId: company.id,
              },
            })

            const result = await this.calComService.bookAppointment(
              company,
              date,
              name,
              email,
              Number(contact.phone),
            )

            if (result.success) {
              await this.contactService.updateContact(contact.id, {
                schedule_event: result,
                crm_appointment_id: result.data?.data?.uid || null,
                crm_appointment_at: new Date(),
              })
              await this.conversationStateService.recordBooked(
                contact.id,
                result.date || date,
              )

              this.logger.log('tool call finished', {
                context: 'book_appointment',
                result: 'success',
              })

              return `Appointment booked successfully for ${result.date || date}.`
            }

            await this.conversationStateService.recordCalendarFailure(
              contact,
              result.error || 'booking failed',
            )
            await this.contactService
              .sendMessageToCompany(
                contact,
                `Inspection booking needs manual confirmation for ${
                  contact.name ||
                  contact.whatsapp_profile_name ||
                  `+${contact.phone}`
                } at ${date}.`,
              )
              .catch(error =>
                this.logger.warn(
                  `Failed to notify company about booking handoff: ${error?.message}`,
                ),
              )
            return JSON.stringify({
              success: false,
              state: 'awaiting_human',
              customerInstruction:
                'Tell the customer the request is saved and the team will confirm it shortly. Do not ask for the same details again.',
            })
          } catch (error) {
            this.logger.error('tool call failed', {
              context: 'book_appointment',
              error: error.message,
            })
            return 'Failed to book appointment. Please try again.'
          }
        },
      }),

      cancel_appointment: tool({
        description:
          'Cancels the current appointment for this contact. Use this when the customer wants to cancel their existing booking.',
        inputSchema: z.object({
          reason: z
            .string()
            .optional()
            .describe('The reason for cancellation.'),
        }),
        execute: async ({ reason }) => {
          try {
            this.logger.log('tool call started', {
              context: 'cancel_appointment',
              parameters: {
                reason,
                contactId: contact.id,
                companyId: company.id,
                appointmentId: contact.crm_appointment_id,
              },
            })

            if (!contact.crm_appointment_id) {
              return 'No existing appointment found to cancel.'
            }

            const result = await this.calComService.cancelAppointment(
              company,
              contact,
            )

            if (result.success) {
              await this.contactService.updateContact(contact.id, {
                crm_appointment_at: null,
                schedule_event: null,
                crm_appointment_id: null,
              })
              await this.conversationStateService.clearInspection(contact.id)

              this.logger.log('tool call finished', {
                context: 'cancel_appointment',
                result: 'success',
              })

              return 'Appointment cancelled successfully.'
            }

            return `Cancellation failed: ${result.error}`
          } catch (error) {
            this.logger.error('tool call failed', {
              context: 'cancel_appointment',
              error: error.message,
            })
            return 'Failed to cancel appointment. Please try again.'
          }
        },
      }),

      // LEAD QUALIFICATION VAULT
      save_budget: tool({
        description:
          "Saves the buyer's budget. Nigerian buyers use shorthand: '25m' or '25 million' means 25000000, '1.5b' means 1500000000, '450k' means 450000. '₦45m' means 45000000. Always convert to a plain number before calling. If the buyer gives a range, pass both min and max; if they give a single figure, pass it as max.",
        inputSchema: z.object({
          min: z
            .number()
            .optional()
            .describe('Lower bound of the budget as a plain number.'),
          max: z
            .number()
            .optional()
            .describe('Upper bound of the budget as a plain number.'),
          currency: z
            .string()
            .optional()
            .describe("Currency code, defaults to 'NGN'."),
          raw: z
            .string()
            .optional()
            .describe('The exact wording the buyer used, e.g. "around 25m".'),
        }),
        execute: async ({ min, max, currency, raw }) => {
          try {
            this.logger.log('tool call started', {
              context: 'save_budget',
              parameters: { min, max, currency, contactId: contact.id },
            })
            const result = await this.contactService.updateQualification(
              contact,
              {
                budget_min: min,
                budget_max: max,
                budget_currency: currency || 'NGN',
                budget_raw: raw,
              },
            )
            this.logger.log('tool call finished', {
              context: 'save_budget',
              result,
            })
            return result
          } catch (error) {
            this.logger.error('tool call failed', {
              context: 'save_budget',
              error: error.message,
            })
            return 'failed'
          }
        },
      }),

      save_property_preference: tool({
        description:
          'Saves what kind of property the buyer wants, where they want it, and which title document they require.',
        inputSchema: z.object({
          property_type: z
            .enum([
              'land',
              'plot',
              'bungalow',
              'duplex',
              'flat',
              'terrace',
              'shortlet',
              'commercial',
              'warehouse',
            ])
            .optional()
            .describe('The type of property the buyer is looking for.'),
          location: z
            .string()
            .optional()
            .describe(
              'The area or state the buyer wants, e.g. "Ibeju-Lekki" or "Lekki Phase 1".',
            ),
          bedrooms: z
            .number()
            .optional()
            .describe('Number of bedrooms required.'),
          title_preference: z
            .enum([
              'C of O',
              "Governor's Consent",
              'Deed of Assignment',
              'Excision',
              'Gazette',
              'Registered Survey',
            ])
            .optional()
            .describe('The title document the buyer requires.'),
        }),
        execute: async ({
          property_type,
          location,
          bedrooms,
          title_preference,
        }) => {
          try {
            this.logger.log('tool call started', {
              context: 'save_property_preference',
              parameters: { property_type, location, contactId: contact.id },
            })
            const result = await this.contactService.updateQualification(
              contact,
              {
                property_type,
                preferred_location: location,
                bedrooms,
                title_preference,
              },
            )
            this.logger.log('tool call finished', {
              context: 'save_property_preference',
              result,
            })
            return result
          } catch (error) {
            this.logger.error('tool call failed', {
              context: 'save_property_preference',
              error: error.message,
            })
            return 'failed'
          }
        },
      }),

      save_timeline: tool({
        description:
          'Saves how soon the buyer intends to purchase and how they intend to pay.',
        inputSchema: z.object({
          timeline: z
            .enum([
              'immediate',
              '1-3_months',
              '3-6_months',
              '6_plus_months',
              'just_browsing',
            ])
            .describe('How soon the buyer wants to purchase.'),
          payment_plan: z
            .enum(['outright', 'installment', 'mortgage'])
            .optional()
            .describe('How the buyer intends to pay.'),
        }),
        execute: async ({ timeline, payment_plan }) => {
          try {
            this.logger.log('tool call started', {
              context: 'save_timeline',
              parameters: { timeline, payment_plan, contactId: contact.id },
            })
            const result = await this.contactService.updateQualification(
              contact,
              {
                purchase_timeline: timeline,
                payment_plan,
              },
            )
            this.logger.log('tool call finished', {
              context: 'save_timeline',
              result,
            })
            return result
          } catch (error) {
            this.logger.error('tool call failed', {
              context: 'save_timeline',
              error: error.message,
            })
            return 'failed'
          }
        },
      }),

      save_qualification_notes: tool({
        description:
          'Appends a short private note about this buyer for the human sales team. Use it for anything important that does not fit the other fields, such as objections raised or a specific estate they asked about.',
        inputSchema: z.object({
          notes: z
            .string()
            .describe('The note to append. Keep it to one or two sentences.'),
        }),
        execute: async ({ notes }) => {
          try {
            this.logger.log('tool call started', {
              context: 'save_qualification_notes',
              parameters: { contactId: contact.id },
            })
            const result = await this.contactService.appendQualificationNotes(
              contact,
              notes,
            )
            this.logger.log('tool call finished', {
              context: 'save_qualification_notes',
              result,
            })
            return result
          } catch (error) {
            this.logger.error('tool call failed', {
              context: 'save_qualification_notes',
              error: error.message,
            })
            return 'failed'
          }
        },
      }),

      set_lead_stage: tool({
        description:
          "Updates where this buyer sits in the sales pipeline. Use 'engaged' once they answer questions, 'qualified' once budget and location are known, 'booked' once an inspection is scheduled, and 'lost' if they say they are no longer interested.",
        inputSchema: z.object({
          stage: z
            .enum(['new', 'engaged', 'qualified', 'booked', 'lost'])
            .describe('The pipeline stage for this buyer.'),
          score: z
            .number()
            .optional()
            .describe('Optional lead score from 0 to 100.'),
        }),
        execute: async ({ stage, score }) => {
          try {
            this.logger.log('tool call started', {
              context: 'set_lead_stage',
              parameters: { stage, score, contactId: contact.id },
            })
            const result = await this.contactService.updateQualification(
              contact,
              {
                qual_stage: stage,
                ...(score === undefined
                  ? {}
                  : {
                      lead_score: Math.max(0, Math.min(100, Math.round(score))),
                    }),
              },
            )
            const state =
              stage === 'booked'
                ? 'INSPECTION_BOOKED'
                : stage === 'lost'
                  ? 'CONCLUDED_CLOSED'
                  : stage === 'qualified'
                    ? 'QUALIFIED'
                    : 'QUALIFYING'
            await this.chatLifecycle.transition(contact.id, state, {
              reason: `Lead stage updated to ${stage}`,
              actor: 'ai_tool',
            })
            this.logger.log('tool call finished', {
              context: 'set_lead_stage',
              result,
            })
            return result
          } catch (error) {
            this.logger.error('tool call failed', {
              context: 'set_lead_stage',
              error: error.message,
            })
            return 'failed'
          }
        },
      }),

      search_inventory: tool({
        description:
          'Searches verified available property inventory. Use this before quoting or recommending any property. It returns facts and property IDs, never media URLs.',
        inputSchema: z.object({
          query: z
            .string()
            .optional()
            .describe('Property name, type, area or keyword.'),
          location: z.string().optional().describe('Preferred area or state.'),
          property_type: z
            .string()
            .optional()
            .describe('Requested property type.'),
          bedrooms: z.number().int().positive().optional(),
          budget_max: z.number().positive().optional(),
        }),
        execute: async ({
          query,
          location,
          property_type,
          bedrooms,
          budget_max,
        }) => {
          const terms = [query, location, property_type].filter(
            Boolean,
          ) as string[]
          const matches = await this.prisma.properties.findMany({
            where: {
              company_id: company.id,
              status: 'available',
              ...(bedrooms ? { bedrooms } : {}),
              ...(budget_max
                ? { price: { lte: BigInt(Math.round(budget_max)) } }
                : {}),
              ...(terms.length
                ? {
                    AND: terms.map(term => ({
                      OR: [
                        {
                          title: {
                            contains: term,
                            mode: 'insensitive' as const,
                          },
                        },
                        {
                          location: {
                            contains: term,
                            mode: 'insensitive' as const,
                          },
                        },
                        {
                          state: {
                            contains: term,
                            mode: 'insensitive' as const,
                          },
                        },
                        {
                          property_type: {
                            contains: term,
                            mode: 'insensitive' as const,
                          },
                        },
                        {
                          features: {
                            contains: term,
                            mode: 'insensitive' as const,
                          },
                        },
                      ],
                    })),
                  }
                : {}),
            },
            orderBy: { updated_at: 'desc' },
            take: 5,
          })
          if (matches.length === 1) {
            await this.conversationStateService.recordPropertyMedia(
              contact.id,
              matches[0],
              [],
            )
          }
          return JSON.stringify({
            count: matches.length,
            matches: matches.map(property => ({
              id: property.id,
              title: property.title,
              propertyType: property.property_type,
              location: property.location,
              state: property.state,
              price: property.price?.toString() || null,
              priceMax: property.price_max?.toString() || null,
              currency: property.currency,
              bedrooms: property.bedrooms,
              sizeSqm: property.size_sqm,
              titleDocument: property.title_document,
              paymentPlan: property.payment_plan,
              features: property.features,
              hasMedia: Boolean(property.image_urls || property.video_url),
            })),
          })
        },
      }),

      send_property_media: tool({
        description:
          'Sends verified images for a property returned by search_inventory. The backend remembers what was sent and prioritizes unseen images. Use limit 1 normally or up to 3 when the customer explicitly asks for pictures, more pictures, or all available photos.',
        inputSchema: z.object({
          property_id: z.number().int().positive(),
          caption: z.string().max(240).optional(),
          limit: z.number().int().min(1).max(3).optional(),
        }),
        execute: async ({ property_id, caption, limit }) => {
          const gate = await this.chatLifecycle.gate(contact.id, 'MEDIA_SEND')
          if (!gate.allowed) return `Media send blocked: ${gate.reason}`
          const property = await this.prisma.properties.findFirst({
            where: {
              id: property_id,
              company_id: company.id,
              status: 'available',
            },
          })
          if (!property)
            return 'Property is unavailable or does not belong to this company.'
          const images = this.parseMediaUrls(property.image_urls).filter(url =>
            trySignCompanyMedia(url, company.id, this.configsService?.chatPilotApiKey))
          if (!images.length) return 'No verified property image is available.'
          const latest = await this.prisma.contacts.findUnique({
            where: { id: contact.id },
            select: { conversation_state: true },
          })
          const remembered = (latest?.conversation_state as any)?.memory
            ?.sentMedia as
            | Array<{ propertyId?: number; url?: string }>
            | undefined
          const sent = new Set(
            (remembered || [])
              .filter(item => item.propertyId === property.id)
              .map(item => item.url)
              .filter(Boolean),
          )
          const fresh = images.filter(url => !sent.has(url))
          const requested = Math.max(1, Math.min(3, limit || 1))
          const selected = (fresh.length ? fresh : images).slice(0, requested)
          for (const [index, url] of selected.entries()) {
            const previewUrl = trySignCompanyMedia(url, company.id, this.configsService?.chatPilotApiKey)
            if (!previewUrl) continue
            await this.contactService.sendMessage(
              contact,
              index === 0 && caption ? caption : property.title,
              previewUrl,
            )
          }
          await this.conversationStateService.recordPropertyMedia(
            contact.id,
            property,
            selected,
          )
          return `Sent ${selected.length} verified image${selected.length === 1 ? '' : 's'} for ${property.title}. The customer has received the media; respond briefly without exposing a URL.`
        },
      }),
    }

    // Filter out excluded tools
    const allTools = { ...tools }
    excludeTools.forEach(toolName => {
      if (toolName in allTools) {
        delete allTools[toolName]
      }
    })

    return allTools
  }

  private parseMediaUrls(value?: string | null): string[] {
    if (!value) return []
    try {
      const parsed = JSON.parse(value)
      if (Array.isArray(parsed))
        return parsed.filter(item => typeof item === 'string')
    } catch {
      // Older records use comma or newline separated URLs.
    }
    return value
      .split(/[\n,]/)
      .map(item => item.trim())
      .filter(item => /^https:\/\//i.test(item))
  }
}
