import type { ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Clock3, RefreshCw } from 'lucide-react'
import type { AutomationEvent } from '@/lib/types'

export const CHAT_STATE_LABELS: Record<string, string> = {
  NEW: 'New conversation', QUALIFYING: 'Qualifying', QUALIFIED: 'Qualified',
  INSPECTION_PENDING: 'Inspection pending', INSPECTION_BOOKED: 'Inspection booked',
  HUMAN_TAKEOVER: 'Human takeover', CONCLUDED_CLOSED: 'Closed', COLD_LEAD: 'Cold lead',
}

export function DetailRow({ label, children }: { label: string; children?: ReactNode }) {
  return <div className="grid min-w-0 gap-1 border-b border-slate-100 py-3 last:border-0"><dt className="text-xs font-medium text-slate-500">{label}</dt><dd className="text-sm leading-6 text-slate-900 [overflow-wrap:anywhere]">{children ?? 'Not provided'}</dd></div>
}

export function AutomationHistory({ events }: { events: AutomationEvent[] }) {
  return <details className="group rounded-xl border border-slate-200 bg-white">
    <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-semibold text-slate-800">Recent automation <span className="font-normal text-slate-500">({events.length})</span></summary>
    <div className="space-y-3 border-t border-slate-100 p-4">
      {!events.length && <p className="text-sm text-slate-500">No recent runs recorded.</p>}
      {events.map(event => {
        const Icon = event.status === 'succeeded' ? CheckCircle2 : event.status === 'failed' ? AlertTriangle : event.status === 'retrying' ? RefreshCw : Clock3
        return <div key={event.id} className="flex gap-3 text-sm">
          <Icon className={`mt-1 h-4 w-4 shrink-0 ${event.status === 'failed' ? 'text-red-600' : event.status === 'succeeded' ? 'text-emerald-700' : 'text-slate-500'}`} />
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="font-medium capitalize text-slate-800">{event.job_type.replaceAll('_', ' ')} · {event.status}</p>
            <p className="mt-1 text-xs text-slate-500">Attempt {event.attempt} of {event.max_attempts} · {new Date(event.started_at).toLocaleString()}</p>
            {event.error_message && <p className="mt-1 text-xs text-red-700">This run did not complete. Open Chats to review retry options or take over.</p>}
          </div>
        </div>
      })}
    </div>
  </details>
}
