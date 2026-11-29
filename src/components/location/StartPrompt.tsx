"use client";

import { EndpointField } from "@/components/routing/RouteChoicePanel";
import { TORONTO_CENTER, failureMessage, type GeoState } from "@/lib/location/geolocation";
import type { RouteEndpoint } from "@/lib/routing-client/endpoints";

export const NO_PLACE: RouteEndpoint = { name: "", address: null, location: TORONTO_CENTER };

/** Home screen until a start exists: asking for the position, or a field to pick the start by hand. */
export function StartPrompt({
  geo,
  onPick,
}: {
  geo: GeoState;
  onPick: (e: RouteEndpoint) => void;
}) {
  const asking = geo.status === "asking";
  return (
    <div className="flex flex-col gap-4 px-[22px] pt-6 pb-6">
      <h2 className="text-lg leading-6 font-semibold text-[#101828]">
        Where do you want to start?
      </h2>
      <p role="status" aria-live="polite" className="text-sm leading-5 text-[#475467]">
        {asking
          ? "Your browser may ask to share your location. We use it only to show accessible places near you; it is not saved."
          : geo.status === "failed"
            ? `${failureMessage(geo.reason)} You can also pick a start below.`
            : "Pick a start to see accessible places near it."}
      </p>
      <EndpointField
        id="home-start"
        label="Where do you want to start?"
        placeholder="Search a place or address"
        endpoint={NO_PLACE}
        bias={TORONTO_CENTER}
        onPick={onPick}
      />
    </div>
  );
}
