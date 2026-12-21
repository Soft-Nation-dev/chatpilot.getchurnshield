'use client'

import { useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, RefreshCw } from 'lucide-react'
import { useAuth } from '@/context/auth-context'
import api from '@/lib/api'
import { getErrorMessage } from '@/lib/error'
import type { Lead, Message } from '@/lib/types'
import { useLiveDetail } from '@/hooks/use-live-detail'
import { Button, buttonVariants } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Page, PageHeader, PageHeading, PageTitle, PageDescription, SectionCard, LoadingState, ErrorState } from '@/components/ui/page'
import { ConversationPanel } from '@/components/conversations/conversation-panel'
import { AutomationHistory, CHAT_STATE_LABELS, DetailRow } from '@/components/conversations/detail-summary'

export default function LeadDetailPage() {
  const params = useParams()
  const { user } = useAuth()
  return <LeadDetail key={`${user?.company_id}:${params.id}`} companyId={user?.company_id} leadId={String(params.id)} />
}

function LeadDetail({ companyId, leadId }: { companyId?: number; leadId: string }) {
  const endpoint = companyId ? `/companies/${companyId}/leads/${leadId}` : null
  const { data, error, loading, refreshing, refresh } = useLiveDetail<{ lead: Lead; messages: Message[] }>(endpoint)
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState<'send' | 'ai' | 'toggle' | null>(null)
  const lock = useRef(false)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmAction, setConfirmAction] = useState<'ai' | 'toggle' | null>(null)
  const lead = data?.lead

  const runAction = async (action: 'send' | 'ai' | 'toggle') => {
    if (!endpoint || !lead || lock.current || (action === 'send' && !draft.trim())) return
    lock.current = true
    setPending(action)
    setNotice('')
    setActionError('')
    try {
      if (action === 'send') {
        await api.post(`${endpoint}/message`, { text: draft.trim() })
        setDraft('')
        setNotice('Reply submitted. The conversation will update when it is recorded.')
      } else if (action === 'ai') {
        await api.post(`${endpoint}/ai-message`, {})
        setNotice('AI message requested. Delivery is subject to the workspace safety controls.')
      } else {
        await api.put(`${endpoint}/bot-toggle`, { is_bot_activated: !lead.is_bot_activated })
        setNotice('Lead AI preference saved. Workspace and conversation safety controls still apply.')
      }
      setConfirmAction(null)
      await refresh()
    } catch (cause) {
      setActionError(getErrorMessage(cause, 'Could not confirm this action. Check the latest conversation before trying again. Your draft is kept.'))
    } finally { lock.current = false; setPending(null) }
  }

  if (loading) return <LoadingState label="Loading lead…" />
  if (!lead) return <ErrorState title="Lead unavailable" description={error || 'This lead could not be found.'} action={<Button onClick={refresh}>Try again</Button>} />
  const displayName = lead.name || (lead.phone ? `+${lead.phone}` : 'Lead')
  const website = lead.website && /^https?:\/\//i.test(lead.website) ? lead.website : null

  return <Page className="min-w-0">
    <Link href="/buyer-finder" className={buttonVariants({ variant: 'ghost', className: '-ml-3 w-fit' })}><ArrowLeft className="h-4 w-4" />Buyer Finder</Link>
    <PageHeader>
      <PageHeading><PageTitle className="[overflow-wrap:anywhere]">{displayName}</PageTitle><PageDescription>Review the opportunity, check recent activity, and choose the next step.</PageDescription></PageHeading>
      <Button variant="outline" onClick={refresh} disabled={refreshing}><RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />Refresh</Button>
    </PageHeader>
    <div className="flex flex-wrap gap-2"><Badge variant="outline" className="capitalize">{lead.status.replaceAll('_', ' ')}</Badge><Badge variant="secondary">{CHAT_STATE_LABELS[lead.contact_operation?.chat_state || ''] || 'Conversation not started'}</Badge>{lead.contact_operation?.needs_review && <Badge className="border-amber-200 bg-amber-50 text-amber-800">Needs attention</Badge>}</div>
    {(error || actionError) && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{actionError || error}</p>}
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
    <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-4">
        <ConversationPanel messages={data?.messages || []} draft={draft} onDraftChange={setDraft} onSend={() => runAction('send')} sending={pending !== null} />
        <SectionCard>
          <h2 className="font-semibold text-slate-950">AI assistance</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">Lead AI preference: <strong>{lead.is_bot_activated ? 'enabled' : 'paused'}</strong>. Workspace safety rules and human takeover can still prevent automated replies.</p>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button variant="outline" onClick={() => setConfirmAction('toggle')} disabled={pending !== null}>{lead.is_bot_activated ? 'Pause lead AI' : 'Enable lead AI'}</Button>
            <Button variant="outline" onClick={() => setConfirmAction('ai')} disabled={pending !== null}>Request an AI message</Button>
            <Link href="/chats" className={buttonVariants({ variant: 'ghost' })}>Chat controls</Link>
          </div>
          {confirmAction && <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4" role="region" aria-label="Confirm AI action">
            <p className="text-sm font-semibold text-amber-950">{confirmAction === 'ai' ? 'Request a message to this customer?' : lead.is_bot_activated ? 'Pause AI for this lead?' : 'Enable AI for this lead?'}</p>
            <p className="mt-1 text-sm leading-6 text-amber-900">{confirmAction === 'ai' ? 'This requests a customer-facing message, not a draft. The backend will check whether outreach is allowed.' : 'This changes the lead preference. It does not override hard takeover or workspace restrictions.'}</p>
            <div className="mt-3 flex flex-wrap gap-2"><Button onClick={() => runAction(confirmAction)} disabled={pending !== null}>{pending ? 'Saving…' : 'Confirm'}</Button><Button variant="outline" onClick={() => setConfirmAction(null)} disabled={pending !== null}>Cancel</Button></div>
          </div>}
        </SectionCard>
      </div>
      <aside aria-label="Lead details" className="min-w-0 space-y-4">
        <SectionCard>
          <h2 className="font-semibold text-slate-950">Opportunity details</h2>
          <dl className="mt-2">
            <DetailRow label="Phone">{lead.phone ? `+${lead.phone}` : 'Not available'}</DetailRow>
            <DetailRow label="Email">{lead.email}</DetailRow>
            <DetailRow label="Location">{lead.location_state || lead.address}</DetailRow>
            <DetailRow label="Source">{lead.source}</DetailRow>
            <DetailRow label="Qualification score">{Number.isFinite(lead.qual_score) ? lead.qual_score.toFixed(2) : 'Not scored'}</DetailRow>
            <DetailRow label="Last contact">{lead.last_contact_at ? new Date(lead.last_contact_at).toLocaleString() : 'Not contacted yet'}</DetailRow>
            <DetailRow label="Website">{website ? <a href={website} target="_blank" rel="noreferrer" className="text-emerald-700 underline underline-offset-4">{website}</a> : lead.website}</DetailRow>
            <DetailRow label="Notes">{lead.notes || 'No notes recorded'}</DetailRow>
          </dl>
        </SectionCard>
        {lead.contact_operation?.state_change_reason && <SectionCard><h2 className="text-sm font-semibold text-slate-950">Latest state update</h2><p className="mt-2 text-sm leading-6 text-slate-600 [overflow-wrap:anywhere]">{lead.contact_operation.state_change_reason}</p></SectionCard>}
        <AutomationHistory events={lead.contact_operation?.automation_events || []} />
      </aside>
    </div>
  </Page>
}
