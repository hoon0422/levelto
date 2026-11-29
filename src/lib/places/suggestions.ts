import { TIME_RANGE_HIGH } from "@/lib/scoring";

/** Suggestions whose shown time range goes past this many minutes are not listed. */
export const MAX_SUGGESTION_MIN = 30;
export const MAX_SUGGESTIONS = 10;

/**
 * Keeps the given (already ranked) order; drops places whose upper time (the right side of the
 * "a-b min" range) is over 30 minutes and caps the list at 10.
 */
export function withinLimit<T extends { durationSec: number }>(ranked: T[]): T[] {
  return ranked
    .filter((r) => (r.durationSec * TIME_RANGE_HIGH) / 60 <= MAX_SUGGESTION_MIN)
    .slice(0, MAX_SUGGESTIONS);
}
