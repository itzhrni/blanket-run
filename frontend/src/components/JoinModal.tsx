import { useState, type FormEvent } from 'react';
import { ShieldCheck, Snowflake, X } from 'lucide-react';
import { joinVolunteer } from '../api/client';
import { getUserErrorMessage } from '../api/types';
import type { StoredVolunteer } from '../hooks/useVolunteer';

interface JoinModalProps {
  open: boolean;
  canClose: boolean;
  onClose: () => void;
  onJoined: (v: StoredVolunteer) => void;
}

export function JoinModal({ open, canClose, onClose, onJoined }: JoinModalProps) {
  const [name, setName] = useState('');
  const [joinCode, setJoinCode] = useState('WINTER26');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Please enter your name so other volunteers know who claimed a bundle.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const vol = await joinVolunteer({ name: trimmed, joinCode: joinCode.trim() });
      onJoined({ id: vol.id, name: vol.name });
      onClose();
    } catch (err) {
      setError(getUserErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-navy-950/70 p-4 backdrop-blur-sm">
      <div className="relative w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl ring-1 ring-slate-200">
        {canClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close join dialog"
            className="absolute right-4 top-4 rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        )}

        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-navy-900 text-amber-400 shadow-md">
            <Snowflake className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-navy-900">Join Blanket Run</h2>
            <p className="text-sm text-slate-500">Delhi night-shelter winter dispatch</p>
          </div>
        </div>

        <p className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200/80">
          Enter your name and the team join code to claim bundles, upload donations,
          and plan delivery runs.
        </p>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="vol-name" className="block text-sm font-semibold text-slate-700">
              Your name
            </label>
            <input
              id="vol-name"
              type="text"
              autoFocus
              maxLength={60}
              placeholder="e.g. Riya, Kabir, Ananya"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 outline-none transition focus:border-amber-500 focus:ring-2 focus:ring-amber-200"
            />
          </div>

          <div>
            <label htmlFor="vol-code" className="block text-sm font-semibold text-slate-700">
              Join code
            </label>
            <div className="relative mt-1.5">
              <ShieldCheck className="pointer-events-none absolute left-3.5 top-3.5 h-5 w-5 text-slate-400" />
              <input
                id="vol-code"
                type="text"
                placeholder="WINTER26"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white py-3 pl-11 pr-4 font-mono text-base uppercase tracking-wider text-slate-900 outline-none transition focus:border-amber-500 focus:ring-2 focus:ring-amber-200"
              />
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Default volunteer code: <span className="font-mono font-semibold text-slate-700">WINTER26</span>
            </p>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700 ring-1 ring-rose-200">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 px-5 py-3.5 text-base font-bold text-white shadow-md transition hover:from-amber-400 hover:to-orange-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? 'Joining...' : 'Join tonight’s run'}
          </button>
        </form>
      </div>
    </div>
  );
}
