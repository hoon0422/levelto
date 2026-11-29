"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import { durationRangeMin, formatDistance } from "@/components/routing/format";
import type { LatLng, NearbyWalkSummary } from "@/lib/routing/types";
import type { Access, RankedPlace } from "@/lib/scoring";
import { Pin } from "./PlaceMarkers";
import { Stars } from "./Stars";
import { rankNearby, type ApiPlace, type Nearby } from "./useNearby";

export type SelectedPlace = { id: string; name: string; location: LatLng; entrance?: Access };

type Props = {
  origin: LatLng;
  /** Result of the shared nearby search; null while it loads. */
  state: Nearby | null;
  walksById?: Record<string, NearbyWalkSummary> | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDirections?: (id: string) => void;
  /** Ranked places as shown in the list, for the numbered map pins. */
  onRanked?: (places: SelectedPlace[]) => void;
};

/** Trims the line box to the cap height, as the Figma text does (Chrome and Safari). */
const trim = "[text-box:trim-both_cap_alphabetic] leading-6";

function Dot() {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/figma/dot.svg" alt="" width={2.5} height={2.5} />;
}

const chipBase =
  "flex items-center gap-1 overflow-hidden rounded-md border border-[#d0d5dd] px-2 py-1 text-xs leading-[18px] font-medium";

