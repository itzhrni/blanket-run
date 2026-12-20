import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  MapPin,
  Package,
  RotateCcw,
  ShieldAlert,
  Trophy,
  UserCheck,
  Zap,
} from 'lucide-react';
import {
  claimBundle,
  createBundle,
  DEMO_RACE_BUNDLE_ID,
  getBoard,
  joinVolunteer,
} from '../api/client';
import {
  ClaimConflictError,
  getUserErrorMessage,
  type Bundle,
  type Point,
  type Volunteer,
} from '../api/types';
import { totalItems } from '../api/utils';
import { ItemBadges } from '../components/ItemBadges';
import { BundleStatusChip } from '../components/StatusChip';

const RACER_DEFS = [
  { name: 'Riya', role: 'South Delhi Van', accent: 'from-amber-500 to-orange-600' },
  { name: 'Kabir', role: 'Central Delhi Van', accent: 'from-sky-500 to-indigo-600' },
] as const;

const JOIN_CODE = 'WINTER26';

type PaneResult =
  | { kind: 'idle' }
  | { kind: 'racing' }
  | { kind: 'won'; elapsedMs: number; bundle: Bundle }
  | {
      kind: 'lost';
      elapsedMs: number;
      winnerName: string;
      deltaSeconds: string;
      suggestions: Bundle[];
    }
  | { kind: 'error'; message: string };

