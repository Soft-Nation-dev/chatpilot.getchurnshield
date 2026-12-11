import * as React from 'react'
import { AlertCircle, Inbox, LoaderCircle, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export function Page({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('space-y-6 lg:space-y-8', className)} {...props} />
}

export function PageHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between', className)} {...props} />
}

export function PageHeading({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('min-w-0 space-y-1.5', className)} {...props} />
}

export function PageTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h1 className={cn('text-2xl font-bold tracking-[-0.025em] text-slate-950 sm:text-[1.75rem]', className)} {...props} />
}

export function PageDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('max-w-3xl text-sm leading-6 text-slate-600', className)} {...props} />
}

export function PageActions({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex shrink-0 flex-wrap items-center gap-2', className)} {...props} />
}

export function SectionCard({ className, ...props }: React.HTMLAttributes<HTMLElement>) {
  return <section className={cn('rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5 lg:p-6', className)} {...props} />
}

export function SectionHeading({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('mb-4 flex flex-wrap items-start justify-between gap-3', className)} {...props} />
}

type StatePanelProps = React.HTMLAttributes<HTMLDivElement> & {
  icon?: LucideIcon
  title: string
  description?: string
  action?: React.ReactNode
}

export function EmptyState({ icon: Icon = Inbox, title, description, action, className, ...props }: StatePanelProps) {
  return (
    <div className={cn('flex min-h-52 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-5 py-10 text-center', className)} {...props}>
      <span className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-400 shadow-sm"><Icon className="h-5 w-5" /></span>
      <h3 className="text-sm font-bold text-slate-900">{title}</h3>
      {description && <p className="mt-1.5 max-w-md text-sm leading-6 text-slate-500">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

export function ErrorState({ icon: Icon = AlertCircle, title, description, action, className, ...props }: StatePanelProps) {
  return (
    <div className={cn('flex min-h-52 flex-col items-center justify-center rounded-2xl border border-red-200 bg-red-50/50 px-5 py-10 text-center', className)} {...props}>
      <span className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl border border-red-200 bg-white text-red-600 shadow-sm"><Icon className="h-5 w-5" /></span>
      <h3 className="text-sm font-bold text-slate-950">{title}</h3>
      {description && <p className="mt-1.5 max-w-md text-sm leading-6 text-slate-600">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

export function LoadingState({ label = 'Loading…', className }: { label?: string; className?: string }) {
  return (
    <div className={cn('flex min-h-52 items-center justify-center rounded-2xl border border-slate-200/80 bg-white', className)} role="status">
      <div className="flex items-center gap-2.5 text-sm font-medium text-slate-500"><LoaderCircle className="h-5 w-5 animate-spin text-emerald-600" />{label}</div>
    </div>
  )
}