/** One Google accessibility fact as a chip: yes (check), unknown (help) or no (x). */
export function Chip({ label, value }: { label: string; value: Access }) {
  if (value === true)
    return (
      <span className={`${chipBase} bg-[#f2f4f7] text-[#101828]`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/figma/icon-check.svg" alt="" width={14} height={14} />
        {label}
      </span>
    );
  return (
    <span className={`${chipBase} bg-white text-[#475467]`}>
      {value === false ? (
        <X aria-hidden className="size-3.5" />
      ) : (
        <span className="flex size-3.5 items-center justify-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/figma/icon-help-glyph.svg" alt="" width={11.6667} height={11.6667} />
        </span>
      )}
      {label}: {value === false ? "no" : "no info"}
    </span>
  );
}

function Card({
  p,
  rank,
  place,
  selected,
  onSelect,
  onDirections,
}: {
  p: RankedPlace;
  rank: number;
  place: ApiPlace;
  selected: boolean;
  onSelect: () => void;
  onDirections?: () => void;
}) {
  const { lo, hi } = durationRangeMin(p.walk.durationSec ?? 0);
  return (
    <li
      id={`place-${p.id}`}
      className={`border-b border-[#e3e3e3] pt-2.5 pb-4 ${selected ? "bg-[#f5f8ff]" : ""}`}
    >
      <article aria-label={`${rank}. ${p.name}`} className="relative px-[25px] py-0.5">
        <div className="flex flex-col gap-4 py-2.5">
          <div className="flex items-start justify-between">
            <div className="flex flex-col gap-1">
              <h3 className="text-base leading-6 font-medium text-[#101828]">
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={onSelect}
                  className="flex items-start gap-2 text-left after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
                >
                  <span className="mt-px shrink-0">
                    <Pin n={rank} entrance={place.entrance} selected={selected} sm />
                  </span>
                  {p.name}
                </button>
              </h3>
              {(place.typeLabel || place.openText) && (
                <p className="flex flex-wrap items-center gap-[5px] text-sm text-[#5e5e5e]">
                  {place.typeLabel && <span className={trim}>{place.typeLabel}</span>}
                  {place.typeLabel && place.openText && <Dot />}
                  {place.openText && <span className={trim}>{place.openText}</span>}
                </p>
              )}
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <p
                className="flex items-center gap-1 text-sm leading-6 font-semibold text-[#222]"
                aria-label={`About ${lo} to ${hi} minutes by wheelchair${p.walkIsEstimate ? ", estimate" : ""}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/figma/wheelchair.png"
                  alt=""
                  className="pointer-events-none h-[19.089px] w-[15.365px] object-cover"
                />
                {lo === hi ? `${lo} min` : `${lo}–${hi} min`}
              </p>
              <p className={`${trim} text-sm font-medium text-[#655f5f]`}>
                {formatDistance(p.walk.distanceM ?? 0)}
              </p>
            </div>
          </div>
          <details className="group relative z-10 w-fit text-sm leading-5 text-[#101828]">
            <summary className="flex w-fit cursor-pointer list-none items-center gap-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]">
              Slope and stairs
              <ChevronDown aria-hidden className="size-4 transition group-open:rotate-180" />
            </summary>
            <p className="mt-1">
              {!p.walkIsEstimate && p.walk.maxAbsGradePct !== undefined ? (
                <>
                  Steepest part: {p.walk.maxAbsGradePct.toFixed(1)}% · Uphill:{" "}
                  {Math.round(p.walk.totalClimbM ?? 0)} m
                  {(p.walk.stairWarningCount ?? 0) > 0 &&
                    ` · ${p.walk.stairWarningCount} stairs suspected (unverified)`}
                </>
              ) : (
                "Steepest part: estimating…"
              )}
            </p>
          </details>
          <div className="pointer-events-none flex flex-wrap gap-1.5">
            <Chip label="Entrance" value={place.entrance} />
            <Chip label="Washroom" value={place.washroom} />
            <Chip label="Seating" value={place.seating} />
            <Chip label="Parking" value={place.parking} />
          </div>
          {place.rating !== null && (
            <p className="flex items-center gap-1 text-xs leading-[18px] text-[#5e5e5e]">
              <span>{place.rating.toFixed(1)}</span>
              <Stars rating={place.rating} />
              {place.ratingCount !== null && (
                <span>({place.ratingCount.toLocaleString("en-US")})</span>
              )}
              <span className="sr-only">Google rating out of 5</span>
            </p>
          )}
          <button
            type="button"
            onClick={onDirections}
            className="relative z-10 flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-[#e3ecfb] bg-[#e3ecfb] px-4 py-2.5 text-sm leading-5 font-semibold text-[#1b58b9] hover:bg-[#d2e2fa] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/figma/corner-up-right.svg" alt="" width={20} height={20} />
            Directions
          </button>
        </div>
      </article>
    </li>
  );
}

/** P3 results: "Results" header, accessible-only switch and the ranked place cards (Figma 1:3850). */
export function PlaceList({
  origin,
  state,
  walksById,
  selectedId,
  onSelect,
  onDirections,
  onRanked,
}: Props) {
  const [accessibleOnly, setAccessibleOnly] = useState(true);

  const ranked = useMemo(
    () =>
      state?.status === "ready"
        ? rankNearby(state.places, origin, accessibleOnly, walksById)
        : null,
    [state, origin, accessibleOnly, walksById],
  );

  useEffect(() => {
    onRanked?.(
      ranked?.map(({ p }) => ({
        id: p.id,
        name: p.name,
        location: p.location,
        entrance: p.entrance,
      })) ?? [],
    );
  }, [ranked, onRanked]);

  useEffect(() => {
    if (selectedId)
      document.getElementById(`place-${selectedId}`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  let status = "Loading nearby places.";
  if (state?.status === "error") status = `Error: ${state.message}`;
  else if (ranked) status = ranked.length ? `${ranked.length} places found.` : "No places found.";

  return (
    <div>
      <div className="flex flex-col gap-4 border-b border-[#eaeaea] py-4">
        <h2 className="px-[25px] text-base leading-6 font-medium text-black">Results</h2>
        <div className="flex items-start justify-between px-[25px]">
          <span id="accessible-only-label" className="text-sm leading-5 text-[#222]">
            Show accessible locations only
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={accessibleOnly}
            aria-labelledby="accessible-only-label"
            onClick={() => setAccessibleOnly((v) => !v)}
            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)] ${accessibleOnly ? "bg-[#206ade]" : "bg-[#d0d5dd]"}`}
          >
            <span
              className={`absolute top-0.5 size-5 rounded-full bg-white shadow-[0_1px_2px_rgba(16,24,40,0.06),0_1px_3px_rgba(16,24,40,0.1)] transition-[left] ${accessibleOnly ? "left-[22px]" : "left-0.5"}`}
            />
          </button>
        </div>
      </div>
      <p
        role="status"
        aria-live="polite"
        className={ranked?.length ? "sr-only" : "px-[25px] py-4 text-sm"}
      >
        {status}
      </p>
      {ranked && ranked.length > 0 && (
        <ul>
          {ranked.map(({ p, place }, i) => (
            <Card
              key={p.id}
              p={p}
              rank={i + 1}
              place={place}
              selected={p.id === selectedId}
              onSelect={() => onSelect(p.id)}
              onDirections={() => onDirections?.(p.id)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
