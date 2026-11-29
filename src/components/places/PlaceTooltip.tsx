"use client";

import { useEffect, useState } from "react";
import { AdvancedMarker, AdvancedMarkerAnchorPoint, useMap } from "@vis.gl/react-google-maps";
import { Armchair, DoorOpen, SquareParking, Toilet, X } from "lucide-react";
import { accessLabel, splitOpenText } from "./PlaceDetailsPanel";
import { Pin } from "./PlaceMarkers";
import type { SelectedPlace } from "./PlaceList";
import { Stars } from "./Stars";
import type { ApiPlace } from "./useNearby";
import type { DetailsState } from "./usePlaceDetails";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]";
const btn = `flex flex-1 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm leading-5 font-semibold ${focus}`;

/** Accessibility facts as icons; only the ones Google confirms are shown. */
const FACTS = [
  ["entrance", "Entrance", "Step-free entrance", DoorOpen],
  ["washroom", "Washroom", "Accessible washroom", Toilet],
  ["seating", "Seating", "Accessible seating", Armchair],
  ["parking", "Parking", "Accessible parking", SquareParking],
] as const;

/** One accessibility icon. Its name shows on hover, keyboard focus and tap (touch screens). */
function Fact({ short, full, Icon }: { short: string; full: string; Icon: typeof DoorOpen }) {
  const [tapped, setTapped] = useState(false);
  return (
    <li className="group relative">
      <button
        type="button"
        aria-label={full}
        aria-expanded={tapped}
        onClick={() => setTapped((v) => !v)}
        onBlur={() => setTapped(false)}
        className={`flex size-6 cursor-pointer items-center justify-center rounded bg-[#f2f4f7] text-[#344054] ${focus}`}
      >
        <Icon aria-hidden className="size-4" />
      </button>
      <span
        aria-hidden
        className={`pointer-events-none absolute bottom-full left-1/2 mb-1 -translate-x-1/2 rounded bg-[#101828] px-2 py-0.5 text-xs leading-4 whitespace-nowrap text-white group-focus-within:block group-hover:block ${tapped ? "block" : "hidden"}`}
      >
        {short}
      </span>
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
 * The place card (Figma 1:3998, laid out like the Google Maps place card). The full card has a
 * photo, a close button and the Directions and Website buttons; the hover preview (no onClose)
 * shows only what the nearby search already returned.
 */
function Card({
  place,
  photoUrl,
  website,
  onClose,
  onDirections,
}: {
  place: ApiPlace;
  photoUrl?: string | null;
  website?: string | null;
  onClose?: () => void;
  onDirections?: () => void;
}) {
  const open = place.openText ? splitOpenText(place.openText) : null;
  return (
    <div
      ref={cardRef}
      className={`mb-[30px] flex w-[300px] cursor-default flex-col items-center drop-shadow-[0_4px_3px_rgba(16,24,40,0.03)] drop-shadow-[0_12px_8px_rgba(16,24,40,0.08)] max-md:hidden ${onClose ? "pointer-events-auto" : "pointer-events-none"}`}
    >
      <div className="relative w-full overflow-hidden rounded-lg bg-white">
        {photoUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photoUrl} alt="" className="h-[140px] w-full object-cover" />
        )}
        {onClose && (
          <button
            type="button"
            aria-label="Close place card"
            // Native handler: the map marker stops React's synthetic click from arriving.
            ref={(el) => {
              if (el) el.onclick = onClose;
            }}
            className={`absolute top-2 right-2 flex size-7 cursor-pointer items-center justify-center rounded-full bg-white shadow-[0_1px_3px_rgba(16,24,40,0.2)] ${focus}`}
          >
            <X aria-hidden className="size-4 text-[#344054]" />
          </button>
        )}
        <div className="flex flex-col gap-2 px-4 pt-3 pb-4">
          <p className="pr-6 text-lg leading-7 font-semibold text-[#101828]">{place.name}</p>
          <div className="flex flex-col text-sm leading-5 font-medium text-[#5e5e5e]">
            {place.rating !== null && (
              <p className="flex items-center gap-[5px]">
                <span>{place.rating.toFixed(1)}</span>
                <Stars rating={place.rating} size={14} />
                {place.ratingCount !== null && (
                  <span>({place.ratingCount.toLocaleString("en-US")})</span>
                )}
                <span className="sr-only">Google rating out of 5</span>
              </p>
            )}
            {place.typeLabel && <p>{place.typeLabel}</p>}
            {open && (
              <p>
                <span className={open[0] === "Open" ? "text-[#067647]" : "text-[#b42318]"}>
                  {open[0]}
                </span>
                {open[1] && ` · ${open[1]}`}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/figma/happy.svg" alt="" width={21} height={21} />
            <span className="text-sm leading-6 font-medium text-[#5e5e5e]">
              {accessLabel(place.entrance)}
            </span>
            <ul className="flex gap-1">
              {FACTS.filter(([k]) => place[k] === true).map(([k, short, full, Icon]) => (
                <Fact key={k} short={short} full={full} Icon={Icon} />
              ))}
            </ul>
          </div>
          {onClose && (
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                // Native handler: Google Maps AdvancedMarker swallows React synthetic click events.
                ref={(el) => {
                  if (el) el.onclick = onDirections ?? null;
                }}
                className={`${btn} cursor-pointer border-[#206ade] bg-[#206ade] text-white hover:bg-[#1956ba]`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/figma/corner-up-right-white.svg" alt="" width={20} height={20} />
                Directions
              </button>
              {website && (
                <a
                  href={website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${btn} cursor-pointer border-[#d0d5dd] bg-white text-[#344054]`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/figma/tip-globe.svg" alt="" width={18} height={18} />
                  Website<span className="sr-only"> (opens in a new tab)</span>
                </a>
              )}
            </div>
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
  onClose,
  onDirections,
}: {
  selected: SelectedPlace;
  /** Null while loading or after the card was closed. */
  details: Extract<DetailsState, { status: "ready" }> | null;
  /** The numbered pins already draw this place. */
  inList: boolean;
  onClose: () => void;
  onDirections?: () => void;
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
          anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
          zIndex={5}
        >
          <Pin n="" entrance={selected.entrance} selected />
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
          <Card
            place={details.place}
            photoUrl={details.photoUrl}
            website={details.place.website}
            onClose={onClose}
            onDirections={onDirections}
          />
        </AdvancedMarker>
      )}
    </>
  );
}
