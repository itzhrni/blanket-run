import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  Camera,
  CheckCircle2,
  Cpu,
  ImagePlus,
  Loader2,
  Minus,
  Plus,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  analyzePhoto,
  API_MODE,
  createBundle,
  getBoard,
  getMockAiMode,
  setMockAiMode,
} from '../api/client';
import { getUserErrorMessage, type ItemCounts, type Point } from '../api/types';
import { ITEM_KEYS, normalizeItems, totalItems } from '../api/utils';
import type { StoredVolunteer } from '../hooks/useVolunteer';
import { AiBadge } from '../components/AiBadge';
import { ItemBadges } from '../components/ItemBadges';

interface StockPageProps {
  volunteer: StoredVolunteer | null;
  onRequireJoin: () => void;
}

const ITEM_LABELS: Record<keyof ItemCounts, string> = {
  blanket: 'Blankets',
  jacket: 'Jackets',
  sweater: 'Sweaters',
  other: 'Other warm items',
};

async function resizeImageToJpegBase64(
  file: File,
  maxEdge = 1280,
  quality = 0.8
): Promise<{ base64: string; dataUrl: string; width: number; height: number; kb: number }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read that image file.'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image processing is not supported in this browser.');
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const base64 = dataUrl.split(',')[1] ?? '';
    const kb = Math.round((base64.length * 3) / 4 / 1024);
    return { base64, dataUrl, width, height, kb };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function StockPage({ volunteer, onRequireJoin }: StockPageProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [points, setPoints] = useState<Point[]>([]);
  const [pointId, setPointId] = useState('');
  const [loadingPoints, setLoadingPoints] = useState(true);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [resizedMeta, setResizedMeta] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);

  const [analyzing, setAnalyzing] = useState(false);
  const [aiResult, setAiResult] = useState<{
    aiMode: 'bedrock' | 'fallback';
    confidence: number;
    notes: string;
  } | null>(null);
  const [mockMode, setMockModeLocal] = useState<'bedrock' | 'fallback'>(() =>
    getMockAiMode()
  );

  const [counts, setCounts] = useState<Required<ItemCounts>>({
    blanket: 0,
    jacket: 0,
    sweater: 0,
    other: 0,
  });

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedBundle, setSavedBundle] = useState<{
    id: string;
    pointName: string;
    items: ItemCounts;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const board = await getBoard();
        if (!active) return;
        setPoints(board.points);
        if (board.points.length > 0) setPointId(board.points[0].id);
      } catch (err) {
        if (active) setError(getUserErrorMessage(err));
      } finally {
        if (active) setLoadingPoints(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const runAnalysis = useCallback(async (base64: string) => {
    setAnalyzing(true);
    setError(null);
    setAiResult(null);
    try {
      const result = await analyzePhoto({
        imageBase64: base64,
        mediaType: 'image/jpeg',
      });
      setCounts(normalizeItems(result.items));
      setAiResult({
        aiMode: result.aiMode,
        confidence: result.confidence,
        notes: result.notes,
      });
    } catch {
      // Never show a raw AI failure — fall back gracefully to manual entry
      setAiResult({
        aiMode: 'fallback',
        confidence: 0,
        notes: 'AI counting is unavailable right now. Please enter item counts below.',
      });
    } finally {
      setAnalyzing(false);
    }
  }, []);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSavedBundle(null);
    try {
      const resized = await resizeImageToJpegBase64(file, 1280, 0.8);
      setPreviewUrl(resized.dataUrl);
      setResizedMeta(`${resized.width}×${resized.height}px · ${resized.kb} KB JPEG`);
      setImageBase64(resized.base64);
      await runAnalysis(resized.base64);
    } catch (err) {
      setError(getUserErrorMessage(err));
    }
  };

  const adjustCount = (key: keyof ItemCounts, delta: number) => {
    setCounts((prev) => ({
      ...prev,
      [key]: Math.max(0, prev[key] + delta),
    }));
  };

  const setExactCount = (key: keyof ItemCounts, value: string) => {
    const num = Math.max(0, parseInt(value, 10) || 0);
    setCounts((prev) => ({ ...prev, [key]: num }));
  };

  const handleSave = async () => {
    if (!volunteer) {
      onRequireJoin();
      return;
    }
    if (!pointId) {
      setError('Choose a collection point first.');
      return;
    }
    if (totalItems(counts) === 0) {
      setError('Add at least one blanket, jacket, sweater, or other item before saving.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const bundle = await createBundle({
        pointId,
        items: counts,
        source: imageBase64 ? 'photo' : 'manual',
        createdBy: volunteer.id,
      });
      const ptName = points.find((p) => p.id === pointId)?.name ?? 'Collection desk';
      setSavedBundle({ id: bundle.id, pointName: ptName, items: bundle.items });
    } catch (err) {
      setError(getUserErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const resetForm = () => {
    setPreviewUrl(null);
    setResizedMeta(null);
    setImageBase64(null);
    setAiResult(null);
    setSavedBundle(null);
    setError(null);
    setCounts({ blanket: 0, jacket: 0, sweater: 0, other: 0 });
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const toggleMockAi = () => {
    const next = mockMode === 'bedrock' ? 'fallback' : 'bedrock';
    setMockAiMode(next);
    setMockModeLocal(next);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-navy-900">Add donation stock</h1>
          <p className="text-sm text-slate-600">
            Snap a photo of a donation pile. Counts are suggested automatically and you can edit every number before saving.
          </p>
        </div>
        {API_MODE === 'mock' && (
          <button
            type="button"
            onClick={toggleMockAi}
            className="inline-flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
            title="Switch mock AI response between bedrock and fallback"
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

      {savedBundle && (
        <div className="rounded-2xl bg-emerald-50 p-5 text-emerald-950 ring-1 ring-emerald-200">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" />
              <div>
                <h2 className="text-base font-extrabold">
                  Saved to {savedBundle.pointName}
                </h2>
                <p className="mt-0.5 text-sm text-emerald-800">
                  Bundle <span className="font-mono font-semibold">{savedBundle.id}</span> is now live and available on the board.
                </p>
                <div className="mt-2">
                  <ItemBadges items={savedBundle.items} />
                </div>
              </div>
            </div>
            <div className="flex gap-2">
              <Link
                to="/"
                className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-emerald-500"
              >
                View on board
              </Link>
              <button
                type="button"
                onClick={resetForm}
                className="rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-300 hover:bg-emerald-100"
              >
                Add another
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr]">
        {/* Left: point + photo */}
        <section className="space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/80">
          <div>
            <label
              htmlFor="collection-point"
              className="block text-sm font-bold text-navy-900"
            >
              1. Collection point
            </label>
            <select
              id="collection-point"
              value={pointId}
              disabled={loadingPoints}
              onChange={(e) => setPointId(e.target.value)}
              className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-medium text-navy-900 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200"
            >
              {points.map((pt) => (
                <option key={pt.id} value={pt.id}>
                  {pt.name} ({pt.area})
                </option>
              ))}
            </select>
          </div>

          <div>
            <p className="text-sm font-bold text-navy-900">2. Take or upload a photo</p>
            <p className="mt-0.5 text-xs text-slate-500">
              Resized on your device to max 1280px JPEG (0.8) before sending.
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />

            {!previewUrl ? (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-3 flex h-64 w-full flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 px-6 text-center transition hover:border-amber-400 hover:bg-amber-50/40"
              >
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-navy-900 text-amber-400 shadow-sm">
                  <Camera className="h-7 w-7" />
                </div>
                <div>
                  <p className="text-base font-bold text-navy-900">
                    Tap to capture or choose photo
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Works with phone camera or any JPG/PNG/WebP image
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-navy-950">
                  <Upload className="h-3.5 w-3.5" />
                  Select image
                </span>
              </button>
            ) : (
              <div className="mt-3 space-y-2">
                <div className="relative overflow-hidden rounded-2xl bg-slate-900 ring-1 ring-slate-200">
                  <img
                    src={previewUrl}
                    alt="Donation pile preview"
                    className="h-64 w-full object-cover"
                  />
                  {analyzing && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-navy-950/70 text-white backdrop-blur-[2px]">
                      <Loader2 className="h-8 w-8 animate-spin text-amber-400" />
                      <p className="text-sm font-bold">Counting warm clothes...</p>
                      <p className="text-xs text-slate-300">
                        Running photo inspection
                      </p>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span>{resizedMeta}</span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={analyzing || !imageBase64}
                      onClick={() => imageBase64 && void runAnalysis(imageBase64)}
                      className="rounded-lg bg-slate-100 px-2.5 py-1.5 font-semibold text-navy-900 hover:bg-slate-200 disabled:opacity-50"
                    >
                      Re-analyze
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1.5 font-semibold text-navy-900 hover:bg-slate-200"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      Replace
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Right: counts + save */}
        <section className="flex flex-col justify-between space-y-5 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/80">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-navy-900">
                3. Review &amp; edit counts
              </h2>
              {aiResult && <AiBadge mode={aiResult.aiMode} />}
            </div>

            {aiResult && aiResult.aiMode === 'bedrock' && (
              <div className="rounded-xl bg-amber-50 p-3 text-xs text-amber-950 ring-1 ring-amber-200">
                <div className="flex items-center justify-between font-semibold">
                  <span>Confidence</span>
                  <span className="tabular-nums">
                    {Math.round(aiResult.confidence * 100)}%
                  </span>
                </div>
                <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-amber-200/80">
                  <div
                    className="h-full rounded-full bg-amber-500 transition-all"
                    style={{ width: `${Math.round(aiResult.confidence * 100)}%` }}
                  />
                </div>
                {aiResult.notes && (
                  <p className="mt-2 text-amber-900/90">{aiResult.notes}</p>
                )}
              </div>
            )}

            {aiResult && aiResult.aiMode === 'fallback' && (
              <div className="rounded-xl bg-sky-50/80 p-3.5 text-xs text-slate-700 ring-1 ring-sky-200">
                <div className="flex items-start gap-2.5">
                  <Cpu className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
                  <div>
                    <p className="font-bold text-navy-900">
                      Ready for manual count
                    </p>
                    <p className="mt-0.5 leading-relaxed text-slate-600">
                      {aiResult.notes ||
                        'Auto-counting is offline right now — adjust the item counts below and save.'}
                    </p>
                  </div>
                </div>
              </div>
            )}

            <div className="space-y-3">
              {ITEM_KEYS.map((key) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-3"
                >
                  <span className="text-sm font-semibold text-navy-900">
                    {ITEM_LABELS[key]}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label={`Decrease ${ITEM_LABELS[key]}`}
                      onClick={() => adjustCount(key, -1)}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-white text-navy-900 shadow-sm ring-1 ring-slate-200 hover:bg-slate-100"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <input
                      type="number"
                      min={0}
                      inputMode="numeric"
                      aria-label={ITEM_LABELS[key]}
                      value={counts[key]}
                      onChange={(e) => setExactCount(key, e.target.value)}
                      className="w-16 rounded-xl border border-slate-300 bg-white py-1.5 text-center text-base font-bold tabular-nums text-navy-900 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200"
                    />
                    <button
                      type="button"
                      aria-label={`Increase ${ITEM_LABELS[key]}`}
                      onClick={() => adjustCount(key, 1)}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-white text-navy-900 shadow-sm ring-1 ring-slate-200 hover:bg-slate-100"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-3 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-slate-500">Total items in bundle</span>
              <span className="text-lg font-extrabold tabular-nums text-navy-900">
                {totalItems(counts)}
              </span>
            </div>

            {error && (
              <div className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700 ring-1 ring-rose-200">
                {error}
              </div>
            )}

            <button
              type="button"
              disabled={saving || analyzing}
              onClick={() => void handleSave()}
              className="w-full rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 px-5 py-3.5 text-base font-bold text-white shadow-md transition hover:from-amber-400 hover:to-orange-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? 'Saving bundle...' : 'Save bundle to board'}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
