import { Injectable } from '@nestjs/common'
import { createChatMediaUrl, stripLegacyChatMediaUrls } from 'src/common/chat-media-access'

export type RequestUser = {
  userId: number
  companyId?: number
  role?: string
  canViewContactPhone?: boolean
}

function mask(
  value: string | bigint | number | null | undefined,
): string | null {
  if (value == null) return null
  const digits = value.toString()
  if (digits.length <= 6) return '•'.repeat(digits.length)
  return `${digits.slice(0, 3)}${'•'.repeat(Math.max(0, digits.length - 7))}${digits.slice(-4)}`
}

type PhoneValue = string | bigint | number | null | undefined

function redactText(value: string, phones: PhoneValue[]): string {
  let result = stripLegacyChatMediaUrls(value)
  const numbers = new Set<string>()
  for (const phone of phones) {
    if (phone == null) continue
    const digits = String(phone).replace(/\D/g, '')
    if (digits.length < 7 || digits.length > 20) continue
    numbers.add(digits)
    if (digits.startsWith('234') && digits.length === 13) numbers.add('0' + digits.slice(3))
    if (digits.startsWith('0') && digits.length === 11) numbers.add('234' + digits.slice(1))
  }
  for (const digits of numbers) {
    const pattern = new RegExp('(?<!\\d)\\+?' + digits.split('').join('[\\s().-]*') + '(?!\\d)', 'g')
    result = result.replace(pattern, '[private number]')
  }
  return result
}

@Injectable()
export class ContactRedactionService {
  shouldRedact(user: RequestUser | undefined): boolean {
    if (!user) return false
    return user.role === 'agent' && !user.canViewContactPhone
  }

  redactPhoneForUser<T extends string | bigint | number | null | undefined>(
    phone: T,
    user: RequestUser | undefined,
  ): T | string | null {
    if (!this.shouldRedact(user)) return phone
    return mask(phone)
  }

  redactForUser<T extends Record<string, any>>(
    contact: T,
    user: RequestUser | undefined,
  ): T {
    if (!contact) return contact
    const redacted: Record<string, any> = { ...contact }
    if (Array.isArray(contact.messages)) {
      redacted.messages = this.redactMessagesForUser(contact.messages, user, [contact.phone, contact.lid])
    }
    if (!this.shouldRedact(user)) return redacted as T
    redacted.phone = this.redactPhoneForUser(contact.phone, user)
    redacted.lid = this.redactPhoneForUser(contact.lid, user)
    if ('whatsapp_profile_name' in contact) redacted.whatsapp_profile_name = null
    const phones = [contact.phone, contact.lid]
    for (const key of ['name', 'qualification_notes', 'notes', 'raw_text', 'photo_url']) {
      if (typeof contact[key] === 'string') redacted[key] = redactText(contact[key], phones)
    }
    // Internal AI memory and scheduling payloads are not dashboard fields.
    delete redacted.conversation_state
    delete redacted.schedule_event
    return redacted as T
  }

  redactTextForUser(value: string | null, user: RequestUser | undefined, phones: PhoneValue[]): string | null {
    return typeof value === 'string' && this.shouldRedact(user) ? redactText(value, phones) : value
  }

  redactMessagesForUser<T extends Record<string, any>>(messages: T[], user: RequestUser | undefined, phones: PhoneValue[] = []): T[] {
    const restricted = this.shouldRedact(user)
    return messages.map(message => {
      const legacyMedia = typeof message.image_url === 'string' && message.image_url.includes('/uploads/chat-media/')
      const text = typeof message.message === 'string' ? stripLegacyChatMediaUrls(message.message) : message.message
      return {
        ...message,
        message: restricted && typeof text === 'string' ? redactText(text, [...phones, message.sender_phone]) : text,
        sender_phone: restricted ? this.redactPhoneForUser(message.sender_phone, user) : message.sender_phone,
        image_url: legacyMedia ? createChatMediaUrl(message.id, message.image_url) : message.image_url,
      }
    })
  }

  redactManyForUser<T extends Record<string, any>>(
    contacts: T[],
    user: RequestUser | undefined,
  ): T[] {
    return contacts.map(c => this.redactForUser(c, user))
  }
}
