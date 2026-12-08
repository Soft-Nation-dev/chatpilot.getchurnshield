import { createHmac } from 'node:crypto'
import { PrismaService } from '../prisma/prisma.service'
import { BillingService } from './billing.service'
import { BILLING_PLANS, PlanCode } from './plans'

const databaseSuite = process.env.BILLING_POSTGRES_CI === '1' ? describe : describe.skip

databaseSuite('monthly invoice settlement on disposable PostgreSQL', () => {
  let db: PrismaService
  let billing: BillingService
  const fetchOriginal = global.fetch
  const secretOriginal = process.env.PAYSTACK_SECRET_KEY

  beforeAll(() => {
    db = new PrismaService()
    billing = new BillingService(db)
    process.env.PAYSTACK_SECRET_KEY = 'invoice-test-key'
  })

  afterAll(async () => {
    global.fetch = fetchOriginal
    if (secretOriginal === undefined) delete process.env.PAYSTACK_SECRET_KEY
    else process.env.PAYSTACK_SECRET_KEY = secretOriginal
    await db.$disconnect()
  })

  it.each(Object.keys(BILLING_PLANS) as PlanCode[])('credits both payments once for %s', async code => {
    const plan = BILLING_PLANS[code]
    const [workspace] = await db.$queryRaw<{ id: number }[]>`
      INSERT INTO companies(name) VALUES (${plan.name}) RETURNING id
    `
    const base = {
      companyId: workspace.id, plan: code, cycle: 'monthly', provider: 'paystack', email: 'owner@example.test',
    } as const
    let verification: any
    global.fetch = jest.fn(async (url: string) => ({
      ok: true, json: async () => String(url).includes('/verify/') ? verification : {
        status: true, data: { authorization_url: 'https://example.test/checkout' },
      },
    })) as any
    const settle = async (payment: { reference: string; amountNgn: number }) => {
      const event = { event: 'charge.success', data: { reference: payment.reference } }
      const raw = Buffer.from(JSON.stringify(event))
      const signature = createHmac('sha512', 'invoice-test-key').update(raw).digest('hex')
      verification = { data: {
        id: payment.reference, reference: payment.reference, status: 'success', currency: 'NGN', amount: payment.amountNgn * 100,
      } }
      await Promise.all([1, 2].map(() => billing.handlePaystackWebhook(signature, raw, event)))
    }
    const deposit = await billing.createCheckout({ ...base, paymentType: 'setup_deposit' })
    expect(deposit.amountNgn).toBe(plan.setupDepositNgn)
    await expect(billing.createCheckout({ ...base, paymentType: 'subscription_upfront' })).rejects.toThrow('pending')
    await settle(deposit)
    const balance = await billing.createCheckout({ ...base, paymentType: 'setup_balance' })
    expect(balance.invoiceId).toBe(deposit.invoiceId)
    expect(balance.amountNgn).toBe(plan.setupBalanceNgn)
    await settle(balance)
    const state = await billing.current(workspace.id)
    expect(state.invoice).toMatchObject({ total_ngn: plan.monthlyPriceNgn, paid_ngn: plan.monthlyPriceNgn, settled_at: expect.any(Date) })
    expect(state.subscription.subscription_status).toBe('active')
    await expect(billing.createCheckout({ ...base, paymentType: 'subscription_upfront' })).rejects.toThrow('fully paid')
  })
})
