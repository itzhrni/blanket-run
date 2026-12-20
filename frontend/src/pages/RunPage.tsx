import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
} from 'react-leaflet';
import L from 'leaflet';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  LocateFixed,
  MapPin,
  PackageCheck,
  RefreshCw,
  Route,
  Sparkles,
  TrendingUp,
  Truck,
} from 'lucide-react';
import {
  API_MODE,
  completeStop,
  getBoard,
  getLatestMockRunForVolunteer,
  getRun,
  planRun,
  replanRun,
} from '../api/client';
import {
  getUserErrorMessage,
  type Bundle,
  type Point,
  type Run,
  type Stop,
} from '../api/types';
import { SAKET_COORDS, totalItems } from '../api/utils';
import { usePolling } from '../hooks/usePolling';
import type { StoredVolunteer } from '../hooks/useVolunteer';
import { AiBadge } from '../components/AiBadge';
import { ItemBadges } from '../components/ItemBadges';
import { createStartMarker, createStopMarker } from '../components/MapMarkers';
import { BundleStatusChip, RunStatusChip } from '../components/StatusChip';

interface RunPageProps {
  volunteer: StoredVolunteer | null;
  activeRunId: string | null;
  onActiveRunChange: (runId: string | null) => void;
  onRequireJoin: () => void;
}

function FitRouteBounds({
  points,
}: {
  points: Array<[number, number]>;
}) {
  const map = useMap();
  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) {
      map.setView(points[0], 13);
      return;
    }
    const bounds = L.latLngBounds(points);
    map.fitBounds(bounds, { padding: [44, 44], maxZoom: 14 });
  }, [map, points]);
  return null;
}

