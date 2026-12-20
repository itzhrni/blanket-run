import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import {
  Camera,
  Flame,
  LayoutDashboard,
  MessageSquareText,
  Route,
  UserCircle2,
  Zap,
} from 'lucide-react';
import type { StoredVolunteer } from '../hooks/useVolunteer';

interface LayoutProps {
  children: ReactNode;
  volunteer: StoredVolunteer | null;
  apiMode: 'mock' | 'live';
  onOpenJoin: () => void;
}

const NAV_ITEMS = [
  { to: '/', label: 'Board', icon: LayoutDashboard, end: true },
  { to: '/stock', label: 'Add stock', icon: Camera, end: false },
  { to: '/needs', label: 'Needs', icon: MessageSquareText, end: false },
  { to: '/race', label: 'Race demo', icon: Zap, end: false },
  { to: '/run', label: 'My run', icon: Route, end: false },
];

export function Layout({ children, volunteer, apiMode, onOpenJoin }: LayoutProps) {
  return (
    <div className="flex min-h-screen flex-col bg-[#eef2f6]">
      <header className="sticky top-0 z-40 bg-navy-900 text-white shadow-lg">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex shrink-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-orange-600 text-navy-950 shadow-sm">
              <Flame className="h-5 w-5" />
            </div>
            <div className="leading-tight">
              <div className="flex items-center gap-2 whitespace-nowrap">
                <span className="text-lg font-extrabold tracking-tight text-white">
                  Blanket Run
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                    apiMode === 'live'
                      ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40'
                      : 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-300/40'
                  }`}
                >
                  {apiMode === 'live' ? 'Live' : 'Mock'}
                </span>
              </div>
              <p className="hidden whitespace-nowrap text-xs text-slate-300 sm:block">
                Winter shelter dispatch · Delhi
              </p>
            </div>
          </div>

          <nav className="hidden items-center gap-1 lg:flex" aria-label="Primary">
            {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-semibold transition ${
                    isActive
                      ? 'bg-amber-500 text-navy-950 shadow-sm'
                      : 'text-slate-200 hover:bg-white/10 hover:text-white'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                {label}
              </NavLink>
            ))}
          </nav>

          <button
            type="button"
            onClick={onOpenJoin}
            className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-white/10 px-3 py-2 text-sm font-semibold text-white ring-1 ring-white/15 transition hover:bg-white/20"
            title="Switch volunteer"
          >
            <UserCircle2 className="h-4 w-4 text-amber-300" />
            <span className="max-w-[120px] truncate">
              {volunteer ? volunteer.name : 'Join'}
            </span>
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-28 pt-5 sm:px-6 lg:pb-8">
        {children}
      </main>

      {/* Mobile bottom nav */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 flex items-center justify-around border-t border-slate-200 bg-white/95 px-2 py-2 backdrop-blur lg:hidden"
      >
        {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              `flex flex-col items-center gap-0.5 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition ${
                isActive ? 'bg-amber-100 text-orange-700' : 'text-slate-500'
              }`
            }
          >
            <Icon className="h-5 w-5" />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
