"use client";

import { useRef } from "react";

/**
 * Grab handle of the phone bottom sheet (Figma PM1). Tap to collapse or expand; a drag down collapses,
 * a drag up expands. A button, so keyboard and screen reader users can do the same.
 */
export function SheetHandle({
  collapsed,
  onChange,
  controls,
}: {
  collapsed: boolean;
  onChange: (collapsed: boolean) => void;
  controls: string;
}) {
  const startY = useRef<number | null>(null);
  return (
    <button
      type="button"
      aria-expanded={!collapsed}
      aria-controls={controls}
      aria-label={collapsed ? "Expand panel" : "Collapse panel"}
      onPointerDown={(e) => {
        startY.current = e.clientY;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerUp={(e) => {
        if (startY.current === null) return;
        const dy = e.clientY - startY.current;
        startY.current = null;
        // shortcut: two states (open or collapsed), not a sheet that follows the finger, upgrade if a half-height state is designed.
        if (dy > 24) onChange(true);
        else if (dy < -24) onChange(false);
        else onChange(!collapsed);
      }}
      onPointerCancel={() => (startY.current = null)}
      className="flex h-7 w-full shrink-0 cursor-pointer touch-none items-start justify-center pt-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--primary)] md:hidden"
    >
      <span aria-hidden className="h-[5px] w-9 rounded-[3px] bg-[#d0d5dd]" />
    </button>
  );
}
