'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/format';
import { ROLE_LABELS } from '@/lib/format';
import { navForRole, navItemFor, type NavGroup } from '@/lib/nav';
import { useAuth } from '@/lib/auth';
import { Icon } from './icon';

function initials(name: string | undefined): string {
  if (!name) return '?';
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}

export function Shell({ children }: { children: React.ReactNode }) {
  const { user, status, logout, logoutAll } = useAuth();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMobileOpen(false);
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  if (status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-ink-50" role="status">
        <div className="flex flex-col items-center gap-3 text-ink-500">
          <span className="h-8 w-8 animate-spin rounded-full border-2 border-ink-200 border-t-brand-600" />
          <p className="text-sm">Loading your workspace…</p>
        </div>
      </div>
    );
  }

  const groups: NavGroup[] = navForRole(user?.role);
  const current = navItemFor(pathname);

  return (
    <div className="min-h-screen bg-ink-50">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:shadow-float"
      >
        Skip to content
      </a>

      {mobileOpen ? (
        <button
          type="button"
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-40 bg-ink-950/40 lg:hidden"
        />
      ) : null}

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex w-[var(--sidebar-width)] flex-col border-r border-ink-200 bg-white transition-transform duration-200 lg:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
        aria-label="Primary navigation"
      >
        <div className="flex h-16 items-center justify-between border-b border-ink-100 px-4">
          <Link href="/dashboard" className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-brand-600 text-base font-bold text-white">
              S
            </span>
            <span>
              <span className="block text-sm font-semibold tracking-tight text-ink-950">SupplySphere</span>
              <span className="block text-[10px] uppercase tracking-wider text-ink-400">Operations platform</span>
            </span>
          </Link>
          <button
            type="button"
            className="rounded p-1.5 text-ink-400 hover:bg-ink-100 lg:hidden"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        <nav className="scrollbar-none flex-1 overflow-y-auto px-3 py-4">
          {groups.map((group) => (
            <div key={group.label} className="mb-5">
              <p className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-wider text-ink-400">
                {group.label}
              </p>
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        title={item.description}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition',
                          active
                            ? 'bg-brand-50 font-medium text-brand-800'
                            : 'text-ink-600 hover:bg-ink-50 hover:text-ink-900',
                        )}
                      >
                        <Icon
                          name={item.icon}
                          size={17}
                          className={active ? 'text-brand-600' : 'text-ink-400 group-hover:text-ink-600'}
                        />
                        <span className="truncate">{item.label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-ink-100 p-3">
          <div className="rounded-lg bg-ink-50 px-3 py-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-400">Signed in as</p>
            <p className="mt-0.5 truncate text-xs font-medium text-ink-800">{user?.fullName}</p>
            <p className="truncate text-[11px] text-ink-500">{user ? ROLE_LABELS[user.role] : ''}</p>
          </div>
        </div>
      </aside>

      <div className="lg:pl-[var(--sidebar-width)]">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-ink-200 bg-white/90 px-4 backdrop-blur sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg border border-ink-200 p-1.5 text-ink-600 hover:bg-ink-50 lg:hidden"
              aria-label="Open navigation"
            >
              <Icon name="menu" size={18} />
            </button>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink-900">{current?.label ?? 'SupplySphere'}</p>
              <p className="hidden truncate text-xs text-ink-500 sm:block">
                {current?.description ?? 'Procurement, warehouse and production operations'}
              </p>
            </div>
          </div>

          <div className="relative flex items-center gap-2" ref={menuRef}>
            <Link
              href="/scanner"
              className="hidden items-center gap-1.5 rounded-lg border border-ink-200 px-2.5 py-1.5 text-xs font-medium text-ink-600 transition hover:bg-ink-50 sm:inline-flex"
            >
              <Icon name="scan" size={14} /> Scan
            </Link>
            <button
              type="button"
              onClick={() => setMenuOpen((value) => !value)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              className="flex items-center gap-2 rounded-lg border border-ink-200 py-1 pl-1 pr-2.5 transition hover:bg-ink-50"
            >
              <span className="grid h-7 w-7 place-items-center rounded-md bg-brand-600 text-[11px] font-semibold text-white">
                {initials(user?.fullName)}
              </span>
              <span className="hidden text-left sm:block">
                <span className="block max-w-36 truncate text-xs font-medium text-ink-900">{user?.fullName}</span>
                <span className="block text-[10px] text-ink-500">{user ? ROLE_LABELS[user.role] : ''}</span>
              </span>
              <Icon name="chevronRight" size={12} className="rotate-90 text-ink-400" />
            </button>

            {menuOpen ? (
              <div
                role="menu"
                className="absolute right-0 top-12 w-60 overflow-hidden rounded-xl border border-ink-200 bg-white shadow-float"
              >
                <div className="border-b border-ink-100 px-3 py-2.5">
                  <p className="truncate text-xs font-medium text-ink-900">{user?.fullName}</p>
                  <p className="truncate text-[11px] text-ink-500">{user?.email}</p>
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void logout()}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink-700 hover:bg-ink-50"
                >
                  <Icon name="logout" size={15} /> Sign out
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void logoutAll()}
                  className="flex w-full items-center gap-2 border-t border-ink-100 px-3 py-2 text-left text-sm text-rose-700 hover:bg-rose-50"
                >
                  <Icon name="lock" size={15} /> Sign out everywhere
                </button>
              </div>
            ) : null}
          </div>
        </header>

        <main id="main-content" className="mx-auto w-full max-w-[90rem] px-4 py-6 sm:px-6 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
