'use client'

import { useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, RefreshCw } from 'lucide-react'
import { useAuth } from '@/context/auth-context'
import api from '@/lib/api'
import { getErrorMessage } from '@/lib/error'
import type { AutomationEvent, Contact, Message } from '@/lib/types'
import { useLiveDetail } from '@/hooks/use-live-detail'
import { Button, buttonVariants } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Page, PageHeader, PageHeading, PageTitle, PageDescription, SectionCard, LoadingState, ErrorState } from '@/components/ui/page'
import { ConversationPanel } from '@/components/conversations/conversation-panel'
import { AutomationHistory, CHAT_STATE_LABELS, DetailRow } from '@/components/conversations/detail-summary'

export default function ContactDetailPage() {
  const params = useParams()
  const { user } = useAuth()
  return <ContactDetail key={`${user?.company_id}:${params.id}`} companyId={user?.company_id} contactId={String(params.id)} />
}

function ContactDetail({ companyId, contactId }: { companyId?: number; contactId: string }) {
  const endpoint = companyId ? `/companies/${companyId}/contacts/${contactId}` : null
  const { data, error, loading, refreshing, refresh } = useLiveDetail<{ contact: Contact; messages: Message[] }>(endpoint ? `${endpoint}/messages` : null)
  const operations = useLiveDetail<{ events: AutomationEvent[] }>(endpoint ? `${endpoint}/operations` : null)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const sendLock = useRef(false)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')
  const contact = data?.contact
  const sendMessage = async () => {
    if (!endpoint || !draft.trim() || sendLock.current) return
    sendLock.current = true
    setSending(true)
    setActionError('')
    setNotice('')
    try {
      await api.post(`${endpoint}/send`, { message: draft.trim() })
      setDraft('')
      setNotice('Reply submitted. The conversation will update when it is recorded.')
      await refresh()
    } catch (cause) {
      setActionError(getErrorMessage(cause, 'Could not confirm your reply. Your draft is kept; check the conversation before trying again.'))
    } finally { setSending(false); sendLock.current = false }
  }

  if (loading) return <LoadingState label="Loading contact…" />
  if (!contact) return <ErrorState title="Contact unavailable" description={error || 'This contact could not be found.'} action={<Button onClick={refresh}>Try again</Button>} />
  const displayName = contact.name || contact.whatsapp_profile_name || (contact.phone ? `+${contact.phone}` : 'Contact')
  const reviewMode = contact.review_mode || (contact.chat_state === 'HUMAN_TAKEOVER' ? 'HARD_TAKEOVER' : 'ACTIVE')
  const mode = reviewMode === 'HARD_TAKEOVER' ? 'Human takeover' : reviewMode === 'SOFT_REVIEW' ? 'Soft review' : contact.is_bot_activated === false || contact.is_replies_activated === false ? 'AI paused' : 'AI replies enabled'

  return <Page className="min-w-0">
    <Link href="/contacts" className={buttonVariants({ variant: 'ghost', className: '-ml-3 w-fit' })}><ArrowLeft className="h-4 w-4" />Contacts</Link>
    <PageHeader>
      <PageHeading><PageTitle className="[overflow-wrap:anywhere]">{displayName}</PageTitle><PageDescription>Customer context and conversation, in one place.</PageDescription></PageHeading>
      <Button variant="outline" onClick={() => { void refresh(); void operations.refresh() }} disabled={refreshing}><RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />Refresh</Button>
    </PageHeader>
    <div className="flex flex-wrap gap-2"><Badge variant="outline">{CHAT_STATE_LABELS[contact.chat_state] || 'Not started'}</Badge><Badge variant="secondary">{mode}</Badge>{contact.needs_review && <Badge className="border-amber-200 bg-amber-50 text-amber-800">Needs attention</Badge>}</div>
    {(error || actionError) && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{actionError || error}</p>}
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
    <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0"><ConversationPanel messages={data?.messages || []} draft={draft} onDraftChange={setDraft} onSend={sendMessage} sending={sending} /></div>
      <aside className="min-w-0 space-y-4" aria-label="Contact details">
        <SectionCard>
          <h2 className="font-semibold text-slate-950">Conversation status</h2>
          <p className="mt-3 text-sm leading-6 text-slate-600">{reviewMode === 'HARD_TAKEOVER' ? 'Only your team replies until you release takeover.' : reviewMode === 'SOFT_REVIEW' ? 'New business queries may resume AI replies. Your team can still step in.' : 'Manage reply mode and review controls from Chats.'}</p>
          <Link href="/chats" className={buttonVariants({ variant: 'outline', className: 'mt-4 w-full' })}>Open chat controls</Link>
        </SectionCard>
        <SectionCard>
          <h2 className="font-semibold text-slate-950">Customer details</h2>
          <dl className="mt-2">
            <DetailRow label="Phone">{contact.phone ? `+${contact.phone}` : 'Not available'}</DetailRow>
            <DetailRow label="Last incoming message">{contact.last_message_received ? new Date(contact.last_message_received).toLocaleString() : 'No messages yet'}</DetailRow>
            <DetailRow label="Inspection">{contact.crm_appointment_at ? new Date(contact.crm_appointment_at).toLocaleString() : 'No appointment recorded'}</DetailRow>
            <DetailRow label="Latest state update">{contact.state_change_reason || 'No update recorded'}</DetailRow>
          </dl>
        </SectionCard>
        {operations.error ? <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Automation history is unavailable. Refresh to try again.</p> : operations.loading ? <p role="status" className="p-4 text-sm text-slate-500">Loading automation history…</p> : <AutomationHistory events={operations.data?.events || []} />}
      </aside>
    </div>
  </Page>
}
