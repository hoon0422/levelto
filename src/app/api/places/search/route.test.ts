import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TORONTO_BOUNDS } from "@/lib/places/toronto";
import { POST } from "./route";

const call = (body: unknown) =>
  POST(
    new Request("http://localhost/api/places/search", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );
const origin = { lat: 43.6709, lng: -79.3857 };

describe("POST /api/places/search", () => {
  beforeEach(() => vi.stubEnv("GOOGLE_MAPS_SERVER_API_KEY", "test-key"));
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("rejects queries shorter than 3 characters without calling Google", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await call({ query: "ca", origin })).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the Pro-only field mask with Toronto locationRestriction and returns the street line", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        places: [
          {
            id: "a",
            displayName: { text: "Daon Cafe" },
            formattedAddress: "475 Yonge St, Toronto, ON M4Y 1X7, Canada",
            location: { latitude: 43.66, longitude: -79.38 },
            accessibilityOptions: { wheelchairAccessibleEntrance: true },
            primaryType: "cafe",
            types: ["cafe", "food"],
            addressComponents: [{ longText: "Toronto", shortText: "Toronto", types: ["locality"] }],
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await call({ query: "cafe", origin });
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)["X-Goog-FieldMask"]).toBe(
      "places.id,places.displayName,places.formattedAddress,places.location,places.accessibilityOptions,places.primaryType,places.types,places.addressComponents",
    );
    const payload = JSON.parse(init.body as string);
    expect(payload.locationRestriction).toEqual({ rectangle: TORONTO_BOUNDS });
    expect(payload.locationBias).toBeUndefined();
    expect(payload.regionCode).toBe("CA");
    expect((await res.json()).places[0]).toMatchObject({
      name: "Daon Cafe",
      address: "475 Yonge St",
    });
  });

  it("filters out non-Toronto places and ranks famous stations ahead of closer regular shops", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        places: [
          {
            id: "mississauga",
            displayName: { text: "Union Mississauga" },
            formattedAddress: "100 City Centre Dr, Mississauga, ON L5B 2C9, Canada",
            location: { latitude: 43.6777, longitude: -79.6248 },
            primaryType: "shopping_mall",
            addressComponents: [{ longText: "Mississauga", types: ["locality"] }],
          },
          {
            id: "far-shop",
            displayName: { text: "Union Chicken" },
            formattedAddress: "65 Front St W, Toronto, ON M5J 1E6, Canada",
            location: { latitude: 43.645, longitude: -79.38 },
            primaryType: "restaurant",
            addressComponents: [{ longText: "Toronto", types: ["locality"] }],
          },
          {
            id: "near-shop",
            displayName: { text: "Credit Union" },
            formattedAddress: "10 Bloor St E, Toronto, ON M4W 1A8, Canada",
            location: { latitude: 43.6712, longitude: -79.386 },
            primaryType: "bank",
            addressComponents: [{ longText: "Toronto", types: ["locality"] }],
          },
          {
            id: "union-station",
            displayName: { text: "Union Station" },
            formattedAddress: "65 Front St W, Toronto, ON M5J 1E6, Canada",
            location: { latitude: 43.6452, longitude: -79.3806 },
            primaryType: "train_station",
            types: ["train_station", "subway_station", "transit_station"],
            addressComponents: [{ longText: "Toronto", types: ["locality"] }],
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await call({ query: "union", origin });
    const body = (await res.json()) as { places: { id: string }[] };
    expect(body.places.map((p) => p.id)).toEqual(["union-station", "near-shop", "far-shop"]);
  });
});
