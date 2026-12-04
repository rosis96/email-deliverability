"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { useWorkspace } from "@/lib/workspace";
import { useTheme } from "./theme";
import { Icon } from "./icons";

type NavItem = { href: string; label: string; icon: string; workspace?: boolean };

/** Sidebar sections. `workspace: true` pages read the header's workspace switcher. */
const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: "Operate",
    items: [
      { href: "/overview", label: "All workspaces", icon: "reports" },
      { href: "/email-accounts", label: "Dashboard", icon: "overview", workspace: true },
      { href: "/campaigns", label: "Campaigns", icon: "activity", workspace: true },
      { href: "/batches", label: "Batches", icon: "batches", workspace: true },
    ],
  },
  {
    section: "Plan",
    items: [{ href: "/infrastructure", label: "Infrastructure", icon: "server" }],
  },
  {
    section: "Admin",
    items: [
      { href: "/integrations", label: "Integrations", icon: "integrations" },
      { href: "/settings", label: "Settings", icon: "settings" },
    ],
  },
];

const ALL = NAV.flatMap((s) => s.items);
const isActive = (pathname: string, href: string) => pathname === href || pathname.startsWith(href + "/");

function initials(name?: string | null) {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

function Brand({ compact }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[var(--accent)] to-[#7c3aed] text-xs font-bold text-white shadow-sm">
        RC
      </div>
      {!compact && (
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold leading-tight">RevCadence</div>
          <div className="truncate text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
            Deliverability OS
          </div>
        </div>
      )}
    </div>
  );
}

function NavLinks({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav className="flex-1 overflow-y-auto px-2.5 py-3">
      {NAV.map((group) => (
        <div key={group.section} className="mb-4">
          {collapsed ? (
            <div className="mx-3 mb-2 border-t border-[var(--border)]" />
          ) : (
            <div className="mb-1 px-3 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-faint)]">
              {group.section}
            </div>
          )}
          {group.items.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                title={item.label}
                onClick={onNavigate}
                className={`group relative mb-0.5 flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition ${
                  active
                    ? "bg-[var(--accent-soft)] font-medium text-[var(--accent-text)]"
                    : "text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                } ${collapsed ? "justify-center" : ""}`}
              >
                {active && <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-[var(--accent)]" />}
                <Icon name={item.icon} size={18} className="shrink-0" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function WorkspaceSwitcher() {
  const { workspaces, workspaceId, setWorkspaceId, loading } = useWorkspace();
  return (
    <label className="relative flex items-center">
      <span className="pointer-events-none absolute left-2.5 text-[var(--text-faint)]">
        <Icon name="workspaces" size={15} />
      </span>
      <select
        value={workspaceId}
        onChange={(e) => setWorkspaceId(e.target.value)}
        disabled={loading || !workspaces.length}
        className="h-9 max-w-[16rem] appearance-none truncate rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] py-1 pl-8 pr-8 text-sm font-medium text-[var(--text)] outline-none transition hover:border-[var(--text-faint)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] disabled:opacity-60 sm:max-w-xs"
        aria-label="Workspace"
      >
        {loading && <option value="">Loading workspaces…</option>}
        {!loading && !workspaces.length && <option value="">No connected workspaces</option>}
        {workspaces.map((w) => (
          <option key={w.workspace_id} value={w.workspace_id}>
            {w.name ?? w.workspace_id}
            {w.code ? ` (${w.code})` : ""}
          </option>
        ))}
      </select>
      <span className="pointer-events-none absolute right-2.5 rotate-90 text-[var(--text-faint)]">
        <Icon name="chevron" size={14} />
      </span>
    </label>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  // Remember the collapsed sidebar between visits.
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reading a client-only preference after mount
      setCollapsed(localStorage.getItem("revcadence_sidebar") === "collapsed");
    } catch {
      /* ignore */
    }
  }, []);
  const toggleCollapsed = () =>
    setCollapsed((c) => {
      try {
        localStorage.setItem("revcadence_sidebar", c ? "open" : "collapsed");
      } catch {
        /* ignore */
      }
      return !c;
    });

  const page = ALL.find((n) => isActive(pathname, n.href));

  return (
    <div className="flex min-h-screen">
      {/* Desktop sidebar */}
      <aside
        className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] transition-[width] duration-200 lg:flex ${
          collapsed ? "w-[68px]" : "w-60"
        }`}
      >
        <div className={`flex h-14 items-center border-b border-[var(--border)] ${collapsed ? "justify-center" : "px-4"}`}>
          <Brand compact={collapsed} />
        </div>
        <NavLinks collapsed={collapsed} />
        <button
          onClick={toggleCollapsed}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className={`flex items-center gap-2 border-t border-[var(--border)] px-4 py-3 text-xs text-[var(--text-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)] ${
            collapsed ? "justify-center" : ""
          }`}
        >
          <Icon name="chevron" size={16} className={collapsed ? "" : "rotate-180"} />
          {!collapsed && "Collapse"}
        </button>
      </aside>

      {/* Mobile sidebar */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
          <aside className="relative flex h-full w-64 flex-col border-r border-[var(--border)] bg-[var(--surface)] shadow-2xl">
            <div className="flex h-14 items-center justify-between border-b border-[var(--border)] px-4">
              <Brand />
              <button
                onClick={() => setMobileOpen(false)}
                className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
                title="Close menu"
              >
                <Icon name="x" size={18} />
              </button>
            </div>
            <NavLinks collapsed={false} onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-[var(--border)] bg-[var(--surface)]/85 px-4 backdrop-blur sm:px-6">
          <button
            onClick={() => setMobileOpen(true)}
            className="rounded-lg p-2 text-[var(--text-muted)] hover:bg-[var(--surface-2)] lg:hidden"
            title="Open menu"
          >
            <Icon name="menu" size={18} />
          </button>
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <span className="hidden text-[var(--text-faint)] sm:inline">RevCadence</span>
            <span className="hidden text-[var(--text-faint)] sm:inline">/</span>
            <span className="truncate font-medium">{page?.label ?? "Dashboard"}</span>
          </div>

          <div className="ml-auto flex items-center gap-2">
            {page?.workspace && <WorkspaceSwitcher />}
            <button
              onClick={toggle}
              title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              className="rounded-lg p-2 text-[var(--text-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
            >
              <Icon name={theme === "dark" ? "sun" : "moon"} size={18} />
            </button>
            <div className="flex items-center gap-2.5 border-l border-[var(--border)] pl-3">
              <div
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-2)] text-xs font-semibold text-[var(--text-muted)] ring-1 ring-[var(--border)]"
                title={user?.email ?? undefined}
              >
                {initials(user?.name)}
              </div>
              <div className="hidden text-right md:block">
                <div className="text-xs font-medium leading-tight">{user?.name}</div>
                <div className="text-[10px] text-[var(--text-faint)]">{user?.role_label}</div>
              </div>
              <button
                onClick={logout}
                title="Log out"
                className="rounded-lg p-2 text-[var(--text-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              >
                <Icon name="logout" size={18} />
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1500px] flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
