import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const call = (body: unknown) =>
  POST(
    new Request("http://localhost/api/places/search", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );
const origin = { lat: 43.67, lng: -79.38 };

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

  it("sends the Pro-only field mask and returns the street line", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        places: [
          {
            id: "a",
            displayName: { text: "Daon Cafe" },
            formattedAddress: "475 Yonge St, Toronto, ON M4Y 1X7, Canada",
            location: { latitude: 43.66, longitude: -79.38 },
            accessibilityOptions: { wheelchairAccessibleEntrance: true },
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await call({ query: "cafe", origin });
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)["X-Goog-FieldMask"]).toBe(
      "places.id,places.displayName,places.formattedAddress,places.location,places.accessibilityOptions",
    );
    expect((await res.json()).places[0]).toMatchObject({
      name: "Daon Cafe",
      address: "475 Yonge St",
    });
  });
});
