"use client";

import { durationRangeMin } from "@/components/routing/format";
import type { LatLng, NearbyWalkSummary } from "@/lib/routing/types";
import { estimateWalk, type Access } from "@/lib/scoring";
import { Chip, type SelectedPlace } from "./PlaceList";
import { Stars } from "./Stars";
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

const text = "text-sm leading-6 font-medium text-[#5e5e5e]";
const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]";
const btnBase = `flex flex-1 items-center justify-center gap-2 rounded-lg border px-4 py-2.5 text-sm leading-5 font-semibold ${focus}`;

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

/** P4 Place selected (Figma 1:4046): photo, summary, contact rows and the accessibility list. */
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
  const open = place?.openText ? splitOpenText(place.openText) : null;

  return (
    <div>
      {/* Phone (PM4a): the name bar floats over the map and stays when the sheet is collapsed. */}
      <div
        className={`p-2.5 max-md:visible max-md:fixed max-md:inset-x-4 max-md:top-3 max-md:z-20 max-md:p-0 ${phoneFull ? "max-md:hidden" : ""}`}
      >
        <div className="flex items-center justify-between rounded-lg border border-[#d0d5dd] bg-white px-[13px] py-[9px] shadow-[0_1px_2px_0_rgba(16,24,40,0.05)] max-md:h-12 max-md:rounded-3xl max-md:border-0 max-md:px-4 max-md:py-0 max-md:shadow-[0_2px_12px_0_rgba(15,23,41,0.14)]">
          <div className="flex min-w-0 items-center gap-2.5">
            <button type="button" aria-label="Back" onClick={onBack} className={btn}>
              {img("/figma/arrow-left.svg", 20)}
            </button>
            <p className="truncate text-base leading-6 text-[#222] max-md:font-medium max-md:text-[#101828]">
              {selected.name}
            </p>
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
        <div className="mt-4 max-md:mt-0">
          {place.photo && details?.status === "ready" && details.photoUrl && (
            <div className="relative h-[220.789px] w-full overflow-hidden bg-[#f2f4f7] max-md:hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={details.photoUrl} alt="" className="size-full object-cover" />
              {place.photo.author && (
                <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1.5 text-[11px] leading-4 text-white">
                  Photo: {place.photo.author}
                </span>
              )}
            </div>
          )}

          <div className="flex flex-col gap-4 border-b border-[#e3e3e3] pt-2.5 pb-4">
            <div className="flex flex-col gap-4 border-b border-[#e3e3e3] px-[25px] pt-0.5 pb-2.5">
              <div className="flex flex-col gap-2.5 pt-2.5">
                <div className="flex items-start justify-between">
                  <div className="flex flex-col">
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-xl leading-6 font-medium text-[#101828]">{place.name}</h2>
                      {place.website && (
                        <a
                          href={place.website}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${place.name} website (opens in a new tab)`}
                          className={`block ${focus}`}
                        >
                          {img("/figma/link-external.svg", 16)}
                        </a>
                      )}
                    </div>
                    {place.typeLabel && <p className={text}>{place.typeLabel}</p>}
                  </div>
                  {range && (
                    <p
                      className="flex w-[168px] items-center justify-end gap-1 text-sm leading-6 font-medium text-[#222]"
                      aria-label={`About ${range.lo} to ${range.hi} minutes by wheelchair${walk?.status === "OK" ? "" : ", estimate"}`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/figma/wheelchair.png"
                        alt=""
                        className="pointer-events-none h-[19.089px] w-[15.365px] object-cover"
                      />
                      {range.lo === range.hi ? `${range.lo} min` : `${range.lo}–${range.hi} min`}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-[5px]">
                  {img("/figma/happy.svg", 21)}
                  <p className={text}>{accessLabel(place.entrance)}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Chip label="Entrance" value={place.entrance} />
                  <Chip label="Washroom" value={place.washroom} />
                  <Chip label="Parking" value={place.parking} />
                </div>
                {place.rating !== null && (
                  <p className={`flex items-center gap-[5px] ${text}`}>
                    <span>{place.rating.toFixed(1)}</span>
                    <Stars rating={place.rating} size={16} />
                    {place.ratingCount !== null && (
                      <span>({place.ratingCount.toLocaleString("en-US")})</span>
                    )}
                    <span className="sr-only">Google rating out of 5</span>
                  </p>
                )}
              </div>
              <div className="flex gap-2.5 pb-2.5">
                <button
                  type="button"
                  onClick={onDirections}
                  className={`${btnBase} min-w-[120px] cursor-pointer border-[#206ade] bg-[#206ade] text-white hover:bg-[#1956ba]`}
                >
                  {img("/figma/corner-up-right-white.svg", 20)}
                  Directions
                </button>
                {/* shortcut: Save and Share are not designed beyond the button, so they do nothing yet. */}
                <button
                  type="button"
                  aria-disabled="true"
                  className={`${btnBase} border-[#d0d5dd] bg-white text-[#344054] shadow-[0_1px_2px_0_rgba(16,24,40,0.05)]`}
                >
                  {img("/figma/heart.svg", 20)}
                  Save
                </button>
                <button
                  type="button"
                  aria-disabled="true"
                  className={`${btnBase} border-[#d0d5dd] bg-white text-[#344054] shadow-[0_1px_2px_0_rgba(16,24,40,0.05)]`}
                >
                  {img("/figma/share.svg", 20)}
                  Share
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-2.5 px-[25px]">
              {place.fullAddress && (
                <InfoRow icon="/figma/row-pin.svg">
                  <p className={text}>{place.fullAddress}</p>
                </InfoRow>
              )}
              {open && (
                <InfoRow icon="/figma/row-clock.svg">
                  <p className="flex items-center gap-[5px] text-sm leading-6 font-medium">
                    <span className="text-black">{open[0]}</span>
                    {open[1] && (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src="/figma/dot.svg" alt="" width={2.5} height={2.5} />
                        <span className="text-[#5e5e5e]">{open[1]}</span>
                      </>
                    )}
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
            className="flex flex-col gap-2 border-b border-[#e3e3e3] px-[25px] pt-5 pb-[26px]"
          >
            <h3
              id="place-accessibility"
              className="pb-4 text-base leading-6 font-medium text-[#101828]"
            >
              Accessibility
            </h3>
            <ul className="-mt-2.5 flex flex-col gap-2.5">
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
            <p className="flex gap-1.5 text-sm leading-5">
              <span className="text-[#475467]">Something wrong?</span>
              {/* shortcut: reporting needs the Supabase report flow, not built yet, so this is plain text styled as the link. */}
              <span className="font-semibold text-[#1b58b9]">Report a problem</span>
            </p>
          </section>
        </div>
      )}
    </div>
  );
}
