import { Injectable } from '@nestjs/common'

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
  let result = value.replace(/https?:\/\/[^\s\])"'<>]*\/uploads\/chat-media\/[^\s\])"'<>]*/gi, '[private attachment]')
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
    if (!contact || !this.shouldRedact(user)) return contact
    const redacted: Record<string, any> = { ...contact }
    redacted.phone = this.redactPhoneForUser(contact.phone, user)
    redacted.lid = this.redactPhoneForUser(contact.lid, user)
    if ('whatsapp_profile_name' in contact) redacted.whatsapp_profile_name = null
    const phones = [contact.phone, contact.lid]
    for (const key of ['name', 'qualification_notes', 'notes', 'raw_text', 'photo_url']) {
      if (typeof contact[key] === 'string') redacted[key] = redactText(contact[key], phones)
    }
    if (Array.isArray(contact.messages)) {
      redacted.messages = this.redactMessagesForUser(contact.messages, user, phones)
    }
    return redacted as T
  }

  redactTextForUser(value: string | null, user: RequestUser | undefined, phones: PhoneValue[]): string | null {
    return typeof value === 'string' && this.shouldRedact(user) ? redactText(value, phones) : value
  }

  redactMessagesForUser<T extends Record<string, any>>(messages: T[], user: RequestUser | undefined, phones: PhoneValue[] = []): T[] {
    if (!this.shouldRedact(user)) return messages
    return messages.map(message => ({
      ...message,
      message: typeof message.message === 'string' ? redactText(message.message, [...phones, message.sender_phone]) : message.message,
      sender_phone: this.redactPhoneForUser(message.sender_phone, user),
      // Legacy chat-media paths include the customer phone number. Do not
      // expose them to restricted users until an opaque authenticated URL exists.
      image_url: typeof message.image_url === 'string' && message.image_url.includes('/uploads/chat-media/')
        ? null : message.image_url,
    }))
  }

  redactManyForUser<T extends Record<string, any>>(
    contacts: T[],
    user: RequestUser | undefined,
  ): T[] {
    if (!this.shouldRedact(user)) return contacts
    return contacts.map(c => this.redactForUser(c, user))
  }
}
