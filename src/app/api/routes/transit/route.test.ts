import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const origin = { lat: 43.6532, lng: -79.3832 };
const destination = { lat: 43.6709, lng: -79.3857 };

async function postTransit(body: unknown) {
  const { POST } = await import("./route");
  return POST(
    new Request("http://localhost/api/routes/transit", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );
}

describe("POST /api/routes/transit", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("GOOGLE_MAPS_SERVER_API_KEY", "test-key");
    vi.stubEnv("NEXT_PUBLIC_TILES_BASE_URL", "https://tiles.example.test");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("rejects out-of-range coordinates or both departureTime and arrivalTime with 400 without calling Google", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const badLat = await postTransit({ origin: { lat: 95, lng: -79.38 }, destination });
    expect(badLat.status).toBe(400);
    expect(await badLat.json()).toMatchObject({ error: { code: "INVALID_REQUEST" } });

    const bothTimes = await postTransit({
      origin,
      destination,
      departureTime: "2026-12-01T14:00:00Z",
      arrivalTime: "2026-12-01T15:00:00Z",
    });
    expect(bothTimes.status).toBe(400);
    expect(await bothTimes.json()).toMatchObject({ error: { code: "INVALID_REQUEST" } });

    const badLng = await postTransit({ origin, destination: { lat: 43.67, lng: -181 } });
    expect(badLng.status).toBe(400);

    const badTime = await postTransit({ origin, destination, departureTime: "not-a-date" });
    expect(badTime.status).toBe(400);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 503 NOT_CONFIGURED when GOOGLE_MAPS_SERVER_API_KEY is missing", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_API_KEY", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const res = await postTransit({ origin, destination });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: "NOT_CONFIGURED" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("calls Google computeRoutes with Essentials field mask and normalizes transit legs with decoded polylines", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith("https://tiles.example.test/ttc/")) {
        return new Response("Unavailable", { status: 503 });
      }
      return Response.json({
        routes: [
          {
            legs: [
              {
                duration: "420s",
                distanceMeters: 1850,
                steps: [
                  {
                    travelMode: "TRANSIT",
                    distanceMeters: 1850,
                    staticDuration: "420s",
                    polyline: { encodedPolyline: "_p~iF~ps|U_ulLnnqC_mqNvxq`@" },
                    transitDetails: {
                      stopDetails: {
                        departureStop: {
                          name: "Queen Station",
                          location: { latLng: { latitude: 43.6524, longitude: -79.3792 } },
                        },
                        arrivalStop: {
                          name: "Bloor-Yonge Station",
                          location: { latLng: { latitude: 43.6709, longitude: -79.3857 } },
                        },
                        departureTime: "2026-12-01T14:05:00Z",
                        arrivalTime: "2026-12-01T14:12:00Z",
                      },
                      localizedValues: {
                        departureTime: { time: { text: "9:05 AM" } },
                        arrivalTime: { time: { text: "9:12 AM" } },
                      },
                      headsign: "Finch",
                      stopCount: 5,
                      transitLine: {
                        name: "Line 1 Yonge-University",
                        nameShort: "1",
                        color: "#ffcc00",
                        textColor: "#000000",
                        agencies: [{ name: "TTC" }],
                        vehicle: { type: "SUBWAY" },
                      },
                    },
                  },
                ],
              },
            ],
          },
        ],
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await postTransit({ origin, destination });
    expect(res.status).toBe(200);

    const googleCalls = fetchMock.mock.calls.filter(
      ([url]) => String(url) === "https://routes.googleapis.com/directions/v2:computeRoutes",
    );
    expect(googleCalls).toHaveLength(1);
    const [url, init] = googleCalls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://routes.googleapis.com/directions/v2:computeRoutes");
    expect(init.method).toBe("POST");
    expect(init.cache).toBe("no-store");
    expect(init.headers).toEqual({
      "Content-Type": "application/json",
      "X-Goog-Api-Key": "test-key",
      "X-Goog-FieldMask":
        "routes.legs.duration,routes.legs.distanceMeters,routes.legs.steps.travelMode,routes.legs.steps.distanceMeters,routes.legs.steps.staticDuration,routes.legs.steps.startLocation,routes.legs.steps.endLocation,routes.legs.steps.polyline.encodedPolyline,routes.legs.steps.navigationInstruction,routes.legs.steps.transitDetails",
    });
    expect(JSON.parse(init.body as string)).toEqual({
      origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
      destination: {
        location: { latLng: { latitude: destination.lat, longitude: destination.lng } },
      },
      travelMode: "TRANSIT",
      computeAlternativeRoutes: true,
      languageCode: "en",
      units: "METRIC",
      transitPreferences: {
        routingPreference: "LESS_WALKING",
      },
    });

    const data = await res.json();
    expect(data).toEqual({
      itineraries: [
        {
          waitDurationSec: 0,
          totalDistanceM: 1850,
          totalDurationSec: 420,
          legs: [
            {
              type: "transit",
              departureStop: {
                name: "Queen Station",
                location: { lat: 43.6524, lng: -79.3792 },
                timeIso: "2026-12-01T14:05:00Z",
                timeText: "9:05 AM",
              },
              arrivalStop: {
                name: "Bloor-Yonge Station",
                location: { lat: 43.6709, lng: -79.3857 },
                timeIso: "2026-12-01T14:12:00Z",
                timeText: "9:12 AM",
              },
              line: {
                name: "Line 1 Yonge-University",
                shortName: "1",
                color: "#ffcc00",
                textColor: "#000000",
                vehicleType: "SUBWAY",
                agencyName: "TTC",
                headsign: "Finch",
              },
              stopCount: 5,
              distanceM: 1850,
              durationSec: 420,
              points: [
                [38.5, -120.2],
                [40.7, -120.95],
                [43.252, -126.453],
              ],
              accessibility: "unknown",
            },
          ],
        },
      ],
    });
  });

  it("forwards optional departureTime, arrivalTime, routingPreference, and allowedTravelModes", async () => {
    const fetchMock = vi.fn(async () => Response.json({ routes: [] }));
    vi.stubGlobal("fetch", fetchMock);

    const depRes = await postTransit({
      origin,
      destination,
      departureTime: "2026-12-01T14:00:00Z",
      routingPreference: "LESS_WALKING",
      allowedTravelModes: ["RAIL"],
    });
    expect(depRes.status).toBe(200);

    const [, depInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const depBody = JSON.parse(depInit.body as string) as Record<string, unknown>;
    expect(depBody).toMatchObject({
      departureTime: "2026-12-01T14:00:00Z",
      transitPreferences: {
        routingPreference: "LESS_WALKING",
        allowedTravelModes: ["RAIL"],
      },
    });
    expect(depBody).not.toHaveProperty("arrivalTime");

    const arrRes = await postTransit({
      origin,
      destination,
      arrivalTime: "2026-12-01T15:00:00Z",
      routingPreference: "FEWER_TRANSFERS",
      allowedTravelModes: ["SUBWAY", "BUS"],
    });
    expect(arrRes.status).toBe(200);

    const [, arrInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    const arrBody = JSON.parse(arrInit.body as string) as Record<string, unknown>;
    expect(arrBody).toMatchObject({
      arrivalTime: "2026-12-01T15:00:00Z",
      transitPreferences: {
        routingPreference: "FEWER_TRANSFERS",
        allowedTravelModes: ["SUBWAY", "BUS"],
      },
    });
    expect(arrBody).not.toHaveProperty("departureTime");
  });

  it("merges consecutive WALK steps, computes waitDurationSec, and drops walk-only Google routes", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        routes: [
          {
            // Pure walking route with no TRANSIT leg: must be dropped.
            legs: [
              {
                duration: "300s",
                distanceMeters: 400,
                steps: [
                  {
                    travelMode: "WALK",
                    distanceMeters: 400,
                    staticDuration: "300s",
                    startLocation: { latLng: { latitude: 43.65, longitude: -79.38 } },
                    endLocation: { latLng: { latitude: 43.653, longitude: -79.383 } },
                    polyline: { encodedPolyline: "??gEoK" },
                    navigationInstruction: { instructions: "Walk straight" },
                  },
                ],
              },
            ],
          },
          {
            legs: [
              {
                duration: "900s",
                distanceMeters: 2200,
                steps: [
                  {
                    travelMode: "WALK",
                    distanceMeters: 120,
                    staticDuration: "120s",
                    startLocation: { latLng: { latitude: 43.6532, longitude: -79.3832 } },
                    endLocation: { latLng: { latitude: 43.6528, longitude: -79.381 } },
                    polyline: { encodedPolyline: "??gEoK" },
                    navigationInstruction: { instructions: "Head east on Queen St W" },
                  },
                  {
                    travelMode: "WALK",
                    distanceMeters: 80,
                    staticDuration: "60s",
                    startLocation: { latLng: { latitude: 43.6528, longitude: -79.381 } },
                    endLocation: { latLng: { latitude: 43.6524, longitude: -79.3792 } },
                    polyline: { encodedPolyline: "gEoKgEoK" },
                    navigationInstruction: { instructions: "" },
                  },
                  {
                    travelMode: "TRANSIT",
                    distanceMeters: 1850,
                    staticDuration: "420s",
                    polyline: { encodedPolyline: "_p~iF~ps|U_ulLnnqC" },
                    transitDetails: {
                      stopDetails: {
                        departureStop: {
                          name: "Queen Station",
                          location: { latLng: { latitude: 43.6524, longitude: -79.3792 } },
                        },
                        arrivalStop: {
                          name: "Bloor-Yonge Station",
                          location: { latLng: { latitude: 43.6709, longitude: -79.3857 } },
                        },
                      },
                      stopCount: 5,
                      transitLine: {
                        name: "Line 1",
                        vehicle: { type: "SUBWAY" },
                      },
                    },
                  },
                  {
                    travelMode: "WALK",
                    distanceMeters: 150,
                    staticDuration: "90s",
                    startLocation: { latLng: { latitude: 43.6709, longitude: -79.3857 } },
                    endLocation: { latLng: { latitude: 43.6715, longitude: -79.386 } },
                    polyline: { encodedPolyline: "??gEoK" },
                    navigationInstruction: { instructions: "Exit onto Bloor St E" },
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await postTransit({ origin, destination });
    expect(res.status).toBe(200);
    const data = await res.json();

    expect(data.itineraries).toHaveLength(1);
    const itinerary = data.itineraries[0];
    expect(itinerary.waitDurationSec).toBe(210);
    expect(itinerary.totalDistanceM).toBe(2200);
    expect(itinerary.totalDurationSec).toBe(900);
    expect(itinerary.legs).toHaveLength(3);

    expect(itinerary.legs[0]).toEqual({
      type: "walk",
      startLocation: { lat: 43.6532, lng: -79.3832 },
      endLocation: { lat: 43.6524, lng: -79.3792 },
      distanceM: 200,
      durationSec: 180,
      points: [
        [0, 0],
        [0.001, 0.002],
        [0.002, 0.004],
      ],
      instructions: ["Head east on Queen St W"],
    });
    expect(itinerary.legs[1].type).toBe("transit");
    expect(itinerary.legs[2]).toEqual({
      type: "walk",
      startLocation: { lat: 43.6709, lng: -79.3857 },
      endLocation: { lat: 43.6715, lng: -79.386 },
      distanceM: 150,
      durationSec: 90,
      points: [
        [0, 0],
        [0.001, 0.002],
      ],
      instructions: ["Exit onto Bloor St E"],
    });
  });

  it("maps upstream fetch throws to 502 UPSTREAM_UNREACHABLE and non-ok responses to 502 UPSTREAM_ERROR", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    const unreachable = await postTransit({ origin, destination });
    expect(unreachable.status).toBe(502);
    expect(await unreachable.json()).toMatchObject({ error: { code: "UPSTREAM_UNREACHABLE" } });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: { message: "Quota exceeded" } }, { status: 403 })),
    );
    const upstreamErr = await postTransit({ origin, destination });
    expect(upstreamErr.status).toBe(502);
    expect(await upstreamErr.json()).toMatchObject({ error: { code: "UPSTREAM_ERROR" } });
  });

  it("maps HTTP 200 with invalid JSON or non-object JSON to 502 UPSTREAM_ERROR without throwing", async () => {
    const badResponses = [
      () =>
        new Response("<html>bad gateway</html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        }),
      () => Response.json([]),
      () => Response.json("bad"),
      () => Response.json(null),
      () => Response.json({ routes: "not-an-array" }),
    ];

    const { createGoogleTransitProvider } = await import("@/lib/google/routes");
    const provider = createGoogleTransitProvider();

    for (const makeRes of badResponses) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => makeRes()),
      );

      const routeRes = await postTransit({ origin, destination });
      expect(routeRes.status).toBe(502);
      expect(await routeRes.json()).toEqual({
        error: {
          code: "UPSTREAM_ERROR",
          message: "Google Routes returned an invalid response.",
        },
      });

      const providerRes = await provider.getTransitItineraries({ origin, destination });
      expect(providerRes).toEqual({
        status: "UNAVAILABLE",
        code: "UPSTREAM_ERROR",
        message: "Google Routes returned an invalid response.",
      });
    }
  });

  it("enforces the 300/day quota and returns 429 DAILY_LIMIT without calling Google", async () => {
    const fetchMock = vi.fn(async () => Response.json({ routes: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const { POST } = await import("./route");

    for (let i = 0; i < 300; i++) {
      const res = await POST(
        new Request("http://localhost/api/routes/transit", {
          method: "POST",
          body: JSON.stringify({ origin, destination }),
        }),
      );
      expect(res.status).toBe(200);
    }

    const blocked = await POST(
      new Request("http://localhost/api/routes/transit", {
        method: "POST",
        body: JSON.stringify({ origin, destination }),
      }),
    );
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({ error: { code: "DAILY_LIMIT" } });
    expect(fetchMock).toHaveBeenCalledTimes(300);
  });

  it("enforces the 9,000/month quota across UTC days and returns 429 DAILY_LIMIT without calling Google", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => Response.json({ routes: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const { POST } = await import("./route");
    const payload = JSON.stringify({ origin, destination });

    for (let day = 1; day <= 30; day++) {
      vi.setSystemTime(new Date(Date.UTC(2026, 2, day, 12, 0, 0)));
      for (let i = 0; i < 300; i++) {
        const res = await POST(
          new Request("http://localhost/api/routes/transit", {
            method: "POST",
            body: payload,
          }),
        );
        expect(res.status).toBe(200);
      }
    }

    vi.setSystemTime(new Date(Date.UTC(2026, 2, 31, 12, 0, 0)));
    const blocked = await POST(
      new Request("http://localhost/api/routes/transit", {
        method: "POST",
        body: payload,
      }),
    );
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({ error: { code: "DAILY_LIMIT" } });
    expect(fetchMock).toHaveBeenCalledTimes(9000);
  });

  it("createGoogleTransitProvider shares normalization, error mapping, and quota with the route", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        routes: [
          {
            legs: [
              {
                duration: "600s",
                distanceMeters: 2000,
                steps: [
                  {
                    travelMode: "TRANSIT",
                    distanceMeters: 2000,
                    staticDuration: "500s",
                    polyline: { encodedPolyline: "_p~iF~ps|U_ulLnnqC" },
                    transitDetails: {
                      stopDetails: {
                        departureStop: { name: "Union Station" },
                        arrivalStop: { name: "Dundas Station" },
                      },
                      stopCount: 2,
                      transitLine: { name: "Line 1", vehicle: { type: "SUBWAY" } },
                    },
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { createGoogleTransitProvider } = await import("@/lib/google/routes");
    const provider = createGoogleTransitProvider();
    const okResult = await provider.getTransitItineraries({ origin, destination });
    expect(okResult.status).toBe("OK");
    if (okResult.status === "OK") {
      expect(okResult.itineraries).toHaveLength(1);
      expect(okResult.itineraries[0].waitDurationSec).toBe(100);
      expect(okResult.itineraries[0].legs[0]).toMatchObject({
        type: "transit",
        accessibility: "unknown",
        points: [
          [38.5, -120.2],
          [40.7, -120.95],
        ],
      });
    }

    vi.stubEnv("GOOGLE_MAPS_SERVER_API_KEY", "");
    const unconfigured = await provider.getTransitItineraries({ origin, destination });
    expect(unconfigured).toMatchObject({ status: "UNAVAILABLE", code: "NOT_CONFIGURED" });
  });

  it("enriches TTC transit itineraries with accessibility, intermediateStops, and entrances", async () => {
    const stopsFixture = makeTtcStopsFixture();
    const patternsFixture = makeTtcPatternsFixture();
    const emptyFeedBytes = encodeEmptyGtfsRtFeed(1_760_000_000);

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "https://tiles.example.test/ttc/stops.json") {
        return Response.json(stopsFixture);
      }
      if (url === "https://tiles.example.test/ttc/patterns.json") {
        return Response.json(patternsFixture);
      }
      if (url === "https://gtfsrt.ttc.ca/alerts/accessibility?format=binary") {
        return new Response(emptyFeedBytes.buffer as ArrayBuffer, { status: 200 });
      }
      return Response.json(
        makeGoogleSubwayResponse({
          depName: "Queen Station",
          depLat: 43.6524,
          depLng: -79.3792,
          arrName: "Bloor-Yonge Station",
          arrLat: 43.6709,
          arrLng: -79.3857,
          stopCount: 3,
          agencyName: "TTC",
        }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await postTransit({ origin, destination });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const data = await res.json();
    expect(data.itineraries[0].legs[0]).toMatchObject({
      type: "transit",
      accessibility: "accessible",
      intermediateStops: [
        { name: "College Station", location: { lat: 43.6613, lng: -79.3831 } },
        { name: "Wellesley Station", location: { lat: 43.6654, lng: -79.3838 } },
      ],
      departureStop: {
        name: "Queen Station",
        entrances: [
          {
            name: "Yonge & Queen NE",
            location: { lat: 43.6525, lng: -79.3791 },
            wheelchairBoarding: "accessible",
          },
        ],
      },
      arrivalStop: {
        name: "Bloor-Yonge Station",
        entrances: [
          {
            name: "Bloor & Yonge",
            location: { lat: 43.671, lng: -79.3858 },
            wheelchairBoarding: "accessible",
          },
        ],
      },
    });
  });

  it("fails safe to 200 unknown when static store fails, without returning HTTP 500", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith("https://tiles.example.test/ttc/")) {
        return new Response("Storage error", { status: 500 });
      }
      return Response.json(
        makeGoogleSubwayResponse({
          depName: "Queen Station",
          depLat: 43.6524,
          depLng: -79.3792,
          arrName: "Bloor-Yonge Station",
          arrLat: 43.6709,
          arrLng: -79.3857,
          stopCount: 2,
          agencyName: "TTC",
        }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await postTransit({ origin, destination });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.itineraries[0].legs[0]).toMatchObject({
      type: "transit",
      accessibility: "unknown",
    });
  });

  it("fails safe to unknown on parent_station stops when GTFS-RT fails, while keeping static not_accessible", async () => {
    const stopsFixture = makeTtcStopsFixture();
    const patternsFixture = makeTtcPatternsFixture();

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "https://tiles.example.test/ttc/stops.json") {
        return Response.json(stopsFixture);
      }
      if (url === "https://tiles.example.test/ttc/patterns.json") {
        return Response.json(patternsFixture);
      }
      if (url === "https://gtfsrt.ttc.ca/alerts/accessibility?format=binary") {
        return new Response(new Uint8Array([0xff, 0xff]), { status: 200 }); // corrupt protobuf
      }
      return Response.json({
        routes: [
          ...makeGoogleSubwayResponse({
            depName: "Queen Station",
            depLat: 43.6524,
            depLng: -79.3792,
            arrName: "Bloor-Yonge Station",
            arrLat: 43.6709,
            arrLng: -79.3857,
            stopCount: 2,
            agencyName: "TTC",
          }).routes,
          ...makeGoogleSubwayResponse({
            depName: "Queen Station",
            depLat: 43.6524,
            depLng: -79.3792,
            arrName: "College Station",
            arrLat: 43.6613,
            arrLng: -79.3831,
            stopCount: 1,
            agencyName: "TTC",
          }).routes,
        ],
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await postTransit({ origin, destination });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.itineraries[0].legs[0].accessibility).toBe("unknown");
    expect(data.itineraries[1].legs[0].accessibility).toBe("not_accessible");
  });

  it("fails safe to unenriched Google itineraries without 500 if enrichTransitItineraries throws unexpectedly", async () => {
    vi.doMock("@/lib/ttc", () => ({
      enrichTransitItineraries: vi.fn(async () => {
        throw new Error("Unexpected enrichment crash");
      }),
    }));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const fetchMock = vi.fn(async () =>
      Response.json(
        makeGoogleSubwayResponse({
          depName: "Queen Station",
          depLat: 43.6524,
          depLng: -79.3792,
          arrName: "Bloor-Yonge Station",
          arrLat: 43.6709,
          arrLng: -79.3857,
          stopCount: 2,
          agencyName: "TTC",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await postTransit({ origin, destination });
    consoleErrorSpy.mockRestore();
    vi.doUnmock("@/lib/ttc");

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.itineraries[0].legs[0]).toMatchObject({
      type: "transit",
      accessibility: "unknown",
    });
  });

  it("leaves non-TTC agencies as unknown without fetching TTC static or GTFS-RT feeds", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json(
        makeGoogleSubwayResponse({
          depName: "Union Station GO",
          depLat: 43.6453,
          depLng: -79.3806,
          arrName: "Danforth GO",
          arrLat: 43.6866,
          arrLng: -79.3003,
          stopCount: 1,
          agencyName: "GO Transit",
          shortName: "LE",
          vehicleType: "COMMUTER_TRAIN",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await postTransit({ origin, destination });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.itineraries[0].legs[0].accessibility).toBe("unknown");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "https://routes.googleapis.com/directions/v2:computeRoutes",
    );
  });

  it("never caches Google Routes responses across repeated requests (Terms 3.2.3) while reusing TTC caches", async () => {
    const stopsFixture = makeTtcStopsFixture();
    const patternsFixture = makeTtcPatternsFixture();
    const emptyFeedBytes = encodeEmptyGtfsRtFeed(1_760_000_000);
    let googleCallCount = 0;
    let staticFetchCount = 0;
    let rtFetchCount = 0;

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://tiles.example.test/ttc/stops.json") {
        staticFetchCount += 1;
        return Response.json(stopsFixture);
      }
      if (url === "https://tiles.example.test/ttc/patterns.json") {
        staticFetchCount += 1;
        return Response.json(patternsFixture);
      }
      if (url === "https://gtfsrt.ttc.ca/alerts/accessibility?format=binary") {
        rtFetchCount += 1;
        return new Response(emptyFeedBytes.buffer as ArrayBuffer, { status: 200 });
      }
      expect(init?.cache).toBe("no-store");
      googleCallCount += 1;
      return Response.json(
        makeGoogleSubwayResponse({
          depName: "Queen Station",
          depLat: 43.6524,
          depLng: -79.3792,
          arrName: googleCallCount === 1 ? "Bloor-Yonge Station" : "College Station",
          arrLat: googleCallCount === 1 ? 43.6709 : 43.6613,
          arrLng: googleCallCount === 1 ? -79.3857 : -79.3831,
          stopCount: googleCallCount === 1 ? 2 : 1,
          agencyName: "TTC",
        }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const first = await postTransit({ origin, destination });
    const second = await postTransit({ origin, destination });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    expect(second.headers.get("cache-control")).toBe("no-store");

    const firstData = await first.json();
    const secondData = await second.json();
    expect(firstData.itineraries[0].legs[0].accessibility).toBe("accessible");
    expect(secondData.itineraries[0].legs[0].accessibility).toBe("not_accessible");
    expect(googleCallCount).toBe(2);
    expect(staticFetchCount).toBe(2); // stops.json + patterns.json fetched once and cached
    expect(rtFetchCount).toBe(1); // GTFS-RT fetched once and cached for 2 minutes
  });
});

function makeTtcStopsFixture() {
  return {
    schemaVersion: 1,
    parents: {
      "parent-queen": {
        name: "Queen Station",
        normalizedName: "queen",
        lat: 43.6524,
        lng: -79.3792,
        entrances: [
          { name: "Yonge & Queen NE", lat: 43.6525, lng: -79.3791, wheelchairBoarding: 1 },
        ],
      },
      "parent-college": {
        name: "College Station",
        normalizedName: "college",
        lat: 43.6613,
        lng: -79.3831,
        entrances: [],
      },
      "parent-wellesley": {
        name: "Wellesley Station",
        normalizedName: "wellesley",
        lat: 43.6654,
        lng: -79.3838,
        entrances: [],
      },
      "parent-bloor": {
        name: "Bloor-Yonge Station",
        normalizedName: "bloor yonge",
        lat: 43.6709,
        lng: -79.3857,
        entrances: [{ name: "Bloor & Yonge", lat: 43.671, lng: -79.3858, wheelchairBoarding: 1 }],
      },
    },
    stops: {
      "stop-queen": {
        name: "Queen Station - Northbound Platform",
        normalizedName: "queen",
        lat: 43.6524,
        lng: -79.3792,
        wheelchairBoarding: 1,
        parentStationId: "parent-queen",
      },
      "stop-college": {
        name: "College Station - Northbound Platform",
        normalizedName: "college",
        lat: 43.6613,
        lng: -79.3831,
        wheelchairBoarding: 2,
        parentStationId: "parent-college",
      },
      "stop-wellesley": {
        name: "Wellesley Station - Northbound Platform",
        normalizedName: "wellesley",
        lat: 43.6654,
        lng: -79.3838,
        wheelchairBoarding: 1,
        parentStationId: "parent-wellesley",
      },
      "stop-bloor": {
        name: "Bloor-Yonge Station - Northbound Platform",
        normalizedName: "bloor yonge",
        lat: 43.6709,
        lng: -79.3857,
        wheelchairBoarding: 1,
        parentStationId: "parent-bloor",
      },
    },
  };
}

function makeTtcPatternsFixture() {
  return {
    schemaVersion: 1,
    routes: {
      "1": {
        routeType: 1,
        routeLongName: "Line 1 Yonge-University",
        patterns: [
          {
            directionId: 0,
            headsigns: ["Finch"],
            stopIds: ["stop-queen", "stop-college", "stop-wellesley", "stop-bloor"],
          },
        ],
      },
    },
  };
}

function encodeEmptyGtfsRtFeed(timestamp: number): Uint8Array {
  const encodeVarint = (n: number): number[] => {
    const out: number[] = [];
    let v = n;
    while (v >= 0x80) {
      out.push((v % 0x80) | 0x80);
      v = Math.floor(v / 0x80);
    }
    out.push(v);
    return out;
  };
  const header = [0x0a, 0x03, 0x32, 0x2e, 0x30, 0x18, ...encodeVarint(timestamp)];
  return new Uint8Array([0x0a, header.length, ...header]);
}

function makeGoogleSubwayResponse(opts: {
  depName: string;
  depLat: number;
  depLng: number;
  arrName: string;
  arrLat: number;
  arrLng: number;
  stopCount: number;
  agencyName: string;
  shortName?: string;
  vehicleType?: string;
}) {
  return {
    routes: [
      {
        legs: [
          {
            duration: "360s",
            distanceMeters: 2100,
            steps: [
              {
                travelMode: "TRANSIT",
                distanceMeters: 2100,
                staticDuration: "360s",
                polyline: { encodedPolyline: "_p~iF~ps|U_ulLnnqC" },
                transitDetails: {
                  stopDetails: {
                    departureStop: {
                      name: opts.depName,
                      location: { latLng: { latitude: opts.depLat, longitude: opts.depLng } },
                    },
                    arrivalStop: {
                      name: opts.arrName,
                      location: { latLng: { latitude: opts.arrLat, longitude: opts.arrLng } },
                    },
                    departureTime: "2026-12-01T14:05:00Z",
                    arrivalTime: "2026-12-01T14:11:00Z",
                  },
                  headsign: "Finch",
                  stopCount: opts.stopCount,
                  transitLine: {
                    name: "Line 1 Yonge-University",
                    nameShort: opts.shortName ?? "1",
                    agencies: [{ name: opts.agencyName }],
                    vehicle: { type: opts.vehicleType ?? "SUBWAY" },
                  },
                },
              },
            ],
          },
        ],
      },
    ],
  };
}
