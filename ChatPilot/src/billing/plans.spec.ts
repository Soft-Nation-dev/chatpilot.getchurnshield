import { getPaymentQuote, BILLING_PLANS, invoiceStageAmount } from './plans'

describe('real-estate subscription catalogue', () => {
  it('matches the published monthly, six-month and annual prices', () => {
    expect(BILLING_PLANS.solo_realtor.monthlyPriceNgn).toBe(60_000)
    expect(BILLING_PLANS.solo_realtor.sixMonthTotalNgn).toBe(288_000)
    expect(BILLING_PLANS.solo_realtor.annualTotalNgn).toBe(504_000)
    expect(BILLING_PLANS.agency_team.monthlyPriceNgn).toBe(120_000)
    expect(BILLING_PLANS.agency_team.sixMonthTotalNgn).toBe(576_000)
    expect(BILLING_PLANS.agency_team.annualTotalNgn).toBe(1_008_000)
    expect(BILLING_PLANS.enterprise.monthlyPriceNgn).toBe(250_000)
    expect(BILLING_PLANS.enterprise.sixMonthTotalNgn).toBe(1_200_000)
    expect(BILLING_PLANS.enterprise.annualTotalNgn).toBe(2_100_000)
  })

  it('calculates the advertised upfront percentages and remaining balances', () => {
    expect(getPaymentQuote('solo_realtor', 'six_months', 'subscription_upfront')).toMatchObject({
      amountNgn: 172_800, totalNgn: 288_000, remainingNgn: 115_200,
    })
    expect(getPaymentQuote('agency_team', 'annual', 'subscription_upfront')).toMatchObject({
      amountNgn: 705_600, totalNgn: 1_008_000, remainingNgn: 302_400,
    })
    expect(getPaymentQuote('enterprise', 'six_months', 'subscription_balance')).toMatchObject({
      amountNgn: 480_000, totalNgn: 1_200_000,
    })
  })

  it.each(Object.values(BILLING_PLANS))('credits both installments to the $name monthly invoice', plan => {
    const invoice = { total_ngn: plan.monthlyPriceNgn, upfront_ngn: plan.monthlyPriceNgn, paid_ngn: 0 }
    expect(invoiceStageAmount('setup_balance', invoice, plan, true)).toBe(0)
    invoice.paid_ngn += invoiceStageAmount('setup_deposit', invoice, plan, true)
    expect(invoiceStageAmount('subscription_upfront', invoice, plan, true)).toBe(plan.setupBalanceNgn)
    invoice.paid_ngn += invoiceStageAmount('setup_balance', invoice, plan, true)
    expect(invoice.paid_ngn).toBe(invoice.total_ngn)
    expect(invoiceStageAmount('subscription_upfront', invoice, plan, true)).toBe(0)
  })

  it('matches the setup deposits and deferred setup balances on the flyer', () => {
    expect(getPaymentQuote('solo_realtor', 'monthly', 'setup_deposit').amountNgn).toBe(10_000)
    expect(getPaymentQuote('solo_realtor', 'monthly', 'setup_balance').amountNgn).toBe(50_000)
    expect(getPaymentQuote('agency_team', 'monthly', 'setup_deposit').amountNgn).toBe(20_000)
    expect(getPaymentQuote('agency_team', 'monthly', 'setup_balance').amountNgn).toBe(100_000)
    expect(getPaymentQuote('enterprise', 'monthly', 'setup_deposit').amountNgn).toBe(50_000)
    expect(getPaymentQuote('enterprise', 'monthly', 'setup_balance').amountNgn).toBe(200_000)
  })
})
