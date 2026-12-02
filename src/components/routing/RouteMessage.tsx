import { routeMessage } from "./messageText";
import type { WalkRoutesState } from "./useWalkRoutes";

/** Loading, error and "no route" states of the directions panel, shown where the route cards go. */
export function RouteMessage({
  state,
  limitPct,
  placeNames,
}: {
  state: Exclude<WalkRoutesState, { status: "ready" }>;
  limitPct: number;
  /** The start and the stops in order, to name a failed leg. */
  placeNames?: string[];
}) {
  const { title, leg, detail, hint } = routeMessage(state, limitPct, placeNames);
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col gap-1 p-4 text-sm text-text-secondary"
    >
      <p className="font-semibold text-text">{title}</p>
      {leg && <p className="font-medium text-text">{leg}</p>}
      {detail && <p>{detail}</p>}
      {hint && <p>{hint}</p>}
    </div>
  );
}
