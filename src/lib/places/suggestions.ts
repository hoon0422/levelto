import { TIME_RANGE_HIGH } from "@/lib/scoring";

/** Walk-time estimates above this threshold are omitted from search rows (transit is expected). */
export const MAX_WALK_TIME_DISPLAY_MIN = 60;
export const MAX_SUGGESTIONS = 10;

/** Keeps the given (already ranked) order and caps the list at MAX_SUGGESTIONS. */
export function capSuggestions<T>(ranked: T[]): T[] {
  return ranked.slice(0, MAX_SUGGESTIONS);
}

/** True when the upper wheelchair walk-time estimate is within a realistic walking range. */
export function shouldShowWalkTime(durationSec: number): boolean {
  return (durationSec * TIME_RANGE_HIGH) / 60 <= MAX_WALK_TIME_DISPLAY_MIN;
}
