'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession, signOut } from 'next-auth/react';
import { useEffect, useState } from 'react';
import ThemeToggle from '@/components/ThemeToggle';

// Mobile: the daily pages sit in a bottom tab bar within thumb reach; settings
// and help keep an icon in the header next to the bell and messages, and
// everything else lives under "Mer".
const bottomTabHrefs = ['/', '/tid', '/lon', '/lonespecar'];
const bottomTabLabels: Record<string, string> = { '/': 'Hem', '/tid': 'Tid', '/lon': 'Lön', '/lonespecar': 'Lönespecar' };
const mobileHeaderHrefs = ['/hjalp', '/installningar'];

const navItems = [
  {
    href: '/',
    label: 'Dashboard',
    icon: (
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
      </svg>
    ),
  },
  {
    href: '/tid',
    label: 'Tidsregistrering',
    icon: (
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
  },
  {
    href: '/meddelanden',
    label: 'Meddelanden',
    icon: (
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
      </svg>
    ),
  },
  {
    href: '/notiser',
    label: 'Notiser',
    icon: (
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
      </svg>
    ),
  },
  {
    href: '/projekt',
    label: 'Projekt',
    icon: (
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
      </svg>
    ),
  },
  {
    href: '/rapporter',
    label: 'Rapporter',
    icon: (
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
      </svg>
    ),
  },
  {
    href: '/lon',
    label: 'Lön',
    icon: (
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
      </svg>
    ),
  },
  {
    href: '/lonespecar',
    label: 'Lönespecar',
    icon: (
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
      </svg>
    ),
  },
  {
    href: '/semester',
    label: 'Semester',
    icon: (
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
      </svg>
    ),
  },
  {
    href: '/statistik',
    label: 'Statistik',
    icon: (
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
      </svg>
    ),
  },
  {
    href: '/installningar',
    label: 'Inställningar',
    icon: (
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
  },
  {
    href: '/hjalp',
    label: 'Hjälp',
    icon: (
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
  },
];

const adminNavItem = {
  href: '/admin',
  label: 'Admin',
  icon: (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
    </svg>
  ),
};

async function hardReload() {
  if ('serviceWorker' in navigator) {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((r) => r.unregister()));
  }
  if ('caches' in window) {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
  }
  window.location.reload();
}

export default function Navigation() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const [menuOpen, setMenuOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [unreadNotices, setUnreadNotices] = useState(0);
  const loggedIn = !!session;

  // Unread-message badge: polled, refreshed on navigation, and on the event
  // the messages page fires after it has marked a conversation as read.
  useEffect(() => {
    if (!loggedIn) return;
    const refresh = () =>
      fetch('/api/messages?unread=1')
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => data && setUnread(data.unread))
        .catch(() => {});
    refresh();
    const timer = setInterval(refresh, 60_000);
    window.addEventListener('messages-read', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('messages-read', refresh);
    };
  }, [loggedIn, pathname]);

  // Same for the notification bell; the notices page fires notifications-read
  useEffect(() => {
    if (!loggedIn) return;
    const refresh = () =>
      fetch('/api/notifications?unread=1')
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => data && setUnreadNotices(data.unread))
        .catch(() => {});
    refresh();
    const timer = setInterval(refresh, 60_000);
    window.addEventListener('notifications-read', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('notifications-read', refresh);
    };
  }, [loggedIn, pathname]);

  if (!session) return null;

  const countFor = (href: string) =>
    href === '/meddelanden' ? unread : href === '/notiser' ? unreadNotices : 0;

  const badge = (href: string) =>
    countFor(href) > 0 ? (
      <span aria-hidden="true" className="ml-1 min-w-[1.25rem] px-1.5 py-0.5 rounded-full bg-red-500 text-white text-[10px] font-bold leading-none text-center">
        {countFor(href)}
      </span>
    ) : null;

  const allItems = session.user.role === 'admin' ? [...navItems, adminNavItem] : navItems;
  // The sheet skips the tabs; bell and messages stay too, as a second way in with their badges
  const moreItems = allItems.filter((item) => !bottomTabHrefs.includes(item.href));
  const moreActive = moreItems.some((item) => item.href === pathname);

  const linkClass = (href: string) =>
    `flex items-center gap-1.5 px-2 py-2 rounded-md text-sm font-medium whitespace-nowrap transition-colors ${
      pathname === href
        ? 'bg-white/15 text-white'
        : 'text-blue-100 hover:bg-white/10 hover:text-white'
    }`;

  const mobileLinkClass = (href: string) =>
    `flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
      pathname === href
        ? 'bg-white/15 text-white'
        : 'text-blue-100 hover:bg-white/10 hover:text-white'
    }`;

  return (
    <nav className="bg-slate-900 text-white shadow-md">
      <div className="max-w-[1800px] mx-auto px-4">
        <div className="flex items-center justify-between h-14">
          {/* Logo */}
          <div className="flex items-center gap-6 min-w-0">
            <Link href="/" className="flex items-center gap-2 font-bold text-base tracking-tight shrink-0">
              <div className="w-7 h-7 bg-blue-500 rounded-lg flex items-center justify-center">
                <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <span>Tidsrapport</span>
            </Link>
            <div className="hidden 2xl:flex items-center gap-0.5 min-w-0 overflow-x-auto scrollbar-none">
              {allItems.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={pathname === item.href ? 'page' : undefined}
                  aria-label={countFor(item.href) > 0 ? `${item.label}, ${countFor(item.href)} olästa` : undefined}
                  className={linkClass(item.href)}
                >
                  {item.label}
                  {badge(item.href)}
                </Link>
              ))}
            </div>
          </div>

          {/* User info */}
          <div className="hidden 2xl:flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-2 text-sm text-slate-300">
              <div className="w-7 h-7 bg-slate-700 rounded-full flex items-center justify-center text-xs font-bold text-white">
                {session.user.name?.charAt(0).toUpperCase()}
              </div>
              {session.user.name}
            </div>
            <ThemeToggle />
            <button
              onClick={hardReload}
              aria-label="Rensa cache och ladda om"
              title="Rensa cache och ladda om"
              className="text-xs text-slate-400 hover:text-white border border-slate-700 hover:border-slate-500 px-2.5 py-1 rounded-md transition-colors"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </button>
            <button
              onClick={() => signOut()}
              className="text-xs text-slate-400 hover:text-white border border-slate-700 hover:border-slate-500 px-2.5 py-1 rounded-md transition-colors"
            >
              Logga ut
            </button>
          </div>

          {/* Mobile: help, settings, notification bell and messages */}
          <div className="2xl:hidden flex items-center">
            {navItems
              .filter((item) => mobileHeaderHrefs.includes(item.href))
              .map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMenuOpen(false)}
                  aria-label={item.label}
                  aria-current={pathname === item.href ? 'page' : undefined}
                  title={item.label}
                  className={`p-1.5 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md transition-colors [&>svg]:h-5 [&>svg]:w-5 ${
                    pathname === item.href
                      ? 'bg-white/15 text-white'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  {item.icon}
                </Link>
              ))}
            <Link
              href="/notiser"
              onClick={() => setMenuOpen(false)}
              aria-label={unreadNotices > 0 ? `Notiser, ${unreadNotices} olästa` : 'Notiser'}
              title="Notiser"
              aria-current={pathname === '/notiser' ? 'page' : undefined}
              className={`relative p-1.5 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md transition-colors ${
                pathname === '/notiser'
                  ? 'bg-white/15 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
            >
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
              </svg>
              {unreadNotices > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[1.1rem] px-1 py-0.5 rounded-full bg-red-500 text-white text-[10px] font-bold leading-none text-center ring-2 ring-slate-900">
                  {unreadNotices}
                </span>
              )}
            </Link>
            <Link
              href="/meddelanden"
              onClick={() => setMenuOpen(false)}
              aria-label={unread > 0 ? `Meddelanden, ${unread} olästa` : 'Meddelanden'}
              aria-current={pathname === '/meddelanden' ? 'page' : undefined}
              className={`relative p-1.5 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md transition-colors ${
                pathname === '/meddelanden'
                  ? 'bg-white/15 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
            >
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
              </svg>
              {unread > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[1.1rem] px-1 py-0.5 rounded-full bg-red-500 text-white text-[10px] font-bold leading-none text-center ring-2 ring-slate-900">
                  {unread}
                </span>
              )}
            </Link>
          </div>
        </div>
      </div>

      {/* Mobile: "Mer" sheet above the tab bar */}
      {menuOpen && (
        <div className="2xl:hidden fixed inset-0 z-40" onClick={() => setMenuOpen(false)}>
          <div className="absolute inset-0 bg-slate-900/40" />
          <div
            className="absolute inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] bg-slate-900 rounded-t-2xl px-4 pt-3 pb-4 space-y-1 max-h-[70vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {moreItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMenuOpen(false)}
                aria-current={pathname === item.href ? 'page' : undefined}
                aria-label={countFor(item.href) > 0 ? `${item.label}, ${countFor(item.href)} olästa` : undefined}
                className={mobileLinkClass(item.href)}
              >
                {item.icon}
                {item.label}
                {badge(item.href)}
              </Link>
            ))}
            <div className="border-t border-slate-800 pt-3 mt-3 flex items-center justify-between">
              <span className="text-sm text-slate-300">Tema</span>
              <ThemeToggle />
            </div>
            <div className="border-t border-slate-800 pt-3 mt-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm text-slate-300">
                <div className="w-7 h-7 bg-slate-700 rounded-full flex items-center justify-center text-xs font-bold">
                  {session.user.name?.charAt(0).toUpperCase()}
                </div>
                {session.user.name}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={hardReload}
                  className="text-xs text-slate-400 hover:text-white border border-slate-700 hover:border-slate-500 px-2.5 py-1 rounded-md transition-colors flex items-center gap-1"
                >
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                  Uppdatera
                </button>
                <button
                  onClick={() => signOut()}
                  className="text-xs text-slate-400 hover:text-white border border-slate-700 hover:border-slate-500 px-2.5 py-1 rounded-md transition-colors"
                >
                  Logga ut
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mobile: bottom tab bar */}
      <div className="2xl:hidden fixed inset-x-0 bottom-0 z-50 bg-slate-900 border-t border-slate-800 pb-[env(safe-area-inset-bottom)]">
        <div className="flex h-16">
          {bottomTabHrefs.map((href) => {
            const item = navItems.find((i) => i.href === href)!;
            const active = pathname === href && !menuOpen;
            return (
              <Link
                key={href}
                href={href}
                onClick={() => setMenuOpen(false)}
                aria-current={active ? 'page' : undefined}
                className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-400 ${
                  active ? 'text-sky-300' : 'text-slate-400 hover:text-white'
                }`}
              >
                <span
                  className={`px-4 py-0.5 rounded-full transition-colors [&>svg]:w-6 [&>svg]:h-6 ${
                    active ? 'bg-sky-400/15' : ''
                  }`}
                >
                  {item.icon}
                </span>
                {bottomTabLabels[href]}
              </Link>
            );
          })}
          <button
            onClick={() => setMenuOpen(!menuOpen)}
            aria-expanded={menuOpen}
            className={`relative flex-1 min-w-0 flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-400 ${
              menuOpen || moreActive ? 'text-sky-300' : 'text-slate-400 hover:text-white'
            }`}
          >
            <span className={`px-4 py-0.5 rounded-full transition-colors ${menuOpen || moreActive ? 'bg-sky-400/15' : ''}`}>
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </span>
            Mer
          </button>
        </div>
      </div>
    </nav>
  );
}
