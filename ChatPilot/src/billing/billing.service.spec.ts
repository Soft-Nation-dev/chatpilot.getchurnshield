import { UnauthorizedException } from '@nestjs/common'
import { createHmac } from 'node:crypto'
import { BillingService } from './billing.service'

describe('BillingService checkout security', () => {
  const originalFetch = global.fetch
  const originalPaystack = process.env.PAYSTACK_SECRET_KEY

  afterEach(() => {
    global.fetch = originalFetch
    if (originalPaystack === undefined) delete process.env.PAYSTACK_SECRET_KEY
    else process.env.PAYSTACK_SECRET_KEY = originalPaystack
    jest.restoreAllMocks()
  })

  it('creates a Paystack checkout using the advertised six-month upfront amount in kobo', async () => {
    process.env.PAYSTACK_SECRET_KEY = 'test-secret'
    const prisma = {
      companies: { findUnique: jest.fn().mockResolvedValue({ id: 7, name: 'Acme Realty', email: null }) },
      $queryRaw: jest.fn(),
      $transaction: jest.fn(async callback => callback(prisma)),
      billing_invoices: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async ({ data }) => ({ id: 12, paid_ngn: 0, ...data })),
      },
      billing_transactions: {
        create: jest.fn().mockImplementation(async ({ data }) => ({ id: 44, ...data })),
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({}),
      },
    }
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: true,
        data: { authorization_url: 'https://checkout.paystack.test/abc', access_code: 'access-1' },
      }),
    }) as any
    const service = new BillingService(prisma as any)

    const result = await service.createCheckout({
      companyId: 7,
      plan: 'solo_realtor',
      cycle: 'six_months',
      paymentType: 'subscription_upfront',
      provider: 'paystack',
      email: 'owner@example.com',
    })

    expect(result.amountNgn).toBe(172_800)
    expect(result.remainingNgn).toBe(115_200)
    expect(result.checkoutUrl).toBe('https://checkout.paystack.test/abc')
    const request = (global.fetch as jest.Mock).mock.calls[0]
    const body = JSON.parse(request[1].body)
    expect(body.amount).toBe(17_280_000)
    expect(body.currency).toBe('NGN')
    expect(prisma.billing_transactions.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        company_id: 7,
        provider: 'paystack',
        amount_ngn: 172_800,
        payment_type: 'subscription_upfront',
        status: 'pending',
      }),
    })
  })

  it('verifies the provider amount and activates a monthly subscription exactly once', async () => {
    process.env.PAYSTACK_SECRET_KEY = 'test-secret'
    const transaction = {
      id: 44, company_id: 7, provider: 'paystack', reference: 'gcs_paid',
      payment_type: 'subscription_upfront', plan_code: 'solo_realtor',
      billing_cycle: 'monthly', amount_ngn: 60_000, status: 'pending',
    }
    const tx = {
      billing_transactions: {
        findUnique: jest.fn().mockResolvedValue(transaction),
        updateMany: jest.fn()
          .mockResolvedValueOnce({ count: 1 })
          .mockResolvedValueOnce({ count: 0 }),
      },
      companies: { update: jest.fn().mockResolvedValue({}) },
    }
    const prisma = {
      billing_transactions: { findUnique: jest.fn().mockResolvedValue(transaction) },
      $transaction: jest.fn(async callback => callback(tx)),
    }
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: true,
        data: {
          status: 'success', reference: 'gcs_paid', currency: 'NGN',
          amount: 6_000_000, id: 987,
        },
      }),
    }) as any
    const service = new BillingService(prisma as any)
    const event = { event: 'charge.success', data: { reference: 'gcs_paid' } }
    const rawBody = Buffer.from(JSON.stringify(event))
    const signature = createHmac('sha512', 'test-secret').update(rawBody).digest('hex')

    await expect(service.handlePaystackWebhook(signature, rawBody, event))
      .resolves.toMatchObject({ received: true, paid: true, reference: 'gcs_paid' })
    await expect(service.handlePaystackWebhook(signature, rawBody, event))
      .resolves.toMatchObject({ received: true, alreadyProcessed: true })
    expect(tx.companies.update).toHaveBeenCalledTimes(1)
    expect(tx.companies.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 7 },
      data: expect.objectContaining({
        subscription_plan: 'solo_realtor',
        subscription_cycle: 'monthly',
        subscription_status: 'active',
      }),
    }))
  })

  it.each([
    ['solo_realtor', 10000, 50000],
    ['agency_team', 20000, 100000],
    ['enterprise', 50000, 200000],
  ] as const)('settles %s setup installments on one monthly invoice exactly once', async (plan, deposit, balance) => {
    const invoice = { id: 17, company_id: 7, plan_code: plan, billing_cycle: 'monthly',
      paid_ngn: 0, total_ngn: deposit + balance, settled_at: null as Date | null }
    const payments = [deposit, balance].map((amount, i) => ({
      id: i + 1, invoice_id: 17, company_id: 7, reference: 'test-' + i,
      amount_ngn: amount, status: 'pending',
    }))
    const tx = {
      billing_transactions: {
        findUnique: jest.fn(async ({ where }) => payments[where.id - 1]),
        updateMany: jest.fn(async ({ where }) => {
          const item = payments[where.id - 1]
          if (item.status !== 'pending') return { count: 0 }
          item.status = 'paid'
          return { count: 1 }
        }),
      },
      billing_invoices: { update: jest.fn(async ({ data }) => {
        if (data.paid_ngn) invoice.paid_ngn += data.paid_ngn.increment
        if (data.settled_at) invoice.settled_at = data.settled_at
        return invoice
      }) },
      companies: { update: jest.fn() },
    }
    const service = new BillingService({ $transaction: async cb => cb(tx) } as any)
    await (service as any).markPaid(1, 'p1')
    expect(invoice.total_ngn - invoice.paid_ngn).toBe(balance)
    expect(tx.companies.update).not.toHaveBeenCalled()
    await (service as any).markPaid(2, 'p2')
    await (service as any).markPaid(2, 'p2')
    expect(invoice.total_ngn - invoice.paid_ngn).toBe(0)
    expect(invoice.settled_at).toBeInstanceOf(Date)
    expect(tx.companies.update).toHaveBeenCalledTimes(1)
  })

  it('rejects a verified Flutterwave amount even one kobo below the invoice', async () => {
    const previousHash = process.env.FLUTTERWAVE_SECRET_HASH
    const previousKey = process.env.FLUTTERWAVE_SECRET_KEY
    try {
      process.env.FLUTTERWAVE_SECRET_HASH = 'test-hash'
      process.env.FLUTTERWAVE_SECRET_KEY = 'test-key'
      const transaction = {
        provider: 'flutterwave', reference: 'gcs_test', status: 'pending', amount_ngn: 60000,
      }
      const prisma = {
        billing_transactions: { findUnique: jest.fn().mockResolvedValue(transaction) },
        $transaction: jest.fn(),
      }
      global.fetch = jest.fn().mockResolvedValue({
        ok: true, json: async () => ({
          data: { status: 'successful', tx_ref: 'gcs_test', currency: 'NGN', amount: '59999.99' },
        }),
      }) as any
      const service = new BillingService(prisma as any)
      await expect(service.handleFlutterwaveWebhook('test-hash', {
        event: 'charge.completed', data: { tx_ref: 'gcs_test', id: 123 },
      })).rejects.toThrow('Flutterwave transaction verification failed')
      expect(prisma.$transaction).not.toHaveBeenCalled()
    } finally {
      if (previousHash === undefined) delete process.env.FLUTTERWAVE_SECRET_HASH
      else process.env.FLUTTERWAVE_SECRET_HASH = previousHash
      if (previousKey === undefined) delete process.env.FLUTTERWAVE_SECRET_KEY
      else process.env.FLUTTERWAVE_SECRET_KEY = previousKey
    }
  })

  it('rejects invalid Paystack webhook signatures before reading payment records', async () => {
    process.env.PAYSTACK_SECRET_KEY = 'test-secret'
    const prisma = { billing_transactions: { findUnique: jest.fn() } }
    const service = new BillingService(prisma as any)
    await expect(
      service.handlePaystackWebhook('é'.repeat(128), Buffer.from('{"event":"charge.success"}'), {
        event: 'charge.success',
        data: { reference: 'gcs_test' },
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException)
    expect(prisma.billing_transactions.findUnique).not.toHaveBeenCalled()
  })
})
