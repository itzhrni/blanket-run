import type { ItemCounts } from './types';

export const ITEM_KEYS: Array<keyof ItemCounts> = [
  'blanket',
  'jacket',
  'sweater',
  'other',
];

export const SAKET_COORDS = { lat: 28.5245, lng: 77.2066 };
export const DELHI_CENTER: [number, number] = [28.625, 77.18];

export function totalItems(items?: ItemCounts | null): number {
  if (!items) return 0;
  return (
    (items.blanket ?? 0) +
    (items.jacket ?? 0) +
    (items.sweater ?? 0) +
    (items.other ?? 0)
  );
}

export function normalizeItems(items?: ItemCounts | null): Required<ItemCounts> {
  return {
    blanket: Math.max(0, Math.round(items?.blanket ?? 0)),
    jacket: Math.max(0, Math.round(items?.jacket ?? 0)),
    sweater: Math.max(0, Math.round(items?.sweater ?? 0)),
    other: Math.max(0, Math.round(items?.other ?? 0)),
  };
}

export function subtractItems(a: ItemCounts, b: ItemCounts): Required<ItemCounts> {
  return {
    blanket: Math.max(0, (a.blanket ?? 0) - (b.blanket ?? 0)),
    jacket: Math.max(0, (a.jacket ?? 0) - (b.jacket ?? 0)),
    sweater: Math.max(0, (a.sweater ?? 0) - (b.sweater ?? 0)),
    other: Math.max(0, (a.other ?? 0) - (b.other ?? 0)),
  };
}

export function addItems(a: ItemCounts, b: ItemCounts): Required<ItemCounts> {
  return {
    blanket: (a.blanket ?? 0) + (b.blanket ?? 0),
    jacket: (a.jacket ?? 0) + (b.jacket ?? 0),
    sweater: (a.sweater ?? 0) + (b.sweater ?? 0),
    other: (a.other ?? 0) + (b.other ?? 0),
  };
}

export function formatItemsPhrase(items: ItemCounts): string {
  const parts: string[] = [];
  const label = (n: number, s: string, p: string) => `${n} ${n === 1 ? s : p}`;
  if ((items.blanket ?? 0) > 0) parts.push(label(items.blanket!, 'blanket', 'blankets'));
  if ((items.jacket ?? 0) > 0) parts.push(label(items.jacket!, 'jacket', 'jackets'));
  if ((items.sweater ?? 0) > 0) parts.push(label(items.sweater!, 'sweater', 'sweaters'));
  if ((items.other ?? 0) > 0) parts.push(label(items.other!, 'other item', 'other items'));
  return parts.length > 0 ? parts.join(', ') : '0 items';
}

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function shortId(prefix: string): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${prefix}_${out}`;
}

export function formatDeadline(iso: string): string {
  try {
    const d = new Date(iso);
    const diffMin = Math.round((d.getTime() - Date.now()) / 60000);
    const clock = d.toLocaleTimeString('en-IN', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
    if (diffMin < 0) return `Past due (${clock})`;
    if (diffMin < 60) return `In ${diffMin}m (${clock})`;
    const hrs = Math.floor(diffMin / 60);
    const rem = diffMin % 60;
    return rem > 0 ? `In ${hrs}h ${rem}m (${clock})` : `In ${hrs}h (${clock})`;
  } catch {
    return iso;
  }
}

export function toDatetimeLocalValue(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date(Date.now() + 3 * 3600 * 1000);
  if (Number.isNaN(d.getTime())) {
    return toDatetimeLocalValue(new Date(Date.now() + 3 * 3600 * 1000).toISOString());
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}
