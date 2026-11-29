import { routeMessage } from "./messageText";
import type { WalkRoutesState } from "./useWalkRoutes";

/** Loading, error and "no route" states of the directions panel, shown where the route cards go. */
export function RouteMessage({
  state,
  limitPct,
}: {
  state: Exclude<WalkRoutesState, { status: "ready" }>;
  limitPct: number;
}) {
  const { title, detail, hint } = routeMessage(state, limitPct);
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col gap-1 p-4 text-sm text-[#344054]"
    >
      <p className="font-semibold text-[#101828]">{title}</p>
      {detail && <p>{detail}</p>}
      {hint && <p>{hint}</p>}
    </div>
  );
}
