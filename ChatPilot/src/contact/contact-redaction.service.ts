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
    redacted.whatsapp_profile_name = null
    return redacted as T
  }

  redactMessagesForUser<T extends Record<string, any>>(messages: T[], user: RequestUser | undefined): T[] {
    if (!this.shouldRedact(user)) return messages
    return messages.map(message => ({
      ...message,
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
