import seedData from '../../../contract/seed.json';
import {
  ApiError,
  ClaimConflictError,
  type Board,
  type Bundle,
  type EventItem,
  type ItemCounts,
  type Need,
  type NeedDraft,
  type NeedParseResult,
  type PhotoAnalysis,
  type Point,
  type Run,
  type Shelter,
  type Stop,
  type Volunteer,
} from './types';
import {
  addItems,
  formatItemsPhrase,
  haversineKm,
  ITEM_KEYS,
  normalizeItems,
  shortId,
  subtractItems,
  totalItems,
} from './utils';

export const SAMPLE_MESSAGES: string[] = seedData.sampleMessages;
export const DEMO_RACE_BUNDLE_ID: string = seedData.demoRaceBundleId;

const JOIN_CODE = 'WINTER26';

let mockAiMode: 'bedrock' | 'fallback' = 'bedrock';

export function getMockAiMode(): 'bedrock' | 'fallback' {
  return mockAiMode;
}

export function setMockAiMode(mode: 'bedrock' | 'fallback'): void {
  mockAiMode = mode;
}

interface MockState {
  points: Point[];
  shelters: Shelter[];
  bundles: Bundle[];
  needs: Need[];
  runs: Run[];
  volunteers: Volunteer[];
  events: EventItem[];
}

function nowIso(): string {
  return new Date().toISOString();
}

function createInitialState(): MockState {
  const baseMs = Date.now();
  const points: Point[] = seedData.points.map((p) => ({ ...p }));
  const shelters: Shelter[] = seedData.shelters.map((s) => ({ ...s }));
  const bundles: Bundle[] = seedData.bundles.map((b, i) => ({
    id: b.id,
    pointId: b.pointId,
    items: normalizeItems(b.items),
    status: 'AVAILABLE',
    claimedBy: null,
    claimedByName: null,
    source: b.source as Bundle['source'],
    createdAt: new Date(baseMs - (seedData.bundles.length - i) * 180000).toISOString(),
    version: 1,
  }));

  const needs: Need[] = seedData.needs.map((n, i) => {
    const createdAt = new Date(baseMs - (seedData.needs.length - i) * 240000).toISOString();
    return {
      id: n.id,
      shelterId: n.shelterId,
      items: normalizeItems(n.items),
      itemsDelivered: { blanket: 0, jacket: 0, sweater: 0, other: 0 },
      deadline: new Date(baseMs + n.deadlineInMinutes * 60000).toISOString(),
      status: 'OPEN',
      rawMessage: n.rawMessage,
      createdAt,
      updatedAt: createdAt,
      version: 1,
    };
  });

  const events: EventItem[] = [
    {
      id: shortId('ev'),
      ts: new Date(baseMs - 420000).toISOString(),
      type: 'BUNDLE_CREATED',
      message: 'Seeded 5 donation bundles across 4 Delhi collection desks',
    },
    {
      id: shortId('ev'),
      ts: new Date(baseMs - 300000).toISOString(),
      type: 'NEED_CREATED',
      message: 'Kashmere Gate Night Shelter needs 30 blankets before tonight',
      refs: { needId: 'nd_seed1', shelterId: 'sh_kashmere' },
    },
    {
      id: shortId('ev'),
      ts: new Date(baseMs - 180000).toISOString(),
      type: 'NEED_CREATED',
      message: 'Connaught Place Rain Basera needs 15 blankets and 5 jackets',
      refs: { needId: 'nd_seed2', shelterId: 'sh_cp' },
    },
  ];

  const volunteers: Volunteer[] = [
    { id: 'vol_riya', name: 'Riya' },
    { id: 'vol_kabir', name: 'Kabir' },
  ];

  return { points, shelters, bundles, needs, runs: [], volunteers, events };
}

const state: MockState = createInitialState();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pushEvent(
  type: EventItem['type'],
  message: string,
  refs?: Record<string, string>
): EventItem {
  const ev: EventItem = {
    id: shortId('ev'),
    ts: nowIso(),
    type,
    message,
    refs,
  };
  state.events.push(ev);
  if (state.events.length > 200) {
    state.events.splice(0, state.events.length - 200);
  }
  return ev;
}

function getPoint(pointId: string): Point | undefined {
  return state.points.find((p) => p.id === pointId);
}

function getShelter(shelterId: string): Shelter | undefined {
  return state.shelters.find((s) => s.id === shelterId);
}

