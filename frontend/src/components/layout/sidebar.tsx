'use client'

import Image from 'next/image'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Bot,
  Building2,
  CreditCard,
  FileCheck2,
  FolderOpen,
  LayoutDashboard,
  LogOut,
  MessageSquareText,
  Search,
  Settings,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Users,
  UserRoundSearch,
  X,
  type LucideIcon,
} from 'lucide-react'
import { createContext, useContext, useState } from 'react'
import { useAuth } from '@/context/auth-context'
import { cn } from '@/lib/utils'

interface SidebarContextType {
  open: boolean
  setOpen: (open: boolean) => void
}

type NavItem = {
  href: string
  label: string
  icon: LucideIcon
  roles?: string[]
}

type NavGroup = {
  label: string
  items: NavItem[]
}

const SidebarContext = createContext<SidebarContextType>({
  open: false,
  setOpen: () => undefined,
})

export function useSidebar() {
  return useContext(SidebarContext)
}

export function SidebarProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <SidebarContext.Provider value={{ open, setOpen }}>
      {children}
    </SidebarContext.Provider>
  )
}

const navGroups: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { href: '/chats', label: 'Chats', icon: MessageSquareText },
      { href: '/contacts', label: 'Contacts', icon: Users },
      { href: '/leads', label: 'Leads', icon: UserRoundSearch },
    ],
  },
  {
    label: 'Growth',
    items: [
      { href: '/buyer-finder', label: 'Buyer Finder', icon: Search },
      { href: '/automation', label: 'Content Automation', icon: Bot },
      { href: '/content', label: 'Content Approval', icon: FileCheck2 },
    ],
  },
  {
    label: 'Assets',
    items: [
      { href: '/properties', label: 'Property Vault', icon: Building2 },
      { href: '/media', label: 'Media Library', icon: FolderOpen },
    ],
  },
  {
    label: 'Workspace',
    items: [
      { href: '/team', label: 'Team', icon: Users, roles: ['owner', 'manager'] },
      { href: '/billing', label: 'Plans & Billing', icon: CreditCard, roles: ['owner'] },
      { href: '/settings/social', label: 'Social accounts', icon: Share2 },
      { href: '/setup', label: 'Setup', icon: SlidersHorizontal },
      { href: '/settings', label: 'Settings', icon: Settings },
    ],
  },
]

function isCurrentRoute(pathname: string, href: string) {
  if (href === '/settings') return pathname === href
  return pathname === href || pathname.startsWith(`${href}/`)
}

function Brand() {
  return (
    <Link
      href="/dashboard"
      className="group flex min-w-0 items-center gap-3 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-emerald-100 bg-white shadow-sm transition-transform group-hover:scale-[1.03]">
        <Image src="/logo-mark.svg" alt="" width={32} height={32} priority />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[15px] font-bold tracking-tight text-slate-950">
          GetChurnShield
        </span>
        <span className="block truncate text-[11px] font-medium text-slate-500">
          AI sales workspace
        </span>
      </span>
    </Link>
  )
}

function SidebarContent({ mobile = false }: { mobile?: boolean }) {
  const pathname = usePathname()
  const { setOpen } = useSidebar()
  const { user, logout } = useAuth()

  return (
    <>
      <div className="flex h-[72px] shrink-0 items-center justify-between border-b border-slate-200/70 px-4 lg:px-5">
        <Brand />
        {mobile && (
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-3 py-4" aria-label="Main navigation">
        <div className="space-y-5">
          {navGroups.map(group => {
            const visibleItems = group.items.filter(
              item => !item.roles || (user?.role && item.roles.includes(user.role)),
            )
            if (!visibleItems.length) return null

            return (
              <section key={group.label} aria-labelledby={`nav-${group.label.toLowerCase()}`}>
                <p
                  id={`nav-${group.label.toLowerCase()}`}
                  className="mb-1.5 px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400"
                >
                  {group.label}
                </p>
                <div className="space-y-1">
                  {visibleItems.map(item => {
                    const active = isCurrentRoute(pathname, item.href)
                    const Icon = item.icon
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setOpen(false)}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'relative flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500',
                          active
                            ? 'bg-emerald-50 text-emerald-800'
                            : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-950',
                        )}
                      >
                        {active && (
                          <motion.span
                            layoutId="sidebar-active"
                            className="absolute inset-y-2 left-0 w-1 rounded-r-full bg-emerald-600"
                            transition={{ type: 'spring', bounce: 0.15, duration: 0.35 }}
                          />
                        )}
                        <Icon className={cn('h-[18px] w-[18px] shrink-0', active && 'text-emerald-600')} />
                        <span className="truncate">{item.label}</span>
                      </Link>
                    )
                  })}
                </div>
              </section>
            )
          })}
        </div>
      </nav>

      <div className="shrink-0 border-t border-slate-200/70 p-3">
        <Link
          href="/setup"
          onClick={() => setOpen(false)}
          className="flex items-start gap-3 rounded-xl border border-emerald-100 bg-emerald-50/70 p-3 transition-colors hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
            <Sparkles className="h-4 w-4" />
          </span>
          <span className="min-w-0">
            <span className="block text-xs font-bold text-emerald-950">Workspace setup</span>
            <span className="mt-0.5 block text-[11px] leading-4 text-emerald-800/70">
              Review connections and AI readiness
            </span>
          </span>
        </Link>
        <button
          type="button"
          onClick={() => {
            setOpen(false)
            logout()
          }}
          className="mt-2 flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-sm font-semibold text-slate-500 transition-colors hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
        >
          <LogOut className="h-[18px] w-[18px]" />
          Sign out
        </button>
      </div>
    </>
  )
}

export function Sidebar() {
  const { open, setOpen } = useSidebar()

  return (
    <>
      <aside className="hidden w-64 shrink-0 border-r border-slate-200/70 bg-white/90 backdrop-blur-xl md:flex md:flex-col">
        <SidebarContent />
      </aside>

      <AnimatePresence>
        {open && (
          <>
            <motion.button
              type="button"
              aria-label="Close navigation"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[140] bg-slate-950/45 backdrop-blur-[2px] md:hidden"
              onClick={() => setOpen(false)}
            />
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              className="fixed inset-y-0 left-0 z-[150] flex w-[min(20rem,calc(100vw-2rem))] flex-col bg-white shadow-2xl md:hidden"
              aria-label="Mobile navigation"
            >
              <SidebarContent mobile />
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  )
}
