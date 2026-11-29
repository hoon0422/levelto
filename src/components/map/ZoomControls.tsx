"use client";

import { useMap } from "@vis.gl/react-google-maps";

const btn =
  "flex size-11 items-center justify-center bg-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--primary)]";

/** Zoom buttons (Figma Map/Controls 1:2333), bottom right of the map. */
export function ZoomControls() {
  const map = useMap();
  const zoom = (d: number) => map?.setZoom((map.getZoom() ?? 15) + d);
  return (
    <div
      role="group"
      aria-label="Map zoom"
      className="absolute right-6 bottom-6 z-10 flex flex-col overflow-hidden rounded-[10px] border border-[#d0d5dd] bg-white"
    >
      <button type="button" aria-label="Zoom in" onClick={() => zoom(1)} className={btn}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/figma/zoom-in-glyph.svg" alt="" width={13.3333} height={13.3333} />
      </button>
      <div className="h-px w-11 bg-[#d0d5dd]" />
      <button type="button" aria-label="Zoom out" onClick={() => zoom(-1)} className={btn}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/figma/zoom-out-glyph.svg" alt="" width={13.3333} height={1.66667} />
      </button>
    </div>
  );
}
