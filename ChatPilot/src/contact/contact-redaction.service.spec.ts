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
