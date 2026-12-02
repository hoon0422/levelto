"use client";

import { useEffect, useMemo, useState } from "react";
import { AdvancedMarker, AdvancedMarkerAnchorPoint, useMap } from "@vis.gl/react-google-maps";
import type { SelectedPlace } from "./PlaceList";

const pin = "flex shrink-0 items-center justify-center rounded-full font-semibold";
/** Two pins closer than this many screen pixels are grouped (a pin is 30px wide). */
const CLUSTER_PX = 38;

/**
 * Numbered pin: filled = step-free entrance, dashed = no info, slashed gray = not accessible,
 * dark purple = selected. `sm` is the badge shown in the results list.
 */
export function Pin({
  n,
  entrance,
  selected,
  sm,
}: {
  n: number | string;
  entrance: boolean | null | undefined;
  selected?: boolean;
  sm?: boolean;
}) {
  const size = sm ? "size-[22px] text-xs leading-4" : "size-[30px] text-[13px] leading-[18px]";
  // In the list the badge has no white ring: it sits on a white card.
  const ring = sm ? "border-transparent" : "border-white";
  if (selected)
    return (
      <div className={`${pin} ${size} border-2 ${ring} bg-brand-pressed text-text-on-brand`}>
        {n}
      </div>
    );
  if (entrance === true)
    return <div className={`${pin} ${size} border-2 ${ring} bg-brand text-text-on-brand`}>{n}</div>;
  if (entrance === false)
    return (
      <div
        className={`${pin} ${size} relative border-2 border-line-control bg-surface-track text-text-secondary`}
      >
        {n}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/figma/pin-not-accessible-slash.svg"
          alt=""
          className="absolute -top-0.5 -left-0.5 size-[calc(100%+4px)]"
        />
      </div>
    );
  return (
    <div
      className={`${pin} ${size} border-2 border-dashed border-line-control bg-surface text-text-secondary`}
    >
      {n}
    </div>
  );
}

const TEAR =
  "M18 6C23.799 6 28.5 10.701 28.5 16.5C28.5 24.2683 20.3158 28.8426 18.3984 29.8076C18.144 29.9356 17.856 29.9356 17.6016 29.8076C15.6842 28.8426 7.5 24.2683 7.5 16.5C7.5 10.701 12.201 6 18 6ZM18 12C15.5147 12 13.5 14.0147 13.5 16.5C13.5 18.9853 15.5147 21 18 21C20.4853 21 22.5 18.9853 22.5 16.5C22.5 14.0147 20.4853 12 18 12Z";

/**
 * Teardrop pin for a place that is not in the numbered list (Figma A8): the selected place.
 * Its tip is the place. Step-free = brand, no info = hollow with a dashed outline, not accessible =
 * grey with a slash, so the status never rests on colour alone.
 */
export function TearPin({ entrance }: { entrance: boolean | null | undefined }) {
  const state =
    entrance === true ? "step-free entrance" : entrance === false ? "not accessible" : "no info";
  return (
    <svg
      width={36}
      height={36}
      viewBox="0 0 36 36"
      role="img"
      aria-label={`Selected place, ${state}`}
      className="translate-y-1.5"
    >
      {entrance === true && <path d={TEAR} fillRule="evenodd" className="fill-brand" />}
      {entrance === false && (
        <>
          <path d={TEAR} fillRule="evenodd" className="fill-line-control" />
          <path d="M11 22 25 11" strokeWidth={2} strokeLinecap="round" className="stroke-white" />
        </>
      )}
      {entrance !== true && entrance !== false && (
        <path
          d={TEAR}
          fillRule="evenodd"
          strokeWidth={1.5}
          strokeDasharray="3 2"
          className="fill-surface stroke-line-control"
        />
      )}
    </svg>
  );
}

/** Circle with the number of grouped places. */
export function ClusterBadge({ count, sm }: { count: number | string; sm?: boolean }) {
  return (
    <div
      className={`flex ${sm ? "size-[30px]" : "size-[38px]"} shrink-0 items-center justify-center rounded-full border-2 border-text bg-surface text-sm leading-[18px] font-semibold text-text`}
    >
      {count}
    </div>
  );
}

/** Web Mercator world pixel at `zoom`, so distances match what is drawn on screen. */
function toPixel({ lat, lng }: { lat: number; lng: number }, zoom: number) {
  const scale = 256 * 2 ** zoom;
  const s = Math.sin((lat * Math.PI) / 180);
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale,
  };
}

type Group = { members: { p: SelectedPlace; n: number }[]; x: number; y: number };

/** Greedy grouping in rank order; the selected place always stays a single pin. */
function group(places: SelectedPlace[], zoom: number, selectedId: string | null): Group[] {
  const groups: Group[] = [];
  places.forEach((p, i) => {
    const px = toPixel(p.location, zoom);
    const g =
      p.id === selectedId
        ? undefined
        : groups.find(
            (g) =>
              g.members.every((m) => m.p.id !== selectedId) &&
              Math.hypot(g.x - px.x, g.y - px.y) < CLUSTER_PX,
          );
    if (g) {
      g.members.push({ p, n: i + 1 });
      g.x += (px.x - g.x) / g.members.length;
      g.y += (px.y - g.y) / g.members.length;
    } else groups.push({ members: [{ p, n: i + 1 }], ...px });
  });
  return groups;
}

/**
 * Pins numbered by list rank. Overlapping pins are grouped into a circle with their count; zoom in
 * (or click the circle) to see them one by one.
 */
export function PlaceMarkers({
  places,
  selectedId,
  onSelect,
  onHover,
}: {
  places: SelectedPlace[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** The pointer is over this pin, or left it (null). */
  onHover?: (id: string | null) => void;
}) {
  const map = useMap();
  const [zoom, setZoom] = useState(15);

  useEffect(() => {
    if (!map) return;
    const read = () => setZoom(map.getZoom() ?? 15);
    read();
    const l = map.addListener("zoom_changed", read);
    return () => l.remove();
  }, [map]);

  // Selecting from the list brings the pin into view.
  const selected = places.find((p) => p.id === selectedId);
  useEffect(() => {
    if (map && selected) map.panTo(selected.location);
  }, [map, selected]);

  const groups = useMemo(() => group(places, zoom, selectedId), [places, zoom, selectedId]);

  return groups.map((g) => {
    if (g.members.length === 1) {
      const { p, n } = g.members[0];
      return (
        <AdvancedMarker
          key={p.id}
          position={p.location}
          title={`${n}. ${p.name}`}
          zIndex={p.id === selectedId ? 10 : 1}
          anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
          onClick={() => onSelect(p.id)}
          onMouseEnter={() => onHover?.(p.id)}
          onMouseLeave={() => onHover?.(null)}
        >
          <Pin n={n} entrance={p.entrance} selected={p.id === selectedId} />
        </AdvancedMarker>
      );
    }
    const lat = g.members.reduce((a, m) => a + m.p.location.lat, 0) / g.members.length;
    const lng = g.members.reduce((a, m) => a + m.p.location.lng, 0) / g.members.length;
    return (
      <AdvancedMarker
        key={g.members.map((m) => m.p.id).join()}
        position={{ lat, lng }}
        title={`${g.members.length} places. Zoom in to see each one.`}
        anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
        onClick={() => {
          const b = new google.maps.LatLngBounds();
          g.members.forEach((m) => b.extend(m.p.location));
          map?.fitBounds(b, 80);
        }}
      >
        <ClusterBadge count={g.members.length} />
      </AdvancedMarker>
    );
  });
}
