import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATEGORY_TYPES } from "./categories";
import { POST } from "./route";

const call = (body: unknown) =>
  POST(
    new Request("http://localhost/api/places/nearby", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );
const base = { origin: { lat: 43.67, lng: -79.38 }, radiusM: 1000 };

it("keeps the agreed Google type lists", () => {
  expect(CATEGORY_TYPES.public).toEqual([
    "library",
    "community_center",
    "city_hall",
    "post_office",
    "pharmacy",
  ]);
  expect(CATEGORY_TYPES.grocery).toEqual(["supermarket", "grocery_store", "convenience_store"]);
});

describe("POST /api/places/nearby", () => {
  beforeEach(() => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_API_KEY", "test-key");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("rejects a missing or unknown category with 400", async () => {
    expect((await call(base)).status).toBe(400);
    expect((await call({ ...base, category: "bar" })).status).toBe(400);
  });

  it.each(Object.entries(CATEGORY_TYPES))(
    "maps %s to its Google primary types",
    async (category, types) => {
      const fetchMock = vi.fn(async () => Response.json({ places: [] }));
      vi.stubGlobal("fetch", fetchMock);
      const res = await call({ ...base, category });
      expect(res.status).toBe(200);
      const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
      expect(JSON.parse(init.body as string).includedPrimaryTypes).toEqual(types);
    },
  );

  it("asks for the Enterprise fields and maps rating, hours and accessibility", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        places: [
          {
            id: "a",
            displayName: { text: "Cafe A" },
            location: { latitude: 43.67, longitude: -79.38 },
            primaryTypeDisplayName: { text: "Cafe" },
            rating: 4.5,
            userRatingCount: 10,
            currentOpeningHours: { openNow: true, nextCloseTime: "2026-11-29T04:00:00Z" },
            accessibilityOptions: {
              wheelchairAccessibleEntrance: true,
              wheelchairAccessibleSeating: false,
            },
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await call({ ...base, category: "cafe" });
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    const mask = (init.headers as Record<string, string>)["X-Goog-FieldMask"];
    for (const f of ["places.rating", "places.userRatingCount", "places.currentOpeningHours"])
      expect(mask).toContain(f);
    expect((await res.json()).places[0]).toMatchObject({
      typeLabel: "Cafe",
      rating: 4.5,
      ratingCount: 10,
      entrance: true,
      seating: false,
      parking: null,
    });
  });

  it("excludes places outside Toronto", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        places: [
          {
            id: "toronto",
            displayName: { text: "Toronto Cafe" },
            location: { latitude: 43.67, longitude: -79.38 },
            formattedAddress: "100 Bloor St W, Toronto, ON M5S 1M8, Canada",
          },
          {
            id: "mississauga",
            displayName: { text: "Mississauga Cafe" },
            location: { latitude: 43.6777, longitude: -79.6248 },
            formattedAddress: "6301 Silver Dart Dr, Mississauga, ON L5P 1B2, Canada",
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await call({ ...base, category: "cafe" });
    const body = (await res.json()) as { places: { id: string }[] };
    expect(body.places.map((p) => p.id)).toEqual(["toronto"]);
  });
});
