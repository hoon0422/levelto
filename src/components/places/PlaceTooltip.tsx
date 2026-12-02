"use client";

import { AdvancedMarker, AdvancedMarkerAnchorPoint, useMap } from "@vis.gl/react-google-maps";
import { useEffect } from "react";
import { accessLabel, splitOpenText } from "./PlaceDetailsPanel";
import { TearPin } from "./PlaceMarkers";
import type { SelectedPlace } from "./PlaceList";
import type { ApiPlace } from "./useNearby";
import type { DetailsState, PlaceDetails } from "./usePlaceDetails";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-focus";

/** The three facts the card shows as letters (Figma A8). Seating is in the details panel. */
const FACTS = [
  ["entrance", "E", "Entrance"],
  ["washroom", "W", "Washroom"],
  ["parking", "P", "Parking"],
] as const;

const img = (src: string, size: number) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img src={src} alt="" width={size} height={size} className="shrink-0" />
);

/** One letter chip. Colour is backed by a struck-through letter and spoken text, never colour alone. */
function Fact({ letter, name, value }: { letter: string; name: string; value: boolean | null }) {
  const state = value === true ? "accessible" : value === false ? "not accessible" : "no info";
  const tone =
    value === true
      ? "bg-status-yes-bg text-status-yes"
      : value === false
        ? "bg-status-no-bg text-status-no line-through"
        : "border border-line text-text-secondary";
  return (
    <li
      title={`${name}: ${state}`}
      className={`flex min-w-6 items-center justify-center rounded px-1.5 text-sm leading-6 font-medium ${tone}`}
    >
      <span aria-hidden>{letter}</span>
      <span className="sr-only">{`${name}: ${state}`}</span>
    </li>
  );
}

const stop = (e: Event) => e.stopPropagation();

/**
 * Ref for the card root. The marker box would cover the pin under the card and make the pointer
 * flicker between them, so only the card itself takes the pointer. Wheel, pinch and double-click on
 * the card must not reach the map either, or scrolling over the card zooms the map out.
 * Stable function, so React sets it up once per card.
 */
function cardRef(el: HTMLDivElement | null) {
  if (!el) return;
  const marker = el.closest("gmp-advanced-marker");
  if (marker instanceof HTMLElement) marker.style.pointerEvents = "none";
  for (const type of ["wheel", "dblclick"]) el.addEventListener(type, stop);
}

/**
 * The place card (Figma A8 tooltip): name, accessibility letters and the contact rows. The hover
 * preview (`interactive` false) only has what the nearby search returned; the selected place also
 * links to Google Maps and its website.
 */
function Card({
  place,
  interactive,
}: {
  place: ApiPlace & Partial<Pick<PlaceDetails, "website" | "phone">>;
  interactive?: boolean;
}) {
  const open = place.openText ? splitOpenText(place.openText) : null;
  const row = "flex items-center gap-3 py-[3px] text-sm leading-5 font-medium text-text-secondary";
  return (
    <div
      ref={cardRef}
      className={`mb-[30px] flex w-[317px] cursor-default flex-col items-center drop-shadow-[0_4px_3px_rgba(16,24,40,0.03)] drop-shadow-[0_12px_8px_rgba(16,24,40,0.08)] max-md:hidden ${interactive ? "pointer-events-auto" : "pointer-events-none"}`}
    >
      <div className="flex w-full flex-col gap-2.5 rounded-lg bg-surface px-4 pt-2 pb-4">
        <div className="flex items-center gap-2.5 py-[3px]">
          <p className="pt-1 text-[17px] leading-7 font-semibold text-text">{place.name}</p>
          {interactive ? (
            <a
              href={`https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(place.id)}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open ${place.name} in Google Maps (opens in a new tab)`}
              className={`mt-1 block ${focus}`}
            >
              {img("/figma/link-external.svg", 16)}
            </a>
          ) : (
            <span className="mt-1">{img("/figma/link-external.svg", 16)}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-sm leading-6 font-medium text-text-secondary">
            {accessLabel(place.entrance)}
          </span>
          <ul aria-label="Accessibility" className="flex gap-[5px]">
            {FACTS.map(([k, letter, name]) => (
              <Fact key={k} letter={letter} name={name} value={place[k]} />
            ))}
          </ul>
        </div>
        <div className="flex flex-col">
          <p className={row}>
            {img("/figma/tip-pin.svg", 18)}
            <span className="min-w-px flex-1 leading-[18px]">{place.address}</span>
          </p>
          {open && (
            <p className={row}>
              {img("/figma/tip-clock.svg", 18)}
              <span>
                <span className="text-text">{open[0]}</span>
                {open[1] && ` · ${open[1]}`}
              </span>
            </p>
          )}
          {place.website && (
            <p className={row}>
              {img("/figma/tip-globe.svg", 18)}
              {interactive ? (
                <a
                  href={place.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`cursor-pointer ${focus}`}
                >
                  Website<span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : (
                <span>Website</span>
              )}
            </p>
          )}
          {place.phone && (
            <p className={row}>
              {img("/figma/tip-phone.svg", 18)}
              <span>{place.phone}</span>
            </p>
          )}
        </div>
      </div>
      <div className="relative h-1.5 w-4">
        <div className="absolute inset-[-41.91%_0_0_0]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/figma/tip-arrow.svg" alt="" className="block size-full max-w-none" />
        </div>
      </div>
    </div>
  );
}

/** Preview card while the pointer rests on a pin. No extra Google request: it uses the search data. */
export function PlaceHoverCard({ place }: { place: ApiPlace }) {
  return (
    <AdvancedMarker
      position={place.location}
      anchorPoint={AdvancedMarkerAnchorPoint.BOTTOM_CENTER}
      zIndex={8}
    >
      <Card place={place} />
    </AdvancedMarker>
  );
}

/**
 * Map layer for the selected place: the blue pin when the list is not showing it, a pan to the
 * place, and the full info card above it.
 */
export function PlaceTooltip({
  selected,
  details,
  inList,
}: {
  selected: SelectedPlace;
  /** Null while loading or after the card was closed. */
  details: Extract<DetailsState, { status: "ready" }> | null;
  /** The numbered pins already draw this place. */
  inList: boolean;
}) {
  const map = useMap();
  useEffect(() => {
    // On a phone the pin goes to the middle of the map that stays above the sheet. The pan waits
    // for the sheet to settle, so the map moves once, not while the sheet is still sliding.
    const phone = window.matchMedia("(max-width: 767px)").matches;
    if (inList && !phone) return;
    const timer = setTimeout(() => map?.panTo(selected.location), phone ? 250 : 0);
    return () => clearTimeout(timer);
  }, [map, selected, inList]);

  return (
    <>
      {!inList && (
        <AdvancedMarker
          position={selected.location}
          title={selected.name}
          anchorPoint={AdvancedMarkerAnchorPoint.BOTTOM_CENTER}
          zIndex={5}
        >
          <TearPin entrance={selected.entrance} />
        </AdvancedMarker>
      )}
      {details && (
        <AdvancedMarker
          position={selected.location}
          anchorPoint={AdvancedMarkerAnchorPoint.BOTTOM_CENTER}
          zIndex={10}
          // Without this Google sets pointer-events: none on the content, so the buttons are dead.
          clickable
        >
          <Card place={details.place} interactive />
        </AdvancedMarker>
      )}
    </>
  );
}
