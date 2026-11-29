"use client";

import { useEffect } from "react";
import { AdvancedMarker, AdvancedMarkerAnchorPoint, useMap } from "@vis.gl/react-google-maps";
import { accessLabel, hostOf, splitOpenText } from "./PlaceDetailsPanel";
import { Pin } from "./PlaceMarkers";
import type { SelectedPlace } from "./PlaceList";
import type { PlaceDetails } from "./usePlaceDetails";

const tag =
  "flex items-center justify-center rounded px-1.5 text-sm leading-6 font-medium text-[#5e5e5e]";
const row = "flex items-center gap-3 py-[3px]";

/**
 * Map layer for the selected place: the blue pin when the list is not showing it, a pan to the
 * place, and the info popup above it (Figma 1:3998).
 */
export function PlaceTooltip({
  selected,
  details,
  inList,
}: {
  selected: SelectedPlace;
  details: PlaceDetails | null;
  /** The numbered pins already draw this place. */
  inList: boolean;
}) {
  const map = useMap();
  useEffect(() => {
    if (!inList) map?.panTo(selected.location);
  }, [map, selected, inList]);

  const open = details?.openText ? splitOpenText(details.openText) : null;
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
        >
          <div className="mb-[30px] flex w-[317px] flex-col items-center drop-shadow-[0_4px_3px_rgba(16,24,40,0.03)] drop-shadow-[0_12px_8px_rgba(16,24,40,0.08)]">
            <div className="flex w-full flex-col gap-2.5 rounded-lg bg-white px-4 pt-2 pb-4">
              <p className="pt-1 pb-[3px] text-lg leading-7 font-semibold text-[#101828]">
                {details.name}
              </p>
              <div className="flex items-center gap-2.5">
                <div className="flex items-center gap-[5px]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/figma/happy.svg" alt="" width={21} height={21} />
                  <span className="text-sm leading-6 font-medium text-[#5e5e5e]">
                    {accessLabel(details.entrance)}
                  </span>
                </div>
                <div className="flex items-center gap-[5px]" aria-hidden>
                  {details.entrance === true && (
                    <span className={`${tag} w-6 bg-[#a0a0a026]`}>E</span>
                  )}
                  {details.washroom === true && <span className={`${tag} bg-[#9e9e9e26]`}>W</span>}
                  {details.parking === true && (
                    <span className={`${tag} w-6 bg-[#4d4d4d26]`}>P</span>
                  )}
                </div>
              </div>
              <div className="flex flex-col text-sm font-medium">
                {details.fullAddress && (
                  <div className={`${row} items-start`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/figma/tip-pin.svg" alt="" width={18} height={18} />
                    <p className="pt-0.5 leading-[18px] text-[#5e5e5e]">{details.fullAddress}</p>
                  </div>
                )}
                {open && (
                  <div className={row}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/figma/tip-clock.svg" alt="" width={18} height={18} />
                    <p className="leading-5 text-[#101828]">{open[0]}</p>
                  </div>
                )}
                {details.website && (
                  <div className={row}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/figma/tip-globe.svg" alt="" width={18} height={18} />
                    <a
                      href={details.website}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={hostOf(details.website)}
                      className="leading-5 text-[#5e5e5e] focus-visible:outline-2 focus-visible:outline-[var(--primary)]"
                    >
                      Website
                    </a>
                  </div>
                )}
                {details.phone && (
                  <div className={row}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/figma/tip-phone.svg" alt="" width={18} height={18} />
                    <p className="leading-5 text-[#5e5e5e]">{details.phone}</p>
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
        </AdvancedMarker>
      )}
    </>
  );
}
