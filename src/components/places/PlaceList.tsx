"use client";

import { useEffect, useMemo, useState } from "react";
import { durationRangeMin, formatDistance } from "@/components/routing/format";
import type { LatLng, NearbyWalkSummary } from "@/lib/routing/types";
import type { Access, RankedPlace } from "@/lib/scoring";
import { Pin } from "./PlaceMarkers";
import { SaveShareButtons } from "./SaveShareButtons";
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
  "flex items-center gap-1 overflow-hidden rounded-full px-2 py-[5px] text-[13px] leading-[normal] font-medium tracking-[-0.08px]";

/**
 * One Google accessibility fact as a chip (Figma status chips): yes = teal with a check, no = red with
 * a slash, unknown = outlined with a question mark. The label stays short; the answer is also spoken.
 */
export function Chip({ label, value }: { label: string; value: Access }) {
  const [style, icon, spoken] =
    value === true
      ? ["bg-status-yes-bg text-status-yes", "chip-check", ""]
      : value === false
        ? ["bg-status-no-bg pr-2.5 text-status-no", "chip-slash", ": no"]
        : ["border border-line py-1 text-text-secondary", "chip-help", ": no info"];
  return (
    <span className={`${chipBase} ${style}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/figma/${icon}.svg`} alt="" width={14} height={14} className="shrink-0" />
      {label}
      {spoken && <span className="sr-only">{spoken}</span>}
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
      className={`border-b border-line pt-2.5 pb-4 ${selected ? "bg-surface-selected" : ""}`}
    >
      <article aria-label={`${rank}. ${p.name}`} className="relative px-[25px] py-0.5">
        <div className="flex flex-col gap-4 py-2.5">
          <div className="flex items-start justify-between">
            <div className="flex flex-col gap-1.5">
              <h3 className="text-[17px] leading-6 font-semibold tracking-[-0.0136px] text-text">
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={onSelect}
                  className="flex items-start gap-2 text-left after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-focus"
                >
                  <span className="shrink-0">
                    <Pin n={rank} entrance={place.entrance} selected={selected} sm />
                  </span>
                  {p.name}
                </button>
              </h3>
              {(place.typeLabel || place.openText) && (
                <p className="flex flex-wrap items-center gap-[5px] text-[13px] leading-5 tracking-[-0.23px] text-text-secondary">
                  {place.typeLabel && <span className={trim}>{place.typeLabel}</span>}
                  {place.typeLabel && place.openText && <Dot />}
                  {place.openText && <span className={trim}>{place.openText}</span>}
                </p>
              )}
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <p
                className="flex items-center gap-1 text-[17px] leading-6 font-semibold text-text"
                aria-label={`About ${lo} to ${hi} minutes by wheelchair${p.walkIsEstimate ? ", estimate" : ""}`}
              >
                <span aria-hidden className="flex size-5 items-center justify-center">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/figma/wheelchair.svg" alt="" width={13.72} height={18} />
                </span>
                {lo === hi ? `${lo} min` : `${lo}–${hi} min`}
              </p>
              <p className={`${trim} text-[13px] tracking-[-0.23px] text-text-secondary`}>
                {formatDistance(p.walk.distanceM ?? 0)}
              </p>
            </div>
          </div>
          <details className="group relative z-10 w-fit text-[13px] tracking-[-0.08px] text-text-secondary">
            <summary className="flex w-fit cursor-pointer list-none items-center gap-[5px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-focus">
              Slope and stairs
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/figma/chev-down.svg"
                alt=""
                width={14}
                height={14}
                className="transition group-open:rotate-180"
              />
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
            <p className="flex items-center gap-1 text-xs leading-[normal] tracking-[-0.08px] text-text-secondary">
              <span>{place.rating.toFixed(1)}</span>
              <Stars rating={place.rating} size={16} />
              {place.ratingCount !== null && (
                <span>({place.ratingCount.toLocaleString("en-US")}) on Google</span>
              )}
              <span className="sr-only">Google rating out of 5</span>
            </p>
          )}
          <div className="relative z-10 flex gap-2.5">
            <button
              type="button"
              onClick={onDirections}
              className="flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-base leading-5 font-semibold tracking-[-0.0128px] text-text-on-brand hover:bg-brand-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-focus active:bg-brand-pressed"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/figma/corner-up-right-white.svg" alt="" width={20} height={20} />
              Directions
            </button>
            <SaveShareButtons id={p.id} name={p.name} />
          </div>
        </div>
      </article>
    </li>
  );
}

/** Results: accessible-only switch and the ranked place cards (Figma A3 desktop, M3 phone). */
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
      <div className="border-b border-line py-4">
        <h2 className="sr-only">Results</h2>
        <div className="flex items-start justify-between px-[25px]">
          <span
            id="accessible-only-label"
            className="text-sm leading-5 tracking-[-0.08px] text-text"
          >
            Show accessible locations only
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={accessibleOnly}
            aria-labelledby="accessible-only-label"
            onClick={() => setAccessibleOnly((v) => !v)}
            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-focus ${accessibleOnly ? "bg-brand" : "bg-line"}`}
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
