import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Cpu,
  MessageSquareText,
  Send,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {
  API_MODE,
  createNeed,
  getBoard,
  getMockAiMode,
  parseNeed,
  SAMPLE_MESSAGES,
  setMockAiMode,
  updateNeed,
} from '../api/client';
import {
  getUserErrorMessage,
  type ItemCounts,
  type Need,
  type Shelter,
} from '../api/types';
import {
  formatDeadline,
  ITEM_KEYS,
  normalizeItems,
  toDatetimeLocalValue,
  totalItems,
} from '../api/utils';
import { usePolling } from '../hooks/usePolling';
import { AiBadge } from '../components/AiBadge';
import { ItemBadges } from '../components/ItemBadges';
import { CardSkeleton } from '../components/Skeleton';
import { NeedStatusChip } from '../components/StatusChip';

interface EditableDraft {
  id: string;
  shelterId: string;
  shelterNameGuess: string | null;
  items: Required<ItemCounts>;
  deadlineLocal: string;
  confidence: number;
  notes: string | null;
  aiMode: 'bedrock' | 'fallback';
}

interface NeedsPageProps {
  activeRunId: string | null;
}

const ITEM_LABELS: Record<keyof ItemCounts, string> = {
  blanket: 'Blankets',
  jacket: 'Jackets',
  sweater: 'Sweaters',
  other: 'Other',
};

