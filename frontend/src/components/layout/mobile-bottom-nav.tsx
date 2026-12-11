'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { LayoutDashboard, Menu, MessageSquareText, Sparkles, UserRoundSearch } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useSidebar } from './sidebar'

const items = [
  { href: '/dashboard', label: 'Home', icon: LayoutDashboard },
  { href: '/chats', label: 'Chats', icon: MessageSquareText },
  { href: '/leads', label: 'Leads', icon: UserRoundSearch },
  { href: '/content', label: 'Content', icon: Sparkles },
]

const activeRoute = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(`${href}/`)

export function MobileBottomNav() {
  const pathname = usePathname()
  const { setOpen } = useSidebar()

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-[110] border-t border-slate-200/80 bg-white/95 px-2 pb-[max(env(safe-area-inset-bottom),0.25rem)] pt-1.5 shadow-[0_-12px_32px_-24px_rgba(15,23,42,0.45)] backdrop-blur-xl md:hidden"
      aria-label="Quick navigation"
    >
      <div className="grid grid-cols-5">
        {items.map(item => {
          const active = activeRoute(pathname, item.href)
          const Icon = item.icon
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl px-1 text-[10px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500',
                active ? 'text-emerald-700' : 'text-slate-500',
              )}
            >
              <span className={cn('rounded-lg p-1', active && 'bg-emerald-50')}>
                <Icon className="h-5 w-5" />
              </span>
              {item.label}
            </Link>
          )
        })}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl px-1 text-[10px] font-semibold text-slate-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          <span className="rounded-lg p-1"><Menu className="h-5 w-5" /></span>
          More
        </button>
      </div>
    </nav>
  )
}
