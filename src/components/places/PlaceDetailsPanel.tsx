"use client";

import { useState } from "react";

import { durationRangeMin, formatDistance } from "@/components/routing/format";
import type { LatLng, NearbyWalkSummary } from "@/lib/routing/types";
import { estimateWalk, type Access } from "@/lib/scoring";
import { Chip, type SelectedPlace } from "./PlaceList";
import { SaveShareButtons } from "./SaveShareButtons";
import type { DetailsState } from "./usePlaceDetails";

/** "Open until 11pm" becomes ["Open", "Closes 11pm"], "Closed · Opens Mon 9am" ["Closed", "Opens Mon 9am"]. */
export function splitOpenText(t: string): [string, string | null] {
  if (t.startsWith("Open until ")) return ["Open", `Closes ${t.slice(11)}`];
  const [state, rest] = t.split(" · ");
  return [state, rest ?? null];
}

export function accessLabel(entrance: Access) {
  return entrance === true
    ? "Accessible"
    : entrance === false
      ? "Not accessible"
      : "Accessibility not known yet";
}

export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

const img = (src: string, size: number) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img src={src} alt="" width={size} height={size} className="shrink-0" />
);

const text = "text-sm leading-6 font-medium tracking-[-0.0322px] text-text-secondary";
const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-focus";
const heading = "text-base leading-[normal] font-medium tracking-[-0.45px] text-text";

function InfoRow({ icon, children }: { icon: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-5">
      {img(icon, 20)}
      {children}
    </div>
  );
}

const ACCESS_ROWS = [
  ["entrance", "Entrance", "step-free"],
  ["washroom", "Washroom", "accessible"],
  ["seating", "Seating", "accessible"],
  ["parking", "Parking", "accessible"],
] as const;

/** Place details (Figma A4 desktop, M4 phone): photo, summary, contact rows and the accessibility list. */
/**
 * Place for the user reviews in Figma A4. Only the thumbs-up count and the button are in so far.
 * shortcut: the like lives in component state (resets on reload) and "Write a review" does nothing;
 * a person can like once, so this toggles 0/1; both need the Supabase reviews table, not built yet.
 */
function ReviewsSection() {
  const [liked, setLiked] = useState(false);
  return (
    <section
      aria-labelledby="place-reviews"
      className="flex flex-col gap-4 border-b border-line px-[25px] pt-3 pb-4"
    >
      <div className="flex flex-col gap-2.5 pt-2.5">
        <h3 id="place-reviews" className={heading}>
          Reviews
        </h3>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            aria-pressed={liked}
            aria-label="Thumbs up"
            onClick={() => setLiked((v) => !v)}
            className={`flex size-6 cursor-pointer items-center justify-center rounded ${focus}`}
          >
            {/* Same paths as /figma/thumb-up.svg; filled when liked (the outline alone would be colour only). */}
            <svg
              width={24}
              height={24}
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden
              className={`stroke-brand ${liked ? "fill-brand" : ""}`}
              strokeWidth={1.5}
              strokeLinecap="round"
            >
              <path d="M6 11H8.85C8.93284 11 9 11.0672 9 11.15V18.85C9 18.9328 8.93284 19 8.85 19H6C5.44772 19 5 18.5523 5 18V12C5 11.4477 5.44772 11 6 11Z" />
              <path d="M9 11L10.8321 8.25192C10.9416 8.08766 11 7.89465 11 7.69722V5C11 4.44772 11.4477 4 12 4H13C14.1046 4 15 4.89543 15 6V11" />
              <path d="M13 11H17.7655C18.9575 11 19.8849 12.0361 19.7532 13.2209L19.1977 18.2209C19.0851 19.2337 18.229 20 17.2099 20H13.4142C13.149 20 12.8946 19.8946 12.7071 19.7071L12.2929 19.2929C12.1054 19.1054 11.851 19 11.5858 19H9" />
            </svg>
          </button>
          <span aria-live="polite" className="text-sm leading-6 font-medium text-text-secondary">
            ({liked ? 1 : 0})
          </span>
        </div>
      </div>
      <button
        type="button"
        className={`h-11 w-full cursor-pointer rounded-lg border border-line bg-surface px-4 text-base leading-5 font-semibold tracking-[-0.0128px] text-brand hover:bg-surface-selected ${focus}`}
      >
        Write a review
      </button>
    </section>
  );
}

