'use client'

import { FormEvent, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Facebook, Instagram, RefreshCw } from 'lucide-react'
import { useAuth } from '@/context/auth-context'
import api from '@/lib/api'
import { getErrorMessage } from '@/lib/error'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Page, PageHeader, PageHeading, PageTitle, PageDescription, PageActions, SectionCard, EmptyState, LoadingState } from '@/components/ui/page'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type SocialAccount = {
  id: number
  platform: 'facebook' | 'instagram' | string
  external_id: string
  page_id: string | null
  ig_user_id: string | null
  name: string | null
  username: string | null
  is_active: boolean
  subscribed_at: string | null
  token_expires_at: string | null
  last_error: string | null
  created_at: string
}

const EMPTY_MANUAL = {
  platform: 'facebook' as 'facebook' | 'instagram',
  external_id: '',
  page_id: '',
  ig_user_id: '',
  name: '',
  username: '',
  access_token: '',
}

export default function SocialSettingsPage() {
  const { user } = useAuth()
  const companyId = user?.company_id
  const isOwner = user?.role === 'owner'
  const [accounts, setAccounts] = useState<SocialAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [connecting, setConnecting] = useState(false)
  const [disconnectingId, setDisconnectingId] = useState<number | null>(null)
  const [confirmDisconnectId, setConfirmDisconnectId] = useState<number | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [showManual, setShowManual] = useState(false)
  const [manual, setManual] = useState(EMPTY_MANUAL)
  const [savingManual, setSavingManual] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const loadAccounts = useCallback(async () => {
    if (!companyId) return
    setRefreshing(true)
    setError('')
    try {
      const response = await api.get(`/social/companies/${companyId}/accounts`)
      setAccounts(Array.isArray(response.data) ? response.data : [])
    } catch (cause) {
      setError(getErrorMessage(cause, 'Could not load social accounts'))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [companyId])

  useEffect(() => { loadAccounts() }, [loadAccounts])
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('connected') === '1') setNotice('Facebook connection completed successfully.')
    const oauthError = params.get('error')
    if (oauthError) setError(`Facebook connection failed: ${oauthError}`)
  }, [])

  const connectFacebook = async () => {
    setConnecting(true)
    setError('')
    try {
      const response = await api.get('/social/oauth/facebook/authorize')
      if (!response.data?.url) throw new Error('The backend did not return an authorization URL')
      window.location.href = response.data.url
    } catch (cause) {
      setError(getErrorMessage(cause, 'Could not start Facebook authorization'))
      setConnecting(false)
    }
  }

  const connectManual = async (event: FormEvent) => {
    event.preventDefault()
    if (!companyId || !isOwner) return
    setSavingManual(true)
    setError('')
    setNotice('')
    try {
      const payload = Object.fromEntries(
        Object.entries(manual).filter(([, value]) => value.trim() !== ''),
      )
      const response = await api.post(`/social/companies/${companyId}/accounts/manual`, payload)
      setNotice(response.data?.subscribed
        ? 'Social account connected and subscribed to Meta webhooks.'
        : `Account saved, but webhook subscription failed${response.data?.error ? `: ${response.data.error}` : '.'}`)
      setManual(EMPTY_MANUAL)
      setShowManual(false)
      await loadAccounts()
    } catch (cause) {
      setError(getErrorMessage(cause, 'Could not connect this social account'))
    } finally {
      setSavingManual(false)
    }
  }

  const disconnect = async (accountId: number) => {
    if (!companyId || !isOwner || disconnectingId !== null) return
    setDisconnectingId(accountId)
    setError('')
    try {
      await api.delete(`/social/companies/${companyId}/accounts/${accountId}`)
      setConfirmDisconnectId(null)
      await loadAccounts()
      setNotice('Social account disconnected.')
    } catch (cause) {
      setError(getErrorMessage(cause, 'Could not disconnect this account'))
    } finally {
      setDisconnectingId(null)
    }
  }

  return (
    <Page className="min-w-0">
      <Link href="/settings" className={buttonVariants({ variant: 'ghost', className: '-ml-3 w-fit' })}><ArrowLeft className="h-4 w-4" />Settings</Link>
      <PageHeader className="sm:flex-col xl:flex-row">
        <PageHeading>
          <PageTitle>Social channels</PageTitle>
          <PageDescription>Manage the Facebook Pages and Instagram business accounts connected to your workspace.</PageDescription>
        </PageHeading>
        <PageActions className="[&>button]:w-full sm:[&>button]:w-auto">
          <Button variant="outline" onClick={loadAccounts} disabled={refreshing}><RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />Refresh</Button>
          {isOwner && <Button onClick={connectFacebook} disabled={connecting}>{connecting ? 'Opening Meta…' : 'Connect with Facebook'}</Button>}
        </PageActions>
      </PageHeader>
      {!isOwner && <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">You can review connection health here. Ask your workspace owner to connect or disconnect an account.</p>}

      {(error || notice) && (
        <div role={error ? 'alert' : 'status'} className={`rounded-xl border px-4 py-3 text-sm [overflow-wrap:anywhere] ${error ? 'border-red-200 bg-red-50 text-red-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
          {error || notice}
        </div>
      )}

      <details className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <summary className="min-h-11 cursor-pointer py-2 font-semibold text-slate-900">Connection guide</summary>
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          {[
            {
              number: '1',
              title: 'Prepare Meta',
              text: 'Use a Facebook account that is an admin of your Facebook Page. For Instagram, first link a Professional Instagram account to that Page.',
            },
            {
              number: '2',
              title: 'Authorize GetChurnShield',
              text: 'Select Connect with Facebook, sign in to Meta, choose the Page you want to use, and approve every requested messaging and engagement permission.',
            },
            {
              number: '3',
              title: 'Confirm the connection',
              text: 'Meta returns you here. The Page and linked Instagram account should show Active and Webhook Subscribed before automated replies can run.',
            },
          ].map(item => (
            <div key={item.number} className="rounded-xl border border-white/80 bg-white/80 p-4 shadow-sm">
              <div className="mb-3 flex h-8 w-8 items-center justify-center rounded-full bg-emerald-700 text-sm font-bold text-white">{item.number}</div>
              <p className="text-sm font-semibold text-slate-900">{item.title}</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">{item.text}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 text-sm leading-6 text-slate-600">You can connect a Facebook Page without Instagram. If Meta authorization is unavailable, contact your administrator to check the integration setup.</p>
      </details>

      <div className="grid gap-4 lg:grid-cols-2">
        {accounts.map(account => {
          const expired = !!account.token_expires_at && new Date(account.token_expires_at).getTime() <= Date.now()
          const needsAttention = account.is_active && (expired || !account.subscribed_at || !!account.last_error)
          const Icon = account.platform === 'instagram' ? Instagram : Facebook
          return <SectionCard key={account.id} className="min-w-0">
            <div className="flex flex-col items-start justify-between gap-3 sm:flex-row">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><Icon className="h-5 w-5" /></div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-semibold text-slate-900 [overflow-wrap:anywhere]">{account.name || account.username || account.external_id}</h2>
                    <Badge variant="outline" className={needsAttention ? 'border-amber-200 bg-amber-50 text-amber-800' : account.is_active ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : ''}>{!account.is_active ? 'Disconnected' : needsAttention ? 'Needs attention' : 'Connected'}</Badge>
                  </div>
                  <p className="mt-1 text-xs capitalize text-slate-500 [overflow-wrap:anywhere]">{account.platform} · {account.username ? `@${account.username}` : account.external_id}</p>
                </div>
              </div>
            </div>
            <div className="mt-4 grid gap-3 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-2">
              <div><p className="text-xs text-slate-500">Incoming event subscription</p><p className="mt-1 font-medium text-slate-800">{account.subscribed_at ? 'Subscribed' : 'Not subscribed'}</p></div>
              <div><p className="text-xs text-slate-500">Access expires</p><p className="mt-1 font-medium text-slate-800">{account.token_expires_at ? `${expired ? 'Expired · ' : ''}${new Date(account.token_expires_at).toLocaleDateString()}` : 'No expiry reported'}</p></div>
            </div>
            {needsAttention && <p className="mt-3 text-sm leading-6 text-amber-800">{expired ? 'Access has expired. Reconnect through Facebook to restore permissions.' : 'This connection needs a check. Review the details below or reconnect through Facebook.'}</p>}
            <details className="mt-3 border-t border-slate-100 pt-2"><summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-slate-600">Connection details</summary><dl className="space-y-3 pb-3 text-xs [overflow-wrap:anywhere]"><div><dt className="text-slate-500">Page or account ID</dt><dd className="mt-1 text-slate-800">{account.page_id || account.external_id}</dd></div><div><dt className="text-slate-500">Connected</dt><dd className="mt-1 text-slate-800">{new Date(account.created_at).toLocaleString()}</dd></div>{account.last_error && <div><dt className="text-slate-500">Last provider error</dt><dd className="mt-1 text-red-700">{account.last_error}</dd></div>}</dl></details>
            {isOwner && account.is_active && <Button variant="outline" onClick={() => setConfirmDisconnectId(account.id)} disabled={disconnectingId !== null} className="mt-2 w-full text-red-700 sm:w-auto">Disconnect</Button>}
            {confirmDisconnectId === account.id && <div role="region" aria-label="Confirm disconnection" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4"><p className="text-sm font-semibold text-red-950">Disconnect {account.name || account.username || account.platform}?</p><p className="mt-1 text-sm leading-6 text-red-800">This channel will no longer be available for connected automation. You can reconnect later through Meta.</p><div className="mt-3 flex flex-wrap gap-2"><Button variant="destructive" onClick={() => disconnect(account.id)} disabled={disconnectingId !== null}>{disconnectingId === account.id ? 'Disconnecting…' : 'Confirm disconnect'}</Button><Button variant="outline" onClick={() => setConfirmDisconnectId(null)} disabled={disconnectingId !== null}>Cancel</Button></div></div>}
          </SectionCard>
        })}
      </div>

      {!loading && !error && !accounts.length && <EmptyState title="No social accounts connected" description="Connect Meta to enable supported Facebook and Instagram activity. You choose which Pages to authorize." />}
      {loading && <LoadingState label="Loading social accounts…" />}

      {isOwner && (
        <SectionCard>
          <button type="button" onClick={() => setShowManual(value => !value)} aria-expanded={showManual} aria-controls="manual-social-connection" className="flex min-h-11 w-full items-center justify-between gap-3 text-left">
            <div><h3 className="font-semibold text-slate-900">Advanced manual connection</h3><p className="text-sm text-slate-500">For administrators only: use a long-lived Page access token when OAuth is unavailable.</p></div>
            <span className="text-xl text-slate-400">{showManual ? '−' : '+'}</span>
          </button>
          {showManual && (
            <form id="manual-social-connection" onSubmit={connectManual} className="mt-5 grid gap-4 border-t border-slate-100 pt-5 md:grid-cols-2">
              <div className="space-y-1.5"><Label htmlFor="social-platform">Platform</Label><select id="social-platform" value={manual.platform} onChange={event => setManual(current => ({ ...current, platform: event.target.value as 'facebook' | 'instagram' }))} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-base sm:text-sm"><option value="facebook">Facebook</option><option value="instagram">Instagram</option></select></div>
              {(['external_id', 'page_id', 'ig_user_id', 'name', 'username'] as const).map((field, index) => <div key={field} className="space-y-1.5"><Label htmlFor={`social-${field}`}>{['External account ID', 'Facebook Page ID', 'Instagram business ID', 'Display name', 'Username'][index]}</Label><Input id={`social-${field}`} value={manual[field]} onChange={event => setManual(current => ({ ...current, [field]: event.target.value }))} required={field === 'external_id'} className="h-11 text-base sm:text-sm" /></div>)}
              <div className="space-y-1.5 md:col-span-2"><Label htmlFor="social-token">Long-lived Page access token</Label><Input id="social-token" type="password" value={manual.access_token} onChange={event => setManual(current => ({ ...current, access_token: event.target.value }))} required autoComplete="off" className="h-11 text-base sm:text-sm" /><p className="text-xs text-slate-500">The backend encrypts this token before storing it. Never share it in chat.</p></div>
              <div className="md:col-span-2"><Button type="submit" disabled={savingManual} className="w-full sm:w-auto">{savingManual ? 'Connecting…' : 'Connect account'}</Button></div>
            </form>
          )}
        </SectionCard>
      )}
    </Page>
  )
}
