import type { WalkRoutesState } from "./useWalkRoutes";

/** Loading, error and "no route" states of the directions panel. */
export function RouteMessage({
  status,
  onClose,
}: {
  status: Exclude<WalkRoutesState["status"], "ready">;
  onClose: () => void;
}) {
  const text =
    status === "loading"
      ? "Finding routes."
      : status === "blocked"
        ? "No route found with your limits."
        : "Could not get routes. Try again.";
  return (
    <div className="p-4">
      <p role="status" aria-live="polite" className="text-sm text-[#344054]">
        {text}
      </p>
      <button
        type="button"
        onClick={onClose}
        className="mt-3 rounded-lg border border-[#d0d5dd] px-4 py-2 text-sm font-semibold text-[#344054] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
      >
        Back to place
      </button>
    </div>
  );
}
