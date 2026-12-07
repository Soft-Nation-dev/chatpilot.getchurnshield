export type PlanCode = 'solo_realtor' | 'agency_team' | 'enterprise'
export type BillingCycle = 'monthly' | 'six_months' | 'annual'
export type PaymentType =
  | 'subscription_upfront'
  | 'subscription_balance'
  | 'setup_deposit'
  | 'setup_balance'
export type PaymentProvider = 'paystack' | 'flutterwave'

export const BILLING_PLANS = {
  solo_realtor: {
    code: 'solo_realtor',
    name: 'Solo Realtor',
    monthlyPriceNgn: 60_000,
    sixMonthTotalNgn: 288_000,
    annualTotalNgn: 504_000,
    setupDepositNgn: 10_000,
    setupBalanceNgn: 50_000,
    entitlements: {
      whatsappAccounts: 1,
      instagramAccounts: 1,
      monthlyQualifiedLeadBonus: 10,
      unlimitedQualifiedLeads: false,
      aiBuyerReplies: true,
      photoPdfToContent: true,
      inquiryQualification: true,
      socialAutoPosting: false,
      buyerAutoFollowUp: false,
      dedicatedAccountManager: false,
      customCrmIntegration: false,
      dedicatedServer: false,
      customWorkflows: false,
    },
  },
  agency_team: {
    code: 'agency_team',
    name: 'Agency / Team',
    monthlyPriceNgn: 120_000,
    sixMonthTotalNgn: 576_000,
    annualTotalNgn: 1_008_000,
    setupDepositNgn: 20_000,
    setupBalanceNgn: 100_000,
    entitlements: {
      agentWhatsappAccounts: 5,
      monthlyQualifiedLeadBonus: 0,
      unlimitedQualifiedLeads: true,
      aiBuyerReplies: true,
      photoPdfToContent: true,
      inquiryQualification: true,
      socialAutoPosting: true,
      buyerAutoFollowUp: true,
      dedicatedAccountManager: true,
      customCrmIntegration: false,
      dedicatedServer: false,
      customWorkflows: false,
    },
  },
  enterprise: {
    code: 'enterprise',
    name: 'Enterprise',
    monthlyPriceNgn: 250_000,
    sixMonthTotalNgn: 1_200_000,
    annualTotalNgn: 2_100_000,
    setupDepositNgn: 50_000,
    setupBalanceNgn: 200_000,
    entitlements: {
      agentAccounts: 'unlimited',
      monthlyQualifiedLeadBonus: 0,
      unlimitedQualifiedLeads: true,
      aiBuyerReplies: true,
      photoPdfToContent: true,
      inquiryQualification: true,
      socialAutoPosting: true,
      buyerAutoFollowUp: true,
      dedicatedAccountManager: true,
      customCrmIntegration: true,
      dedicatedServer: true,
      customWorkflows: true,
    },
  },
} as const

export function getPaymentQuote(
  planCode: PlanCode,
  cycle: BillingCycle,
  paymentType: PaymentType,
) {
  const plan = BILLING_PLANS[planCode]
  if (!plan) throw new Error('Unknown subscription plan')

  const total = cycle === 'monthly'
    ? plan.monthlyPriceNgn
    : cycle === 'six_months'
      ? plan.sixMonthTotalNgn
      : plan.annualTotalNgn

  let amountNgn: number
  const totalNgn = total
  let remainingNgn = 0
  if (paymentType === 'setup_deposit') {
    amountNgn = plan.setupDepositNgn
    remainingNgn = total - amountNgn
  } else if (paymentType === 'setup_balance') {
    amountNgn = plan.setupBalanceNgn
    remainingNgn = total - plan.setupDepositNgn - amountNgn
  } else if (paymentType === 'subscription_upfront') {
    const percentage = cycle === 'monthly' ? 100 : cycle === 'six_months' ? 60 : 70
    amountNgn = Math.round(total * percentage / 100)
    remainingNgn = total - amountNgn
  } else {
    if (cycle === 'monthly') throw new Error('Monthly subscriptions do not have a deferred balance')
    const upfrontPercentage = cycle === 'six_months' ? 60 : 70
    amountNgn = total - Math.round(total * upfrontPercentage / 100)
  }

  return {
    amountNgn,
    totalNgn,
    remainingNgn,
    durationMonths: cycle === 'monthly' ? 1 : cycle === 'six_months' ? 6 : 12,
    currency: 'NGN' as const,
  }
}

export function invoiceStageAmount(
  stage: PaymentType,
  invoice: { total_ngn: number; upfront_ngn: number; paid_ngn: number },
  plan: typeof BILLING_PLANS[PlanCode],
  setupEligible: boolean,
): number {
  const { total_ngn: total, upfront_ngn: upfront, paid_ngn: paid } = invoice
  if (paid >= total) return 0
  switch (stage) {
    case 'setup_deposit':
      return setupEligible && paid === 0 ? plan.setupDepositNgn : 0
    case 'setup_balance':
      return setupEligible && paid === plan.setupDepositNgn ? plan.setupBalanceNgn : 0
    case 'subscription_upfront':
      return Math.max(0, upfront - paid)
    case 'subscription_balance':
      return paid >= upfront ? total - paid : 0
  }
}
