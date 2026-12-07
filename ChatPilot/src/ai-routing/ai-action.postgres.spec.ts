import { PrismaService } from '../prisma/prisma.service'
import { AiRoutingService } from './ai-routing.service'

const databaseSuite = process.env.AUTH_POSTGRES_CI === '1' ? describe : describe.skip
databaseSuite('durable AI tool receipts', () => {
  let db: PrismaService
  let messageId: number
  const original = process.env.DATA_ENCRYPTION_KEY
  beforeAll(async () => {
    db = new PrismaService()
    process.env.DATA_ENCRYPTION_KEY = 'disposable-action-result-key'
    const [message] = await db.$queryRaw<{ id: number }[]>`INSERT INTO messages DEFAULT VALUES RETURNING id`
    messageId = message.id
  })
  afterAll(async () => {
    if (original === undefined) delete process.env.DATA_ENCRYPTION_KEY
    else process.env.DATA_ENCRYPTION_KEY = original
    await db.$disconnect()
  })

  function worker(execute: jest.Mock) {
    const service = new AiRoutingService(db, {} as any)
    return (service as any).trackToolExecutions({ book_appointment: { execute } }, [], new Map(), messageId).book_appointment
  }
  it('reuses a completed result across workers without storing the plain result', async () => {
    const execute = jest.fn().mockResolvedValue('Appointment confirmed')
    const args = { date: 'fixture-date' }
    await expect(worker(execute).execute(args, {})).resolves.toBe('Appointment confirmed')
    await expect(worker(execute).execute(args, {})).resolves.toBe('Appointment confirmed')
    expect(execute).toHaveBeenCalledTimes(1)
    const receipts = await db.ai_action_receipts.findMany({ where: { message_id: messageId } })
    expect(receipts.some(row => row.result_ciphertext?.startsWith('enc:v2:'))).toBe(true)
  })
  it('holds an uncertain outcome for review across retries', async () => {
    const execute = jest.fn().mockRejectedValue(new Error('Outcome unknown'))
    const args = { date: 'other-fixture-date' }
    await expect(worker(execute).execute(args, {})).rejects.toThrow('Outcome unknown')
    await expect(worker(execute).execute(args, {})).rejects.toThrow('requires confirmation')
    expect(execute).toHaveBeenCalledTimes(1)
  })
})
