import { describe, expect, it } from "vitest";
import {
  dedupeSearchStations,
  famousTier,
  rankSearchPlaces,
  type SearchPlaceCandidate,
} from "./searchRanking";

const BLOOR_YONGE = { lat: 43.6709, lng: -79.3857 };

const makePlace = (
  id: string,
  name: string,
  location: { lat: number; lng: number },
  opts: Partial<Pick<SearchPlaceCandidate, "address" | "primaryType" | "types">> = {},
): SearchPlaceCandidate => ({
  id,
  name,
  address: opts.address ?? "100 Yonge St",
  location,
  primaryType: opts.primaryType,
  types: opts.types,
});

describe("famousTier", () => {
  it("classifies subway stations and landmarks as tier 0, parks/libraries as tier 1, and shops/bus stops as tier 2", () => {
    expect(
      famousTier({ primaryType: "subway_station", types: ["subway_station", "transit_station"] }),
    ).toBe(0);
    expect(
      famousTier({ primaryType: "train_station", types: ["train_station", "transit_station"] }),
    ).toBe(0);
    expect(famousTier({ primaryType: "tourist_attraction", types: ["tourist_attraction"] })).toBe(
      0,
    );
    expect(famousTier({ primaryType: "shopping_mall", types: ["shopping_mall"] })).toBe(0);
    expect(famousTier({ primaryType: "university", types: ["university"] })).toBe(0);
    expect(famousTier({ primaryType: "park", types: ["park"] })).toBe(1);
    expect(famousTier({ primaryType: "library", types: ["library"] })).toBe(1);
    // Bus stops carry transit_station in types[] but must NOT be promoted to famous transit hubs.
    expect(famousTier({ primaryType: "bus_stop", types: ["bus_stop", "transit_station"] })).toBe(2);
    expect(famousTier({ primaryType: "coffee_shop", types: ["coffee_shop", "cafe"] })).toBe(2);
    expect(famousTier({ primaryType: "parking", types: ["parking"] })).toBe(2);
  });
});

describe("rankSearchPlaces", () => {
  it("ranks famous places (subway stations, landmarks, parks) ahead of closer regular shops, then sorts regular places by distance", () => {
    const places = [
      makePlace(
        "shop-far",
        "Union Chicken",
        { lat: 43.645, lng: -79.38 },
        { primaryType: "restaurant" },
      ),
      makePlace(
        "shop-near",
        "Credit Union",
        { lat: 43.6715, lng: -79.386 },
        { primaryType: "bank" },
      ),
      makePlace("park", "Union Park", { lat: 43.668, lng: -79.385 }, { primaryType: "park" }),
      makePlace(
        "station",
        "Union Station",
        { lat: 43.6452, lng: -79.3806 },
        {
          primaryType: "train_station",
          types: ["train_station", "subway_station", "transit_station"],
        },
      ),
      makePlace(
        "shop-mid",
        "Union Social Eatery",
        { lat: 43.658, lng: -79.383 },
        { primaryType: "restaurant" },
      ),
    ];

    const ranked = rankSearchPlaces(places, { query: "union", origin: BLOOR_YONGE });
    expect(ranked.map((p) => p.id)).toEqual([
      "station", // Tier 0: subway/train hub first even though 2.8 km away
      "park", // Tier 1: notable park next
      "shop-near", // Tier 2: closest regular match
      "shop-mid", // Tier 2: next closest
      "shop-far", // Tier 2: furthest
    ]);
  });

  it("sorts chain/regular results purely by proximity to origin", () => {
    const places = [
      makePlace("far", "Tim Hortons", { lat: 43.75, lng: -79.41 }, { primaryType: "coffee_shop" }),
      makePlace("mid", "Tim Hortons", { lat: 43.66, lng: -79.385 }, { primaryType: "coffee_shop" }),
      makePlace(
        "near",
        "Tim Hortons",
        { lat: 43.6712, lng: -79.3855 },
        { primaryType: "coffee_shop" },
      ),
    ];

    const ranked = rankSearchPlaces(places, { query: "tim hortons", origin: BLOOR_YONGE });
    expect(ranked.map((p) => p.id)).toEqual(["near", "mid", "far"]);
  });

  it("keeps famous aliases like ROM ahead of literal substring shops", () => {
    const places = [
      makePlace(
        "gift",
        "ROM Gift Shop",
        { lat: 43.668, lng: -79.394 },
        { primaryType: "gift_shop" },
      ),
      makePlace(
        "museum",
        "Royal Ontario Museum",
        { lat: 43.6677, lng: -79.3948 },
        { primaryType: "museum" },
      ),
    ];

    const ranked = rankSearchPlaces(places, { query: "rom", origin: BLOOR_YONGE });
    expect(ranked.map((p) => p.id)).toEqual(["museum", "gift"]);
  });

  it("prioritizes matching street addresses when the query is a street address", () => {
    const places = [
      makePlace(
        "station",
        "College Station",
        { lat: 43.6613, lng: -79.3831 },
        { primaryType: "subway_station" },
      ),
      makePlace(
        "addr",
        "475 Yonge St",
        { lat: 43.6625, lng: -79.3835 },
        { address: "475 Yonge St", primaryType: "street_address", types: ["street_address"] },
      ),
    ];

    const ranked = rankSearchPlaces(places, { query: "475 Yonge St", origin: BLOOR_YONGE });
    expect(ranked.map((p) => p.id)).toEqual(["addr", "station"]);
  });

  it("prefers direct query matches over unrelated closer shops among regular places", () => {
    const places = [
      makePlace("other", "Corner Cafe", { lat: 43.671, lng: -79.3858 }, { primaryType: "cafe" }),
      makePlace("exact", "Daon Cafe", { lat: 43.662, lng: -79.384 }, { primaryType: "cafe" }),
    ];

    const ranked = rankSearchPlaces(places, { query: "daon cafe", origin: BLOOR_YONGE });
    expect(ranked.map((p) => p.id)).toEqual(["exact", "other"]);
  });

  it("deduplicates duplicate transit station entries within 200m and prefers subway_station", () => {
    const places = [
      makePlace(
        "generic",
        "Bloor–Yonge Station",
        { lat: 43.6709, lng: -79.3857 },
        { primaryType: "transit_station", types: ["transit_station"] },
      ),
      makePlace(
        "subway",
        "Bloor-Yonge",
        { lat: 43.671, lng: -79.3858 },
        { primaryType: "subway_station", types: ["subway_station", "transit_station"] },
      ),
      makePlace(
        "bay",
        "Bay Station",
        { lat: 43.6702, lng: -79.3901 },
        { primaryType: "subway_station", types: ["subway_station", "transit_station"] },
      ),
    ];

    const deduped = dedupeSearchStations(places);
    expect(deduped.map((p) => p.id)).toEqual(["subway", "bay"]);
  });

  it("falls back to Bloor-Yonge for distance ordering when origin is outside Toronto", () => {
    const places = [
      makePlace("etobicoke", "Shop A", { lat: 43.63, lng: -79.56 }, { primaryType: "store" }),
      makePlace("downtown", "Shop B", { lat: 43.671, lng: -79.386 }, { primaryType: "store" }),
    ];

    const ranked = rankSearchPlaces(places, {
      query: "shop",
      origin: { lat: 37.5665, lng: 126.978 }, // Seoul (outside Toronto)
    });
    expect(ranked.map((p) => p.id)).toEqual(["downtown", "etobicoke"]);
  });
});
