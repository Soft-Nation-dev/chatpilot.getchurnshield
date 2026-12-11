'use client'

import Link from 'next/link'
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import {
  CalendarClock,
  CheckCircle2,
  Clock3,
  Facebook,
  Instagram,
  Loader2,
  Play,
  Save,
  ShieldCheck,
  Sparkles,
  Warehouse,
} from 'lucide-react'
import { useAuth } from '@/context/auth-context'
import api from '@/lib/api'
import { getErrorMessage } from '@/lib/error'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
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

type AutomationSettings = {
  enabled: boolean
  posts_per_day: number
  posting_times: string[] | null
  posting_days: number[] | null
  platforms: string
  approval_required: boolean
  auto_publish_enabled: boolean
  property_ratio: number
  min_reuse_days: number
  timezone: string
}

const defaults: AutomationSettings = {
  enabled: false,
  posts_per_day: 2,
  posting_times: ['09:00', '18:00'],
  posting_days: [1, 2, 3, 4, 5, 6, 7],
  platforms: 'facebook,instagram',
  approval_required: true,
  auto_publish_enabled: false,
  property_ratio: 100,
  min_reuse_days: 14,
  timezone: 'Africa/Lagos',
}

const weekdays = [
  [1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun'],
] as const

function Toggle({ checked, onChange, label, description, disabled = false }: { checked: boolean; onChange: (value: boolean) => void; label: string; description: string; disabled?: boolean }) {
  return <label className={disabled ? 'flex min-h-24 cursor-not-allowed items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 opacity-70' : 'flex min-h-24 cursor-pointer items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 transition-colors hover:border-emerald-200'}>
    <span><span className="block text-sm font-semibold text-slate-900">{label}</span><span className="mt-1 block text-xs leading-relaxed text-slate-500">{description}</span></span>
    <button type="button" role="switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)} className={`relative mt-0.5 h-7 w-12 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 ${checked ? 'bg-emerald-500' : 'bg-slate-300'}`}><span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-6' : 'translate-x-1'}`} /></button>
  </label>
}

export default function ContentAutomationPage() {
  const { user } = useAuth()
  const companyId = user?.company_id
  const [settings, setSettings] = useState<AutomationSettings>(defaults)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    if (!companyId) return
    try {
      const response = await api.get(`/companies/${companyId}/content-automation`)
      setSettings({ ...defaults, ...response.data })
    } catch (cause) {
      setError(getErrorMessage(cause, 'Could not load content automation settings.'))
    } finally {
      setLoading(false)
    }
  }, [companyId])

  useEffect(() => { load() }, [load])

  const selectedPlatforms = useMemo(() => settings.platforms.split(',').map(item => item.trim()), [settings.platforms])
  const times = [...(settings.posting_times || defaults.posting_times || [])]
  while (times.length < settings.posts_per_day) times.push(['09:00', '18:00', '20:00'][times.length])

  const update = <K extends keyof AutomationSettings>(key: K, value: AutomationSettings[K]) => {
    setSettings(current => ({ ...current, [key]: value }))
  }

  const togglePlatform = (platform: string) => {
    const next = selectedPlatforms.includes(platform)
      ? selectedPlatforms.filter(item => item !== platform)
      : [...selectedPlatforms, platform]
    if (!next.length) return
    update('platforms', ['facebook', 'instagram'].filter(item => next.includes(item)).join(','))
  }

  const toggleDay = (day: number) => {
    const current = settings.posting_days || []
    if (current.includes(day) && current.length === 1) return
    update('posting_days', current.includes(day) ? current.filter(item => item !== day) : [...current, day].sort())
  }

  const save = async (event?: FormEvent) => {
    event?.preventDefault()
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const payload = {
        ...settings,
        ...(user?.role === 'owner'
          ? {
              approval_required: !settings.auto_publish_enabled,
              auto_publish_enabled: settings.auto_publish_enabled,
            }
          : { approval_required: undefined, auto_publish_enabled: undefined }),
        posting_times: times.slice(0, settings.posts_per_day),
        posting_days: settings.posting_days || defaults.posting_days,
      }
      const response = await api.put(`/companies/${companyId}/content-automation`, payload)
      setSettings({ ...defaults, ...response.data })
      setNotice(settings.auto_publish_enabled
        ? 'Automation settings saved. New posts will be approved for automatic publishing at their scheduled times.'
        : 'Automation settings saved. Every generated post will remain a draft until approved.')
      return true
    } catch (cause) {
      setError(getErrorMessage(cause, 'Could not save automation settings.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const runNow = async () => {
    setRunning(true)
    setError('')
    setNotice('')
    try {
      if (!(await save())) return
      const response = await api.post(`/companies/${companyId}/content-automation/run-now`)
      const created = Number(response.data?.created || 0)
      const skipped = Array.isArray(response.data?.skipped) ? response.data.skipped : []
      setNotice([
        created
          ? `${created} draft${created === 1 ? '' : 's'} created. Open Content Approval to review them.`
          : 'The upcoming time slots already have drafts, or a required content source is missing.',
        ...skipped,
      ].join(' '))
    } catch (cause) {
      setError(getErrorMessage(cause, 'Could not generate the automatic content plan. Make sure the Vault has an available property with an image.'))
    } finally {
      setRunning(false)
    }
  }

  if (loading) return <LoadingState label="Loading automation settings…" />

  return <Page>
    <PageHeader>
      <PageHeading>
        <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-violet-700"><CalendarClock className="h-4 w-4" />Content engine</div>
        <PageTitle>Content automation</PageTitle>
        <PageDescription>Choose the schedule and safety rules. GetChurnShield prepares balanced, media-led drafts for review.</PageDescription>
      </PageHeading>
      <PageActions className="grid w-full grid-cols-2 sm:flex sm:w-auto">
        <Link href="/properties" className={buttonVariants({ variant: 'outline', className: 'w-full sm:w-auto' })}><Warehouse className="mr-2 h-4 w-4" />Property Vault</Link>
        <Link href="/content" className={buttonVariants({ className: 'w-full sm:w-auto' })}>Review drafts</Link>
      </PageActions>
    </PageHeader>

    {(error || notice) && <div className={`rounded-xl border px-4 py-3 text-sm ${error ? 'border-red-200 bg-red-50 text-red-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>{error || notice}</div>}

    <section className="grid gap-3 md:grid-cols-3">
      {[{ icon: Warehouse, title: '1. Property listing', text: 'Uses verified facts and media from an available Property Vault listing.' }, { icon: Sparkles, title: '2. Business profile', text: 'Builds trust from the business description saved during setup.' }, { icon: ShieldCheck, title: '3. Buyer education', text: 'Adds a useful real-estate tip, FAQ, process guide, or myth-buster when you choose three posts.' }].map(item => <div key={item.title} className="rounded-2xl border border-slate-200/70 bg-white p-5 shadow-sm"><item.icon className="h-5 w-5 text-emerald-600" /><h3 className="mt-4 text-sm font-semibold text-slate-900">{item.title}</h3><p className="mt-2 text-xs leading-relaxed text-slate-500">{item.text}</p></div>)}
    </section>

    <form onSubmit={save} className="space-y-6">
      <SectionCard>
        <SectionHeading><div><h3 className="font-semibold text-slate-900">Safety and status</h3><p className="mt-1 text-sm text-slate-500">Decide whether drafts wait for approval or publish automatically.</p></div></SectionHeading>
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <Toggle checked={settings.enabled} onChange={value => update('enabled', value)} label="Automatic draft planning" description="When enabled, ChatPilot prepares each day’s posts shortly after 00:00 in your company time zone." />
          <Toggle checked={settings.auto_publish_enabled} onChange={value => update('auto_publish_enabled', value)} disabled={user?.role !== 'owner'} label="Automatic publishing" description="Owner-only. When enabled, new generated posts are approved and published at their scheduled times. Leave OFF for manual review." />
          <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" /><span><span className="block text-sm font-semibold text-emerald-900">{settings.auto_publish_enabled ? 'Automatic publishing is enabled' : 'Manual approval is enabled'}</span><span className="mt-1 block text-xs leading-relaxed text-emerald-700">{settings.auto_publish_enabled ? 'New automatic posts will be approved by the scheduler and published at their scheduled times.' : 'Generated posts remain drafts until an owner or manager approves them.'}</span></span></div>
        </div>
      </SectionCard>

      <SectionCard>
        <SectionHeading><div><h3 className="font-semibold text-slate-900">Posting schedule</h3><p className="mt-1 text-sm text-slate-500">Times use the company time zone. Today’s drafts are prepared after midnight and unapproved automatic drafts expire at the next midnight.</p></div></SectionHeading>
        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <div className="space-y-2"><Label htmlFor="posts-per-day">Posts per day</Label><select id="posts-per-day" value={settings.posts_per_day} onChange={event => update('posts_per_day', Number(event.target.value))} className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"><option value={2}>2 posts: property + profile</option><option value={3}>3 posts: property + profile + education</option></select></div>
          <div className="space-y-2"><Label htmlFor="timezone">Time zone</Label><Input id="timezone" value={settings.timezone} onChange={event => update('timezone', event.target.value)} placeholder="Africa/Lagos" /></div>
        </div>
        <div className="mt-5 space-y-2"><Label>Posting times</Label><div className="grid gap-3 sm:grid-cols-3">{times.slice(0, settings.posts_per_day).map((time, index) => <div key={index} className="relative"><Clock3 className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" /><Input type="time" value={time} onChange={event => { const next = [...times]; next[index] = event.target.value; update('posting_times', next) }} className="pl-9" /></div>)}</div></div>
        <div className="mt-5 space-y-2"><Label>Posting days</Label><div className="grid grid-cols-4 gap-2 sm:flex sm:flex-wrap">{weekdays.map(([day, label]) => { const selected = (settings.posting_days || []).includes(day); return <button key={day} type="button" aria-pressed={selected} onClick={() => toggleDay(day)} className={`h-11 min-w-12 rounded-xl border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${selected ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-slate-200 text-slate-500 hover:border-slate-300'}`}>{label}</button> })}</div></div>
      </SectionCard>

      <SectionCard>
        <SectionHeading><div><h3 className="font-semibold text-slate-900">Content selection</h3><p className="mt-1 text-sm text-slate-500">Control destinations and how quickly a property can return to the content pool.</p></div></SectionHeading>
        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <div className="space-y-2"><Label>Platforms</Label><div className="grid grid-cols-2 gap-2"><button type="button" aria-pressed={selectedPlatforms.includes('facebook')} onClick={() => togglePlatform('facebook')} className={`inline-flex h-11 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-medium ${selectedPlatforms.includes('facebook') ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-500'}`}><Facebook className="h-4 w-4" />Facebook{selectedPlatforms.includes('facebook') && <CheckCircle2 className="h-3.5 w-3.5" />}</button><button type="button" aria-pressed={selectedPlatforms.includes('instagram')} onClick={() => togglePlatform('instagram')} className={`inline-flex h-11 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-medium ${selectedPlatforms.includes('instagram') ? 'border-pink-300 bg-pink-50 text-pink-700' : 'border-slate-200 text-slate-500'}`}><Instagram className="h-4 w-4" />Instagram{selectedPlatforms.includes('instagram') && <CheckCircle2 className="h-3.5 w-3.5" />}</button></div></div>
          <div className="space-y-2"><Label htmlFor="reuse">Minimum days before reusing a property</Label><Input id="reuse" type="number" min="0" max="90" value={settings.min_reuse_days} onChange={event => update('min_reuse_days', Number(event.target.value))} /></div>
          <div className="space-y-2 lg:col-span-2"><Label>Daily content mix</Label><div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">The first slot uses a Property Vault listing, the second uses your saved business profile, and the optional third slot teaches a useful real-estate topic. Sources are fixed so each day stays balanced.</div></div>
        </div>
      </SectionCard>

      <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 -mx-4 flex flex-col-reverse gap-2 border-y border-slate-200 bg-white/95 p-3 shadow-[0_-8px_24px_rgba(15,23,42,0.08)] backdrop-blur sm:static sm:mx-0 sm:flex-row sm:justify-end sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none"><Button type="submit" variant="outline" className="w-full sm:w-auto" disabled={saving || running}>{saving && !running ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}Save settings</Button><Button type="button" className="w-full sm:w-auto" onClick={runNow} disabled={saving || running}>{running ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />}Generate next plan now</Button></div>
    </form>
  </Page>
}