function getBundleCoords(bundle: Bundle): { lat: number; lng: number } {
  const pt = getPoint(bundle.pointId);
  return pt ? { lat: pt.lat, lng: pt.lng } : { lat: 28.62, lng: 77.2 };
}

function clone<T>(val: T): T {
  return structuredClone(val);
}

function getAllocatedInOtherActiveRuns(excludeRunId?: string): Map<string, ItemCounts> {
  const map = new Map<string, ItemCounts>();
  for (const run of state.runs) {
    if (run.id === excludeRunId || run.status === 'DONE') continue;
    for (const stop of run.stops) {
      if (stop.type === 'dropoff' && !stop.done && stop.needId) {
        const prev = map.get(stop.needId) ?? {};
        map.set(stop.needId, addItems(prev, stop.items));
      }
    }
  }
  return map;
}

function nearestNeighbor<T extends { lat: number; lng: number }>(
  start: { lat: number; lng: number },
  list: T[]
): T[] {
  const remaining = [...list];
  const ordered: T[] = [];
  let cur = start;
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = haversineKm(cur.lat, cur.lng, remaining[i].lat, remaining[i].lng);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const next = remaining.splice(bestIdx, 1)[0];
    ordered.push(next);
    cur = { lat: next.lat, lng: next.lng };
  }
  return ordered;
}

function computeEtas(
  start: { lat: number; lng: number },
  stops: Stop[],
  baseTimeMs: number,
  initialEtaMin = 0
): Stop[] {
  let cur = start;
  let elapsed = initialEtaMin;
  return stops.map((stop, idx) => {
    if (stop.done) {
      cur = { lat: stop.lat, lng: stop.lng };
      return { ...stop, idx };
    }
    const km = haversineKm(cur.lat, cur.lng, stop.lat, stop.lng);
    const travelMin = Math.max(2, Math.round((km / 20) * 60));
    elapsed += travelMin + 5;
    cur = { lat: stop.lat, lng: stop.lng };

    let lateRisk = false;
    if (stop.type === 'dropoff' && stop.needId) {
      const need = state.needs.find((n) => n.id === stop.needId);
      if (need) {
        lateRisk = baseTimeMs + elapsed * 60000 > new Date(need.deadline).getTime();
      }
    }
    return { ...stop, idx, etaMin: elapsed, lateRisk };
  });
}

function allocateCarriedToNeeds(
  lastPickupPos: { lat: number; lng: number },
  carried: Required<ItemCounts>,
  excludeRunId?: string
): { dropoffStops: Stop[]; unallocated: Required<ItemCounts> } {
  const allocatedElsewhere = getAllocatedInOtherActiveRuns(excludeRunId);
  const openNeeds = state.needs
    .filter((n) => n.status === 'OPEN' || n.status === 'PARTIAL')
    .map((n) => {
      const shelter = getShelter(n.shelterId);
      const otherAlloc = allocatedElsewhere.get(n.id) ?? {};
      const remaining = subtractItems(
        subtractItems(n.items, n.itemsDelivered),
        otherAlloc
      );
      return { need: n, shelter, remaining };
    })
    .filter((entry) => entry.shelter && totalItems(entry.remaining) > 0);

  openNeeds.sort((a, b) => {
    const dt = new Date(a.need.deadline).getTime() - new Date(b.need.deadline).getTime();
    if (dt !== 0) return dt;
    const da = haversineKm(lastPickupPos.lat, lastPickupPos.lng, a.shelter!.lat, a.shelter!.lng);
    const db = haversineKm(lastPickupPos.lat, lastPickupPos.lng, b.shelter!.lat, b.shelter!.lng);
    return da - db;
  });

  const pool: Required<ItemCounts> = { ...carried };
  const rawDropoffs: Array<Stop & { lat: number; lng: number }> = [];

  for (const entry of openNeeds) {
    const alloc: Required<ItemCounts> = { blanket: 0, jacket: 0, sweater: 0, other: 0 };
    for (const k of ITEM_KEYS) {
      const take = Math.min(pool[k], entry.remaining[k]);
      alloc[k] = take;
      pool[k] -= take;
    }
    if (totalItems(alloc) > 0 && entry.shelter) {
      rawDropoffs.push({
        idx: 0,
        type: 'dropoff',
        placeId: entry.shelter.id,
        bundleId: null,
        needId: entry.need.id,
        name: entry.shelter.name,
        lat: entry.shelter.lat,
        lng: entry.shelter.lng,
        items: alloc,
        etaMin: 0,
        done: false,
        lateRisk: false,
      });
    }
  }

  return {
    dropoffStops: nearestNeighbor(lastPickupPos, rawDropoffs),
    unallocated: pool,
  };
}

