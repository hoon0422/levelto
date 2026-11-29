"use client";

import { LocateFixed } from "lucide-react";

/** "My location" button above the zoom buttons: same size and border as them. */
export function LocateButton({ onLocate, busy }: { onLocate: () => void; busy: boolean }) {
  return (
    <button
      type="button"
      aria-label="Show my location"
      aria-busy={busy}
      onClick={onLocate}
      className="absolute right-6 bottom-[127px] z-10 flex size-11 cursor-pointer items-center justify-center rounded-[10px] border border-[#d0d5dd] bg-white text-[#344054] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
    >
      <LocateFixed size={20} aria-hidden className={busy ? "animate-pulse" : undefined} />
    </button>
  );
}
