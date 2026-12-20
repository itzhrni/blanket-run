import {
  ApiError,
  ClaimConflictError,
  type Board,
  type Bundle,
  type ClaimConflict,
  type ErrorResponse,
  type EventItem,
  type ItemCounts,
  type Need,
  type NeedParseResult,
  type PhotoAnalysis,
  type Run,
  type Volunteer,
} from './types';

function baseUrl(): string {
  const raw = import.meta.env.VITE_API_BASE_URL as string | undefined;
  return (raw || 'http://localhost:3001').replace(/\/+$/, '');
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {};
  if (init?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl()}${path}`, {
    ...init,
    headers: {
      ...headers,
      ...(init?.headers as Record<string, string> | undefined),
    },
  });

  if (res.ok) {
    return (await res.json()) as T;
  }

  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (
    res.status === 409 &&
    body &&
    typeof body === 'object' &&
    'suggestions' in body &&
    'error' in body
  ) {
    throw new ClaimConflictError(body as ClaimConflict);
  }

  if (body && typeof body === 'object' && 'error' in body) {
    const errBody = body as ErrorResponse;
    throw new ApiError(res.status, errBody.error.code, errBody.error.message);
  }

  throw new ApiError(res.status, 'HTTP_ERROR', `Request failed (${res.status}).`);
}

export function health(): Promise<{ ok: boolean; aiAvailable: boolean; version?: string }> {
  return request('/health');
}

export function joinVolunteer(body: {
  name: string;
  joinCode: string;
}): Promise<Volunteer> {
  return request('/volunteers/join', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function getBoard(): Promise<Board> {
  return request('/board');
}

export function listEvents(params?: {
  since?: string;
  limit?: number;
}): Promise<{ events: EventItem[] }> {
  const qs = new URLSearchParams();
  if (params?.since) qs.set('since', params.since);
  if (params?.limit !== undefined) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return request(`/events${suffix}`);
}

export function analyzePhoto(body: {
  imageBase64: string;
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp';
}): Promise<PhotoAnalysis> {
  return request('/bundles/analyze-photo', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function createBundle(body: {
  pointId: string;
  items: ItemCounts;
  source: 'photo' | 'manual';
  createdBy?: string;
}): Promise<Bundle> {
  return request('/bundles', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function claimBundle(
  bundleId: string,
  body: { volunteerId: string }
): Promise<Bundle> {
  return request(`/bundles/${encodeURIComponent(bundleId)}/claim`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function parseNeed(body: {
  message: string;
  shelterId?: string;
}): Promise<NeedParseResult> {
  return request('/needs/parse', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function createNeed(body: {
  shelterId: string;
  items: ItemCounts;
  deadline: string;
  rawMessage?: string | null;
}): Promise<Need> {
  return request('/needs', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function updateNeed(
  needId: string,
  body: {
    items?: ItemCounts;
    deadline?: string;
    status?: 'OPEN' | 'CANCELLED';
  }
): Promise<Need> {
  return request(`/needs/${encodeURIComponent(needId)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function planRun(body: {
  volunteerId: string;
  lat: number;
  lng: number;
  vanCapacity: number;
  bundleIds: string[];
}): Promise<Run> {
  return request('/runs/plan', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function getRun(runId: string): Promise<Run> {
  return request(`/runs/${encodeURIComponent(runId)}`);
}

export function replanRun(
  runId: string,
  body?: { reason?: string }
): Promise<Run> {
  return request(`/runs/${encodeURIComponent(runId)}/replan`, {
    method: 'POST',
    body: JSON.stringify(body ?? {}),
  });
}

export function completeStop(runId: string, idx: number): Promise<Run> {
  return request(
    `/runs/${encodeURIComponent(runId)}/stops/${encodeURIComponent(String(idx))}/complete`,
    { method: 'POST' }
  );
}
