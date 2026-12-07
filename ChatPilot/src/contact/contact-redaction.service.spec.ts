import { ContactRedactionService } from './contact-redaction.service'

describe('ContactRedactionService', () => {
  const service = new ContactRedactionService()

  it('keeps customer phone numbers visible to agents with permission', () => {
    const user = { userId: 1, role: 'agent', canViewContactPhone: true }
    expect(service.redactForUser({ phone: '2348012345678' }, user).phone).toBe(
      '2348012345678',
    )
  })

  it('redacts phone numbers for agents without permission', () => {
    const user = { userId: 1, role: 'agent', canViewContactPhone: false }
    expect(service.redactForUser({ phone: '2348012345678' }, user).phone).toBe(
      '234••••••5678',
    )
    expect(service.redactPhoneForUser('2348012345678', user)).toBe(
      '234••••••5678',
    )
  })

  it('redacts known numbers and legacy attachment URLs from nested chat previews', () => {
    const agent = { userId: 1, role: 'agent', canViewContactPhone: false }
    const url = 'https://api.example.com/uploads/chat-media/2348000000000/2348012345678/photo.jpg'
    const contact = {
      phone: '2348012345678',
      name: '08012345678',
      messages: [{ message: 'Contact +234 801 234 5678 [Media: ' + url + ']', sender_phone: '2348012345678', image_url: url }],
    }
    const result = service.redactForUser(contact, agent)
    expect(result.name).toBe('[private number]')
    expect(result.messages[0].message).not.toContain('234 801 234 5678')
    expect(result.messages[0].message).not.toContain('/uploads/chat-media/')
    expect(result.messages[0].sender_phone).toBe('234••••••5678')
    expect(result.messages[0].image_url).toBeNull()
    expect(service.redactForUser(contact, { ...agent, canViewContactPhone: true }).phone).toBe(contact.phone)
    expect(service.redactForUser(contact, { ...agent, canViewContactPhone: true }).messages[0].message).not.toContain('/uploads/chat-media/')
  })

  it('does not redact phone numbers for owners and managers', () => {
    expect(
      service.redactForUser({ phone: '2348012345678' }, {
        userId: 1,
        role: 'owner',
        canViewContactPhone: false,
      }).phone,
    ).toBe('2348012345678')
  })
})
