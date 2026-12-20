import { Activity } from 'lucide-react';
import type { EventItem } from '../api/types';

function eventDotColor(type: EventItem['type']): string {
  switch (type) {
    case 'BUNDLE_CREATED':
      return 'bg-emerald-400';
    case 'BUNDLE_CLAIMED':
      return 'bg-amber-400';
    case 'CLAIM_REJECTED':
      return 'bg-rose-400';
    case 'NEED_CREATED':
      return 'bg-rose-400';
    case 'NEED_UPDATED':
      return 'bg-orange-400';
    case 'RUN_PLANNED':
      return 'bg-sky-400';
    case 'RUN_REPLANNED':
      return 'bg-amber-300';
    case 'STOP_COMPLETED':
      return 'bg-emerald-300';
    default:
      return 'bg-slate-400';
  }
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return '';
  }
}

export function EventTicker({ events }: { events: EventItem[] }) {
  const recent = [...events].reverse().slice(0, 6);

  return (
    <div className="rounded-2xl bg-navy-900 px-4 py-3 text-slate-100 shadow-lg">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-4">
        <div className="flex shrink-0 items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-400">
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-amber-400" />
          </span>
          <Activity className="h-3.5 w-3.5" />
          Live Feed
        </div>

        <div className="flex min-w-0 flex-1 items-center gap-3 overflow-x-auto pb-0.5">
          {recent.length === 0 ? (
            <span className="text-sm text-slate-400">
              Waiting for volunteer activity...
            </span>
          ) : (
            recent.map((ev) => (
              <div
                key={ev.id}
                className="animate-ticker-pop flex shrink-0 items-center gap-2 rounded-xl bg-white/8 px-3 py-1.5 text-xs ring-1 ring-white/10"
              >
                <span className={`h-2 w-2 rounded-full ${eventDotColor(ev.type)}`} />
                <span className="font-medium text-white">{ev.message}</span>
                <span className="font-mono text-[10px] text-slate-400">
                  {formatTime(ev.ts)}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
