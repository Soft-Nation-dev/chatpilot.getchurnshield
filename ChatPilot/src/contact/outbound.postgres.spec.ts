import { ContactService } from './contact.service'
import { PrismaService } from '../prisma/prisma.service'

const databaseSuite = process.env.AUTH_POSTGRES_CI === '1' ? describe : describe.skip
databaseSuite('outbound acknowledgement persistence', () => {
  let db: PrismaService
  const original = process.env.DATA_ENCRYPTION_KEY
  beforeAll(() => {
    db = new PrismaService()
    process.env.DATA_ENCRYPTION_KEY = 'receipt-fixture-key'
  })
  afterAll(async () => {
    if (original === undefined) delete process.env.DATA_ENCRYPTION_KEY
    else process.env.DATA_ENCRYPTION_KEY = original
    await db.$disconnect()
  })
  it('records one send and one history entry across independent worker retries', async () => {
    const [contact] = await db.$queryRaw<{id: number}[]>`INSERT INTO contacts DEFAULT VALUES RETURNING id`
    const target = { id: contact.id, phone: 123, companies: { id: 1, session_id: 'test-session' } }
    const gateway = { sendMessage: jest.fn().mockResolvedValue('provider-id') }
    const send = () => new ContactService(db, gateway as any).sendMessage(
      target as any, 'Test reply', undefined, undefined, undefined, 'reply:fixture:0',
    )
    await send()
    await send()
    expect(gateway.sendMessage).toHaveBeenCalledTimes(1)
    expect(await db.messages.count({ where: { contact_id: contact.id, wb_id: 'provider-id' } })).toBe(1)
    expect(await db.outbound_send_receipts.findFirst({ where: { contact_id: contact.id } }))
      .toMatchObject({ wb_id: 'provider-id', operation_key: 'reply:fixture:0' })
  })
})
