'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, MessageSquare, Send } from 'lucide-react'
import type { Message } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { EmptyState } from '@/components/ui/page'

export function ConversationPanel({ messages, draft, onDraftChange, onSend, sending, extraAction }: {
  messages: Message[]; draft: string; onDraftChange: (value: string) => void
  onSend: () => void; sending: boolean; extraAction?: ReactNode
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const nearBottom = useRef(true)
  const previousIds = useRef<Set<number>>(new Set())
  const initialized = useRef(false)
  const [unread, setUnread] = useState(false)
  useEffect(() => {
    const nextIds = new Set(messages.map(message => message.id))
    const hasNew = messages.some(message => !previousIds.current.has(message.id))
    previousIds.current = nextIds
    if (!hasNew && initialized.current) return
    if (!initialized.current || nearBottom.current) {
      const element = viewport.current
      if (element) element.scrollTop = element.scrollHeight
      setUnread(false)
    } else if (hasNew) { setUnread(true) }
    initialized.current = true
  }, [messages])
  const jumpToLatest = () => {
    if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight
    nearBottom.current = true
    setUnread(false)
  }
  return (
    <section aria-label="Conversation" className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-100 p-4 sm:px-5">
        <h2 className="font-semibold text-slate-950">Conversation</h2>
        <p className="mt-1 text-xs text-slate-500">Updates every 15 seconds while this tab is visible. Your reading position stays in place.</p>
      </div>
      <div ref={viewport} tabIndex={0} aria-label="Message history" onScroll={() => {
        const element = viewport.current
        if (!element) return
        nearBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80
        if (nearBottom.current) setUnread(false)
      }} className="h-[min(54dvh,34rem)] min-h-64 overflow-y-auto overscroll-contain bg-slate-50 p-3 sm:p-5">
        {!messages.length && <EmptyState icon={MessageSquare} title="No messages yet" description="Messages with this customer will appear here." />}
        {messages.map((message, index) => {
          const incoming = message.author_type === 'human'
          const showDay = index === 0 || new Date(message.sent_at).toDateString() !== new Date(messages[index - 1].sent_at).toDateString()
          return <div key={message.id}>
            {showDay && <p className="my-4 text-center text-xs font-medium text-slate-500">{new Date(message.sent_at).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</p>}
            <div className={`mb-3 flex ${incoming ? 'justify-start' : 'justify-end'}`}>
              <div className={`min-w-0 max-w-[92%] rounded-2xl border p-3 sm:max-w-[82%] sm:p-4 ${incoming ? 'rounded-tl-sm border-slate-200 bg-white' : 'rounded-tr-sm border-emerald-200 bg-emerald-50'}`}>
                <p className="mb-1 text-xs font-semibold text-slate-600">{incoming ? 'Customer' : message.author_type === 'user_whatsapp' ? 'Team' : 'AI assistant'}</p>
                <p className="whitespace-pre-wrap text-sm leading-6 text-slate-900 [overflow-wrap:anywhere]">{message.message}</p>
                {message.image_url && <a href={message.image_url} target="_blank" rel="noreferrer" className="mt-2 block rounded-lg focus-visible:ring-2 focus-visible:ring-emerald-600" aria-label="Open message attachment in a new tab">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={message.image_url} alt="Message attachment" loading="lazy" onLoad={() => {
                    if (nearBottom.current && viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight
                  }} className="max-h-72 max-w-full rounded-lg object-contain" />
                </a>}
                <p className="mt-2 text-right text-[11px] text-slate-500">{new Date(message.sent_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
              </div>
            </div>
          </div>
        })}
      </div>
      {unread && <div className="border-t border-emerald-100 bg-emerald-50 px-4 py-2" role="status"><Button variant="ghost" onClick={jumpToLatest} className="w-full text-emerald-800"><ArrowDown className="h-4 w-4" />New messages · jump to latest</Button></div>}
      <form onSubmit={event => { event.preventDefault(); if (!sending && draft.trim()) onSend() }} className="space-y-3 border-t border-slate-200 p-4 sm:p-5">
        <label htmlFor="conversation-draft" className="text-sm font-medium text-slate-800">Your reply</label>
        <Textarea id="conversation-draft" value={draft} onChange={event => onDraftChange(event.target.value)} placeholder="Write a reply…" rows={3} disabled={sending} className="min-h-24 resize-y text-base sm:text-sm" />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-500">Replies are sent to this customer.</p>
          <div className="flex w-full gap-2 sm:w-auto">{extraAction}<Button type="submit" disabled={sending || !draft.trim()} className="flex-1 sm:flex-none"><Send className="h-4 w-4" />{sending ? 'Sending…' : 'Send reply'}</Button></div>
        </div>
      </form>
    </section>
  )
}
