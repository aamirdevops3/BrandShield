import React, { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate, Navigate, Link } from "react-router-dom";
import {
  BarChart3,
  Bell,
  Building2,
  ChevronDown,
  FileSignature,
  Image as ImageIcon,
  LayoutDashboard,
  LogOut,
  Menu,
  Radar,
  ScanSearch,
  Settings,
  ShieldCheck,
  Tag,
  X,
  UserCircle2,
  ExternalLink,
} from "lucide-react";
import { Logo } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";
import { Badge, Button, Spinner } from "./ui";
import { useSession } from "../lib/session";
import { api } from "../lib/api";
import { initials, timeAgo } from "../lib/format";

const NAV = [
  { group: "Workspace", items: [
    { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { to: "/brands", label: "Brands", icon: Tag },
    { to: "/assets", label: "Asset library", icon: ImageIcon },
    { to: "/scans", label: "Scan centre", icon: Radar },
    { to: "/detections", label: "Detection review", icon: ScanSearch },
    { to: "/requests", label: "Takedown requests", icon: FileSignature },
  ]},
  { group: "Insights", items: [
    { to: "/reports", label: "Reports", icon: BarChart3 },
    { to: "/settings", label: "Settings", icon: Settings },
  ]},
];

function NavItem({ to, label, icon: Icon, onNavigate }: { to: string; label: string; icon: React.ElementType; onNavigate?: () => void }) {
  return (
    <NavLink
      to={to}
      onClick={onNavigate}
      className={({ isActive }) =>
        `group flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium transition ${
          isActive
            ? "bg-gradient-to-r from-indigo-500/30 via-violet-500/15 to-cyan-400/10 text-white ring-1 ring-inset ring-indigo-400/40 shadow-[0_0_22px_-6px_rgba(99,102,241,0.7)]"
            : "text-slate-400 hover:bg-white/5 hover:text-slate-100"
        }`
      }
    >
      {({ isActive }) => (
        <>
          <Icon className={`h-4 w-4 ${isActive ? "text-cyan-300 drop-shadow-[0_0_6px_rgba(34,211,238,0.8)]" : "text-slate-500 group-hover:text-slate-300"}`} aria-hidden />
          {label}
        </>
      )}
    </NavLink>
  );
}

function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<any[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const ref = useRef<HTMLDivElement>(null);

  const load = async () => {
    try {
      const data = await api<{ notifications: any[]; unread: number }>("/notifications");
      setItems(data.notifications);
      setUnread(data.unread);
    } catch {
      /* notifications are non-critical */
    }
  };

  useEffect(() => {
    void load();
    const interval = window.setInterval(load, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  const markAll = async () => {
    setLoading(true);
    try {
      await api("/notifications/read-all", { method: "POST" });
      setUnread(0);
      setItems((current) => current.map((item) => ({ ...item, read_at: item.read_at ?? new Date().toISOString() })));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="relative rounded-lg border border-slate-200 bg-white p-2 text-slate-500 transition hover:text-ink-900"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}
        aria-expanded={open}
      >
        <Bell className="h-4 w-4" aria-hidden />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-600 px-1 text-[9px] font-bold text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 rounded-xl border border-slate-200 bg-white shadow-lift animate-fade-in">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Notifications</p>
            {unread > 0 && (
              <button type="button" onClick={markAll} disabled={loading} className="text-[11px] font-semibold text-brand-700 hover:underline">
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-80 overflow-y-auto scrollbar-thin">
            {items.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-slate-400">Nothing yet. Review assignments and updates will appear here.</p>
            ) : (
              items.slice(0, 12).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={async () => {
                    setOpen(false);
                    if (!item.read_at) {
                      await api(`/notifications/${item.id}/read`, { method: "POST" }).catch(() => null);
                      setUnread((value) => Math.max(0, value - 1));
                    }
                    if (item.link) navigate(item.link);
                  }}
                  className={`block w-full border-b border-slate-50 px-4 py-3 text-left transition hover:bg-slate-50 ${
                    item.read_at ? "opacity-70" : ""
                  }`}
                >
                  <p className="text-xs font-semibold text-ink-900">{item.title}</p>
                  {item.body && <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-slate-500">{item.body}</p>}
                  <p className="mt-1 text-[10px] text-slate-400">{timeAgo(item.created_at)}</p>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function AppShell() {
  const { user, current, memberships, tenantId, selectTenant, logout, loading, tenantLoading, error, singleCompany } = useSession();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-ink-950">
        <div className="flex flex-col items-center gap-3 text-slate-400">
          <Spinner className="text-brand-300" />
          <p className="text-xs">Restoring your workspace…</p>
        </div>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (singleCompany && memberships.length === 0) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-ink-950 p-6">
        <div className="max-w-sm rounded-xl border border-white/10 bg-white/5 p-6 text-center">
          <Logo inverted />
          <h1 className="mt-5 text-sm font-semibold text-white">No workspace access</h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-400">
            {user.email} is not a member of the company workspace. Ask an administrator to invite you.
          </p>
          <Button
            className="mt-5"
            tone="secondary"
            onClick={async () => {
              await logout();
              navigate("/login");
            }}
          >
            Sign out
          </Button>
        </div>
      </div>
    );
  }
  if (
    memberships.length === 0 &&
    !(user.isPlatformAdmin && location.pathname.startsWith("/admin"))
  ) {
    return <Navigate to="/onboarding" replace />;
  }

  const sidebar = (
    <div className="flex h-full flex-col bg-ink-950">
      <div className="flex items-center justify-between px-4 py-5">
        <Logo inverted />
        <button type="button" className="rounded p-1 text-slate-400 lg:hidden" onClick={() => setMobileOpen(false)} aria-label="Close navigation">
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
      <div className="mx-3 mb-4 rounded-lg border border-white/10 bg-white/5 px-3 py-2.5">
        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">{singleCompany ? "Company" : "Organization"}</p>
        <p className="mt-1 truncate text-sm font-semibold text-white">
          {current?.tenant.name ?? (user.isPlatformAdmin ? "Platform administration" : "Loading…")}
        </p>
        {current && (
          <div className="mt-1.5 flex items-center gap-2">
            <span className="inline-flex items-center rounded bg-brand-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-brand-200 ring-1 ring-inset ring-brand-400/20">
              {current.roleLabel}
            </span>
            {!singleCompany && <span className="text-[10px] text-slate-500">{current.plan.name}</span>}
          </div>
        )}
        {!current && user.isPlatformAdmin && (
          <span className="mt-1.5 inline-flex rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-200 ring-1 ring-inset ring-violet-400/20">
            Platform admin
          </span>
        )}
      </div>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-4 scrollbar-thin" aria-label="Main navigation">
        {current &&
          NAV.map((group) => (
            <div key={group.group}>
              <p className="mb-1.5 px-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-600">{group.group}</p>
              <div className="space-y-0.5">
                {group.items.map((item) => (
                  <NavItem key={item.to} {...item} onNavigate={() => setMobileOpen(false)} />
                ))}
              </div>
            </div>
          ))}
        {!current && (
          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3 text-[10px] leading-relaxed text-slate-500">
            This account has no tenant membership. The platform console shows aggregate operations only and cannot open customer content.
          </div>
        )}
        {user.isPlatformAdmin && !singleCompany && (
          <div>
            <p className="mb-1.5 px-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-600">Platform</p>
            <NavItem to="/admin" label="Admin console" icon={ShieldCheck} onNavigate={() => setMobileOpen(false)} />
          </div>
        )}
      </nav>
      <div className="border-t border-white/10 p-3">
        <div className="rounded-lg bg-white/5 p-2.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-500/20 text-[11px] font-bold text-brand-200">
              {initials(user.displayName)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-white">{user.displayName}</p>
              <p className="truncate text-[10px] text-slate-500">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={async () => {
                await logout();
                navigate("/login");
              }}
              className="rounded p-1.5 text-slate-500 transition hover:bg-white/10 hover:text-white"
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>
        <p className="mt-2.5 px-1 text-[9px] leading-relaxed text-slate-600">
          AI finds potential infringement. Humans verify it. This workspace does not provide legal advice.
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-sand-50 app-bg">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 lg:block">{sidebar}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-ink-950/60" onClick={() => setMobileOpen(false)} aria-hidden />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] shadow-lift">{sidebar}</aside>
        </div>
      )}
      <div className="lg:pl-60">
        <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-sand-50/90 backdrop-blur no-print">
          <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 lg:hidden"
                aria-label="Open navigation"
              >
                <Menu className="h-4 w-4" aria-hidden />
              </button>
              <div className="hidden items-center gap-2 text-xs text-slate-500 sm:flex">
                <Building2 className="h-3.5 w-3.5 text-slate-400" aria-hidden />
                {singleCompany ? (
                  <span className="text-xs font-semibold text-ink-800">{current?.tenant.name ?? ""}</span>
                ) : memberships.length > 0 ? (
                  <select
                    value={tenantId ?? ""}
                    onChange={(event) => {
                      selectTenant(event.target.value);
                      navigate("/dashboard");
                    }}
                    className="max-w-56 cursor-pointer rounded border-none bg-transparent py-1 pr-6 text-xs font-semibold text-ink-800 focus:ring-0"
                    aria-label="Switch organization"
                  >
                    {memberships.map((membership) => (
                      <option key={membership.tenant_id} value={membership.tenant_id}>
                        {membership.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-xs font-semibold text-ink-800">Platform console</span>
                )}
              </div>
              <div className="sm:hidden">
                <p className="truncate text-xs font-semibold text-ink-900">{current?.tenant.name ?? "Platform console"}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {current && !["active", "trialing"].includes(current.tenant.status) && (
                <Badge tone="red">Read-only · {current.tenant.status}</Badge>
              )}
              {current && <NotificationBell />}
              <ThemeToggle />
              <div className="relative">
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg border border-slate-200 bg-white px-2 py-1.5 transition hover:border-slate-300">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-ink-900 text-[10px] font-bold text-white">
                      {initials(user.displayName)}
                    </span>
                    <span className="hidden text-xs font-semibold text-ink-800 sm:inline">{user.displayName.split(" ")[0]}</span>
                    <ChevronDown className="h-3 w-3 text-slate-400" aria-hidden />
                  </summary>
                  <div className="absolute right-0 z-50 mt-2 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lift animate-fade-in">
                    <div className="border-b border-slate-100 px-2.5 py-2">
                      <p className="text-xs font-semibold text-ink-900">{user.displayName}</p>
                      <p className="truncate text-[10px] text-slate-500">{user.email}</p>
                      {!user.emailVerifiedAt && <p className="mt-1 text-[10px] font-semibold text-amber-700">Email not verified</p>}
                    </div>
                    <Link to="/settings/security" className="mt-1 flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-slate-600 hover:bg-slate-50">
                      <UserCircle2 className="h-3.5 w-3.5" aria-hidden /> Account security
                    </Link>
                    <button
                      type="button"
                      onClick={async () => {
                        await logout();
                        navigate("/login");
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-600 hover:bg-slate-50"
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden /> Sign out
                    </button>
                  </div>
                </details>
              </div>
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-6 sm:py-8">
          {tenantLoading && !current ? (
            <div className="flex items-center justify-center py-24">
              <Spinner />
            </div>
          ) : error ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              {error}{" "}
              <button type="button" className="font-semibold underline" onClick={() => window.location.reload()}>
                Reload
              </button>
            </div>
          ) : (
            <Outlet />
          )}
          <footer className="mt-12 border-t border-slate-200 pt-5 text-[10px] leading-relaxed text-slate-400 no-print">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>
                BrandShield emails takedown requests to the owner, submits them to your takedown Google Form and tracks them; it cannot guarantee removal.
              </p>
              <Link to="/legal" className="inline-flex items-center gap-1 hover:text-slate-600">
                Legal and limitations <ExternalLink className="h-3 w-3" aria-hidden />
              </Link>
            </div>
          </footer>
        </main>
      </div>
    </div>
  );
}
