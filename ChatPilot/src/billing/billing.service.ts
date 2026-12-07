import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { PrismaService } from 'src/prisma/prisma.service'
import {
  BILLING_PLANS,
  BillingCycle,
  PaymentProvider,
  PaymentType,
  PlanCode,
  getPaymentQuote,
} from './plans'

@Injectable()
export class BillingService {
  constructor(private readonly prisma: PrismaService) {}

  listPlans() {
    return Object.values(BILLING_PLANS).map(plan => ({
      ...plan,
      cycles: {
        monthly: { totalNgn: plan.monthlyPriceNgn, upfrontNgn: plan.monthlyPriceNgn, remainingNgn: 0 },
        six_months: {
          totalNgn: plan.sixMonthTotalNgn,
          upfrontNgn: Math.round(plan.sixMonthTotalNgn * 0.6),
          remainingNgn: plan.sixMonthTotalNgn - Math.round(plan.sixMonthTotalNgn * 0.6),
          savingsPercent: 20,
        },
        annual: {
          totalNgn: plan.annualTotalNgn,
          upfrontNgn: Math.round(plan.annualTotalNgn * 0.7),
          remainingNgn: plan.annualTotalNgn - Math.round(plan.annualTotalNgn * 0.7),
          savingsPercent: 30,
        },
      },
      setup: {
        depositNgn: plan.setupDepositNgn,
        balanceNgn: plan.setupBalanceNgn,
        totalNgn: plan.setupDepositNgn + plan.setupBalanceNgn,
        balanceDueAfterLiveSetupHours: 24,
      },
    }))
  }

  async current(companyId: number) {
    const [company, transactions] = await Promise.all([
      this.prisma.companies.findUnique({
        where: { id: companyId },
        select: {
          id: true,
          subscription_plan: true,
          subscription_cycle: true,
          subscription_status: true,
          subscription_started_at: true,
          subscription_expires_at: true,
        },
      }),
      this.prisma.billing_transactions.findMany({
        where: { company_id: companyId },
        orderBy: { created_at: 'desc' },
        take: 20,
        select: {
          id: true,
          provider: true,
          reference: true,
          payment_type: true,
          plan_code: true,
          billing_cycle: true,
          amount_ngn: true,
          currency: true,
          status: true,
          checkout_url: true,
          paid_at: true,
          created_at: true,
        },
      }),
    ])
    if (!company) throw new NotFoundException('Company not found')
    return { subscription: company, transactions }
  }

  async createCheckout(input: {
    companyId: number
    plan: PlanCode
    cycle: BillingCycle
    paymentType: PaymentType
    provider: PaymentProvider
    email: string
    name?: string
  }) {
    if (!BILLING_PLANS[input.plan]) throw new BadRequestException('Unknown plan')
    if (!['monthly', 'six_months', 'annual'].includes(input.cycle)) {
      throw new BadRequestException('Unsupported billing cycle')
    }
    if (!['paystack', 'flutterwave'].includes(input.provider)) {
      throw new BadRequestException('Unsupported payment provider')
    }
    if (!['subscription_upfront', 'subscription_balance', 'setup_deposit', 'setup_balance'].includes(input.paymentType)) {
      throw new BadRequestException('Unsupported payment type')
    }
    if (!/^\S+@\S+\.\S+$/.test(input.email)) {
      throw new BadRequestException('A valid billing email is required')
    }
    const company = await this.prisma.companies.findUnique({
      where: { id: input.companyId },
      select: { id: true, name: true, email: true },
    })
    if (!company) throw new NotFoundException('Company not found')

    if (input.paymentType === 'subscription_balance') {
      if (input.cycle === 'monthly') throw new BadRequestException('Monthly subscriptions have no deferred balance')
      const upfront = await this.prisma.billing_transactions.findFirst({
        where: {
          company_id: input.companyId,
          plan_code: input.plan,
          billing_cycle: input.cycle,
          payment_type: 'subscription_upfront',
          status: 'paid',
        },
        select: { id: true },
      })
      if (!upfront) throw new BadRequestException('Pay the subscription upfront amount first')
    }
    if (input.paymentType === 'setup_balance') {
      const deposit = await this.prisma.billing_transactions.findFirst({
        where: {
          company_id: input.companyId,
          plan_code: input.plan,
          payment_type: 'setup_deposit',
          billing_cycle: input.cycle,
          status: 'paid',
        },
        select: { id: true },
      })
      if (!deposit) throw new BadRequestException('Pay the setup deposit before the setup balance')
    }

    const quote = getPaymentQuote(input.plan, input.cycle, input.paymentType)
    const reference = `gcs_${randomUUID().replace(/-/g, '')}`
    const transaction = await this.prisma.billing_transactions.create({
      data: {
        company_id: input.companyId,
        provider: input.provider,
        reference,
        payment_type: input.paymentType,
        plan_code: input.plan,
        billing_cycle: input.cycle,
        amount_ngn: quote.amountNgn,
        currency: 'NGN',
        status: 'pending',
        metadata: {
          totalNgn: quote.totalNgn,
          remainingNgn: quote.remainingNgn,
          durationMonths: quote.durationMonths,
        },
      },
    })

    try {
      const checkout = input.provider === 'paystack'
        ? await this.initializePaystack(transaction.id, reference, quote.amountNgn, input.email, company.name)
        : await this.initializeFlutterwave(transaction.id, reference, quote.amountNgn, input.email, input.name || company.name)
      await this.prisma.billing_transactions.update({
        where: { id: transaction.id },
        data: { checkout_url: checkout.url },
      })
      return {
        reference,
        provider: input.provider,
        amountNgn: quote.amountNgn,
        currency: 'NGN',
        checkoutUrl: checkout.url,
        paymentType: input.paymentType,
        totalNgn: quote.totalNgn,
        remainingNgn: quote.remainingNgn,
      }
    } catch (error) {
      await this.prisma.billing_transactions.update({
        where: { id: transaction.id },
        data: { status: 'failed', metadata: { ...(transaction.metadata as object || {}), initializationFailed: true } },
      })
      if (error instanceof BadRequestException) throw error
      throw new ServiceUnavailableException('Payment checkout could not be initialized')
    }
  }

