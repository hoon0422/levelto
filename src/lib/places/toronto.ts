import type { LatLng } from "@/lib/routing/types";

/** City of Toronto bounding box, matching pipeline TORONTO_CITYWIDE_BBOX. */
export const TORONTO_BOUNDS = {
  low: { latitude: 43.58, longitude: -79.64 },
  high: { latitude: 43.86, longitude: -79.11 },
} as const;

export type AddressComponent = {
  longText?: string;
  shortText?: string;
  types?: string[];
};

const TORONTO_LOCALITIES = new Set([
  "toronto",
  "city of toronto",
  "north york",
  "scarborough",
  "etobicoke",
  "east york",
  "york",
]);

const TORONTO_ADMIN2 = new Set([
  "toronto",
  "city of toronto",
  "toronto division",
  "division no. 23",
]);

const ONTARIO_NAMES = new Set(["ontario", "on"]);

const normalize = (value: string) => value.trim().toLowerCase();

function componentMatches(component: AddressComponent, allowed: Set<string>): boolean {
  const longText = component.longText ? normalize(component.longText) : "";
  const shortText = component.shortText ? normalize(component.shortText) : "";
  return (longText !== "" && allowed.has(longText)) || (shortText !== "" && allowed.has(shortText));
}

export function isInTorontoBounds(location: LatLng): boolean {
  return (
    location.lat >= TORONTO_BOUNDS.low.latitude &&
    location.lat <= TORONTO_BOUNDS.high.latitude &&
    location.lng >= TORONTO_BOUNDS.low.longitude &&
    location.lng <= TORONTO_BOUNDS.high.longitude
  );
}

/**
 * Checks whether a place is within the City of Toronto (including former boroughs: North York,
 * Scarborough, Etobicoke, York, East York) and excludes neighbouring GTA municipalities
 * (e.g. Mississauga, Vaughan, Markham, Richmond Hill, Pickering) that fall inside the bbox corners.
 */
export function isInToronto(place: {
  location: LatLng;
  addressComponents?: AddressComponent[];
  formattedAddress?: string;
}): boolean {
  if (!isInTorontoBounds(place.location)) return false;

  const components = place.addressComponents;
  if (components && components.length > 0) {
    const localities = components.filter((c) => c.types?.includes("locality"));
    if (localities.length > 0) {
      return localities.some((c) => componentMatches(c, TORONTO_LOCALITIES));
    }
    const admin2 = components.filter((c) => c.types?.includes("administrative_area_level_2"));
    if (admin2.length > 0) {
      return admin2.some((c) => componentMatches(c, TORONTO_ADMIN2));
    }
    const admin1 = components.filter((c) => c.types?.includes("administrative_area_level_1"));
    if (admin1.length > 0) {
      return admin1.some((c) => componentMatches(c, ONTARIO_NAMES));
    }
    return true;
  }

  if (place.formattedAddress) {
    const parts = place.formattedAddress.split(",").map(normalize).filter(Boolean);
    if (parts.some((part) => TORONTO_LOCALITIES.has(part))) return true;
    const provinceIdx = parts.findIndex((part) => /^on(\s|$)/.test(part) || part === "ontario");
    if (provinceIdx > 0) {
      return TORONTO_LOCALITIES.has(parts[provinceIdx - 1]);
    }
    const hasNonTorontoRegion = parts.some(
      (part) =>
        part === "usa" ||
        part === "united states" ||
        /^(qc|bc|ab|mb|sk|ns|nb|nl|pe|nt|nu|yt)(\s|$)/.test(part),
    );
    if (hasNonTorontoRegion) return false;
  }

  return true;
}
