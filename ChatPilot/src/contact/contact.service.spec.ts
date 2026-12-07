import { ContactService } from './contact.service'

describe('ContactService outbound delivery acknowledgement', () => {
  const contact = {
    id: 5,
    phone: BigInt('2348012345678'),
    lid: null,
    companies: { id: 7, session_id: 'session-7' },
  }

  it('advances delivery receipts without allowing a status downgrade', async () => {
    const prisma = { messages: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) } }
    const service = new ContactService(prisma as any, {} as any)

    await service.markOutgoingMessageStatus('session-7', 'wamid-123', 'delivered')
    expect(prisma.messages.updateMany).toHaveBeenNthCalledWith(1, {
      where: {
        wb_id: 'wamid-123',
        contacts: { companies: { session_id: 'session-7' } },
        author_type: { in: ['bot', 'user_whatsapp'] },
        OR: [{ delivery_status: null }, { delivery_status: 'sent' }],
      },
      data: {
        delivery_status: 'delivered',
        delivery_updated_at: expect.any(Date),
      },
    })

    await service.markOutgoingMessageStatus('session-7', 'wamid-123', 'read')
    expect(prisma.messages.updateMany).toHaveBeenNthCalledWith(2, {
      where: {
        wb_id: 'wamid-123',
        contacts: { companies: { session_id: 'session-7' } },
        author_type: { in: ['bot', 'user_whatsapp'] },
        OR: [
          { delivery_status: null },
          { delivery_status: 'sent' },
          { delivery_status: 'delivered' },
        ],
      },
      data: {
        delivery_status: 'read',
        delivery_updated_at: expect.any(Date),
        is_read: true,
      },
    })
  })

  it.each([['acknowledged', 'wamid-123'], ['uncertain', null]])(
    'suppresses a second gateway call for an %s operation', async (_label, wbId) => {
      const receipts = {
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ wb_id: wbId }),
      }
      const gateway = { sendMessage: jest.fn() }
      const service = new ContactService({ outbound_send_receipts: receipts } as any, gateway as any)
      const send = service.sendMessage(contact as any, 'Hello', undefined, undefined, undefined, 'reply:18:0')
      if (wbId) await expect(send).resolves.toBeUndefined()
      else await expect(send).rejects.toThrow('requires acknowledgement reconciliation')
      expect(gateway.sendMessage).not.toHaveBeenCalled()
      expect(receipts.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { contact_id_operation_key: { contact_id: 5, operation_key: 'reply:18:0' } },
        select: { wb_id: true },
      })
    },
  )

  it('does not persist a message when the WhatsApp gateway returns no message ID', async () => {
    const prisma = { messages: { create: jest.fn() } }
    const whatsBailey = { sendMessage: jest.fn().mockResolvedValue(null) }
    const service = new ContactService(prisma as any, whatsBailey as any)

    await expect(service.sendMessage(contact as any, 'Hello'))
      .rejects.toThrow('WhatsApp did not confirm message acceptance')
    expect(prisma.messages.create).not.toHaveBeenCalled()
  })

  it('persists an outbound message only after the gateway returns its message ID', async () => {
    const prisma = { messages: { create: jest.fn().mockResolvedValue({ id: 9 }) } }
    const whatsBailey = { sendMessage: jest.fn().mockResolvedValue('wamid-123') }
    const service = new ContactService(prisma as any, whatsBailey as any)

    await service.sendMessage(contact as any, 'Hello')

    expect(prisma.messages.create).toHaveBeenCalledWith({
      select: { id: true },
      data: expect.objectContaining({
        contact_id: 5,
        author_type: 'bot',
        wb_id: 'wamid-123',
        delivery_status: 'sent',
        delivery_updated_at: expect.any(Date),
      }),
    })
  })
})
