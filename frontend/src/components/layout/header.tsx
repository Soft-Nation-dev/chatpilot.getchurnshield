"use client";

import Link from "next/link";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, CheckCheck, LogOut, Menu } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { useSidebar } from "./sidebar";
import { Button } from "@/components/ui/button";
import api from "@/lib/api";

type Notification = {
  id: number;
  type: string;
  severity: "info" | "success" | "warning" | "error";
  title: string;
  message: string;
  entity: string | null;
  entity_id: string | null;
  read_at: string | null;
  created_at: string;
};

const notificationHref = (notification: Notification) => {
  if (notification.entity === "content") return "/content";
  if (notification.entity === "media") return "/media";
  if (notification.entity === "chat") return "/chats";
  if (notification.entity === "property") return "/properties";
  return "/dashboard";
};

const severityDot: Record<Notification["severity"], string> = {
  info: "bg-blue-500",
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  error: "bg-red-500",
};

export function Header() {
  const { user, logout } = useAuth();
  const { setOpen } = useSidebar();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  const [openNotifications, setOpenNotifications] = useState(false);
  const notificationRef = useRef<HTMLDivElement>(null);
  const companyId = user?.company_id;

  const loadNotifications = useCallback(async () => {
    if (!companyId) return;
    try {
      const response = await api.get(`/companies/${companyId}/notifications`, {
        params: { take: 20 },
      });
      setNotifications(response.data.items || []);
      setUnread(response.data.unread || 0);
    } catch {
      // Notifications must never interrupt the rest of the dashboard.
    }
  }, [companyId]);

  useEffect(() => {
    loadNotifications();
    const interval = window.setInterval(loadNotifications, 30000);
    return () => window.clearInterval(interval);
  }, [loadNotifications]);

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!notificationRef.current?.contains(event.target as Node)) {
        setOpenNotifications(false);
      }
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const markRead = async (notification: Notification) => {
    if (!companyId || notification.read_at) return;
    setNotifications((current) =>
      current.map((item) =>
        item.id === notification.id
          ? { ...item, read_at: new Date().toISOString() }
          : item,
      ),
    );
    setUnread((current) => Math.max(0, current - 1));
    try {
      await api.put(
        `/companies/${companyId}/notifications/${notification.id}/read`,
      );
    } catch {
      loadNotifications();
    }
  };

  const markAllRead = async () => {
    if (!companyId || !unread) return;
    setNotifications((current) =>
      current.map((item) => ({
        ...item,
        read_at: item.read_at || new Date().toISOString(),
      })),
    );
    setUnread(0);
    try {
      await api.put(`/companies/${companyId}/notifications/read-all`);
    } catch {
      loadNotifications();
    }
  };

  return (
    <header className="relative isolate z-[120] flex h-[60px] shrink-0 items-center justify-between border-b border-slate-200/70 bg-white/90 px-3 backdrop-blur-xl sm:px-4 md:h-[72px] lg:px-6">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 md:hidden"
          aria-label="Open navigation"
        >
          <Menu className="h-5 w-5" />
        </button>
        <Link href="/dashboard" className="flex items-center gap-2 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 md:hidden">
          <span className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-xl border border-emerald-100 bg-white shadow-sm">
            <Image src="/logo-mark.svg" alt="" width={29} height={29} priority />
          </span>
          <span className="hidden text-sm font-bold tracking-tight text-slate-950 min-[390px]:block">GetChurnShield</span>
        </Link>
        <div className="hidden md:block" />
      </div>
      <div className="flex items-center gap-1.5 sm:gap-3">
        <div ref={notificationRef} className="relative">
          <button
            type="button"
            onClick={() => setOpenNotifications((value) => !value)}
            className="relative flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}
          >
            <Bell className="h-[18px] w-[18px]" />
            {unread > 0 && (
              <span className="absolute -right-1 -top-1 flex min-h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold leading-none text-white">
                {unread > 9 ? "9+" : unread}
              </span>
            )}
          </button>

          {openNotifications && (
            <div className="fixed inset-x-3 bottom-[calc(72px+env(safe-area-inset-bottom))] top-[68px] z-[170] flex w-auto flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:absolute sm:inset-auto sm:right-0 sm:top-12 sm:max-h-[min(36rem,calc(100vh-6rem))] sm:w-96">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Background activity
                  </p>
                  <p className="text-xs text-slate-500">
                    {unread
                      ? `${unread} unread update${unread === 1 ? "" : "s"}`
                      : "You are up to date"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={markAllRead}
                  disabled={!unread}
                  className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 disabled:text-slate-300"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  Mark all read
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto sm:max-h-[28rem]">
                {notifications.length ? (
                  notifications.map((notification) => (
                    <Link
                      key={notification.id}
                      href={notificationHref(notification)}
                      onClick={() => {
                        markRead(notification);
                        setOpenNotifications(false);
                      }}
                      className={`block border-b border-slate-50 px-4 py-3 transition-colors hover:bg-slate-50 ${notification.read_at ? "" : "bg-emerald-50/40"}`}
                    >
                      <div className="flex items-start gap-3">
                        <span
                          className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${severityDot[notification.severity] || severityDot.info}`}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-slate-900">
                            {notification.title}
                          </p>
                          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-500">
                            {notification.message}
                          </p>
                          <p className="mt-1.5 text-[11px] text-slate-400">
                            {new Date(notification.created_at).toLocaleString()}
                          </p>
                        </div>
                      </div>
                    </Link>
                  ))
                ) : (
                  <div className="px-5 py-10 text-center text-sm text-slate-500">
                    Background updates will appear here.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-700 text-sm font-bold text-white shadow-sm">
            {user?.company_name?.charAt(0)?.toUpperCase() || "U"}
          </div>
          <div className="hidden lg:block">
            <p className="text-sm font-medium text-foreground leading-none">
              {user?.company_name}
            </p>
            <p className="text-xs capitalize text-muted-foreground mt-0.5">
              {user?.role} · {user?.phone}
            </p>
          </div>
        </div>
        <div className="hidden h-6 w-px bg-slate-200 sm:block" />
        <Button
          variant="ghost"
          size="icon"
          onClick={logout}
          className="rounded-xl text-slate-500 transition-all hover:bg-red-50 hover:text-red-600"
          aria-label="Sign out"
          title="Sign out"
        >
          <LogOut className="h-[18px] w-[18px]" />
        </Button>
      </div>
    </header>
  );
}