function buildExplanation(stops: Stop[], unallocated: ItemCounts): string {
  const pickups = stops.filter((s) => s.type === 'pickup');
  const dropoffs = stops.filter((s) => s.type === 'dropoff');
  const lateCount = dropoffs.filter((s) => s.lateRisk).length;
  const firstShelter = dropoffs[0]?.name ?? 'the nearest shelter';
  const totalCarried = pickups.reduce((sum, s) => sum + totalItems(s.items), 0);

  let text = `Route collects ${totalCarried} item${totalCarried === 1 ? '' : 's'} across ${
    pickups.length
  } nearest pickup${pickups.length === 1 ? '' : 's'} and prioritizes ${firstShelter} first based on deadline urgency.`;
  if (lateCount > 0) {
    text += ` Heads up: ${lateCount} dropoff${lateCount === 1 ? '' : 's'} carry a late risk based on current Delhi traffic estimates.`;
  } else if (dropoffs.length > 0) {
    text += ` All ${dropoffs.length} shelter dropoff${dropoffs.length === 1 ? '' : 's'} are estimated to arrive before deadline.`;
  }
  const leftover = totalItems(unallocated);
  if (leftover > 0) {
    text += ` ${formatItemsPhrase(unallocated)} remain unallocated on the van for newly reported needs.`;
  }
  return text;
}