export function RunPage({
  volunteer,
  activeRunId,
  onActiveRunChange,
  onRequireJoin,
}: RunPageProps) {
  const [bundles, setBundles] = useState<Bundle[]>([]);
  const [points, setPoints] = useState<Point[]>([]);
  const [selectedBundleIds, setSelectedBundleIds] = useState<string[]>([]);
  const [vanCapacity, setVanCapacity] = useState(60);
  const [coords, setCoords] = useState<{ lat: number; lng: number }>(SAKET_COORDS);
  const [coordLabel, setCoordLabel] = useState('Saket (default)');

  const [planning, setPlanning] = useState(false);
  const [replanning, setReplanning] = useState(false);
  const [completingIdx, setCompletingIdx] = useState<number | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Track replanning changes to animate new stops & highlight banner
  const prevVersionRef = useRef<number | null>(null);
  const prevStopKeysRef = useRef<Set<string>>(new Set());
  const [replanAlert, setReplanAlert] = useState<{
    message: string;
    version: number;
    at: number;
  } | null>(null);
  const [highlightedStopKeys, setHighlightedStopKeys] = useState<Set<string>>(
    new Set()
  );

  const stopKey = (s: Stop) =>
    `${s.type}:${s.placeId}:${s.bundleId ?? ''}:${s.needId ?? ''}`;

  // Restore latest mock run for volunteer if activeRunId isn't set yet
  useEffect(() => {
    if (API_MODE === 'mock' && !activeRunId && volunteer) {
      const latest = getLatestMockRunForVolunteer(volunteer.id);
      if (latest) onActiveRunChange(latest.id);
    }
  }, [activeRunId, volunteer, onActiveRunChange]);

  const loadBoard = useCallback(async () => {
    try {
      const board = await getBoard();
      setBundles(board.bundles);
      setPoints(board.points);
    } catch (err) {
      setError(getUserErrorMessage(err));
    }
  }, []);

  useEffect(() => {
    void loadBoard();
  }, [loadBoard]);

  const applyRunSnapshot = useCallback((next: Run) => {
    const prevVer = prevVersionRef.current;
    if (prevVer !== null && next.version > prevVer && next.lastChange) {
      const nextKeys = next.stops.map(stopKey);
      const newlyAdded = new Set(
        nextKeys.filter((k) => !prevStopKeysRef.current.has(k))
      );
      setHighlightedStopKeys(newlyAdded);
      setReplanAlert({
        message: next.lastChange,
        version: next.version,
        at: Date.now(),
      });
    }
    prevVersionRef.current = next.version;
    prevStopKeysRef.current = new Set(next.stops.map(stopKey));
    setRun(next);
  }, []);

  const pollRun = useCallback(async () => {
    if (!activeRunId) return;
    try {
      const next = await getRun(activeRunId);
      applyRunSnapshot(next);
      setError(null);
    } catch (err) {
      setError(getUserErrorMessage(err));
    }
  }, [activeRunId, applyRunSnapshot]);

  usePolling(pollRun, 3000, Boolean(activeRunId));

  const pointMap = useMemo(() => {
    const m = new Map<string, Point>();
    points.forEach((p) => m.set(p.id, p));
    return m;
  }, [points]);

  const claimedByMe = useMemo(() => {
    if (!volunteer) return [];
    return bundles.filter(
      (b) => b.status === 'CLAIMED' && b.claimedBy === volunteer.id
    );
  }, [bundles, volunteer]);

  // Auto-select claimed bundles when planning view is open
  useEffect(() => {
    if (!activeRunId && selectedBundleIds.length === 0 && claimedByMe.length > 0) {
      setSelectedBundleIds(claimedByMe.map((b) => b.id));
    }
  }, [activeRunId, claimedByMe, selectedBundleIds.length]);

  const selectedTotal = useMemo(
    () =>
      claimedByMe
        .filter((b) => selectedBundleIds.includes(b.id))
        .reduce((sum, b) => sum + totalItems(b.items), 0),
    [claimedByMe, selectedBundleIds]
  );

  const toggleBundle = (id: string) => {
    setSelectedBundleIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleUseBrowserLocation = () => {
    if (!navigator.geolocation) {
      setCoords(SAKET_COORDS);
      setCoordLabel('Saket (location unavailable)');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setCoordLabel(
          `GPS (${pos.coords.latitude.toFixed(3)}, ${pos.coords.longitude.toFixed(3)})`
        );
      },
      () => {
        setCoords(SAKET_COORDS);
        setCoordLabel('Saket (GPS denied)');
      },
      { timeout: 6000 }
    );
  };

  const handleUseSaket = () => {
    setCoords(SAKET_COORDS);
    setCoordLabel('Saket (28.525, 77.207)');
  };

  const handlePlan = async () => {
    if (!volunteer) {
      onRequireJoin();
      return;
    }
    if (selectedBundleIds.length === 0) {
      setError('Select at least one claimed bundle to plan a run.');
      return;
    }
    setPlanning(true);
    setError(null);
    setReplanAlert(null);
    setHighlightedStopKeys(new Set());
    try {
      const planned = await planRun({
        volunteerId: volunteer.id,
        lat: coords.lat,
        lng: coords.lng,
        vanCapacity: Math.max(1, Number(vanCapacity) || 1),
        bundleIds: selectedBundleIds,
      });
      prevVersionRef.current = planned.version;
      prevStopKeysRef.current = new Set(planned.stops.map(stopKey));
      setRun(planned);
      onActiveRunChange(planned.id);
    } catch (err) {
      setError(getUserErrorMessage(err));
    } finally {
      setPlanning(false);
    }
  };

  const handleCompleteStop = async (idx: number) => {
    if (!run) return;
    setCompletingIdx(idx);
    setError(null);
    try {
      const updated = await completeStop(run.id, idx);
      applyRunSnapshot(updated);
      void loadBoard();
    } catch (err) {
      setError(getUserErrorMessage(err));
    } finally {
      setCompletingIdx(null);
    }
  };

  const handleManualReplan = async () => {
    if (!run) return;
    setReplanning(true);
    setError(null);
    try {
      const updated = await replanRun(run.id, {
        reason: 'Dispatcher refreshed route with latest shelter demand',
      });
      applyRunSnapshot(updated);
      void loadBoard();
    } catch (err) {
      setError(getUserErrorMessage(err));
    } finally {
      setReplanning(false);
    }
  };

  const startNewRun = () => {
    prevVersionRef.current = null;
    prevStopKeysRef.current = new Set();
    setRun(null);
    setReplanAlert(null);
    setHighlightedStopKeys(new Set());
    setSelectedBundleIds([]);
    onActiveRunChange(null);
    void loadBoard();
  };

  const routePositions = useMemo<Array<[number, number]>>(() => {
    if (!run) return [];
    return [
      [run.start.lat, run.start.lng],
      ...run.stops.map((s): [number, number] => [s.lat, s.lng]),
    ];
  }, [run]);

  const doneSummary = useMemo(() => {
    if (!run) return { blankets: 0, total: 0, shelters: 0 };
    const dropoffs = run.stops.filter((s) => s.type === 'dropoff' && s.done);
    const blankets = dropoffs.reduce((sum, s) => sum + (s.items.blanket ?? 0), 0);
    const total = dropoffs.reduce((sum, s) => sum + totalItems(s.items), 0);
    const shelters = new Set(dropoffs.map((s) => s.placeId)).size;
    return { blankets, total, shelters };
  }, [run]);

  // Planning view
  if (!run) {
    return (
      <div className="mx-auto max-w-3xl space-y-5">
        <div>
          <h1 className="text-2xl font-extrabold text-navy-900">Plan my delivery run</h1>
          <p className="text-sm text-slate-600">
            Select bundles you have claimed, enter your van capacity, and let the dispatcher build the fastest pickup-and-dropoff order.
          </p>
        </div>

        {!volunteer && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50 p-4 text-sm text-amber-950 ring-1 ring-amber-200">
            <span>Join with your name first so we can list your claimed bundles.</span>
            <button
              type="button"
              onClick={onRequireJoin}
              className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-navy-950 hover:bg-amber-400"
            >
              Join now
            </button>
          </div>
        )}

        <section className="space-y-5 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/80">
          {/* Claimed bundles */}
          <div>
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-navy-900">
                1. Your claimed bundles
              </h2>
              <Link
                to="/"
                className="text-xs font-semibold text-orange-600 hover:underline"
              >
                Claim more on Board
              </Link>
            </div>

            {claimedByMe.length === 0 ? (
              <div className="mt-3 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
                <PackageCheck className="mx-auto h-8 w-8 text-slate-400" />
                <p className="mt-2 text-sm font-bold text-navy-900">
                  No claimed bundles yet
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Go to the Board and claim at least one available bundle to start planning.
                </p>
                <Link
                  to="/"
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-bold text-navy-950 hover:bg-amber-400"
                >
                  Open Board <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            ) : (
              <div className="mt-3 space-y-2.5">
                {claimedByMe.map((b) => {
                  const checked = selectedBundleIds.includes(b.id);
                  const pt = pointMap.get(b.pointId);
                  return (
                    <label
                      key={b.id}
                      className={`flex cursor-pointer items-center justify-between gap-3 rounded-2xl border p-3.5 transition ${
                        checked
                          ? 'border-amber-500 bg-amber-50/50 ring-1 ring-amber-300'
                          : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleBundle(b.id)}
                          className="mt-1 h-4 w-4 accent-amber-500"
                        />
                        <div>
                          <p className="text-sm font-bold text-navy-900">
                            {pt?.name ?? b.pointId}
                          </p>
                          <div className="mt-1.5">
                            <ItemBadges items={b.items} compact />
                          </div>
                        </div>
                      </div>
                      <BundleStatusChip status={b.status} />
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* Capacity & start location */}
          <div className="grid gap-4 border-t border-slate-100 pt-5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="van-capacity"
                className="block text-sm font-bold text-navy-900"
              >
                2. Van capacity (items)
              </label>
              <div className="relative mt-2">
                <Truck className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
                <input
                  id="van-capacity"
                  type="number"
                  min={1}
                  value={vanCapacity}
                  onChange={(e) => setVanCapacity(Number(e.target.value) || 0)}
                  className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-4 text-sm font-bold tabular-nums text-navy-900 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200"
                />
              </div>
              <p
                className={`mt-1.5 text-xs font-semibold ${
                  selectedTotal > vanCapacity ? 'text-rose-600' : 'text-slate-500'
                }`}
              >
                Selected: {selectedTotal} / {vanCapacity} items
              </p>
            </div>

            <div>
              <p className="text-sm font-bold text-navy-900">3. Starting location</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleUseBrowserLocation}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-2.5 text-xs font-bold text-navy-900 hover:bg-slate-200"
                >
                  <LocateFixed className="h-4 w-4 text-sky-600" />
                  Use my location
                </button>
                <button
                  type="button"
                  onClick={handleUseSaket}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-100 px-3 py-2.5 text-xs font-bold text-amber-900 hover:bg-amber-200"
                >
                  <MapPin className="h-4 w-4 text-orange-600" />
                  Use Saket
                </button>
              </div>
              <p className="mt-1.5 text-xs text-slate-500">Start: {coordLabel}</p>
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800 ring-1 ring-rose-200">
              {error}
            </div>
          )}

          <button
            type="button"
            disabled={planning || claimedByMe.length === 0 || selectedBundleIds.length === 0}
            onClick={() => void handlePlan()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 px-5 py-3.5 text-base font-bold text-white shadow-md transition hover:from-amber-400 hover:to-orange-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Route className="h-5 w-5" />
            {planning ? 'Planning optimal route...' : 'Plan run'}
          </button>
        </section>
      </div>
    );
  }

  // Active run view
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-extrabold text-navy-900">Active run</h1>
            <RunStatusChip status={run.status} />
            <span className="rounded-full bg-slate-200 px-2.5 py-0.5 font-mono text-xs font-semibold text-slate-700">
              v{run.version}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            Run <span className="font-mono">{run.id}</span> · Polling every 3s for shelter demand changes
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {run.status !== 'DONE' && (
            <>
              <Link
                to="/needs"
                className="inline-flex items-center gap-1.5 rounded-xl bg-orange-100 px-3.5 py-2 text-xs font-bold text-orange-800 hover:bg-orange-200"
              >
                <TrendingUp className="h-3.5 w-3.5" />
                Raise a need
              </Link>
              <button
                type="button"
                disabled={replanning}
                onClick={() => void handleManualReplan()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-navy-900 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${replanning ? 'animate-spin' : ''}`}
                />
                {replanning ? 'Replanning...' : 'Replan'}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={startNewRun}
            className="rounded-xl bg-navy-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-navy-800"
          >
            New run
          </button>
        </div>
      </div>

      {/* Highlighted replan banner */}
      {(replanAlert || run.lastChange) && (
        <div className="animate-replan-banner rounded-2xl border-2 border-amber-500 bg-amber-50 p-4 shadow-md">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-navy-950">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-extrabold uppercase tracking-wider text-orange-700">
                Route replanned · v{run.version}
              </p>
              <p className="mt-0.5 text-sm font-bold text-navy-900">
                {replanAlert?.message ?? run.lastChange}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* DONE summary card */}
      {run.status === 'DONE' && (
        <div className="rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 p-6 text-white shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-8 w-8 shrink-0 text-emerald-100" />
              <div>
                <h2 className="text-xl font-extrabold">Run complete — thank you!</h2>
                <p className="text-sm text-emerald-50">
                  All pickups and dropoffs are finished and shelter needs have been updated.
                </p>
              </div>
            </div>
            <div className="flex gap-4 text-center">
              <div className="rounded-xl bg-white/15 px-4 py-2">
                <p className="text-2xl font-extrabold tabular-nums">
                  {doneSummary.blankets}
                </p>
                <p className="text-[11px] font-semibold uppercase text-emerald-100">
                  Blankets
                </p>
              </div>
              <div className="rounded-xl bg-white/15 px-4 py-2">
                <p className="text-2xl font-extrabold tabular-nums">
                  {doneSummary.shelters}
                </p>
                <p className="text-[11px] font-semibold uppercase text-emerald-100">
                  Shelters served
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-2xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800 ring-1 ring-rose-200">
          {error}
        </div>
      )}

      {/* Dispatcher explanation */}
      <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/80">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
            Dispatcher plan explanation
          </p>
          <AiBadge mode={run.aiMode} />
        </div>
        <p className="mt-2 text-sm leading-relaxed text-navy-900">{run.explanation}</p>
        {totalItems(run.unallocated) > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600 ring-1 ring-slate-200">
            <span className="font-semibold text-navy-900">Unallocated on van:</span>
            <ItemBadges items={run.unallocated} compact />
          </div>
        )}
      </div>

      {/* Map + stop list */}
      <div className="grid gap-5 xl:grid-cols-[1.25fr_1fr]">
        <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/80">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-600">
            <span className="text-sm font-extrabold text-navy-900">Route map</span>
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-sky-600" /> Pickup
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-orange-600" /> Dropoff
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-rose-600" /> Late risk
              </span>
            </div>
          </div>

          <div className="h-[460px] w-full overflow-hidden rounded-2xl ring-1 ring-slate-200">
            <MapContainer
              center={[run.start.lat, run.start.lng]}
              zoom={12}
              scrollWheelZoom
              className="h-full w-full"
            >
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              <FitRouteBounds points={routePositions} />

              <Polyline
                positions={routePositions}
                pathOptions={{
                  color: '#0f1f38',
                  weight: 4,
                  opacity: 0.78,
                  dashArray: '8 8',
                }}
              />

              <Marker
                position={[run.start.lat, run.start.lng]}
                icon={createStartMarker()}
              >
                <Popup>
                  <p className="font-bold text-navy-900">Run start</p>
                </Popup>
              </Marker>

              {run.stops.map((stop, i) => {
                const isNew = highlightedStopKeys.has(stopKey(stop));
                return (
                  <Marker
                    key={`${stop.idx}-${stopKey(stop)}`}
                    position={[stop.lat, stop.lng]}
                    icon={createStopMarker(
                      i + 1,
                      stop.type,
                      stop.done,
                      stop.lateRisk,
                      isNew
                    )}
                  >
                    <Popup>
                      <div className="min-w-[180px] space-y-1.5 p-1">
                        <p className="text-xs font-bold uppercase text-slate-500">
                          Stop {i + 1} · {stop.type}
                        </p>
                        <p className="font-bold text-navy-900">{stop.name}</p>
                        <ItemBadges items={stop.items} compact />
                        <p className="text-xs text-slate-600">ETA: +{stop.etaMin} min</p>
                      </div>
                    </Popup>
                  </Marker>
                );
              })}
            </MapContainer>
          </div>
        </section>

        <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/80">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-extrabold text-navy-900">
              Stops ({run.stops.filter((s) => s.done).length}/{run.stops.length} done)
            </h2>
            <span className="text-xs font-semibold text-slate-500">
              Cap: {run.vanCapacity} items
            </span>
          </div>

          <div className="space-y-3">
            {run.stops.map((stop, i) => {
              const isNew = highlightedStopKeys.has(stopKey(stop));
              const firstUndoneIdx = run.stops.findIndex((s) => !s.done);
              const isNextStop = !stop.done && i === firstUndoneIdx;
              return (
                <div
                  key={`${stop.idx}-${stopKey(stop)}`}
                  className={`rounded-2xl border p-4 transition ${
                    isNew ? 'animate-replan-in border-amber-500 bg-amber-50/70' : ''
                  } ${
                    stop.done
                      ? 'border-slate-200 bg-slate-50 opacity-75'
                      : stop.lateRisk
                      ? 'border-rose-300 bg-rose-50/40'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-extrabold text-white ${
                          stop.done
                            ? 'bg-slate-400'
                            : stop.lateRisk
                            ? 'bg-rose-600'
                            : stop.type === 'pickup'
                            ? 'bg-sky-600'
                            : 'bg-orange-600'
                        }`}
                      >
                        {stop.done ? '✓' : i + 1}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                              stop.type === 'pickup'
                                ? 'bg-sky-100 text-sky-800'
                                : 'bg-orange-100 text-orange-800'
                            }`}
                          >
                            {stop.type}
                          </span>
                          {isNew && (
                            <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold uppercase text-navy-950">
                              Added
                            </span>
                          )}
                          {stop.lateRisk && !stop.done && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                              <AlertTriangle className="h-3 w-3" />
                              Late risk
                            </span>
                          )}
                        </div>
                        <p
                          className={`mt-1 text-sm font-extrabold ${
                            stop.done
                              ? 'text-slate-500 line-through'
                              : 'text-navy-900'
                          }`}
                        >
                          {stop.name}
                        </p>
                        <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-500">
                          <Clock className="h-3 w-3" />
                          ETA +{stop.etaMin} min
                        </p>
                      </div>
                    </div>

                    {!stop.done && (
                      isNextStop ? (
                        <button
                          type="button"
                          disabled={completingIdx === stop.idx}
                          onClick={() => void handleCompleteStop(stop.idx)}
                          className="shrink-0 rounded-xl bg-navy-900 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-600 disabled:opacity-60"
                        >
                          {completingIdx === stop.idx ? 'Saving...' : 'Mark done'}
                        </button>
                      ) : (
                        <span
                          className="shrink-0 rounded-xl bg-slate-100 px-3 py-2 text-[11px] font-semibold text-slate-500 ring-1 ring-slate-200"
                          title="Backend requires stops to be completed in order"
                        >
                          Up next
                        </span>
                      )
                    )}
                  </div>
                  <div className="mt-2.5 pl-11">
                    <ItemBadges items={stop.items} compact />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
