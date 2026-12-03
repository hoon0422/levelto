import { BLOOR_YONGE } from "@/lib/location/geolocation";
import { haversineM } from "@/lib/routing/geo";
import type { LatLng } from "@/lib/routing/types";
import { isInTorontoBounds } from "./toronto";

export type SearchPlaceCandidate = {
  id: string;
  name: string;
  address: string;
  location: LatLng;
  primaryType?: string;
  types?: string[];
};

const TRANSIT_HUB_TYPES = new Set([
  "subway_station",
  "train_station",
  "light_rail_station",
  "transit_station",
  "bus_station",
  "ferry_terminal",
  "airport",
]);

const STRONG_TRANSIT_TYPES = new Set([
  "subway_station",
  "train_station",
  "light_rail_station",
  "ferry_terminal",
  "airport",
]);

const LANDMARK_TYPES = new Set([
  "tourist_attraction",
  "cultural_landmark",
  "historical_landmark",
  "monument",
  "observation_deck",
  "museum",
  "art_gallery",
  "aquarium",
  "zoo",
  "amusement_park",
  "stadium",
  "arena",
  "convention_center",
  "concert_hall",
  "performing_arts_theater",
  "university",
  "hospital",
  "shopping_mall",
  "city_hall",
  "plaza",
]);

const AREA_TYPES = new Set([
  "neighborhood",
  "sublocality",
  "sublocality_level_1",
  "locality",
  "colloquial_area",
]);

const NOTABLE_PUBLIC_TYPES = new Set([
  "park",
  "national_park",
  "botanical_garden",
  "library",
  "market",
]);

const ADDRESS_TYPES = new Set(["street_address", "premise", "subpremise"]);

const SAME_STATION_M = 200;

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[–—'-]+/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stationKey(name: string): string {
  return normalizeText(name)
    .replace(/\b(?:subway|station)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isTransitHub(place: Pick<SearchPlaceCandidate, "primaryType" | "types">): boolean {
  const primary = place.primaryType;
  if (primary === "bus_stop" || primary === "parking") return false;
  if (primary && TRANSIT_HUB_TYPES.has(primary)) return true;
  const types = place.types ?? [];
  if (!primary && !types.includes("bus_stop") && types.some((t) => TRANSIT_HUB_TYPES.has(t))) {
    return true;
  }
  return types.some((t) => STRONG_TRANSIT_TYPES.has(t));
}

function transitSpecificity(place: Pick<SearchPlaceCandidate, "primaryType" | "types">): number {
  const types = place.types ?? [];
  if (place.primaryType === "subway_station" || types.includes("subway_station")) return 3;
  if (
    place.primaryType === "train_station" ||
    place.primaryType === "light_rail_station" ||
    types.includes("train_station") ||
    types.includes("light_rail_station")
  ) {
    return 2;
  }
  return 1;
}

/**
 * Classifies a place's prominence tier for search ranking:
 * - 0: Major transit stations (subway/train/LRT/ferry/airport), iconic landmarks, civic/cultural hubs, districts
 * - 1: Notable public destinations (parks, libraries, public markets)
 * - 2: Regular places (shops, restaurants, cafes, bus stops, offices, addresses)
 */
export function famousTier(place: Pick<SearchPlaceCandidate, "primaryType" | "types">): 0 | 1 | 2 {
  const primary = place.primaryType;
  if (primary === "bus_stop" || primary === "parking") return 2;
  if (isTransitHub(place)) return 0;
  if (primary && (LANDMARK_TYPES.has(primary) || AREA_TYPES.has(primary))) return 0;
  if (primary && NOTABLE_PUBLIC_TYPES.has(primary)) return 1;

  if (!primary) {
    const types = place.types ?? [];
    if (types.some((t) => LANDMARK_TYPES.has(t) || AREA_TYPES.has(t))) return 0;
    if (types.some((t) => NOTABLE_PUBLIC_TYPES.has(t))) return 1;
  }

  return 2;
}

function isAddressQuery(query: string): boolean {
  return /^\d+\s+\S/.test(query.trim());
}

function isAddressMatch(
  place: Pick<SearchPlaceCandidate, "name" | "address" | "primaryType" | "types">,
  query: string,
): boolean {
  const normalizedQuery = normalizeText(query);
  const queryNumber = normalizedQuery.split(" ")[0];
  if (!queryNumber) return false;

  const hasAddressType =
    (place.primaryType !== undefined && ADDRESS_TYPES.has(place.primaryType)) ||
    (place.types ?? []).some((t) => ADDRESS_TYPES.has(t));
  const target = normalizeText(`${place.name} ${place.address}`);
  if (!target.startsWith(queryNumber)) return false;

  if (hasAddressType) return true;
  const queryTokens = normalizedQuery.split(" ").filter(Boolean);
  return queryTokens.every((token) => target.includes(token));
}

function queryMatchRank(
  place: Pick<SearchPlaceCandidate, "name" | "address">,
  query: string,
): 0 | 1 {
  const tokens = normalizeText(query).split(" ").filter(Boolean);
  if (tokens.length === 0) return 0;
  const haystack = normalizeText(`${place.name} ${place.address}`);
  return tokens.every((token) => haystack.includes(token)) ? 0 : 1;
}

/**
 * Collapses duplicate Google entries for the same transit station within 200 m
 * (e.g. "Bloor–Yonge Station" transit_station + "Bloor-Yonge" subway_station),
 * keeping the more specific station entry in the earlier slot.
 */
export function dedupeSearchStations<T extends SearchPlaceCandidate>(places: T[]): T[] {
  const kept: T[] = [];
  for (const place of places) {
    if (!isTransitHub(place)) {
      kept.push(place);
      continue;
    }
    const key = stationKey(place.name);
    const existingIdx = kept.findIndex(
      (k) =>
        isTransitHub(k) &&
        stationKey(k.name) === key &&
        haversineM(k.location, place.location) < SAME_STATION_M,
    );
    if (existingIdx === -1) {
      kept.push(place);
    } else if (transitSpecificity(place) > transitSpecificity(kept[existingIdx])) {
      kept[existingIdx] = place;
    }
  }
  return kept;
}

/**
 * Ranks Toronto place search results:
 * 1. Exact matching street addresses when the query is a street address (e.g. "475 Yonge St").
 * 2. Famous places (subway/rail stations, landmarks, institutions, districts, then parks/libraries)
 *    in Google's prominence order.
 * 3. Nearby places after famous places, ordered by direct query match and then distance from origin.
 */
export function rankSearchPlaces<T extends SearchPlaceCandidate>(
  places: T[],
  opts: { query: string; origin: LatLng },
): T[] {
  const deduped = dedupeSearchStations(places);
  const distanceOrigin = isInTorontoBounds(opts.origin) ? opts.origin : BLOOR_YONGE;
  const addressQuery = isAddressQuery(opts.query);

  return deduped
    .map((place, googleIndex) => {
      const tier = addressQuery && isAddressMatch(place, opts.query) ? -1 : famousTier(place);
      return {
        place,
        googleIndex,
        tier,
        match: queryMatchRank(place, opts.query),
        distanceM: haversineM(distanceOrigin, place.location),
      };
    })
    .sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.tier <= 1) {
        if (a.googleIndex !== b.googleIndex) return a.googleIndex - b.googleIndex;
        return a.distanceM - b.distanceM;
      }
      if (a.match !== b.match) return a.match - b.match;
      if (a.distanceM !== b.distanceM) return a.distanceM - b.distanceM;
      return a.googleIndex - b.googleIndex;
    })
    .map((entry) => entry.place);
}