function pointToSegmentDistanceKm(
  p: { lat: number; lng: number },
  routePoints: Array<{ lat: number; lng: number }>
): number {
  let minDist = Infinity;
  for (const rp of routePoints) {
    const d = haversineKm(p.lat, p.lng, rp.lat, rp.lng);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

function performReplan(run: Run, reason?: string): Run {
  const doneStops = run.stops.filter((s) => s.done);
  const pendingPickups = run.stops.filter((s) => !s.done && s.type === 'pickup');
  const basePos =
    doneStops.length > 0
      ? { lat: doneStops[doneStops.length - 1].lat, lng: doneStops[doneStops.length - 1].lng }
      : { lat: run.start.lat, lng: run.start.lng };

  // Compute carried items: picked up minus already dropped off + pending pickups
  let carried: Required<ItemCounts> = { blanket: 0, jacket: 0, sweater: 0, other: 0 };
  for (const s of run.stops) {
    if (s.type === 'pickup') carried = addItems(carried, s.items);
    if (s.type === 'dropoff' && s.done) carried = subtractItems(carried, s.items);
  }

  let addedPickupNote = '';
  const allOpenNeeds = state.needs.filter(
    (n) => n.status === 'OPEN' || n.status === 'PARTIAL'
  );
  const neededTotal: Required<ItemCounts> = allOpenNeeds.reduce(
    (acc, n) => addItems(acc, subtractItems(n.items, n.itemsDelivered)),
    { blanket: 0, jacket: 0, sweater: 0, other: 0 }
  );
  const deficit = subtractItems(neededTotal, carried);
  const spareCapacity = Math.max(0, run.vanCapacity - totalItems(carried));

  if (totalItems(deficit) > 0 && spareCapacity > 0) {
    const routePts = [
      run.start,
      ...run.stops.map((s) => ({ lat: s.lat, lng: s.lng })),
    ];

    const candidates = state.bundles
      .filter((b) => b.status === 'AVAILABLE' && totalItems(b.items) <= spareCapacity)
      .map((b) => {
        const coords = getBundleCoords(b);
        return { bundle: b, coords, dist: pointToSegmentDistanceKm(coords, routePts) };
      })
      .filter((c) => c.dist <= 5)
      .sort((a, b) => a.dist - b.dist);

    const best = candidates.find((c) =>
      ITEM_KEYS.some((k) => deficit[k] > 0 && (c.bundle.items[k] ?? 0) > 0)
    ) ?? candidates[0];

    if (best) {
      // Atomic conditional claim on volunteer's behalf
      best.bundle.status = 'CLAIMED';
      best.bundle.claimedBy = run.volunteerId;
      best.bundle.claimedByName = run.volunteerName ?? 'Volunteer';
      best.bundle.version += 1;

      const pt = getPoint(best.bundle.pointId);
      const newPickup: Stop = {
        idx: 0,
        type: 'pickup',
        placeId: best.bundle.pointId,
        bundleId: best.bundle.id,
        needId: null,
        name: pt?.name ?? 'Collection desk',
        lat: best.coords.lat,
        lng: best.coords.lng,
        items: normalizeItems(best.bundle.items),
        etaMin: 0,
        done: false,
        lateRisk: false,
      };
      pendingPickups.push(newPickup);
      carried = addItems(carried, newPickup.items);
      addedPickupNote = `, so I claimed ${formatItemsPhrase(
        newPickup.items
      )} and added a pickup at ${newPickup.name}`;
      pushEvent(
        'BUNDLE_CLAIMED',
        `${run.volunteerName ?? 'Dispatcher'} auto-claimed ${formatItemsPhrase(
          newPickup.items
        )} at ${newPickup.name}`,
        { bundleId: best.bundle.id, runId: run.id }
      );
    }
  }

  const orderedPickups = nearestNeighbor(basePos, pendingPickups);
  const lastPickupPos =
    orderedPickups.length > 0
      ? {
          lat: orderedPickups[orderedPickups.length - 1].lat,
          lng: orderedPickups[orderedPickups.length - 1].lng,
        }
      : basePos;

  const { dropoffStops, unallocated } = allocateCarriedToNeeds(
    lastPickupPos,
    carried,
    run.id
  );

  const combined = [...doneStops, ...orderedPickups, ...dropoffStops];
  const baseEta = doneStops.length > 0 ? doneStops[doneStops.length - 1].etaMin : 0;
  run.stops = computeEtas(run.start, combined, Date.now(), baseEta);
  run.unallocated = unallocated;
  run.version += 1;
  run.updatedAt = nowIso();
  run.aiMode = mockAiMode;
  run.explanation = buildExplanation(run.stops, unallocated);

  const headline = reason?.trim() || 'Shelter demand changed mid-route';
  run.lastChange = addedPickupNote
    ? `${headline}${addedPickupNote}.`
    : `${headline}, so I re-optimized your remaining dropoffs and ETAs.`;

  pushEvent('RUN_REPLANNED', `Run replanned: ${run.lastChange}`, { runId: run.id });
  return clone(run);
}

// --- Public mock API matching OpenAPI operationIds ---

export async function health(): Promise<{ ok: boolean; aiAvailable: boolean; version?: string }> {
  await sleep(80);
  return { ok: true, aiAvailable: mockAiMode === 'bedrock', version: '1.0.0-mock' };
}

export async function joinVolunteer(body: {
  name: string;
  joinCode: string;
}): Promise<Volunteer> {
  await sleep(220);
  if (body.joinCode.trim().toUpperCase() !== JOIN_CODE) {
    throw new ApiError(403, 'FORBIDDEN', 'Invalid join code. Ask your team lead for the code.');
  }
  const cleanName = body.name.trim();
  if (!cleanName) {
    throw new ApiError(400, 'BAD_REQUEST', 'Name is required.');
  }
  const existing = state.volunteers.find(
    (v) => v.name.toLowerCase() === cleanName.toLowerCase()
  );
  if (existing) return clone(existing);
  const vol: Volunteer = { id: shortId('vol'), name: cleanName };
  state.volunteers.push(vol);
  return clone(vol);
}

export async function getBoard(): Promise<Board> {
  await sleep(100);
  return clone({
    points: state.points,
    shelters: state.shelters,
    bundles: state.bundles,
    needs: state.needs,
    serverTime: nowIso(),
  });
}

export async function listEvents(params?: {
  since?: string;
  limit?: number;
}): Promise<{ events: EventItem[] }> {
  await sleep(80);
  let filtered = state.events;
  if (params?.since) {
    filtered = filtered.filter((e) => e.ts > params.since!);
  }
  const limit = params?.limit ?? 50;
  return { events: clone(filtered.slice(-limit)) };
}

export async function analyzePhoto(_body: {
  imageBase64: string;
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp';
}): Promise<PhotoAnalysis> {
  await sleep(1500);
  if (mockAiMode === 'fallback') {
    return {
      items: { blanket: 0, jacket: 0, sweater: 0, other: 0 },
      confidence: 0,
      notes: 'AI unavailable, please enter counts manually',
      aiMode: 'fallback',
    };
  }
  return {
    items: {
      blanket: 12 + (state.bundles.length % 7),
      jacket: 4 + (state.bundles.length % 3),
      sweater: 3,
      other: 1,
    },
    confidence: 0.88,
    notes: 'Counted folded winter blankets on top and dark jackets on the left edge. Please verify hidden layers.',
    aiMode: 'bedrock',
  };
}

export async function createBundle(body: {
  pointId: string;
  items: ItemCounts;
  source: 'photo' | 'manual';
  createdBy?: string;
}): Promise<Bundle> {
  await sleep(180);
  const pt = getPoint(body.pointId);
  if (!pt) {
    throw new ApiError(404, 'NOT_FOUND', 'Collection point not found.');
  }
  const items = normalizeItems(body.items);
  if (totalItems(items) === 0) {
    throw new ApiError(400, 'BAD_REQUEST', 'Add at least one item before saving.');
  }
  const bundle: Bundle = {
    id: shortId('bd'),
    pointId: body.pointId,
    items,
    status: 'AVAILABLE',
    claimedBy: null,
    claimedByName: null,
    source: body.source,
    createdAt: nowIso(),
    version: 1,
  };
  state.bundles.push(bundle);
  pushEvent(
    'BUNDLE_CREATED',
    `New bundle (${formatItemsPhrase(items)}) added at ${pt.name}`,
    { bundleId: bundle.id, pointId: pt.id }
  );
  return clone(bundle);
}

export async function claimBundle(
  bundleId: string,
  body: { volunteerId: string }
): Promise<Bundle> {
  // Small jitter lets simultaneous Race demo calls genuinely compete atomically
  await sleep(60 + Math.floor(Math.random() * 140));

  const bundle = state.bundles.find((b) => b.id === bundleId);
  if (!bundle) {
    throw new ApiError(404, 'NOT_FOUND', 'Bundle not found.');
  }
  const volunteer = state.volunteers.find((v) => v.id === body.volunteerId);
  const volName = volunteer?.name ?? body.volunteerId.replace(/^vol_/, '') ?? 'Volunteer';

  // Atomic check-and-set in the same synchronous turn
  if (bundle.status !== 'AVAILABLE') {
    const targetCoords = getBundleCoords(bundle);
    const suggestions = state.bundles
      .filter((b) => b.status === 'AVAILABLE' && b.id !== bundle.id)
      .map((b) => {
        const coords = getBundleCoords(b);
        return {
          b,
          dist: haversineKm(targetCoords.lat, targetCoords.lng, coords.lat, coords.lng),
        };
      })
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 3)
      .map((x) => clone(x.b));

    pushEvent(
      'CLAIM_REJECTED',
      `${volName} missed ${bundle.id} (${bundle.claimedByName ?? 'someone'} claimed it first)`,
      { bundleId: bundle.id }
    );

    throw new ClaimConflictError({
      error: {
        code: 'ALREADY_CLAIMED',
        message: `${bundle.claimedByName ?? 'Another volunteer'} claimed this bundle first.`,
      },
      claimedByName: bundle.claimedByName ?? null,
      suggestions,
    });
  }

  bundle.status = 'CLAIMED';
  bundle.claimedBy = body.volunteerId;
  bundle.claimedByName = volName;
  bundle.version += 1;

  const pt = getPoint(bundle.pointId);
  pushEvent(
    'BUNDLE_CLAIMED',
    `${volName} claimed ${formatItemsPhrase(bundle.items)} at ${pt?.area ?? pt?.name ?? 'desk'}`,
    { bundleId: bundle.id }
  );

  return clone(bundle);
}

function guessShelter(message: string): { shelterId: string | null; guess: string | null } {
  const lower = message.toLowerCase();
  if (lower.includes('kashmere')) return { shelterId: 'sh_kashmere', guess: 'Kashmere Gate Night Shelter' };
  if (lower.includes('connaught') || /\bcp\b/.test(lower) || lower.includes('rain basera')) {
    return { shelterId: 'sh_cp', guess: 'Connaught Place Rain Basera' };
  }
  if (lower.includes('rohini')) return { shelterId: 'sh_rohini', guess: 'Rohini Sector 7 Shelter' };
  if (lower.includes('dwarka')) return { shelterId: 'sh_dwarka', guess: 'Dwarka Sector 10 Shelter' };
  return { shelterId: null, guess: null };
}

function parseCountsFromText(message: string): Required<ItemCounts> {
  const lower = message.toLowerCase();
  const counts: Required<ItemCounts> = { blanket: 0, jacket: 0, sweater: 0, other: 0 };
  const matchSum = (regex: RegExp) => {
    let total = 0;
    for (const m of lower.matchAll(regex)) {
      total += parseInt(m[1], 10) || 0;
    }
    return total;
  };
  counts.blanket = matchSum(/(\d+)\s*(?:blankets?|kambal|कंबल)/g);
  counts.jacket = matchSum(/(\d+)\s*(?:jackets?|जैकेट)/g);
  counts.sweater = matchSum(/(\d+)\s*(?:sweaters?|स्वेटर)/g);
  if (totalItems(counts) === 0) {
    const fallbackNum = lower.match(/(\d+)/);
    if (fallbackNum) counts.blanket = parseInt(fallbackNum[1], 10) || 0;
  }
  return counts;
}

function inferDeadlineIso(message: string): string {
  const lower = message.toLowerCase();
  const now = new Date();
  if (lower.includes('2 hour') || lower.includes('2h')) {
    return new Date(now.getTime() + 2 * 3600 * 1000).toISOString();
  }
  if (lower.includes('11pm') || lower.includes('11 pm')) {
    const d = new Date(now);
    d.setHours(23, 0, 0, 0);
    if (d.getTime() < now.getTime()) d.setDate(d.getDate() + 1);
    return d.toISOString();
  }
  if (lower.includes('tomorrow 9am') || lower.includes('9am')) {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d.toISOString();
  }
  if (lower.includes('aaj raat') || lower.includes('tonight')) {
    const d = new Date(now);
    d.setHours(23, 30, 0, 0);
    if (d.getTime() < now.getTime()) d.setDate(d.getDate() + 1);
    return d.toISOString();
  }
  return new Date(now.getTime() + 3 * 3600 * 1000).toISOString();
}

export async function parseNeed(body: {
  message: string;
  shelterId?: string;
}): Promise<NeedParseResult> {
  await sleep(mockAiMode === 'bedrock' ? 750 : 220);
  const { shelterId: guessedId, guess } = guessShelter(body.message);
  const shelterId = body.shelterId ?? guessedId;
  const items = parseCountsFromText(body.message);

  if (mockAiMode === 'fallback') {
    const draft: NeedDraft = {
      shelterId,
      shelterNameGuess: guess,
      items,
      deadline: null,
      confidence: shelterId && totalItems(items) > 0 ? 0.62 : 0.35,
      notes: 'Parsed with offline keyword rules — please confirm shelter and deadline.',
    };
    return { drafts: [draft], aiMode: 'fallback' };
  }

  const isHinglish = /\b(kambal|chahiye|aaj|raat|thand)\b/i.test(body.message);
  const draft: NeedDraft = {
    shelterId,
    shelterNameGuess: guess,
    items,
    deadline: inferDeadlineIso(body.message),
    confidence: shelterId ? (isHinglish ? 0.91 : 0.94) : 0.72,
    notes: isHinglish
      ? 'Translated Hinglish request ("kambal" -> blankets, "aaj raat" -> tonight).'
      : 'Matched shelter and delivery deadline from message context.',
  };
  return { drafts: [draft], aiMode: 'bedrock' };
}

export async function createNeed(body: {
  shelterId: string;
  items: ItemCounts;
  deadline: string;
  rawMessage?: string | null;
}): Promise<Need> {
  await sleep(160);
  const shelter = getShelter(body.shelterId);
  if (!shelter) {
    throw new ApiError(404, 'NOT_FOUND', 'Shelter not found.');
  }
  const items = normalizeItems(body.items);
  if (totalItems(items) === 0) {
    throw new ApiError(400, 'BAD_REQUEST', 'Need must request at least one item.');
  }
  const ts = nowIso();
  const need: Need = {
    id: shortId('nd'),
    shelterId: body.shelterId,
    items,
    itemsDelivered: { blanket: 0, jacket: 0, sweater: 0, other: 0 },
    deadline: body.deadline,
    status: 'OPEN',
    rawMessage: body.rawMessage ?? null,
    createdAt: ts,
    updatedAt: ts,
    version: 1,
  };
  state.needs.push(need);
  pushEvent(
    'NEED_CREATED',
    `${shelter.name} needs ${formatItemsPhrase(items)}`,
    { needId: need.id, shelterId: shelter.id }
  );
  return clone(need);
}

export async function updateNeed(
  needId: string,
  body: {
    items?: ItemCounts;
    deadline?: string;
    status?: 'OPEN' | 'CANCELLED';
  }
): Promise<Need> {
  await sleep(180);
  const need = state.needs.find((n) => n.id === needId);
  if (!need) {
    throw new ApiError(404, 'NOT_FOUND', 'Need not found.');
  }
  const shelter = getShelter(need.shelterId);
  const changed = Boolean(body.items || body.deadline || body.status);

  if (body.items) {
    need.items = normalizeItems(body.items);
    const delivTotal = totalItems(need.itemsDelivered);
    const reqTotal = totalItems(need.items);
    if (delivTotal >= reqTotal && reqTotal > 0) need.status = 'FULFILLED';
    else if (delivTotal > 0) need.status = 'PARTIAL';
    else if (need.status === 'FULFILLED') need.status = 'OPEN';
  }
  if (body.deadline) need.deadline = body.deadline;
  if (body.status) need.status = body.status;
  need.updatedAt = nowIso();
  need.version += 1;

  const reason = `${shelter?.name ?? 'Shelter'} updated its need to ${formatItemsPhrase(
    need.items
  )}`;
  pushEvent('NEED_UPDATED', reason, { needId: need.id, shelterId: need.shelterId });

  // Simulate DynamoDB Stream Lambda replanning affected active runs
  if (changed) {
    for (const run of state.runs) {
      if (run.status === 'DONE') continue;
      const affectsRun = run.stops.some(
        (s) =>
          s.type === 'dropoff' &&
          !s.done &&
          (s.needId === need.id || s.placeId === need.shelterId)
      );
      if (affectsRun) {
        performReplan(run, reason);
      }
    }
  }

  return clone(need);
}

export async function planRun(body: {
  volunteerId: string;
  lat: number;
  lng: number;
  vanCapacity: number;
  bundleIds: string[];
}): Promise<Run> {
  await sleep(500);
  if (!body.bundleIds.length) {
    throw new ApiError(400, 'BAD_REQUEST', 'Select at least one claimed bundle.');
  }

  const bundles: Bundle[] = [];
  for (const id of body.bundleIds) {
    const b = state.bundles.find((x) => x.id === id);
    if (!b || b.status !== 'CLAIMED' || b.claimedBy !== body.volunteerId) {
      throw new ApiError(
        409,
        'ALREADY_CLAIMED',
        'One of the selected bundles is not claimed by you.'
      );
    }
    bundles.push(b);
  }

  const carried = bundles.reduce<Required<ItemCounts>>(
    (acc, b) => addItems(acc, b.items),
    { blanket: 0, jacket: 0, sweater: 0, other: 0 }
  );
  if (totalItems(carried) > body.vanCapacity) {
    throw new ApiError(
      422,
      'CAPACITY_EXCEEDED',
      `Selected bundles hold ${totalItems(carried)} items, which exceeds your van capacity of ${body.vanCapacity}.`
    );
  }

  const allocatedElsewhere = getAllocatedInOtherActiveRuns();
  const hasOpenNeeds = state.needs.some((n) => {
    if (n.status !== 'OPEN' && n.status !== 'PARTIAL') return false;
    const rem = subtractItems(
      subtractItems(n.items, n.itemsDelivered),
      allocatedElsewhere.get(n.id) ?? {}
    );
    return totalItems(rem) > 0;
  });
  if (!hasOpenNeeds) {
    throw new ApiError(422, 'NO_OPEN_NEEDS', 'No open shelter needs remain to deliver.');
  }

  const start = { lat: body.lat, lng: body.lng };
  const rawPickups: Stop[] = bundles.map((b) => {
    const pt = getPoint(b.pointId);
    const coords = getBundleCoords(b);
    return {
      idx: 0,
      type: 'pickup',
      placeId: b.pointId,
      bundleId: b.id,
      needId: null,
      name: pt?.name ?? 'Collection desk',
      lat: coords.lat,
      lng: coords.lng,
      items: normalizeItems(b.items),
      etaMin: 0,
      done: false,
      lateRisk: false,
    };
  });

  const orderedPickups = nearestNeighbor(start, rawPickups);
  const lastPickup = orderedPickups[orderedPickups.length - 1];
  const { dropoffStops, unallocated } = allocateCarriedToNeeds(
    { lat: lastPickup.lat, lng: lastPickup.lng },
    carried
  );

  const stops = computeEtas(start, [...orderedPickups, ...dropoffStops], Date.now(), 0);
  const vol = state.volunteers.find((v) => v.id === body.volunteerId);
  const ts = nowIso();

  const run: Run = {
    id: shortId('rn'),
    volunteerId: body.volunteerId,
    volunteerName: vol?.name ?? 'Volunteer',
    status: 'PLANNED',
    vanCapacity: body.vanCapacity,
    start,
    stops,
    unallocated,
    explanation: buildExplanation(stops, unallocated),
    lastChange: null,
    aiMode: mockAiMode,
    version: 1,
    createdAt: ts,
    updatedAt: ts,
  };
  state.runs.push(run);
  pushEvent(
    'RUN_PLANNED',
    `${run.volunteerName} planned a ${stops.length}-stop run`,
    { runId: run.id }
  );
  return clone(run);
}

export async function getRun(runId: string): Promise<Run> {
  await sleep(80);
  const run = state.runs.find((r) => r.id === runId);
  if (!run) {
    throw new ApiError(404, 'NOT_FOUND', 'Run not found.');
  }
  return clone(run);
}

export async function replanRun(
  runId: string,
  body?: { reason?: string }
): Promise<Run> {
  await sleep(300);
  const run = state.runs.find((r) => r.id === runId);
  if (!run) {
    throw new ApiError(404, 'NOT_FOUND', 'Run not found.');
  }
  return performReplan(run, body?.reason);
}

export async function completeStop(runId: string, idx: number): Promise<Run> {
  await sleep(160);
  const run = state.runs.find((r) => r.id === runId);
  if (!run) {
    throw new ApiError(404, 'NOT_FOUND', 'Run not found.');
  }
  const stop = run.stops[idx];
  if (!stop) {
    throw new ApiError(404, 'NOT_FOUND', 'Stop not found.');
  }
  if (stop.done) {
    throw new ApiError(409, 'ALREADY_DONE', 'This stop is already marked done.');
  }

  stop.done = true;
  run.version += 1;
  run.updatedAt = nowIso();

  if (stop.type === 'pickup' && stop.bundleId) {
    const bundle = state.bundles.find((b) => b.id === stop.bundleId);
    if (bundle) {
      bundle.status = 'PICKED_UP';
      bundle.version += 1;
    }
  } else if (stop.type === 'dropoff' && stop.needId) {
    const need = state.needs.find((n) => n.id === stop.needId);
    if (need) {
      need.itemsDelivered = addItems(need.itemsDelivered, stop.items);
      const isMet = ITEM_KEYS.every(
        (k) => (need.itemsDelivered[k] ?? 0) >= (need.items[k] ?? 0)
      );
      need.status = isMet ? 'FULFILLED' : 'PARTIAL';
      need.updatedAt = nowIso();
      need.version += 1;
    }
  }

  const allDone = run.stops.every((s) => s.done);
  if (allDone) {
    run.status = 'DONE';
    for (const s of run.stops) {
      if (s.type === 'pickup' && s.bundleId) {
        const bundle = state.bundles.find((b) => b.id === s.bundleId);
        if (bundle && bundle.status !== 'DELIVERED') {
          bundle.status = 'DELIVERED';
          bundle.version += 1;
        }
      }
    }
  } else {
    run.status = 'IN_PROGRESS';
  }

  pushEvent(
    'STOP_COMPLETED',
    `${run.volunteerName ?? 'Volunteer'} completed ${stop.type} at ${stop.name}`,
    { runId: run.id }
  );

  return clone(run);
}

/** Ensures a volunteer exists in mock state (helpful when demoing Race panes). */
export function ensureMockVolunteer(vol: Volunteer): Volunteer {
  const existing = state.volunteers.find((v) => v.id === vol.id);
  if (!existing) state.volunteers.push({ ...vol });
  return clone(vol);
}

/** Returns the latest active run for a volunteer in mock mode, if any. */
export function getLatestMockRunForVolunteer(volunteerId: string): Run | null {
  const matches = state.runs.filter((r) => r.volunteerId === volunteerId);
  return matches.length > 0 ? clone(matches[matches.length - 1]) : null;
}
