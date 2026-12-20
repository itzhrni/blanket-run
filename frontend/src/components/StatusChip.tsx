type BundleStatus = 'AVAILABLE' | 'CLAIMED' | 'PICKED_UP' | 'DELIVERED';
type NeedStatus = 'OPEN' | 'PARTIAL' | 'FULFILLED' | 'CANCELLED';
type RunStatus = 'PLANNED' | 'IN_PROGRESS' | 'DONE';

const BUNDLE_STYLES: Record<BundleStatus, string> = {
  AVAILABLE: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
  CLAIMED: 'bg-amber-100 text-amber-800 ring-amber-200',
  PICKED_UP: 'bg-sky-100 text-sky-800 ring-sky-200',
  DELIVERED: 'bg-slate-200 text-slate-700 ring-slate-300',
};

const BUNDLE_LABELS: Record<BundleStatus, string> = {
  AVAILABLE: 'Available',
  CLAIMED: 'Claimed',
  PICKED_UP: 'Picked up',
  DELIVERED: 'Delivered',
};

const NEED_STYLES: Record<NeedStatus, string> = {
  OPEN: 'bg-rose-100 text-rose-800 ring-rose-200',
  PARTIAL: 'bg-amber-100 text-amber-800 ring-amber-200',
  FULFILLED: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
  CANCELLED: 'bg-slate-200 text-slate-600 ring-slate-300',
};

const NEED_LABELS: Record<NeedStatus, string> = {
  OPEN: 'Open',
  PARTIAL: 'Partial',
  FULFILLED: 'Fulfilled',
  CANCELLED: 'Cancelled',
};

const RUN_STYLES: Record<RunStatus, string> = {
  PLANNED: 'bg-sky-100 text-sky-800 ring-sky-200',
  IN_PROGRESS: 'bg-amber-100 text-amber-800 ring-amber-200',
  DONE: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
};

const RUN_LABELS: Record<RunStatus, string> = {
  PLANNED: 'Planned',
  IN_PROGRESS: 'In progress',
  DONE: 'Done',
};

export function BundleStatusChip({ status }: { status: BundleStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${BUNDLE_STYLES[status]}`}
    >
      {BUNDLE_LABELS[status]}
    </span>
  );
}

export function NeedStatusChip({ status }: { status: NeedStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${NEED_STYLES[status]}`}
    >
      {NEED_LABELS[status]}
    </span>
  );
}

export function RunStatusChip({ status }: { status: RunStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${RUN_STYLES[status]}`}
    >
      {RUN_LABELS[status]}
    </span>
  );
}
