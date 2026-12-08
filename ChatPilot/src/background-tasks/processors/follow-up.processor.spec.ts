import { FollowUpProcessor } from './follow-up.processor'

describe('FollowUpProcessor send accounting', () => {
  it('does not count a follow-up as sent when lifecycle policy blocks it', async () => {
    const staleContact = {
      id: 23,
      follow_up_count: 0,
      follow_up_stage: 0,
      last_message_received: new Date(Date.now() - 48 * 60 * 60 * 1000),
      chat_state: 'QUALIFIED',
      is_bot_activated: true,
      is_replies_activated: true,
      crm_appointment_id: null,
      companies: { id: 7, is_bot_activated: true },
      messages: [{ author_type: 'bot' }],
    }
    const prisma = {
      contacts: {
        findMany: jest.fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([staleContact]),
      },
    }
    const chatLifecycle = {
      gate: jest.fn().mockResolvedValue({ allowed: false, reason: 'human_takeover', state: 'HUMAN_TAKEOVER' }),
      recordAutomation: jest.fn().mockResolvedValue(undefined),
    }
    const processor = new FollowUpProcessor(
      prisma as any,
      {} as any,
      {} as any,
      {} as any,
      chatLifecycle as any,
    )

    const result = await processor.process({ id: 'follow-up-test' } as any)

    expect(result).toEqual({ checked: 1, sent: 0 })
    expect(chatLifecycle.recordAutomation).toHaveBeenCalledWith(expect.objectContaining({
      status: 'blocked',
      details: expect.objectContaining({ reason: 'human_takeover' }),
    }))
  })
})