export function NeedsPage({ activeRunId }: NeedsPageProps) {
  const [shelters, setShelters] = useState<Shelter[]>([]);
  const [needs, setNeeds] = useState<Need[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [parsing, setParsing] = useState(false);
  const [drafts, setDrafts] = useState<EditableDraft[]>([]);
  const [parseAiMode, setParseAiMode] = useState<'bedrock' | 'fallback' | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const [raiseInputs, setRaiseInputs] = useState<Record<string, string>>({});
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [mockMode, setMockModeLocal] = useState<'bedrock' | 'fallback'>(() =>
    getMockAiMode()
  );

  const loadBoard = useCallback(async () => {
    try {
      const board = await getBoard();
      setShelters(board.shelters);
      setNeeds(board.needs);
    } catch (err) {
      setFeedback({ tone: 'err', text: getUserErrorMessage(err) });
    } finally {
      setLoading(false);
    }
  }, []);

  usePolling(loadBoard, 3000);

  const shelterMap = useMemo(() => {
    const m = new Map<string, Shelter>();
    shelters.forEach((s) => m.set(s.id, s));
    return m;
  }, [shelters]);

  const handleParse = async () => {
    const trimmed = message.trim();
    if (!trimmed) {
      setFeedback({ tone: 'err', text: 'Paste a shelter message first.' });
      return;
    }
    setParsing(true);
    setFeedback(null);
    try {
      const res = await parseNeed({ message: trimmed });
      setParseAiMode(res.aiMode);
      const editable: EditableDraft[] = res.drafts.map((d, idx) => ({
        id: `draft_${Date.now()}_${idx}`,
        shelterId: d.shelterId ?? shelters[0]?.id ?? '',
        shelterNameGuess: d.shelterNameGuess ?? null,
        items: normalizeItems(d.items),
        deadlineLocal: toDatetimeLocalValue(d.deadline),
        confidence: d.confidence,
        notes: d.notes ?? null,
        aiMode: res.aiMode,
      }));
      setDrafts(editable);
    } catch (err) {
      setFeedback({ tone: 'err', text: getUserErrorMessage(err) });
    } finally {
      setParsing(false);
    }
  };

  const updateDraft = (id: string, patch: Partial<EditableDraft>) => {
    setDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  };

  const handleConfirmDraft = async (draft: EditableDraft) => {
    if (!draft.shelterId) {
      setFeedback({ tone: 'err', text: 'Pick a shelter before posting.' });
      return;
    }
    if (totalItems(draft.items) === 0) {
      setFeedback({ tone: 'err', text: 'Add at least one item count to post a need.' });
      return;
    }
    setConfirmingId(draft.id);
    setFeedback(null);
    try {
      const deadlineIso = new Date(draft.deadlineLocal).toISOString();
      await createNeed({
        shelterId: draft.shelterId,
        items: draft.items,
        deadline: deadlineIso,
        rawMessage: message.trim() || null,
      });
      setDrafts((prev) => prev.filter((d) => d.id !== draft.id));
      const shName = shelterMap.get(draft.shelterId)?.name ?? 'Shelter';
      setFeedback({
        tone: 'ok',
        text: `Posted need for ${shName}. It is now live on the board.`,
      });
      void loadBoard();
    } catch (err) {
      setFeedback({ tone: 'err', text: getUserErrorMessage(err) });
    } finally {
      setConfirmingId(null);
    }
  };

  const primaryItemKey = (need: Need): keyof ItemCounts => {
    for (const k of ITEM_KEYS) {
      if ((need.items[k] ?? 0) > 0) return k;
    }
    return 'blanket';
  };

  const handleRaiseNeed = async (need: Need, targetCount: number) => {
    if (!Number.isFinite(targetCount) || targetCount <= 0) {
      setFeedback({ tone: 'err', text: 'Enter a valid item count greater than 0.' });
      return;
    }
    const key = primaryItemKey(need);
    const updatedItems: ItemCounts = { ...need.items, [key]: Math.round(targetCount) };
    setUpdatingId(need.id);
    setFeedback(null);
    try {
      await updateNeed(need.id, { items: updatedItems });
      const shName = shelterMap.get(need.shelterId)?.name ?? 'Shelter';
      setFeedback({
        tone: 'ok',
        text: `${shName} raised ${ITEM_LABELS[key].toLowerCase()} to ${Math.round(
          targetCount
        )}. Any active run delivering there is replanning now.`,
      });
      setRaiseInputs((prev) => ({ ...prev, [need.id]: '' }));
      void loadBoard();
    } catch (err) {
      setFeedback({ tone: 'err', text: getUserErrorMessage(err) });
    } finally {
      setUpdatingId(null);
    }
  };

  const sortedNeeds = useMemo(() => {
    return [...needs].sort((a, b) => {
      const order = { OPEN: 0, PARTIAL: 1, FULFILLED: 2, CANCELLED: 3 };
      const d = order[a.status] - order[b.status];
      if (d !== 0) return d;
      return new Date(a.deadline).getTime() - new Date(b.deadline).getTime();
    });
  }, [needs]);

  const toggleMockAi = () => {
    const next = mockMode === 'bedrock' ? 'fallback' : 'bedrock';
    setMockAiMode(next);
    setMockModeLocal(next);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-navy-900">Shelter needs</h1>
          <p className="text-sm text-slate-600">
            Turn plain-text WhatsApp messages (English, Hindi, or Hinglish) into structured requests, or raise an existing need mid-route.
          </p>
        </div>
        {API_MODE === 'mock' && (
          <button
            type="button"
            onClick={toggleMockAi}
            className="inline-flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
          >
            {mockMode === 'bedrock' ? (
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
            ) : (
              <Cpu className="h-3.5 w-3.5 text-slate-500" />
            )}
            Mock AI: {mockMode === 'bedrock' ? 'Bedrock' : 'Fallback'}
          </button>
        )}
      </div>

      {feedback && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm font-medium ring-1 ${
            feedback.tone === 'ok'
              ? 'bg-emerald-50 text-emerald-900 ring-emerald-200'
              : 'bg-rose-50 text-rose-800 ring-rose-200'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.tone === 'ok' && (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            )}
            {feedback.text}
          </span>
          {feedback.tone === 'ok' && activeRunId && (
            <Link
              to="/run"
              className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
            >
              Watch run replan <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-[1.05fr_1fr]">
        {/* Panel 1: Parse a message */}
        <section className="space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/80">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-navy-900">
              <MessageSquareText className="h-5 w-5 text-amber-600" />
              Parse shelter message
            </h2>
            {parseAiMode && <AiBadge mode={parseAiMode} />}
          </div>

          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Quick demo messages
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {SAMPLE_MESSAGES.map((sample, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setMessage(sample)}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs font-medium text-slate-700 transition hover:border-amber-400 hover:bg-amber-50/50"
                >
                  <span className="line-clamp-2">{sample}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="shelter-msg"
              className="block text-sm font-semibold text-navy-900"
            >
              Shelter message
            </label>
            <textarea
              id="shelter-msg"
              rows={4}
              maxLength={2000}
              placeholder="Paste a message like: Rain Basera CP ko aaj raat tak 20 kambal aur 5 jacket chahiye..."
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-navy-900 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200"
            />
          </div>

          <button
            type="button"
            disabled={parsing}
            onClick={() => void handleParse()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-navy-900 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-navy-800 disabled:opacity-60"
          >
            <Sparkles className="h-4 w-4 text-amber-400" />
            {parsing ? 'Parsing message...' : 'Parse into structured need'}
          </button>

          {/* Draft cards */}
          {drafts.length > 0 && (
            <div className="space-y-3 border-t border-slate-100 pt-4">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                Review draft ({drafts.length})
              </p>
              {drafts.map((draft) => (
                <div
                  key={draft.id}
                  className="space-y-3 rounded-2xl border border-amber-300 bg-amber-50/40 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <AiBadge mode={draft.aiMode} />
                    <span className="text-xs font-semibold text-amber-900 tabular-nums">
                      Confidence {Math.round(draft.confidence * 100)}%
                    </span>
                  </div>

                  {draft.aiMode === 'fallback' && (
                    <div className="rounded-xl bg-sky-50/80 px-3.5 py-2.5 text-xs text-slate-700 ring-1 ring-sky-200">
                      <p className="font-bold text-navy-900">
                        Quick-parsed with offline rules
                      </p>
                      <p className="mt-0.5 leading-relaxed text-slate-600">
                        {draft.notes ??
                          'Review the shelter, item counts, and deadline before posting.'}
                      </p>
                    </div>
                  )}

                  {draft.aiMode === 'bedrock' && draft.notes && (
                    <p className="rounded-lg bg-white/80 px-3 py-2 text-xs text-slate-700 ring-1 ring-amber-200/70">
                      {draft.notes}
                    </p>
                  )}

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Shelter
                      </label>
                      <select
                        value={draft.shelterId}
                        onChange={(e) =>
                          updateDraft(draft.id, { shelterId: e.target.value })
                        }
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-navy-900 outline-none focus:border-amber-500"
                      >
                        {shelters.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Needed by
                      </label>
                      <input
                        type="datetime-local"
                        value={draft.deadlineLocal}
                        onChange={(e) =>
                          updateDraft(draft.id, { deadlineLocal: e.target.value })
                        }
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-navy-900 outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {ITEM_KEYS.map((key) => (
                      <label key={key} className="block">
                        <span className="text-[11px] font-semibold text-slate-600">
                          {ITEM_LABELS[key]}
                        </span>
                        <input
                          type="number"
                          min={0}
                          value={draft.items[key]}
                          onChange={(e) =>
                            updateDraft(draft.id, {
                              items: {
                                ...draft.items,
                                [key]: Math.max(0, parseInt(e.target.value, 10) || 0),
                              },
                            })
                          }
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-bold tabular-nums text-navy-900 outline-none focus:border-amber-500"
                        />
                      </label>
                    ))}
                  </div>

                  <button
                    type="button"
                    disabled={confirmingId === draft.id}
                    onClick={() => void handleConfirmDraft(draft)}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:from-amber-400 hover:to-orange-500 disabled:opacity-60"
                  >
                    <Send className="h-4 w-4" />
                    {confirmingId === draft.id ? 'Posting...' : 'Confirm & post need'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Panel 2: Existing needs + live raise control */}
        <section className="space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/80">
          <div>
            <h2 className="flex items-center gap-2 text-base font-extrabold text-navy-900">
              <TrendingUp className="h-5 w-5 text-rose-600" />
              Active &amp; recent needs
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Raise a shelter’s count while a run is active to trigger automatic route replanning.
            </p>
          </div>

          {loading ? (
            <CardSkeleton rows={3} />
          ) : sortedNeeds.length === 0 ? (
            <div className="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">
              No shelter needs posted yet. Parse a message on the left to add one.
            </div>
          ) : (
            <div className="space-y-3">
              {sortedNeeds.map((need) => {
                const sh = shelterMap.get(need.shelterId);
                const key = primaryItemKey(need);
                const currentQty = need.items[key] ?? 0;
                const deliveredTotal = totalItems(need.itemsDelivered);
                const reqTotal = totalItems(need.items);
                const pct =
                  reqTotal > 0 ? Math.min(100, Math.round((deliveredTotal / reqTotal) * 100)) : 0;
                const customVal = raiseInputs[need.id] ?? '';
                const suggestedHigher = currentQty + 5;

                return (
                  <div
                    key={need.id}
                    className="rounded-2xl border border-slate-200 bg-slate-50/65 p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-extrabold text-navy-900">
                          {sh?.name ?? need.shelterId}
                        </p>
                        <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-500">
                          <Clock className="h-3 w-3" />
                          {formatDeadline(need.deadline)} · v{need.version}
                        </p>
                      </div>
                      <NeedStatusChip status={need.status} />
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                      <ItemBadges items={need.items} />
                      <span className="text-xs font-semibold text-slate-500 tabular-nums">
                        {deliveredTotal}/{reqTotal} delivered
                      </span>
                    </div>

                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className={`h-full rounded-full transition-all ${
                          need.status === 'FULFILLED' ? 'bg-emerald-500' : 'bg-amber-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    {(need.status === 'OPEN' || need.status === 'PARTIAL') && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-200/80 pt-3">
                        <span className="text-xs font-semibold text-slate-600">
                          Raise {ITEM_LABELS[key].toLowerCase()} to:
                        </span>
                        <input
                          type="number"
                          min={currentQty + 1}
                          placeholder={String(suggestedHigher)}
                          value={customVal}
                          onChange={(e) =>
                            setRaiseInputs((prev) => ({
                              ...prev,
                              [need.id]: e.target.value,
                            }))
                          }
                          className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-bold tabular-nums text-navy-900 outline-none focus:border-amber-500"
                        />
                        <button
                          type="button"
                          disabled={updatingId === need.id}
                          onClick={() =>
                            void handleRaiseNeed(
                              need,
                              customVal ? Number(customVal) : suggestedHigher
                            )
                          }
                          className="rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-orange-500 disabled:opacity-50"
                        >
                          {updatingId === need.id
                            ? 'Updating...'
                            : `Raise to ${customVal || suggestedHigher}`}
                        </button>
                        <button
                          type="button"
                          disabled={updatingId === need.id}
                          onClick={() => void handleRaiseNeed(need, currentQty + 10)}
                          className="rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-navy-900 ring-1 ring-slate-200 hover:bg-slate-100 disabled:opacity-50"
                        >
                          +10
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
