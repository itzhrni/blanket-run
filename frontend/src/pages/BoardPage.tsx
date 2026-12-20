import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, Marker, Popup, TileLayer } from 'react-leaflet';
import {
  AlertCircle,
  ArrowRight,
  Camera,
  CheckCircle2,
  Clock,
  Hand,
  MapPin,
  MessageSquareText,
  Package,
  RefreshCw,
  Route,
} from 'lucide-react';
import { claimBundle, getBoard, listEvents } from '../api/client';
import {
  ClaimConflictError,
  getUserErrorMessage,
  type Board,
  type Bundle,
  type EventItem,
  type Point,
  type Shelter,
} from '../api/types';
import {
  DELHI_CENTER,
  formatDeadline,
  subtractItems,
  totalItems,
} from '../api/utils';
import { usePolling } from '../hooks/usePolling';
import type { StoredVolunteer } from '../hooks/useVolunteer';
import { EventTicker } from '../components/EventTicker';
import { ItemBadges } from '../components/ItemBadges';
import { createPointMarker, createShelterMarker } from '../components/MapMarkers';
import { CardSkeleton, MapSkeleton } from '../components/Skeleton';
import { BundleStatusChip, NeedStatusChip } from '../components/StatusChip';

interface BoardPageProps {
  volunteer: StoredVolunteer | null;
  onRequireJoin: () => void;
}