export function PlaceDetailsPanel({
  phoneFull,
  origin,
  selected,
  details,
  walk,
  onBack,
  onClose,
  onOpenSearch,
  onDirections,
}: {
  /** Phone sheet shows the big photo and its own back button, so the name bar is not needed (PM4). */
  phoneFull: boolean;
  origin: LatLng;
  selected: SelectedPlace;
  /** Null while loading. */
  details: DetailsState | null;
  walk?: NearbyWalkSummary | null;
  onBack: () => void;
  onClose: () => void;
  onOpenSearch: () => void;
  onDirections?: () => void;
}) {
  const btn = `block size-5 shrink-0 max-md:size-[22px] max-md:[&>img]:size-[22px] ${focus}`;
  const place = details?.status === "ready" ? details.place : null;
  const resolvedWalk = walk ?? (place ? estimateWalk(origin, place.location) : null);
  const range =
    resolvedWalk?.status === "OK" && resolvedWalk.durationSec !== undefined
      ? durationRangeMin(resolvedWalk.durationSec)
      : null;
  const distanceM = resolvedWalk?.status === "OK" ? resolvedWalk.distanceM : undefined;
  const open = place?.openText ? splitOpenText(place.openText) : null;

  return (
    <div>
      {/* Phone (PM4a): the name bar floats over the map and stays when the sheet is collapsed. */}
      <div
        className={`p-2.5 max-md:visible max-md:fixed max-md:inset-x-4 max-md:top-[max(12px,env(safe-area-inset-top))] max-md:z-20 max-md:p-0 ${phoneFull ? "max-md:hidden" : ""}`}
      >
        <div className="flex items-center justify-between rounded-lg border border-line-control bg-surface px-3.5 py-2.5 max-md:h-12 max-md:rounded-3xl max-md:border-0 max-md:px-4 max-md:py-0 max-md:shadow-floating">
          <div className="flex min-w-0 items-center gap-2.5">
            <button type="button" aria-label="Back" onClick={onBack} className={btn}>
              {img("/figma/arrow-left.svg", 20)}
            </button>
            <p className="truncate text-base leading-6 font-medium text-text">{selected.name}</p>
          </div>
          <div className="flex items-center gap-5 p-1.5 max-md:p-0">
            <button
              type="button"
              aria-label="Search"
              onClick={onOpenSearch}
              className={`${btn} max-md:hidden`}
            >
              {img("/figma/search-lg.svg", 20)}
            </button>
            <button type="button" aria-label="Close place" onClick={onClose} className={btn}>
              {img("/figma/x-close.svg", 20)}
            </button>
          </div>
        </div>
      </div>

      <p role="status" aria-live="polite" className={place ? "sr-only" : "px-[25px] py-4 text-sm"}>
        {details?.status === "error"
          ? `Error: ${details.message}`
          : place
            ? `${place.name} details loaded.`
            : "Loading place details."}
      </p>

      {place && (
        <div className="max-md:mt-0">
          {place.photo && details?.status === "ready" && details.photoUrl && (
            <div className="relative h-[220.789px] w-full overflow-hidden bg-surface-neutral max-md:hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={details.photoUrl} alt="" className="size-full object-cover" />
              {place.photo.author && (
                <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1.5 text-[11px] leading-4 text-white">
                  Photo: {place.photo.author}
                </span>
              )}
            </div>
          )}

          <div className="flex flex-col gap-4 border-b border-line pt-2.5 pb-4">
            <div className="flex flex-col gap-4 border-b border-line px-[25px] pt-0.5 pb-2.5">
              <div className="flex flex-col gap-4 py-2.5">
                <div className="flex flex-col gap-1.5">
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-xl leading-6 font-semibold text-text">{place.name}</h2>
                      <a
                        href={`https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(place.id)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open ${place.name} in Google Maps (opens in a new tab)`}
                        className={`block ${focus}`}
                      >
                        {img("/figma/link-external.svg", 16)}
                      </a>
                    </div>
                    {place.typeLabel && (
                      <p className="text-[15px] leading-[normal] tracking-[-0.23px] text-text-secondary">
                        {place.typeLabel}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-col gap-4">
                    <div className="flex items-center justify-between">
                      {range && (
                        <p
                          className="flex items-center gap-1.5 text-[17px] leading-[normal] tracking-[-0.43px]"
                          aria-label={`About ${range.lo} to ${range.hi} minutes by wheelchair${distanceM !== undefined ? `, ${formatDistance(distanceM)}` : ""}${walk?.status === "OK" ? "" : ", estimate"}`}
                        >
                          {img("/figma/wheelchair.svg", 20)}
                          <span className="font-semibold text-text">
                            {range.lo === range.hi
                              ? `${range.lo} min`
                              : `${range.lo}–${range.hi} min`}
                          </span>
                          {distanceM !== undefined && (
                            <span className="text-text-secondary">
                              · {formatDistance(distanceM)}
                            </span>
                          )}
                        </p>
                      )}
                      {place.rating !== null && (
                        <p className="ml-auto flex items-center gap-1 text-[15px] leading-[normal] tracking-[-0.23px] text-text-secondary">
                          {img("/figma/star.svg", 16)}
                          <span>
                            {place.rating.toFixed(1)}
                            {place.ratingCount !== null &&
                              ` (${place.ratingCount.toLocaleString("en-US")})`}
                          </span>
                          <span className="sr-only">Google rating out of 5</span>
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Chip label="Entrance" value={place.entrance} />
                      <Chip label="Washroom" value={place.washroom} />
                      <Chip label="Seating" value={place.seating} />
                      <Chip label="Parking" value={place.parking} />
                    </div>
                  </div>
                </div>
                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={onDirections}
                    className="flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-base leading-5 font-semibold tracking-[-0.0128px] text-text-on-brand hover:bg-brand-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-focus active:bg-brand-pressed"
                  >
                    {img("/figma/corner-up-right-white.svg", 20)}
                    Directions
                  </button>
                  <SaveShareButtons id={place.id} name={place.name} />
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-1 px-[25px]">
              {place.fullAddress && (
                <InfoRow icon="/figma/row-pin.svg">
                  <p className={text}>{place.fullAddress}</p>
                </InfoRow>
              )}
              {open && (
                <InfoRow icon="/figma/row-clock.svg">
                  <p className={`flex items-center gap-[5px] ${text}`}>
                    <span>{open[0]}</span>
                    {open[1] && <span>· {open[1]}</span>}
                  </p>
                </InfoRow>
              )}
              {place.website && (
                <InfoRow icon="/figma/row-globe.svg">
                  <a
                    href={place.website}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`${text} ${focus}`}
                  >
                    {hostOf(place.website)}
                  </a>
                </InfoRow>
              )}
              {place.phone && (
                <InfoRow icon="/figma/row-phone.svg">
                  <p className={text}>{place.phone}</p>
                </InfoRow>
              )}
            </div>
          </div>

          <section
            aria-labelledby="place-accessibility"
            className="flex flex-col gap-2.5 border-b border-line px-[25px] pt-3 pb-4"
          >
            <div className="flex flex-col gap-4 py-2.5">
              <h3 id="place-accessibility" className={heading}>
                Accessibility
              </h3>
              <ul className="flex flex-col gap-1">
                {ACCESS_ROWS.map(([key, label, yes]) => {
                  const v = place[key];
                  return (
                    <li key={key}>
                      <InfoRow
                        icon={
                          v === true
                            ? "/figma/row-check.svg"
                            : v === false
                              ? "/figma/slash-circle.svg"
                              : "/figma/icon-help-glyph.svg"
                        }
                      >
                        <p className={text}>
                          {label}: {v === true ? yes : v === false ? "not accessible" : "no info"}
                        </p>
                      </InfoRow>
                    </li>
                  );
                })}
              </ul>
            </div>
            <p className="flex items-center gap-1.5 leading-5">
              <span className="text-[13px] tracking-[-0.23px] text-text-secondary">
                Something wrong?
              </span>
              {/* shortcut: reporting needs the Supabase report flow, not built yet, so this is plain text styled as the link. */}
              <span className="text-sm font-semibold text-brand">Report a problem</span>
            </p>
          </section>
          <ReviewsSection key={place.id} />
        </div>
      )}
    </div>
  );
}