  async handlePaystackWebhook(signature: string, rawBody: Buffer | undefined, event: any) {
    const secret = process.env.PAYSTACK_SECRET_KEY
    if (!secret) throw new ServiceUnavailableException('Paystack is not configured')
    if (!rawBody || !this.validHmac(signature, createHmac('sha512', secret).update(rawBody).digest('hex'))) {
      throw new UnauthorizedException('Invalid Paystack signature')
    }
    if (event?.event !== 'charge.success' || !event?.data?.reference) {
      return { received: true, ignored: true }
    }
    const transaction = await this.findPendingTransaction(String(event.data.reference), 'paystack')
    const verified = await this.requestJson(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(transaction.reference)}`,
      { headers: { Authorization: `Bearer ${secret}` } },
    )
    const data = verified?.data
    if (
      data?.status !== 'success' ||
      data?.reference !== transaction.reference ||
      data?.currency !== 'NGN' ||
      Number(data?.amount) !== transaction.amount_ngn * 100
    ) {
      throw new UnauthorizedException('Paystack transaction verification failed')
    }
    return this.markPaid(transaction.id, data.id ? String(data.id) : null)
  }

  async handleFlutterwaveWebhook(signature: string, event: any) {
    const secretHash = process.env.FLUTTERWAVE_SECRET_HASH
    const secretKey = process.env.FLUTTERWAVE_SECRET_KEY
    if (!secretHash || !secretKey) throw new ServiceUnavailableException('Flutterwave is not configured')
    if (!this.validHmac(signature, secretHash)) {
      throw new UnauthorizedException('Invalid Flutterwave signature')
    }
    const reference = event?.data?.tx_ref
    const transactionId = event?.data?.id
    if (!reference || !transactionId || event?.event !== 'charge.completed') {
      return { received: true, ignored: true }
    }
    const transaction = await this.findPendingTransaction(String(reference), 'flutterwave')
    const verified = await this.requestJson(
      `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(String(transactionId))}/verify`,
      { headers: { Authorization: `Bearer ${secretKey}` } },
    )
    const data = verified?.data
    if (
      data?.status !== 'successful' ||
      data?.tx_ref !== transaction.reference ||
      data?.currency !== 'NGN' ||
      Math.round(Number(data?.amount)) !== transaction.amount_ngn
    ) {
      throw new UnauthorizedException('Flutterwave transaction verification failed')
    }
    return this.markPaid(transaction.id, String(transactionId))
  }

  private async findPendingTransaction(reference: string, provider: PaymentProvider) {
    const transaction = await this.prisma.billing_transactions.findUnique({ where: { reference } })
    if (!transaction || transaction.provider !== provider) {
      throw new NotFoundException('Payment reference not found')
    }
    if (transaction.status === 'paid') return transaction
    if (transaction.status !== 'pending') throw new BadRequestException('Payment is not pending')
    return transaction
  }

  private async markPaid(transactionId: number, providerTransactionId: string | null) {
    return this.prisma.$transaction(async tx => {
      const transaction = await tx.billing_transactions.findUnique({ where: { id: transactionId } })
      if (!transaction) throw new NotFoundException('Payment transaction not found')
      if (transaction.status === 'paid') return { received: true, alreadyProcessed: true }
      if (transaction.status !== 'pending') throw new BadRequestException('Payment is not pending')

      if (transaction.payment_type === 'subscription_balance') {
        const upfront = await tx.billing_transactions.findFirst({
          where: {
            company_id: transaction.company_id,
            plan_code: transaction.plan_code,
            billing_cycle: transaction.billing_cycle,
            payment_type: 'subscription_upfront',
            status: 'paid',
          },
          select: { id: true },
        })
        if (!upfront) throw new BadRequestException('Subscription upfront payment is not settled')
      }
      if (transaction.payment_type === 'setup_balance') {
        const deposit = await tx.billing_transactions.findFirst({
          where: {
            company_id: transaction.company_id,
            plan_code: transaction.plan_code,
            payment_type: 'setup_deposit',
            billing_cycle: transaction.billing_cycle,
            status: 'paid',
          },
          select: { id: true },
        })
        if (!deposit) throw new BadRequestException('Setup deposit is not settled')
      }

      const now = new Date()
      const updated = await tx.billing_transactions.updateMany({
        where: { id: transaction.id, status: 'pending' },
        data: {
          status: 'paid',
          provider_transaction_id: providerTransactionId,
          paid_at: now,
        },
      })
      if (updated.count !== 1) return { received: true, alreadyProcessed: true }

      if (transaction.payment_type === 'subscription_upfront') {
        await tx.companies.update({
          where: { id: transaction.company_id },
          data: {
            subscription_plan: transaction.plan_code,
            subscription_cycle: transaction.billing_cycle,
            subscription_status: transaction.billing_cycle === 'monthly' ? 'active' : 'pending',
            subscription_started_at: transaction.billing_cycle === 'monthly' ? now : null,
            subscription_expires_at: transaction.billing_cycle === 'monthly' ? this.addMonths(now, 1) : null,
          },
        })
      } else if (transaction.payment_type === 'subscription_balance') {
        await tx.companies.update({
          where: { id: transaction.company_id },
          data: {
            subscription_plan: transaction.plan_code,
            subscription_cycle: transaction.billing_cycle,
            subscription_status: 'active',
            subscription_started_at: now,
            subscription_expires_at: this.addMonths(now, transaction.billing_cycle === 'six_months' ? 6 : 12),
          },
        })
      }
      return { received: true, paid: true, reference: transaction.reference }
    })
  }

  private addMonths(date: Date, months: number) {
    const next = new Date(date)
    const day = next.getDate()
    next.setDate(1)
    next.setMonth(next.getMonth() + months)
    const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()
    next.setDate(Math.min(day, lastDay))
    return next
  }

  private validHmac(actual: string | undefined, expected: string) {
    if (!actual || actual.length !== expected.length) return false
    return timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
  }

  private async requestJson(url: string, init: RequestInit) {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) })
    const body = await response.json().catch(() => null)
    if (!response.ok || !body) throw new ServiceUnavailableException('Payment provider verification is unavailable')
    return body
  }

  private async initializePaystack(
    transactionId: number,
    reference: string,
    amountNgn: number,
    email: string,
    companyName: string,
  ): Promise<{ url: string }> {
    const secret = process.env.PAYSTACK_SECRET_KEY
    if (!secret) throw new ServiceUnavailableException('Paystack is not configured')
    const response = await this.requestJson('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        amount: amountNgn * 100,
        currency: 'NGN',
        reference,
        callback_url: process.env.BILLING_CALLBACK_URL || undefined,
        metadata: { billingTransactionId: transactionId, companyName },
      }),
    })
    if (!response?.status || !response?.data?.authorization_url) {
      throw new ServiceUnavailableException('Paystack checkout initialization failed')
    }
    return { url: response.data.authorization_url }
  }

  private async initializeFlutterwave(
    transactionId: number,
    reference: string,
    amountNgn: number,
    email: string,
    name: string,
  ): Promise<{ url: string; providerId?: string }> {
    const secret = process.env.FLUTTERWAVE_SECRET_KEY
    if (!secret) throw new ServiceUnavailableException('Flutterwave is not configured')
    const response = await this.requestJson('https://api.flutterwave.com/v3/payments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tx_ref: reference,
        amount: amountNgn,
        currency: 'NGN',
        redirect_url: process.env.BILLING_CALLBACK_URL || undefined,
        customer: { email, name },
        meta: { billingTransactionId: transactionId },
      }),
    })
    if (response?.status !== 'success' || !response?.data?.link) {
      throw new ServiceUnavailableException('Flutterwave checkout initialization failed')
    }
    return { url: response.data.link }
  }
}
