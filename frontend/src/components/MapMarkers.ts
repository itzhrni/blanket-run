import L from 'leaflet';

function svgIcon(html: string, size: [number, number], anchor: [number, number]) {
  return L.divIcon({
    className: 'br-marker',
    html,
    iconSize: size,
    iconAnchor: anchor,
    popupAnchor: [0, -anchor[1]],
  });
}

export function createPointMarker(status: 'AVAILABLE' | 'CLAIMED' | 'PICKED_UP' | 'DELIVERED' | 'EMPTY', count: number) {
  const colors: Record<string, { bg: string; ring: string }> = {
    AVAILABLE: { bg: '#059669', ring: '#d1fae5' },
    CLAIMED: { bg: '#d97706', ring: '#fef3c7' },
    PICKED_UP: { bg: '#0284c7', ring: '#e0f2fe' },
    DELIVERED: { bg: '#64748b', ring: '#e2e8f0' },
    EMPTY: { bg: '#475569', ring: '#cbd5e1' },
  };
  const c = colors[status];
  const label = count > 0 ? String(count) : '•';
  return svgIcon(
    `<div style="
      width:34px;height:34px;border-radius:9999px;
      background:${c.bg};border:3px solid #ffffff;
      box-shadow:0 0 0 3px ${c.ring},0 4px 10px rgba(15,31,56,0.28);
      display:flex;align-items:center;justify-content:center;
      color:#fff;font-weight:700;font-size:12px;
    ">${label}</div>`,
    [34, 34],
    [17, 17]
  );
}

export function createShelterMarker(status: 'OPEN' | 'PARTIAL' | 'FULFILLED' | 'CANCELLED' | 'NONE') {
  const colors: Record<string, { bg: string; ring: string }> = {
    OPEN: { bg: '#e11d48', ring: '#ffe4e6' },
    PARTIAL: { bg: '#f59e0b', ring: '#fef3c7' },
    FULFILLED: { bg: '#10b981', ring: '#d1fae5' },
    CANCELLED: { bg: '#64748b', ring: '#e2e8f0' },
    NONE: { bg: '#0f1f38', ring: '#cbd5e1' },
  };
  const c = colors[status];
  return svgIcon(
    `<div style="
      width:34px;height:34px;border-radius:10px;
      background:${c.bg};border:3px solid #ffffff;
      box-shadow:0 0 0 3px ${c.ring},0 4px 10px rgba(15,31,56,0.28);
      display:flex;align-items:center;justify-content:center;color:#fff;
    ">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M3 10.5 12 3l9 7.5"/><path d="M5 10v10h14V10"/>
      </svg>
    </div>`,
    [34, 34],
    [17, 17]
  );
}

export function createStopMarker(
  num: number,
  type: 'pickup' | 'dropoff',
  done: boolean,
  lateRisk: boolean,
  isNew: boolean
) {
  let bg = type === 'pickup' ? '#0284c7' : '#ea580c';
  if (done) bg = '#64748b';
  else if (lateRisk) bg = '#e11d48';

  const halo = isNew ? '0 0 0 6px rgba(245,158,11,0.55),' : '';
  return svgIcon(
    `<div style="
      width:34px;height:34px;border-radius:9999px;
      background:${bg};border:3px solid #ffffff;
      box-shadow:${halo}0 4px 12px rgba(15,31,56,0.32);
      display:flex;align-items:center;justify-content:center;
      color:#fff;font-weight:800;font-size:13px;
    ">${done ? '✓' : num}</div>`,
    [34, 34],
    [17, 17]
  );
}

export function createStartMarker() {
  return svgIcon(
    `<div style="
      width:24px;height:24px;border-radius:9999px;
      background:#0f1f38;border:3px solid #fbbf24;
      box-shadow:0 4px 10px rgba(15,31,56,0.35);
      display:flex;align-items:center;justify-content:center;
    "><div style="width:6px;height:6px;border-radius:9999px;background:#fbbf24;"></div></div>`,
    [24, 24],
    [12, 12]
  );
}
