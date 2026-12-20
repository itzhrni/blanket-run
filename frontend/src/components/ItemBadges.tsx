import type { ItemCounts } from '../api/types';

const ITEM_META: Array<{ key: keyof ItemCounts; label: string; plural: string; className: string }> = [
  { key: 'blanket', label: 'blanket', plural: 'blankets', className: 'bg-amber-50 text-amber-900 ring-amber-200' },
  { key: 'jacket', label: 'jacket', plural: 'jackets', className: 'bg-sky-50 text-sky-900 ring-sky-200' },
  { key: 'sweater', label: 'sweater', plural: 'sweaters', className: 'bg-orange-50 text-orange-900 ring-orange-200' },
  { key: 'other', label: 'other', plural: 'other items', className: 'bg-slate-100 text-slate-700 ring-slate-200' },
];

export function ItemBadges({ items, compact = false }: { items: ItemCounts; compact?: boolean }) {
  const entries = ITEM_META.map((m) => ({ ...m, count: items[m.key] ?? 0 })).filter(
    (e) => e.count > 0
  );

  if (entries.length === 0) {
    return <span className="text-xs text-slate-400">No items</span>;
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {entries.map((e) => (
        <span
          key={e.key}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-medium ring-1 ${
            compact ? 'text-[11px]' : 'text-xs'
          } ${e.className}`}
        >
          <span className="font-bold tabular-nums">{e.count}</span>
          <span>{e.count === 1 ? e.label : e.plural}</span>
        </span>
      ))}
    </div>
  );
}