export function BoardPage({ volunteer, onRequireJoin }: BoardPageProps) {
  const [board, setBoard] = useState<Board | null>(null);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    tone: 'ok' | 'warn' | 'err';
    text: string;
    suggestions?: Bundle[];
  } | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string>('');
  const [bundleFilter, setBundleFilter] = useState<'ALL' | 'AVAILABLE' | 'MINE'>('ALL');

  const fetchData = useCallback(async () => {
    try {
      const [b, ev] = await Promise.all([getBoard(), listEvents({ limit: 50 })]);
      setBoard(b);
      setEvents(ev.events);
      setError(null);
      setLastUpdated(
        new Date(b.serverTime).toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        })
      );
    } catch (err) {
      setError(getUserErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  usePolling(fetchData, 3000);

  const pointMap = useMemo(() => {
    const m = new Map<string, Point>();
    board?.points.forEach((p) => m.set(p.id, p));
    return m;
  }, [board]);

  const shelterMap = useMemo(() => {
    const m = new Map<string, Shelter>();
    board?.shelters.forEach((s) => m.set(s.id, s));
    return m;
  }, [board]);

  const stats = useMemo(() => {
    const bundles = board?.bundles ?? [];
    const needs = board?.needs ?? [];
    const availableCount = bundles.filter((b) => b.status === 'AVAILABLE').length;
    const availableItems = bundles
      .filter((b) => b.status === 'AVAILABLE')
      .reduce((acc, b) => acc + totalItems(b.items), 0);
    const mineCount = volunteer
      ? bundles.filter((b) => b.status === 'CLAIMED' && b.claimedBy === volunteer.id)
          .length
      : 0;
    const openNeeds = needs.filter(
      (n) => n.status === 'OPEN' || n.status === 'PARTIAL'
    );
    const remainingItems = openNeeds.reduce(
      (acc, n) => acc + totalItems(subtractItems(n.items, n.itemsDelivered)),
      0
    );
    return {
      availableCount,
      availableItems,
      mineCount,
      openNeedCount: openNeeds.length,
      remainingItems,
    };
  }, [board, volunteer]);

  const handleClaim = async (bundle: Bundle) => {
    if (!volunteer) {
      onRequireJoin();
      return;
    }
    setClaimingId(bundle.id);
    setNotice(null);

    // Optimistic update
    const prevBoard = board;
    if (board) {
      setBoard({
        ...board,
        bundles: board.bundles.map((b) =>
          b.id === bundle.id
            ? {
                ...b,
                status: 'CLAIMED',
                claimedBy: volunteer.id,
                claimedByName: volunteer.name,
              }
            : b
        ),
      });
    }

    try {
      const updated = await claimBundle(bundle.id, { volunteerId: volunteer.id });
      const ptName = pointMap.get(updated.pointId)?.area ?? 'the collection desk';
      setNotice({
        tone: 'ok',
        text: `You claimed ${totalItems(updated.items)} items at ${ptName}. Head to My run when ready.`,
      });
      void fetchData();
    } catch (err) {
      setBoard(prevBoard);
      if (err instanceof ClaimConflictError) {
        setNotice({
          tone: 'warn',
          text: err.claimedByName
            ? `${err.claimedByName} got there first. Pick one of these nearby bundles instead:`
            : 'Someone else claimed that bundle first. Try a nearby alternative:',
          suggestions: err.suggestions,
        });
      } else {
        setNotice({ tone: 'err', text: getUserErrorMessage(err) });
      }
      void fetchData();
    } finally {
      setClaimingId(null);
    }
  };

  const visibleBundles = useMemo(() => {
    const list = board?.bundles ?? [];
    if (bundleFilter === 'AVAILABLE') {
      return list.filter((b) => b.status === 'AVAILABLE');
    }
    if (bundleFilter === 'MINE') {
      return volunteer
        ? list.filter((b) => b.claimedBy === volunteer.id)
        : [];
    }
    return list;
  }, [board, bundleFilter, volunteer]);

  const visibleNeeds = useMemo(() => {
    return [...(board?.needs ?? [])]
      .filter((n) => n.status !== 'CANCELLED')
      .sort((a, b) => {
        const order = { OPEN: 0, PARTIAL: 1, FULFILLED: 2, CANCELLED: 3 };
        const diff = order[a.status] - order[b.status];
        if (diff !== 0) return diff;
        return new Date(a.deadline).getTime() - new Date(b.deadline).getTime();
      });
  }, [board]);

  return (
    <div className="space-y-5">
      {/* First-run 3-step hint */}
      <div className="grid gap-3 rounded-2xl bg-gradient-to-r from-navy-900 via-navy-800 to-navy-900 p-4 text-white shadow-md lg:grid-cols-[1fr_auto] lg:items-center">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-amber-400">
            How tonight works
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <Link
              to="/stock"
              className="flex items-center gap-2 font-medium text-slate-100 transition hover:text-amber-300"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-500 text-xs font-bold text-navy-950">
                1
              </span>
              <Camera className="h-4 w-4 text-amber-300" />
              Add stock from a photo
            </Link>
            <Link
              to="/needs"
              className="flex items-center gap-2 font-medium text-slate-100 transition hover:text-amber-300"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-500 text-xs font-bold text-navy-950">
                2
              </span>
              <MessageSquareText className="h-4 w-4 text-amber-300" />
              Post a shelter need
            </Link>
            <Link
              to="/run"
              className="flex items-center gap-2 font-medium text-slate-100 transition hover:text-amber-300"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-500 text-xs font-bold text-navy-950">
                3
              </span>
              <Route className="h-4 w-4 text-amber-300" />
              Claim &amp; plan a run
            </Link>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-300">
          <RefreshCw className="h-3.5 w-3.5 text-emerald-400" />
          <span>Auto-sync 3s</span>
          {lastUpdated && (
            <span className="rounded-lg bg-white/10 px-2 py-0.5 font-mono text-white">
              {lastUpdated}
            </span>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/80">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Available bundles
          </p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums text-emerald-700">
            {stats.availableCount}
          </p>
          <p className="text-xs text-slate-500">{stats.availableItems} items ready</p>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/80">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Claimed by you
          </p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums text-amber-600">
            {stats.mineCount}
          </p>
          <Link
            to="/run"
            className="inline-flex items-center gap-1 text-xs font-semibold text-orange-600 hover:underline"
          >
            Plan my run <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/80">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Open needs
          </p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums text-rose-600">
            {stats.openNeedCount}
          </p>
          <p className="text-xs text-slate-500">{stats.remainingItems} items needed</p>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/80">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Live activity
          </p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums text-navy-900">
            {events.length}
          </p>
          <p className="text-xs text-slate-500">events recorded</p>
        </div>
      </div>

      {/* Action notice */}
      {notice && (
        <div
          className={`rounded-2xl p-4 text-sm ring-1 ${
            notice.tone === 'ok'
              ? 'bg-emerald-50 text-emerald-900 ring-emerald-200'
              : notice.tone === 'warn'
              ? 'bg-amber-50 text-amber-900 ring-amber-200'
              : 'bg-rose-50 text-rose-900 ring-rose-200'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {notice.tone === 'ok' ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            )}
            <div className="flex-1">
              <p className="font-semibold">{notice.text}</p>
              {notice.suggestions && notice.suggestions.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {notice.suggestions.map((sug) => {
                    const pt = pointMap.get(sug.pointId);
                    return (
                      <button
                        key={sug.id}
                        type="button"
                        onClick={() => void handleClaim(sug)}
                        className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-navy-900 shadow-sm ring-1 ring-amber-300 hover:bg-amber-100"
                      >
                        <Package className="h-3.5 w-3.5 text-emerald-600" />
                        <span>
                          {pt?.area ?? sug.id} ({totalItems(sug.items)} items)
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-2xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800 ring-1 ring-rose-200">
          {error}
        </div>
      )}

      {/* Main grid: Map + Side Lists */}
      <div className="grid gap-5 xl:grid-cols-[1.35fr_1fr]">
        {/* Map card */}
        <section className="overflow-hidden rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/80">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-lg font-extrabold text-navy-900">Live Delhi Board</h1>
              <p className="text-xs text-slate-500">
                Circles are collection desks (item count inside). Houses are night shelters.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-800">
                <span className="h-2 w-2 rounded-full bg-emerald-600" /> Available
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-amber-800">
                <span className="h-2 w-2 rounded-full bg-amber-600" /> Claimed
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-rose-800">
                <span className="h-2 w-2 rounded-sm bg-rose-600" /> Open need
              </span>
            </div>
          </div>

          {loading && !board ? (
            <MapSkeleton />
          ) : (
            <div className="h-[460px] w-full overflow-hidden rounded-2xl ring-1 ring-slate-200">
              <MapContainer
                center={DELHI_CENTER}
                zoom={11}
                scrollWheelZoom
                className="h-full w-full"
              >
                <TileLayer
                  attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />

                {board?.points.map((pt) => {
                  const ptBundles = board.bundles.filter((b) => b.pointId === pt.id);
                  const avail = ptBundles.filter((b) => b.status === 'AVAILABLE');
                  const claimed = ptBundles.filter((b) => b.status === 'CLAIMED');
                  const picked = ptBundles.filter((b) => b.status === 'PICKED_UP');
                  const status: 'AVAILABLE' | 'CLAIMED' | 'PICKED_UP' | 'DELIVERED' | 'EMPTY' =
                    avail.length > 0
                      ? 'AVAILABLE'
                      : claimed.length > 0
                      ? 'CLAIMED'
                      : picked.length > 0
                      ? 'PICKED_UP'
                      : ptBundles.length > 0
                      ? 'DELIVERED'
                      : 'EMPTY';
                  const itemCount = avail.reduce((s, b) => s + totalItems(b.items), 0);
                  const totalCount =
                    itemCount ||
                    ptBundles
                      .filter((b) => b.status !== 'DELIVERED')
                      .reduce((s, b) => s + totalItems(b.items), 0);

                  return (
                    <Marker
                      key={pt.id}
                      position={[pt.lat, pt.lng]}
                      icon={createPointMarker(status, totalCount)}
                    >
                      <Popup>
                        <div className="min-w-[200px] space-y-2 p-1">
                          <div>
                            <p className="font-bold text-navy-900">{pt.name}</p>
                            <p className="text-xs text-slate-500">
                              Collection desk · {pt.area}
                            </p>
                          </div>
                          {ptBundles.length === 0 ? (
                            <p className="text-xs text-slate-500">No bundles yet.</p>
                          ) : (
                            <div className="space-y-1.5">
                              {ptBundles.map((b) => (
                                <div
                                  key={b.id}
                                  className="rounded-lg bg-slate-50 p-2 text-xs"
                                >
                                  <div className="mb-1 flex items-center justify-between gap-2">
                                    <span className="font-mono text-[10px] text-slate-500">
                                      {b.id}
                                    </span>
                                    <BundleStatusChip status={b.status} />
                                  </div>
                                  <ItemBadges items={b.items} compact />
                                  {b.status === 'AVAILABLE' && (
                                    <button
                                      type="button"
                                      onClick={() => void handleClaim(b)}
                                      className="mt-2 w-full rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-bold text-navy-950 hover:bg-amber-400"
                                    >
                                      Claim bundle
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </Popup>
                    </Marker>
                  );
                })}

                {board?.shelters.map((sh) => {
                  const shNeeds = board.needs.filter(
                    (n) => n.shelterId === sh.id && n.status !== 'CANCELLED'
                  );
                  const hasOpen = shNeeds.some((n) => n.status === 'OPEN');
                  const hasPartial = shNeeds.some((n) => n.status === 'PARTIAL');
                  const hasFulfilled = shNeeds.some((n) => n.status === 'FULFILLED');
                  const status: 'OPEN' | 'PARTIAL' | 'FULFILLED' | 'CANCELLED' | 'NONE' =
                    hasOpen
                      ? 'OPEN'
                      : hasPartial
                      ? 'PARTIAL'
                      : hasFulfilled
                      ? 'FULFILLED'
                      : 'NONE';

                  return (
                    <Marker
                      key={sh.id}
                      position={[sh.lat, sh.lng]}
                      icon={createShelterMarker(status)}
                    >
                      <Popup>
                        <div className="min-w-[200px] space-y-2 p-1">
                          <div>
                            <p className="font-bold text-navy-900">{sh.name}</p>
                            <p className="text-xs text-slate-500">
                              Night shelter · {sh.area}
                            </p>
                          </div>
                          {shNeeds.length === 0 ? (
                            <p className="text-xs text-slate-500">No active needs.</p>
                          ) : (
                            <div className="space-y-1.5">
                              {shNeeds.map((n) => (
                                <div
                                  key={n.id}
                                  className="rounded-lg bg-slate-50 p-2 text-xs"
                                >
                                  <div className="mb-1 flex items-center justify-between">
                                    <NeedStatusChip status={n.status} />
                                    <span className="text-[10px] text-slate-500">
                                      {formatDeadline(n.deadline)}
                                    </span>
                                  </div>
                                  <ItemBadges items={n.items} compact />
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </Popup>
                    </Marker>
                  );
                })}
              </MapContainer>
            </div>
          )}
        </section>

        {/* Side panel: Bundles & Open needs */}
        <div className="space-y-5">
          {/* Bundles */}
          <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/80">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-extrabold text-navy-900">
                <Package className="h-4 w-4 text-emerald-600" />
                Donation bundles
              </h2>
              <div className="flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
                {(['ALL', 'AVAILABLE', 'MINE'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setBundleFilter(tab)}
                    className={`rounded-lg px-2.5 py-1 transition ${
                      bundleFilter === tab
                        ? 'bg-white text-navy-900 shadow-sm'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {tab === 'ALL' ? 'All' : tab === 'AVAILABLE' ? 'Available' : 'Mine'}
                  </button>
                ))}
              </div>
            </div>

            {loading && !board ? (
              <CardSkeleton rows={3} />
            ) : visibleBundles.length === 0 ? (
              <div className="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">
                {bundleFilter === 'MINE'
                  ? 'You have not claimed any bundles yet. Claim an available bundle to plan a run.'
                  : 'No bundles match this filter yet.'}
              </div>
            ) : (
              <div className="max-h-[260px] space-y-2.5 overflow-y-auto pr-1">
                {visibleBundles.map((b) => {
                  const pt = pointMap.get(b.pointId);
                  const isMine = Boolean(volunteer && b.claimedBy === volunteer.id);
                  return (
                    <div
                      key={b.id}
                      className={`rounded-2xl border p-3 transition ${
                        b.status === 'AVAILABLE'
                          ? 'border-emerald-200 bg-emerald-50/35'
                          : isMine
                          ? 'border-amber-300 bg-amber-50/45'
                          : 'border-slate-200 bg-slate-50/60'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="flex items-center gap-1.5 truncate text-sm font-bold text-navy-900">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            {pt?.name ?? b.pointId}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {pt?.area} · <span className="font-mono">{b.id}</span> ·{' '}
                            {b.source}
                          </p>
                        </div>
                        <BundleStatusChip status={b.status} />
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                        <ItemBadges items={b.items} />
                        {b.status === 'AVAILABLE' ? (
                          <button
                            type="button"
                            disabled={claimingId === b.id}
                            onClick={() => void handleClaim(b)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-navy-950 shadow-sm transition hover:bg-amber-400 disabled:opacity-60"
                          >
                            <Hand className="h-3.5 w-3.5" />
                            {claimingId === b.id ? 'Claiming...' : 'Claim'}
                          </button>
                        ) : b.claimedByName ? (
                          <span className="text-xs font-semibold text-slate-600">
                            {isMine ? 'Claimed by you' : `With ${b.claimedByName}`}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Open needs */}
          <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/80">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-extrabold text-navy-900">
                <MessageSquareText className="h-4 w-4 text-rose-600" />
                Shelter needs
              </h2>
              <Link
                to="/needs"
                className="text-xs font-semibold text-orange-600 hover:underline"
              >
                Manage needs
              </Link>
            </div>

            {loading && !board ? (
              <CardSkeleton rows={2} />
            ) : visibleNeeds.length === 0 ? (
              <div className="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">
                All shelter needs are fulfilled right now.
              </div>
            ) : (
              <div className="max-h-[240px] space-y-2.5 overflow-y-auto pr-1">
                {visibleNeeds.map((n) => {
                  const sh = shelterMap.get(n.shelterId);
                  const remaining = subtractItems(n.items, n.itemsDelivered);
                  const deliveredCount = totalItems(n.itemsDelivered);
                  const requestedCount = totalItems(n.items);
                  return (
                    <div
                      key={n.id}
                      className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-navy-900">
                            {sh?.name ?? n.shelterId}
                          </p>
                          <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-500">
                            <Clock className="h-3 w-3" />
                            {formatDeadline(n.deadline)}
                          </p>
                        </div>
                        <NeedStatusChip status={n.status} />
                      </div>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <ItemBadges
                          items={n.status === 'FULFILLED' ? n.items : remaining}
                        />
                        {deliveredCount > 0 && (
                          <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                            {deliveredCount}/{requestedCount} delivered
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Live event ticker */}
      <EventTicker events={events} />
    </div>
  );
}
