import type { components } from './schema';

export type ErrorResponse = components['schemas']['Error'];
export type ItemCounts = components['schemas']['ItemCounts'];
export type Volunteer = components['schemas']['Volunteer'];
export type Point = components['schemas']['Point'];
export type Shelter = components['schemas']['Shelter'];
export type Bundle = components['schemas']['Bundle'];
export type Need = components['schemas']['Need'];
export type Stop = components['schemas']['Stop'];
export type Run = components['schemas']['Run'];
export type EventItem = components['schemas']['Event'];
export type Board = components['schemas']['Board'];
export type PhotoAnalysis = components['schemas']['PhotoAnalysis'];
export type NeedDraft = components['schemas']['NeedDraft'];
export type NeedParseResult = components['schemas']['NeedParseResult'];
export type ClaimConflict = components['schemas']['ClaimConflict'];

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export class ClaimConflictError extends ApiError {
  public readonly claimedByName: string | null;
  public readonly suggestions: Bundle[];

  constructor(conflict: ClaimConflict) {
    super(409, conflict.error.code, conflict.error.message);
    this.name = 'ClaimConflictError';
    this.claimedByName = conflict.claimedByName ?? null;
    this.suggestions = conflict.suggestions;
  }
}

export function getUserErrorMessage(err: unknown): string {
  if (err instanceof ClaimConflictError) {
    return err.claimedByName
      ? `${err.claimedByName} claimed this bundle just before you.`
      : 'Another volunteer already claimed this bundle.';
  }
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'FORBIDDEN':
        return 'That join code does not match. Check with your team lead and try again.';
      case 'CAPACITY_EXCEEDED':
        return err.message || 'Those bundles exceed your van capacity. Remove a bundle or raise capacity.';
      case 'NO_OPEN_NEEDS':
        return 'There are no open shelter needs remaining right now.';
      case 'NOT_FOUND':
        return err.message || 'We could not find that item anymore. It may have been removed.';
      case 'ALREADY_CLAIMED':
        return err.message || 'Someone else claimed that bundle first.';
      case 'STOP_OUT_OF_ORDER':
        return 'Please mark the earlier stops done first.';
      case 'STOP_ALREADY_DONE':
        return 'That stop is already marked done.';
      case 'BUNDLE_NOT_CLAIMED':
        return 'One of those bundles is not claimed by you anymore. Refresh the board and try again.';
      case 'BAD_REQUEST':
        return err.message || 'Please check your input and try again.';
      default:
        return err.message || 'Something went wrong. Please try again.';
    }
  }
  if (err instanceof Error && err.message) {
    if (err.message.toLowerCase().includes('failed to fetch')) {
      return 'Unable to reach the Blanket Run server right now. Check your connection and try again.';
    }
    return err.message;
  }
  return 'Something went wrong. Please try again.';
}