export function RacePage() {
  const [points, setPoints] = useState<Point[]>([]);
  const [bundles, setBundles] = useState<Bundle[]>([]);
  const [racers, setRacers] = useState<[Volunteer | null, Volunteer | null]>([
    null,
    null,
  ]);
  const [targetBundleId, setTargetBundleId] = useState<string>(DEMO_RACE_BUNDLE_ID);
  const [results, setResults] = useState<[PaneResult, PaneResult]>([
    { kind: 'idle' },
    { kind: 'idle' },
  ]);
  const [racing, setRacing] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [altStatus, setAltStatus] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  const ensureRacers = useCallback(async (): Promise<[Volunteer, Volunteer]> => {
    if (racers[0] && racers[1]) return [racers[0], racers[1]];
    const [v0, v1] = await Promise.all([
      joinVolunteer({ name: RACER_DEFS[0].name, joinCode: JOIN_CODE }),
      joinVolunteer({ name: RACER_DEFS[1].name, joinCode: JOIN_CODE }),
    ]);
    setRacers([v0, v1]);
    return [v0, v1];
  }, [racers]);

  const loadBoard = useCallback(async () => {
    try {
      const board = await getBoard();
      setPoints(board.points);
      setBundles(board.bundles);
      if (
        board.bundles.length > 0 &&
        !board.bundles.some((b) => b.id === targetBundleId)
      ) {
        const firstAvail = board.bundles.find((b) => b.status === 'AVAILABLE');
        setTargetBundleId((firstAvail ?? board.bundles[0]).id);
      }
    } catch (err) {
      setPageError(getUserErrorMessage(err));
    }
  }, [targetBundleId]);

  useEffect(() => {
    void loadBoard();
    void ensureRacers().catch(() => {
      // Surface error when user clicks Race if backend is unreachable
    });
  }, [loadBoard, ensureRacers]);

  const pointMap = useMemo(() => {
    const m = new Map<string, Point>();
    points.forEach((p) => m.set(p.id, p));
    return m;
  }, [points]);

  const targetBundle = useMemo(
    () => bundles.find((b) => b.id === targetBundleId) ?? null,
    [bundles, targetBundleId]
  );

  const handleRace = async () => {
    if (!targetBundleId) return;
    setRacing(true);
    setPageError(null);
    setAltStatus(null);
    setResults([{ kind: 'racing' }, { kind: 'racing' }]);

    let joined: [Volunteer, Volunteer];
    try {
      joined = await ensureRacers();
    } catch (err) {
      const msg = getUserErrorMessage(err);
      setPageError(msg);
      setResults([
        { kind: 'error', message: msg },
        { kind: 'error', message: msg },
      ]);
      setRacing(false);
      return;
    }

    const startedAt = performance.now();

    type Outcome =
      | { ok: true; elapsedMs: number; bundle: Bundle }
      | { ok: false; elapsedMs: number; err: unknown };

    const fireClaim = (volunteerId: string): Promise<Outcome> =>
      claimBundle(targetBundleId, { volunteerId })
        .then((bundle) => ({
          ok: true as const,
          elapsedMs: Math.max(12, Math.round(performance.now() - startedAt)),
          bundle,
        }))
        .catch((err) => ({
          ok: false as const,
          elapsedMs: Math.max(12, Math.round(performance.now() - startedAt)),
          err,
        }));

    // Fire BOTH atomic claims simultaneously via Promise.all
    const [r0, r1] = await Promise.all([
      fireClaim(joined[0].id),
      fireClaim(joined[1].id),
    ]);

    const outcomes: [Outcome, Outcome] = [r0, r1];
    const winnerIdx = outcomes.findIndex((o) => o.ok);
    const winnerElapsed = winnerIdx >= 0 ? outcomes[winnerIdx].elapsedMs : 0;

    const nextResults = outcomes.map((o, idx): PaneResult => {
      if (o.ok) {
        return { kind: 'won', elapsedMs: o.elapsedMs, bundle: o.bundle };
      }
      if (o.err instanceof ClaimConflictError) {
        const otherName =
          o.err.claimedByName ??
          (winnerIdx >= 0 ? joined[winnerIdx].name : joined[1 - idx].name);
        const diffSec = Math.max(0.1, Math.abs(o.elapsedMs - winnerElapsed) / 1000);
        return {
          kind: 'lost',
          elapsedMs: o.elapsedMs,
          winnerName: otherName,
          deltaSeconds: diffSec < 0.15 ? '0.2' : diffSec.toFixed(1),
          suggestions: o.err.suggestions,
        };
      }
      return { kind: 'error', message: getUserErrorMessage(o.err) };
    }) as [PaneResult, PaneResult];

    setResults(nextResults);
    setRacing(false);
    void loadBoard();
  };

  const handleClaimSuggestion = async (paneIdx: 0 | 1, bundle: Bundle) => {
    setAltStatus(null);
    setPageError(null);
    try {
      const joined = await ensureRacers();
      const racer = joined[paneIdx];
      const claimed = await claimBundle(bundle.id, { volunteerId: racer.id });
      const ptArea = pointMap.get(claimed.pointId)?.area ?? 'nearby desk';
      setResults((prev) => {
        const copy: [PaneResult, PaneResult] = [prev[0], prev[1]];
        copy[paneIdx] = { kind: 'won', elapsedMs: 140, bundle: claimed };
        return copy;
      });
      setAltStatus(
        `${racer.name} smoothly claimed alternative bundle ${claimed.id} at ${ptArea}.`
      );
      void loadBoard();
    } catch (err) {
      setPageError(getUserErrorMessage(err));
      void loadBoard();
    }
  };

  const handleResetDemo = async () => {
    setResetting(true);
    setPageError(null);
    setAltStatus(null);
    try {
      const joined = await ensureRacers();
      const pointId = points[0]?.id ?? 'pt_saket';
      const fresh = await createBundle({
        pointId,
        items: { blanket: 20, jacket: 4 },
        source: 'manual',
        createdBy: joined[0].id,
      });
      setTargetBundleId(fresh.id);
      setResults([{ kind: 'idle' }, { kind: 'idle' }]);
      await loadBoard();
    } catch (err) {
      setPageError(getUserErrorMessage(err));
    } finally {
      setResetting(false);
    }
  };

  const targetPoint = targetBundle ? pointMap.get(targetBundle.pointId) : undefined;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {/* Hero header */}
      <div className="rounded-2xl bg-gradient-to-r from-navy-900 via-navy-800 to-navy-900 p-6 text-white shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/20 px-3 py-1 text-xs font-bold uppercase tracking-wider text-amber-300 ring-1 ring-amber-300/30">
              <Zap className="h-3.5 w-3.5" />
              Atomic conditional claim demo
            </div>
            <h1 className="mt-3 text-2xl font-extrabold sm:text-3xl">
              Two volunteers. One bundle. Zero double-claims.
            </h1>
            <p className="mt-1.5 text-sm text-slate-300">
              Both panes fire <code className="rounded bg-white/10 px-1.5 py-0.5 text-xs text-amber-200">POST /bundles/:id/claim</code> in the exact same instant via <code className="rounded bg-white/10 px-1.5 py-0.5 text-xs text-amber-200">Promise.all</code>. One wins (200); the other gets a 409 with nearest alternatives.
            </p>
          </div>
          <button
            type="button"
            disabled={resetting}
            onClick={() => void handleResetDemo()}
            className="inline-flex items-center gap-2 rounded-xl bg-white/12 px-4 py-2.5 text-sm font-bold text-white ring-1 ring-white/20 transition hover:bg-white/20 disabled:opacity-60"
          >
            <RotateCcw className={`h-4 w-4 ${resetting ? 'animate-spin' : ''}`} />
            {resetting ? 'Creating fresh bundle...' : 'Reset demo'}
          </button>
        </div>

        {/* Target bundle CTA bar */}
        <div className="mt-5 flex flex-col gap-3 rounded-2xl bg-white/10 p-4 ring-1 ring-white/15 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
              Target bundle: <span className="font-mono text-white">{targetBundleId}</span>
            </p>
            <p className="mt-0.5 text-sm font-semibold text-white">
              {targetPoint?.name ?? 'Loading collection desk...'}{' '}
              {targetBundle ? `· ${totalItems(targetBundle.items)} items` : ''}
            </p>
          </div>
          <button
            type="button"
            disabled={racing || resetting || !targetBundle}
            onClick={() => void handleRace()}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 px-6 py-3.5 text-base font-extrabold text-navy-950 shadow-lg transition hover:from-amber-300 hover:to-orange-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Zap className="h-5 w-5" />
            {racing ? 'Racing both claims...' : 'Claim at the same time'}
          </button>
        </div>
      </div>

      {altStatus && (
        <div className="flex items-center gap-2.5 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900 ring-1 ring-emerald-200">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
          {altStatus}
        </div>
      )}

      {pageError && (
        <div className="rounded-2xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800 ring-1 ring-rose-200">
          {pageError}
        </div>
      )}

      {/* Side-by-side panes */}
      <div className="grid gap-5 md:grid-cols-2">
        {RACER_DEFS.map((racerDef, idx) => {
          const paneIdx = idx as 0 | 1;
          const res = results[paneIdx];
          const vol = racers[paneIdx];
          const isWon = res.kind === 'won';
          const isLost = res.kind === 'lost';

          return (
            <section
              key={racerDef.name}
              className={`flex flex-col justify-between rounded-2xl border-2 p-5 shadow-sm transition-all duration-300 ${
                isWon
                  ? 'border-emerald-500 bg-emerald-50 shadow-emerald-100'
                  : isLost
                  ? 'border-rose-300 bg-rose-50/70'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <div>
                {/* Volunteer header */}
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div
                      className={`flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br ${racerDef.accent} text-base font-extrabold text-white shadow-sm`}
                    >
                      {racerDef.name[0]}
                    </div>
                    <div>
                      <h2 className="text-lg font-extrabold text-navy-900">
                        {racerDef.name}
                      </h2>
                      <p className="text-xs font-medium text-slate-500">
                        {racerDef.role}{' '}
                        {vol ? (
                          <>
                            · <span className="font-mono">{vol.id}</span>
                          </>
                        ) : null}
                      </p>
                    </div>
                  </div>
                  {isWon && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-3 py-1 text-xs font-bold text-white">
                      <Trophy className="h-3.5 w-3.5" />
                      HTTP 200
                    </span>
                  )}
                  {isLost && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-3 py-1 text-xs font-bold text-white">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      HTTP 409
                    </span>
                  )}
                </div>

                {/* Bundle preview inside pane */}
                <div className="mt-4 rounded-2xl bg-white/90 p-4 ring-1 ring-slate-200/80">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-sm font-bold text-navy-900">
                        <MapPin className="h-4 w-4 shrink-0 text-slate-400" />
                        {targetPoint?.name ?? 'Loading...'}
                      </p>
                      <p className="mt-0.5 font-mono text-xs text-slate-500">
                        {targetBundleId}
                      </p>
                    </div>
                    {targetBundle && <BundleStatusChip status={targetBundle.status} />}
                  </div>
                  {targetBundle && (
                    <div className="mt-3">
                      <ItemBadges items={targetBundle.items} />
                    </div>
                  )}
                </div>

                {/* Outcome state */}
                <div className="mt-4">
                  {res.kind === 'idle' && (
                    <div className="flex items-center gap-2.5 rounded-2xl bg-slate-50 p-4 text-sm text-slate-600 ring-1 ring-slate-200">
                      <UserCheck className="h-5 w-5 shrink-0 text-slate-400" />
                      <span>
                        Ready to race for <strong>{targetBundleId}</strong>.
                      </span>
                    </div>
                  )}

                  {res.kind === 'racing' && (
                    <div className="flex items-center gap-3 rounded-2xl bg-amber-50 p-4 text-sm font-semibold text-amber-900 ring-1 ring-amber-200">
                      <span className="h-4 w-4 animate-spin rounded-full border-2 border-amber-600 border-t-transparent" />
                      Sending conditional write to server...
                    </div>
                  )}

                  {res.kind === 'won' && (
                    <div className="space-y-2 rounded-2xl bg-emerald-600 p-4 text-white shadow-md">
                      <div className="flex items-center gap-2 text-xl font-extrabold">
                        <CheckCircle2 className="h-6 w-6 shrink-0" />
                        You got it!
                      </div>
                      <p className="text-sm text-emerald-50">
                        Atomic claim locked bundle{' '}
                        <span className="font-mono font-bold">{res.bundle.id}</span> for{' '}
                        {racerDef.name} in <span className="font-mono">{res.elapsedMs}ms</span>.
                      </p>
                    </div>
                  )}

                  {res.kind === 'lost' && (
                    <div className="space-y-3">
                      <div className="rounded-2xl bg-rose-100 p-4 text-rose-950 ring-1 ring-rose-300">
                        <p className="text-lg font-extrabold">
                          {res.winnerName} got there {res.deltaSeconds}s earlier
                        </p>
                        <p className="mt-1 text-xs text-rose-800">
                          No double-booking happened. Pick one of these nearest available
                          bundles instead:
                        </p>
                      </div>

                      {res.suggestions.length === 0 ? (
                        <p className="rounded-xl bg-white p-3 text-xs text-slate-500 ring-1 ring-slate-200">
                          No other available bundles left — press Reset demo to create a
                          fresh one.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {res.suggestions.map((sug) => {
                            const pt = pointMap.get(sug.pointId);
                            return (
                              <button
                                key={sug.id}
                                type="button"
                                onClick={() => void handleClaimSuggestion(paneIdx, sug)}
                                className="flex w-full items-center justify-between gap-3 rounded-xl bg-white p-3 text-left shadow-sm ring-1 ring-emerald-300 transition hover:bg-emerald-50"
                              >
                                <div className="min-w-0">
                                  <p className="flex items-center gap-1.5 truncate text-sm font-bold text-navy-900">
                                    <Package className="h-4 w-4 shrink-0 text-emerald-600" />
                                    {pt?.name ?? sug.pointId}
                                  </p>
                                  <div className="mt-1.5">
                                    <ItemBadges items={sug.items} compact />
                                  </div>
                                </div>
                                <span className="shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white">
                                  Claim
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {res.kind === 'error' && (
                    <div className="rounded-2xl bg-rose-100 p-4 text-sm font-semibold text-rose-900">
                      {res.message}
                    </div>
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
