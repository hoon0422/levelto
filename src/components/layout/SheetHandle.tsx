"use client";

import { useRef } from "react";

export type SheetMode = "collapsed" | "half" | "full";

const ORDER: SheetMode[] = ["collapsed", "half", "full"];

/**
 * Grab handle of the phone bottom sheet (Figma PM1, PM3). Three heights: collapsed, half and full.
 * A drag up goes one step up, a drag down one step down, a tap collapses or reopens. It is a button,
 * so the arrow keys, Enter and Space do the same for keyboard and screen reader users.
 * `canFull` is false for sheets with little content, where "full" would look the same as "half".
 */
export function SheetHandle({
  mode,
  onChange,
  controls,
  canFull,
}: {
  mode: SheetMode;
  onChange: (mode: SheetMode) => void;
  controls: string;
  canFull: boolean;
}) {
  const startY = useRef<number | null>(null);
  const step = (dir: 1 | -1) => {
    const next = ORDER[ORDER.indexOf(mode) + dir];
    if (next && (canFull || next !== "full")) onChange(next);
  };
  return (
    <button
      type="button"
      aria-expanded={mode !== "collapsed"}
      aria-controls={controls}
      aria-label={mode === "collapsed" ? "Expand panel" : "Collapse panel"}
      onPointerDown={(e) => {
        startY.current = e.clientY;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerUp={(e) => {
        if (startY.current === null) return;
        const dy = e.clientY - startY.current;
        startY.current = null;
        // shortcut: three fixed heights, the sheet does not follow the finger, upgrade if that feels stiff.
        if (dy > 24) step(-1);
        else if (dy < -24) step(1);
        else onChange(mode === "collapsed" ? "half" : "collapsed");
      }}
      onPointerCancel={() => (startY.current = null)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        step(e.key === "ArrowUp" ? 1 : -1);
      }}
      className="flex h-7 w-full shrink-0 cursor-pointer touch-none items-start justify-center pt-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--primary)] md:hidden"
    >
      <span aria-hidden className="h-[5px] w-9 rounded-[3px] bg-[#d0d5dd]" />
    </button>
  );
}
