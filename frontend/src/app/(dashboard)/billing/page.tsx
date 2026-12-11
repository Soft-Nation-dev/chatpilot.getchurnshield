'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '@/context/auth-context'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { CreditCard, ReceiptText, RefreshCw } from 'lucide-react'
import {
  EmptyState,
  LoadingState,
  Page,
  PageActions,
  PageDescription,
  PageHeader,
  PageHeading,
  PageTitle,
  SectionCard,
  SectionHeading,
} from '@/components/ui/page'

type Plan = {
  code: 'solo_realtor' | 'agency_team' | 'enterprise'
  name: string
  monthlyPriceNgn: number
  sixMonthTotalNgn: number
  annualTotalNgn: number
  setupDepositNgn: number
  setupBalanceNgn: number
  entitlements: Record<string, boolean | number | string | null>
}
type BillingCycle = 'monthly' | 'six_months' | 'annual'
type PaymentType = 'subscription_upfront' | 'subscription_balance' | 'setup_deposit' | 'setup_balance'

const money = (value: number) => new Intl.NumberFormat('en-NG', {
  style: 'currency', currency: 'NGN', maximumFractionDigits: 0,
}).format(value)

export default function BillingPage() {
  const { user } = useAuth()
  const [plans, setPlans] = useState<Plan[]>([])
  const [subscription, setSubscription] = useState<any>(null)
  const [invoice, setInvoice] = useState<any>(null)
  const [transactions, setTransactions] = useState<any[]>([])
  const [plan, setPlan] = useState<Plan['code']>('agency_team')
  const [cycle, setCycle] = useState<BillingCycle>('monthly')
  const [paymentType, setPaymentType] = useState<PaymentType>('subscription_upfront')
  const [provider, setProvider] = useState<'paystack' | 'flutterwave'>('paystack')
  const [email, setEmail] = useState(user?.company?.email || '')
  const [loading, setLoading] = useState(true)
  const [checkout, setCheckout] = useState(false)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const [planResponse, currentResponse] = await Promise.all([
        api.get('/billing/plans'),
        api.get('/billing/current'),
      ])
      setPlans(planResponse.data || [])
      setSubscription(currentResponse.data?.subscription || null)
      const currentInvoice = currentResponse.data?.invoice
      setInvoice(currentInvoice || null)
      if (currentInvoice) {
        setPlan(currentInvoice.plan_code)
        setCycle(currentInvoice.billing_cycle)
      }
      setTransactions(currentResponse.data?.transactions || [])
    } catch {
      setError('Billing information could not be loaded. Please refresh or contact support.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => {
    if (user?.company?.email && !email) setEmail(user.company.email)
  }, [user, email])

  const selected = plans.find(item => item.code === plan)
  const amount = useMemo(() => {
    if (!selected) return 0
    const currentTermPaid = invoice?.settled_at && subscription?.subscription_expires_at &&
      new Date(subscription.subscription_expires_at) > new Date()
    if (currentTermPaid) return 0
    const open = invoice && !invoice.settled_at ? invoice : null
    if (open && (open.plan_code !== plan || open.billing_cycle !== cycle)) return 0
    const total = open?.total_ngn ?? (cycle === 'monthly' ? selected.monthlyPriceNgn
      : cycle === 'six_months' ? selected.sixMonthTotalNgn : selected.annualTotalNgn)
    const paid = open?.paid_ngn ?? 0
    const upfront = open?.upfront_ngn ?? Math.round(total * (cycle === 'monthly' ? 1 : cycle === 'six_months' ? 0.6 : 0.7))
    if (paymentType === 'setup_deposit' || paymentType === 'setup_balance') {
      if (cycle !== 'monthly' || invoice?.settled_at || (open && !open.setup_eligible)) return 0
      return paymentType === 'setup_deposit' ? (paid === 0 ? selected.setupDepositNgn : 0)
        : (paid === selected.setupDepositNgn ? selected.setupBalanceNgn : 0)
    }
    return paymentType === 'subscription_balance'
      ? (paid >= upfront ? total - paid : 0) : Math.max(0, upfront - paid)
  }, [selected, cycle, paymentType, invoice, plan, subscription])

  const startCheckout = async () => {
    setError('')
    if (!email.trim()) {
      setError('Enter the billing email address for the payment receipt.')
      return
    }
    setCheckout(true)
    try {
      const response = await api.post('/billing/checkout', {
        plan, cycle, paymentType, provider, email: email.trim(),
        name: user?.full_name || user?.company?.name,
      })
      const url = response.data?.checkoutUrl
      if (!url) throw new Error('The payment provider did not return a checkout link.')
      window.location.assign(url)
    } catch (cause: any) {
      setError(cause?.response?.data?.message || cause?.message || 'Could not start payment.')
      setCheckout(false)
    }
  }

  const formatStatus = (value?: string) => value?.replace(/_/g, ' ') || 'pending'
  const expiryDate = subscription?.subscription_expires_at
    ? new Date(subscription.subscription_expires_at)
    : null
  const daysRemaining = expiryDate
    ? Math.max(0, Math.ceil((expiryDate.getTime() - Date.now()) / 86_400_000))
    : null

  return (
    <Page className="mx-auto max-w-5xl">
      <PageHeader>
        <PageHeading>
          <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-emerald-700"><CreditCard className="h-4 w-4" />Subscription</div>
          <PageTitle>Plans and billing</PageTitle>
          <PageDescription>See the exact subscription period, select a plan, and continue to a secure hosted checkout.</PageDescription>
        </PageHeading>
        <PageActions>
          <Button variant="outline" className="w-full sm:w-auto" onClick={refresh} disabled={loading}><RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Refresh</Button>
        </PageActions>
      </PageHeader>

      <SectionCard>
        <SectionHeading>
          <div>
            <h2 className="font-semibold text-slate-900">Current subscription</h2>
            <p className="text-sm text-slate-500">Dates come from the active subscription record, including calendar-length months.</p>
          </div>
        </SectionHeading>
        {loading ? <LoadingState label="Loading billing details…" className="min-h-32 border-0 bg-slate-50" /> : (
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-slate-50 p-4"><span className="text-xs text-slate-500">Plan</span><p className="mt-1 font-semibold">{subscription?.subscription_plan || 'trial'}</p></div>
            <div className="rounded-xl bg-slate-50 p-4"><span className="text-xs text-slate-500">Status</span><p className="mt-1 font-semibold capitalize">{formatStatus(subscription?.subscription_status)}</p></div>
            <div className="rounded-xl bg-slate-50 p-4"><span className="text-xs text-slate-500">Expires</span><p className="mt-1 font-semibold">{expiryDate ? expiryDate.toLocaleDateString('en-NG', { dateStyle: 'medium' }) : 'Not activated'}</p>{daysRemaining !== null && <p className="mt-1 text-xs text-slate-500">{daysRemaining} day{daysRemaining === 1 ? '' : 's'} remaining</p>}</div>
          </div>
        )}
        {invoice && <p className="mt-4 text-sm text-slate-700">
          Invoice #{invoice.id} · Total {money(invoice.total_ngn)} · Paid {money(invoice.paid_ngn)} · Balance {money(invoice.total_ngn - invoice.paid_ngn)}
        </p>}
      </SectionCard>

      <section aria-label="Available plans" className="grid gap-4 lg:grid-cols-3">
        {plans.map(item => (
          <button key={item.code} type="button" aria-pressed={plan === item.code} onClick={() => setPlan(item.code)}
            className={`min-h-56 rounded-2xl border bg-white p-5 text-left shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${plan === item.code ? 'border-emerald-500 ring-2 ring-emerald-100' : 'border-slate-200 hover:border-slate-300'}`}>
            <span className="text-xs font-semibold uppercase tracking-wide text-emerald-700">{item.code === 'agency_team' ? 'Most popular' : item.code === 'enterprise' ? 'VIP' : 'Starter'}</span>
            <h3 className="mt-2 text-lg font-bold text-slate-900">{item.name}</h3>
            <p className="mt-2 text-2xl font-extrabold text-slate-900">{money(item.monthlyPriceNgn)}<span className="text-sm font-normal text-slate-500"> / month</span></p>
            <p className="mt-2 text-sm text-slate-500">6 months: {money(item.sixMonthTotalNgn)}</p>
            <p className="text-sm text-slate-500">1 year: {money(item.annualTotalNgn)}</p>
            <p className="mt-3 text-xs text-slate-500">Setup deposit {money(item.setupDepositNgn)} · setup balance {money(item.setupBalanceNgn)}</p>
          </button>
        ))}
      </section>

      <SectionCard>
        <SectionHeading><div><h2 className="font-semibold text-slate-900">Start a payment</h2><p className="mt-1 text-sm text-slate-500">Payments are completed on the provider&apos;s hosted checkout page. Card details are never collected by this application.</p></div></SectionHeading>
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label>Billing period</Label>
            <select className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" value={cycle} onChange={e => setCycle(e.target.value as BillingCycle)}>
              <option value="monthly">Monthly</option><option value="six_months">6 months (20% saving)</option><option value="annual">1 year (30% saving)</option>
            </select>
          </div>
          <div className="space-y-2">
            <Label>Payment stage</Label>
            <select className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" value={paymentType} onChange={e => setPaymentType(e.target.value as PaymentType)}>
              <option value="subscription_upfront">Subscription upfront</option>
              <option value="subscription_balance" disabled={cycle === 'monthly'}>Subscription remaining balance</option>
              <option value="setup_deposit" disabled={cycle !== 'monthly'}>Setup deposit</option>
              <option value="setup_balance" disabled={cycle !== 'monthly'}>Setup balance (after setup)</option>
            </select>
          </div>
          <div className="space-y-2">
            <Label>Payment provider</Label>
            <select className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" value={provider} onChange={e => setProvider(e.target.value as 'paystack' | 'flutterwave')}>
              <option value="paystack">Paystack</option><option value="flutterwave">Flutterwave</option>
            </select>
          </div>
          <div className="space-y-2">
            <Label>Billing email</Label>
            <Input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="accounts@yourcompany.com" />
          </div>
        </div>
        <div className="mt-5 flex flex-col gap-4 rounded-xl bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div><p className="text-xs text-slate-500">Amount to pay now</p><p className="text-2xl font-bold text-slate-900">{money(amount)}</p></div>
          <Button className="w-full sm:w-auto" onClick={startCheckout} disabled={checkout || loading || amount <= 0 || user?.role !== 'owner'}>{checkout ? 'Opening checkout…' : 'Continue to secure payment'}</Button>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-slate-500">For 6-month and annual subscriptions, the upfront payment is 60% and 70% respectively; the remaining subscription balance is a separate payment. On every plan, the setup deposit and setup balance count toward the same first monthly invoice. Paying both settles that month in full. The setup balance is due after the 24-hour live setup window stated in the published plan.</p>
        {user?.role !== 'owner' ? <p className="mt-2 text-sm text-amber-700">Only the workspace owner can initiate payments.</p> : null}
        {error ? <p role="alert" className="mt-3 text-sm text-red-600">{error}</p> : null}
      </SectionCard>

      <SectionCard>
        <SectionHeading><div><h2 className="font-semibold text-slate-900">Recent transactions</h2><p className="mt-1 text-sm text-slate-500">Payment attempts and successful charges for this workspace.</p></div></SectionHeading>
        <div className="mt-3 divide-y divide-slate-100">
          {transactions.length ? transactions.map(tx => (
            <div key={tx.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <div><p className="font-medium text-slate-800">{tx.plan_code} · {formatStatus(tx.payment_type)}</p><p className="text-xs text-slate-500">{tx.reference} · {new Date(tx.created_at).toLocaleString()}</p></div>
              <div className="text-right"><p className="font-semibold">{money(tx.amount_ngn)}</p><p className="text-xs capitalize text-slate-500">{formatStatus(tx.status)}</p></div>
            </div>
          )) : <EmptyState icon={ReceiptText} title="No payment transactions yet" description="Completed and pending transactions will appear here." className="min-h-40 border-0" />}
        </div>
      </SectionCard>
    </Page>
  )
}
