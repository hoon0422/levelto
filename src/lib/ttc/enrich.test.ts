import { describe, expect, it, vi } from "vitest";
import type { TransitItinerary } from "@/lib/routing/hybrid-types";
import { enrichTransitItineraries } from "./enrich";
import type { TtcStaticData, TtcStaticStoreResult } from "./static-store";
import type { LiveElevatorAlertsResult, StaticPatternsFile, StaticStopsFile } from "./types";

function buildRouteStopIds(patterns: StaticPatternsFile): Map<string, Set<string>> {
  const index = new Map<string, Set<string>>();
  for (const [routeKey, entry] of Object.entries(patterns.routes)) {
    const set = new Set<string>();
    for (const p of entry.patterns) {
      for (const id of p.stopIds) set.add(id);
    }
    index.set(routeKey.toUpperCase(), set);
  }
  return index;
}

function makeStaticData(stops: StaticStopsFile, patterns: StaticPatternsFile): TtcStaticData {
  return {
    stops,
    patterns,
    routeStopIds: buildRouteStopIds(patterns),
  };
}

function makeOkStaticStore(data: TtcStaticData): () => Promise<TtcStaticStoreResult> {
  return async () => ({ status: "OK", data });
}

function makeOkAlerts(alerts: Extract<LiveElevatorAlertsResult, { status: "OK" }>["alerts"]) {
  return async (): Promise<LiveElevatorAlertsResult> => ({
    status: "OK",
    feedTimestamp: 1_760_000_000,
    alerts,
  });
}

describe("enrichTransitItineraries", () => {
  it("gates on TTC / Toronto Transit Commission word boundaries, leaves non-TTC untouched, and never mutates input", async () => {
    const stops: StaticStopsFile = {
      schemaVersion: 1,
      parents: {
        "parent-union": {
          name: "Union Station",
          normalizedName: "union",
          lat: 43.6453,
          lng: -79.3806,
          entrances: [],
        },
        "parent-finch": {
          name: "Finch Station",
          normalizedName: "finch",
          lat: 43.7805,
          lng: -79.4153,
          entrances: [],
        },
      },
      stops: {
        "stop-union": {
          name: "Union Station - Northbound Platform",
          normalizedName: "union",
          lat: 43.6453,
          lng: -79.3806,
          wheelchairBoarding: 1,
          parentStationId: "parent-union",
        },
        "stop-finch": {
          name: "Finch Station - Northbound Platform",
          normalizedName: "finch",
          lat: 43.7805,
          lng: -79.4153,
          wheelchairBoarding: 1,
          parentStationId: "parent-finch",
        },
      },
    };
    const patterns: StaticPatternsFile = {
      schemaVersion: 1,
      routes: {
        "1": {
          routeType: 1,
          routeLongName: "Line 1",
          patterns: [
            { directionId: 0, headsigns: ["Finch"], stopIds: ["stop-union", "stop-finch"] },
          ],
        },
      },
    };

    const input: TransitItinerary[] = [
      {
        legs: [
          {
            type: "walk",
            startLocation: { lat: 43.644, lng: -79.381 },
            endLocation: { lat: 43.645, lng: -79.3807 },
            distanceM: 120,
            durationSec: 90,
            points: [
              [43.644, -79.381],
              [43.645, -79.3807],
            ],
            instructions: ["Walk to Union Station"],
          },
          {
            type: "transit",
            departureStop: { name: "Union Station", location: { lat: 43.6453, lng: -79.3806 } },
            arrivalStop: { name: "Finch Station", location: { lat: 43.7805, lng: -79.4153 } },
            line: {
              name: "Line 1",
              shortName: "1",
              vehicleType: "SUBWAY",
              agencyName: "toronto transit commission",
            },
            stopCount: 1,
            distanceM: 15000,
            durationSec: 1800,
            points: [
              [43.6453, -79.3806],
              [43.7805, -79.4153],
            ],
            accessibility: "unknown",
          },
          {
            type: "transit",
            departureStop: { name: "Union Station", location: { lat: 43.6453, lng: -79.3806 } },
            arrivalStop: { name: "Pearson Airport", location: { lat: 43.6817, lng: -79.6119 } },
            line: {
              name: "UP Express",
              shortName: "UP",
              vehicleType: "HEAVY_RAIL",
              agencyName: "UP Express",
            },
            stopCount: 3,
            distanceM: 25000,
            durationSec: 1500,
            points: [],
            accessibility: "unknown",
          },
          {
            type: "transit",
            departureStop: { name: "Union Station", location: { lat: 43.6453, lng: -79.3806 } },
            arrivalStop: { name: "Finch GO", location: { lat: 43.7805, lng: -79.4153 } },
            line: {
              name: "GO Bus 21",
              shortName: "21",
              vehicleType: "BUS",
              agencyName: "GO Transit",
            },
            stopCount: 1,
            distanceM: 5000,
            durationSec: 600,
            points: [],
            accessibility: "unknown",
          },
          {
            type: "transit",
            departureStop: { name: "Union Station", location: { lat: 43.6453, lng: -79.3806 } },
            arrivalStop: { name: "Finch Station", location: { lat: 43.7805, lng: -79.4153 } },
            line: {
              name: "Line 1",
              shortName: "1",
              vehicleType: "SUBWAY",
              agencyName: "ATTCC",
            },
            stopCount: 1,
            distanceM: 15000,
            durationSec: 1800,
            points: [],
            accessibility: "unknown",
          },
        ],
        waitDurationSec: 60,
        totalDistanceM: 45120,
        totalDurationSec: 3990,
      },
    ];

    const snapshotBefore = structuredClone(input);

    const enriched = await enrichTransitItineraries(input, {
      staticStore: makeOkStaticStore(makeStaticData(stops, patterns)),
      liveAlertsClient: makeOkAlerts([]),
    });

    // Input was not mutated.
    expect(input).toEqual(snapshotBefore);

    // Output has TTC leg enriched, while UP Express, GO Transit, and ATTCC remain unknown.
    expect(enriched).toHaveLength(1);
    const legs = enriched[0].legs;
    expect(legs[0]).toEqual(snapshotBefore[0].legs[0]);
    expect(legs[1].type === "transit" && legs[1].accessibility).toBe("accessible");
    expect(legs[2].type === "transit" && legs[2].accessibility).toBe("unknown");
    expect(legs[3].type === "transit" && legs[3].accessibility).toBe("unknown");
    expect(legs[4].type === "transit" && legs[4].accessibility).toBe("unknown");

    // Static store UNAVAILABLE fails safely without throwing and keeps accessibility unknown.
    const staticStoreFail = vi.fn(async (): Promise<TtcStaticStoreResult> => ({
      status: "UNAVAILABLE",
      reason: "FETCH_ERROR",
      message: "offline",
    }));
    const fallback = await enrichTransitItineraries(input, {
      staticStore: staticStoreFail,
      liveAlertsClient: makeOkAlerts([]),
    });
    expect(fallback).toEqual(snapshotBefore);
    expect(fallback).not.toBe(input);
  });

  it("enforces 300m subway/LRT vs 150m surface radii, official aliases, scoring tiers, and standalone surface RT independence", async () => {
    // 1 degree lat ~= 111,195 m. 0.001 deg lat ~= 111.2 m.
    const stops: StaticStopsFile = {
      schemaVersion: 1,
      parents: {
        "parent-tmu": {
          name: "TMU Station",
          normalizedName: "tmu",
          lat: 43.6561,
          lng: -79.3802,
          entrances: [],
        },
        "parent-cedarvale": {
          name: "Cedarvale Station",
          normalizedName: "cedarvale",
          lat: 43.6992,
          lng: -79.4358,
          entrances: [],
        },
        "parent-bloor-yonge": {
          name: "Bloor-Yonge Station",
          normalizedName: "bloor yonge",
          lat: 43.6709,
          lng: -79.3857,
          entrances: [],
        },
        "parent-sheppard-yonge": {
          name: "Sheppard-Yonge Station",
          normalizedName: "sheppard yonge",
          lat: 43.7615,
          lng: -79.4109,
          entrances: [],
        },
        "parent-st-george": {
          name: "Saint George Station",
          normalizedName: "saint george",
          lat: 43.6682,
          lng: -79.3998,
          entrances: [],
        },
        "parent-college": {
          name: "College Station",
          normalizedName: "college",
          lat: 43.6614,
          lng: -79.3831,
          entrances: [],
        },
      },
      stops: {
        "stop-tmu": {
          name: "TMU Station - Southbound Platform",
          normalizedName: "tmu",
          lat: 43.6561,
          lng: -79.3802,
          wheelchairBoarding: 1,
          parentStationId: "parent-tmu",
        },
        "stop-cedarvale": {
          name: "Cedarvale Station - Northbound Platform",
          normalizedName: "cedarvale",
          lat: 43.6992,
          lng: -79.4358,
          wheelchairBoarding: 1,
          parentStationId: "parent-cedarvale",
        },
        "stop-bloor": {
          name: "Bloor Station - Northbound Platform",
          normalizedName: "bloor",
          lat: 43.6709,
          lng: -79.3857,
          wheelchairBoarding: 1,
          parentStationId: "parent-bloor-yonge",
        },
        "stop-sheppard": {
          name: "Sheppard-Yonge Station - Platform",
          normalizedName: "sheppard yonge",
          lat: 43.7615,
          lng: -79.4109,
          wheelchairBoarding: 1,
          parentStationId: "parent-sheppard-yonge",
        },
        "stop-st-george": {
          name: "Saint George Station - Platform",
          normalizedName: "saint george",
          lat: 43.6682,
          lng: -79.3998,
          wheelchairBoarding: 1,
          parentStationId: "parent-st-george",
        },
        "stop-college": {
          name: "College Station - Northbound Platform",
          normalizedName: "college",
          lat: 43.6614,
          lng: -79.3831,
          wheelchairBoarding: 2,
          parentStationId: "parent-college",
        },
        // Surface bus stops (no parentStationId)
        "bus-spadina-north": {
          name: "Spadina Ave at Queen St West North Side",
          normalizedName: "spadina ave at queen st west north side",
          lat: 43.6487,
          lng: -79.3962,
          wheelchairBoarding: 1,
        },
        "bus-spadina-south": {
          name: "Spadina Ave at Queen St West South Side",
          normalizedName: "spadina ave at queen st west south side",
          lat: 43.6486,
          lng: -79.3962,
          wheelchairBoarding: 2,
        },
        "bus-king-unique": {
          name: "King St W & Bathurst St",
          normalizedName: "king st w and bathurst st",
          lat: 43.644,
          lng: -79.4027,
          wheelchairBoarding: 1,
        },
        "bus-far": {
          name: "Dundas St West at Spadina Ave",
          normalizedName: "dundas st west at spadina ave",
          lat: 43.653,
          lng: -79.3985,
          wheelchairBoarding: 1,
        },
        "bus-fallback-exact": {
          name: "Bathurst St at College St",
          normalizedName: "bathurst st at college st",
          lat: 43.6565,
          lng: -79.4076,
          wheelchairBoarding: 1,
        },
      },
    };

    const patterns: StaticPatternsFile = {
      schemaVersion: 1,
      routes: {
        "1": {
          routeType: 1,
          routeLongName: "Line 1",
          patterns: [
            {
              directionId: 0,
              headsigns: ["Finch"],
              stopIds: [
                "stop-tmu",
                "stop-college",
                "stop-bloor",
                "stop-sheppard",
                "stop-cedarvale",
                "stop-st-george",
              ],
            },
          ],
        },
        "510": {
          routeType: 0,
          routeLongName: "510 Spadina",
          patterns: [
            {
              directionId: 0,
              headsigns: ["Spadina Station"],
              stopIds: ["bus-spadina-north", "bus-spadina-south", "bus-king-unique", "bus-far"],
            },
          ],
        },
      },
    };

    const rtUnavailable = async (): Promise<LiveElevatorAlertsResult> => ({
      status: "UNAVAILABLE",
      reason: "TIMEOUT",
      message: "timeout",
    });

    const itineraries: TransitItinerary[] = [
      // 1. Aliases + 250m subway radius (within 300m)
      {
        legs: [
          {
            type: "transit",
            departureStop: {
              name: "Dundas Station",
              // ~250m north of stop-tmu (43.6561 + 0.00225 = 43.65835)
              location: { lat: 43.65835, lng: -79.3802 },
            },
            arrivalStop: {
              name: "Eglinton West Station",
              location: { lat: 43.6992, lng: -79.4358 },
            },
            line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY", agencyName: "TTC" },
            stopCount: 1,
            distanceM: 6000,
            durationSec: 900,
            points: [],
            accessibility: "unknown",
          },
          {
            type: "transit",
            departureStop: { name: "Yonge Station", location: { lat: 43.6709, lng: -79.3857 } },
            arrivalStop: { name: "Sheppard", location: { lat: 43.7615, lng: -79.4109 } },
            line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY", agencyName: "TTC" },
            stopCount: 1,
            distanceM: 10000,
            durationSec: 1200,
            points: [],
            accessibility: "unknown",
          },
          {
            type: "transit",
            departureStop: {
              name: "St. George Station",
              location: { lat: 43.6682, lng: -79.3998 },
            },
            arrivalStop: { name: "College Station", location: { lat: 43.6614, lng: -79.3831 } },
            line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY", agencyName: "TTC" },
            stopCount: 1,
            distanceM: 2000,
            durationSec: 300,
            points: [],
            accessibility: "unknown",
          },
        ],
        waitDurationSec: 0,
        totalDistanceM: 18000,
        totalDurationSec: 2400,
      },
      // 2. Subway >300m fails to match -> unknown
      {
        legs: [
          {
            type: "transit",
            departureStop: {
              name: "Dundas Station",
              // ~330m away (> 300m subway radius)
              location: { lat: 43.6591, lng: -79.3802 },
            },
            arrivalStop: {
              name: "Bloor Station",
              location: { lat: 43.6709, lng: -79.3857 },
            },
            line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY", agencyName: "TTC" },
            stopCount: 1,
            distanceM: 1800,
            durationSec: 240,
            points: [],
            accessibility: "unknown",
          },
        ],
        waitDurationSec: 0,
        totalDistanceM: 1800,
        totalDurationSec: 240,
      },
      // 3. Surface streetcar: Tier 3 <=60m (max token overlap picks north side wc=1 vs south side wc=2; unique <=60m match),
      //    and standalone surface stops evaluate to "accessible" even when RT is UNAVAILABLE!
      {
        legs: [
          {
            type: "transit",
            departureStop: {
              name: "Queen St West North",
              // 25m from bus-spadina-south (wc=2), 35m from bus-spadina-north (wc=1) -> higher token overlap ("north") picks bus-spadina-north!
              location: { lat: 43.6484, lng: -79.3962 },
            },
            arrivalStop: {
              name: "Bathurst Loop",
              // 45m from bus-king-unique (unique route stop within 60m, 0 overlap fallback)
              location: { lat: 43.6444, lng: -79.4027 },
            },
            line: {
              name: "510 Spadina",
              shortName: "510A",
              vehicleType: "TRAM",
              agencyName: "TTC",
            },
            stopCount: 1,
            distanceM: 1200,
            durationSec: 300,
            points: [],
            accessibility: "unknown",
          },
          {
            // Surface >150m fails (170m away from bus-far) -> unknown
            type: "transit",
            departureStop: {
              name: "Dundas St West at Spadina Ave",
              location: { lat: 43.65455, lng: -79.3985 }, // ~172m north of bus-far
            },
            arrivalStop: {
              name: "Bathurst St at College St",
              // Global Tier 1 fallback: bus-fallback-exact is NOT in 510 routeStopIds, but exact name within 150m!
              location: { lat: 43.6565, lng: -79.4076 },
            },
            line: { name: "510 Spadina", shortName: "510", vehicleType: "BUS", agencyName: "TTC" },
            stopCount: 1,
            distanceM: 900,
            durationSec: 240,
            points: [],
            accessibility: "unknown",
          },
          {
            // Tier 2 token containment within 80m surface (all tokens of "Dundas Spadina" in "Dundas St West at Spadina Ave")
            // vs global fallback non-exact should NOT match
            type: "transit",
            departureStop: {
              name: "Dundas Spadina",
              location: { lat: 43.65345, lng: -79.3985 }, // ~50m north of bus-far
            },
            arrivalStop: {
              name: "Bathurst College", // NOT exact match in global fallback (bus-fallback-exact is "Bathurst St at College St")
              location: { lat: 43.6565, lng: -79.4076 },
            },
            line: { name: "510 Spadina", shortName: "510", vehicleType: "BUS", agencyName: "TTC" },
            stopCount: 1,
            distanceM: 900,
            durationSec: 240,
            points: [],
            accessibility: "unknown",
          },
        ],
        waitDurationSec: 0,
        totalDistanceM: 3000,
        totalDurationSec: 780,
      },
    ];

    const data = makeStaticData(stops, patterns);

    // Run with RT OK
    const resOk = await enrichTransitItineraries(itineraries, {
      staticStore: makeOkStaticStore(data),
      liveAlertsClient: makeOkAlerts([]),
    });

    expect(resOk[0].legs[0].type === "transit" && resOk[0].legs[0].accessibility).toBe(
      "accessible",
    );
    expect(resOk[0].legs[1].type === "transit" && resOk[0].legs[1].accessibility).toBe(
      "accessible",
    );
    // College Station has wheelchairBoarding: 2 -> not_accessible
    expect(resOk[0].legs[2].type === "transit" && resOk[0].legs[2].accessibility).toBe(
      "not_accessible",
    );
    // >300m subway fails -> unknown
    expect(resOk[1].legs[0].type === "transit" && resOk[1].legs[0].accessibility).toBe("unknown");
    // Surface bus/streetcar matched -> accessible
    expect(resOk[2].legs[0].type === "transit" && resOk[2].legs[0].accessibility).toBe(
      "accessible",
    );
    // Surface >150m departure unmatched -> unknown
    expect(resOk[2].legs[1].type === "transit" && resOk[2].legs[1].accessibility).toBe("unknown");
    // Global fallback non-exact arrival unmatched -> unknown
    expect(resOk[2].legs[2].type === "transit" && resOk[2].legs[2].accessibility).toBe("unknown");

    // Now test global exact fallback works when departure is matched and arrival is global Tier 1 exact
    const globalFallbackItin: TransitItinerary[] = [
      {
        legs: [
          {
            type: "transit",
            departureStop: { name: "Dundas Spadina", location: { lat: 43.65345, lng: -79.3985 } },
            arrivalStop: {
              name: "Bathurst St at College St",
              location: { lat: 43.6565, lng: -79.4076 },
            },
            line: { name: "510 Spadina", shortName: "510", vehicleType: "BUS", agencyName: "TTC" },
            stopCount: 1,
            distanceM: 900,
            durationSec: 240,
            points: [],
            accessibility: "unknown",
          },
        ],
        waitDurationSec: 0,
        totalDistanceM: 900,
        totalDurationSec: 240,
      },
    ];
    const resGlobal = await enrichTransitItineraries(globalFallbackItin, {
      staticStore: makeOkStaticStore(data),
      liveAlertsClient: rtUnavailable,
    });
    // Both standalone surface stops (no parentStationId) -> "accessible" even when RT is UNAVAILABLE!
    expect(resGlobal[0].legs[0].type === "transit" && resGlobal[0].legs[0].accessibility).toBe(
      "accessible",
    );
  });

  it("evaluates active_period against stop.timeIso (or now), deduplicates elevatorAlerts, and enforces worst-case precedence and fail-safe", async () => {
    const stops: StaticStopsFile = {
      schemaVersion: 1,
      parents: {
        "parent-finch": {
          name: "Finch Station",
          normalizedName: "finch",
          lat: 43.7805,
          lng: -79.4153,
          entrances: [],
        },
        "parent-osgoode": {
          name: "Osgoode Station",
          normalizedName: "osgoode",
          lat: 43.6508,
          lng: -79.3867,
          entrances: [],
        },
        "parent-college": {
          name: "College Station",
          normalizedName: "college",
          lat: 43.6614,
          lng: -79.3831,
          entrances: [],
        },
        "parent-unknown": {
          name: "Mystery Station",
          normalizedName: "mystery",
          lat: 43.67,
          lng: -79.39,
          entrances: [],
        },
      },
      stops: {
        "stop-finch": {
          name: "Finch Station - Southbound Platform",
          normalizedName: "finch",
          lat: 43.7805,
          lng: -79.4153,
          wheelchairBoarding: 1,
          parentStationId: "parent-finch",
        },
        "stop-osgoode": {
          name: "Osgoode Station - Northbound Platform",
          normalizedName: "osgoode",
          lat: 43.6508,
          lng: -79.3867,
          wheelchairBoarding: 1,
          parentStationId: "parent-osgoode",
        },
        "stop-college": {
          name: "College Station - Northbound Platform",
          normalizedName: "college",
          lat: 43.6614,
          lng: -79.3831,
          wheelchairBoarding: 2,
          parentStationId: "parent-college",
        },
        "stop-unknown": {
          name: "Mystery Station - Platform",
          normalizedName: "mystery",
          lat: 43.67,
          lng: -79.39,
          wheelchairBoarding: 0,
          parentStationId: "parent-unknown",
        },
        // Surface bus terminal inside Finch Station (has parentStationId!)
        "bus-finch-terminal": {
          name: "Finch Station Bus Bay 1",
          normalizedName: "finch bus bay 1",
          lat: 43.7808,
          lng: -79.415,
          wheelchairBoarding: 1,
          parentStationId: "parent-finch",
        },
        "bus-roadside": {
          name: "Yonge St at Steeles Ave",
          normalizedName: "yonge st at steeles ave",
          lat: 43.7978,
          lng: -79.42,
          wheelchairBoarding: 1,
        },
      },
    };

    const patterns: StaticPatternsFile = {
      schemaVersion: 1,
      routes: {
        "1": {
          routeType: 1,
          routeLongName: "Line 1",
          patterns: [
            {
              directionId: 0,
              headsigns: ["Finch"],
              stopIds: ["stop-osgoode", "stop-college", "stop-unknown", "stop-finch"],
            },
          ],
        },
        "53": {
          routeType: 3,
          routeLongName: "53 Steeles East",
          patterns: [
            {
              directionId: 0,
              headsigns: ["Steeles"],
              stopIds: ["bus-finch-terminal", "bus-roadside"],
            },
          ],
        },
      },
    };

    // 2026-12-01T14:00:00Z -> epoch seconds 1796133600
    const nowMs = Date.parse("2026-12-01T14:00:00Z");
    const nowEpoch = Math.floor(nowMs / 1000);

    const alerts: Extract<LiveElevatorAlertsResult, { status: "OK" }>["alerts"] = [
      // Active open-ended alert on Osgoode starting at nowEpoch
      {
        id: "osgoode-1",
        stationName: "Osgoode Station",
        stationPrefix: "Osgoode",
        headerText: "Osgoode: Elevator to concourse out of service.",
        parentStationIds: ["parent-osgoode"],
        stopIds: ["stop-osgoode"],
        activePeriods: [{ start: nowEpoch, end: 0 }],
      },
      // Duplicate (stationName, headerText) with different id -> should be deduplicated
      {
        id: "osgoode-dup",
        stationName: "Osgoode Station",
        stationPrefix: "Osgoode",
        headerText: "Osgoode: Elevator to concourse out of service.",
        parentStationIds: ["parent-osgoode"],
        stopIds: ["stop-osgoode"],
        activePeriods: [{ start: nowEpoch, end: nowEpoch + 300 }],
      },
      // Bounded alert on Finch active ONLY from nowEpoch + 600 to nowEpoch + 1200
      {
        id: "finch-future",
        stationName: "Finch Station",
        stationPrefix: "Finch",
        headerText: "Finch: Elevator out for scheduled maintenance.",
        parentStationIds: ["parent-finch"],
        stopIds: ["stop-finch"],
        activePeriods: [{ start: nowEpoch + 600, end: nowEpoch + 1200 }],
      },
    ];

    const data = makeStaticData(stops, patterns);

    const itineraries: TransitItinerary[] = [
      {
        legs: [
          // Leg 0: Osgoode (active outage at nowEpoch) -> Finch (no timeIso -> nowEpoch, future alert inactive)
          {
            type: "transit",
            departureStop: {
              name: "Osgoode Station",
              location: { lat: 43.6508, lng: -79.3867 },
              timeIso: "2026-12-01T14:00:00Z",
            },
            arrivalStop: {
              name: "Finch Station",
              location: { lat: 43.7805, lng: -79.4153 },
            },
            line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY", agencyName: "TTC" },
            stopCount: 1,
            distanceM: 14000,
            durationSec: 1500,
            points: [],
            accessibility: "unknown",
          },
          // Leg 1: Osgoode (outage) -> College (wc=2) => not_accessible beats elevator_outage
          {
            type: "transit",
            departureStop: {
              name: "Osgoode Station",
              location: { lat: 43.6508, lng: -79.3867 },
              timeIso: "2026-12-01T14:00:00Z",
            },
            arrivalStop: {
              name: "College Station",
              location: { lat: 43.6614, lng: -79.3831 },
              timeIso: "2026-12-01T14:05:00Z",
            },
            line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY", agencyName: "TTC" },
            stopCount: 1,
            distanceM: 1500,
            durationSec: 200,
            points: [],
            accessibility: "unknown",
          },
          // Leg 2: Osgoode (outage) -> Mystery (wc=0) => elevator_outage beats unknown
          {
            type: "transit",
            departureStop: {
              name: "Osgoode Station",
              location: { lat: 43.6508, lng: -79.3867 },
              timeIso: "2026-12-01T14:00:00Z",
            },
            arrivalStop: {
              name: "Mystery Station",
              location: { lat: 43.67, lng: -79.39 },
              timeIso: "2026-12-01T14:08:00Z",
            },
            line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY", agencyName: "TTC" },
            stopCount: 1,
            distanceM: 2200,
            durationSec: 300,
            points: [],
            accessibility: "unknown",
          },
          // Leg 3: Bus terminal with parentStationId="parent-finch" at nowEpoch + 900s (inside Finch future window!)
          {
            type: "transit",
            departureStop: {
              name: "Finch Station Bus Bay 1",
              location: { lat: 43.7808, lng: -79.415 },
              timeIso: "2026-12-01T14:15:00Z",
            },
            arrivalStop: {
              name: "Yonge St at Steeles Ave",
              location: { lat: 43.7978, lng: -79.42 },
              timeIso: "2026-12-01T14:22:00Z",
            },
            line: {
              name: "53 Steeles East",
              shortName: "53",
              vehicleType: "BUS",
              agencyName: "TTC",
            },
            stopCount: 1,
            distanceM: 2000,
            durationSec: 420,
            points: [],
            accessibility: "unknown",
          },
          // Leg 4: Finch (nowEpoch, future alert inactive) -> Osgoode (nowEpoch - 10s, before Osgoode start) -> accessible!
          {
            type: "transit",
            departureStop: {
              name: "Finch Station",
              location: { lat: 43.7805, lng: -79.4153 },
              timeIso: "2026-12-01T13:59:50Z",
            },
            arrivalStop: {
              name: "Osgoode Station",
              location: { lat: 43.6508, lng: -79.3867 },
              timeIso: "2026-12-01T13:59:59Z",
            },
            line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY", agencyName: "TTC" },
            stopCount: 1,
            distanceM: 14000,
            durationSec: 1500,
            points: [],
            accessibility: "unknown",
          },
        ],
        waitDurationSec: 0,
        totalDistanceM: 33700,
        totalDurationSec: 3920,
      },
    ];

    const res = await enrichTransitItineraries(itineraries, {
      staticStore: makeOkStaticStore(data),
      liveAlertsClient: makeOkAlerts(alerts),
      now: () => nowMs,
    });

    const leg0 = res[0].legs[0];
    expect(leg0.type).toBe("transit");
    if (leg0.type === "transit") {
      expect(leg0.accessibility).toBe("elevator_outage");
      expect(leg0.elevatorAlerts).toEqual([
        {
          stationName: "Osgoode Station",
          headerText: "Osgoode: Elevator to concourse out of service.",
          activePeriodStart: nowEpoch,
          activePeriodEnd: 0,
        },
      ]);
    }

    const leg1 = res[0].legs[1];
    expect(leg1.type === "transit" && leg1.accessibility).toBe("not_accessible");

    const leg2 = res[0].legs[2];
    expect(leg2.type === "transit" && leg2.accessibility).toBe("elevator_outage");

    const leg3 = res[0].legs[3];
    expect(leg3.type).toBe("transit");
    if (leg3.type === "transit") {
      expect(leg3.accessibility).toBe("elevator_outage");
      expect(leg3.elevatorAlerts).toEqual([
        {
          stationName: "Finch Station",
          headerText: "Finch: Elevator out for scheduled maintenance.",
          activePeriodStart: nowEpoch + 600,
          activePeriodEnd: nowEpoch + 1200,
        },
      ]);
    }

    const leg4 = res[0].legs[4];
    expect(leg4.type).toBe("transit");
    if (leg4.type === "transit") {
      expect(leg4.accessibility).toBe("accessible");
      expect(leg4.elevatorAlerts).toBeUndefined();
    }

    // When RT is UNAVAILABLE:
    // - stops with parentStationId (legs 0, 2, 3, 4) fail-safe to "unknown"
    // - static not_accessible (leg 1) remains "not_accessible"
    const resRtDown = await enrichTransitItineraries(itineraries, {
      staticStore: makeOkStaticStore(data),
      liveAlertsClient: async () => ({
        status: "UNAVAILABLE",
        reason: "HTTP_ERROR",
        message: "503",
      }),
      now: () => nowMs,
    });
    expect(resRtDown[0].legs[0].type === "transit" && resRtDown[0].legs[0].accessibility).toBe(
      "unknown",
    );
    expect(resRtDown[0].legs[1].type === "transit" && resRtDown[0].legs[1].accessibility).toBe(
      "not_accessible",
    );
    expect(resRtDown[0].legs[2].type === "transit" && resRtDown[0].legs[2].accessibility).toBe(
      "unknown",
    );
    expect(resRtDown[0].legs[3].type === "transit" && resRtDown[0].legs[3].accessibility).toBe(
      "unknown",
    );
    expect(resRtDown[0].legs[4].type === "transit" && resRtDown[0].legs[4].accessibility).toBe(
      "unknown",
    );
  });

  it("restores intermediateStops with parentStationId absorption (Union dual northbound platforms) and returns [] for stopCount=1", async () => {
    const stops: StaticStopsFile = {
      schemaVersion: 1,
      parents: {
        "parent-union": {
          name: "Union Station",
          normalizedName: "union",
          lat: 43.6453,
          lng: -79.3806,
          entrances: [],
        },
        "parent-st-andrew": {
          name: "St. Andrew Station",
          normalizedName: "st andrew",
          lat: 43.6476,
          lng: -79.3848,
          entrances: [],
        },
        "parent-osgoode": {
          name: "Osgoode Station",
          normalizedName: "osgoode",
          lat: 43.6508,
          lng: -79.3867,
          entrances: [],
        },
        "parent-st-patrick": {
          name: "St. Patrick Station",
          normalizedName: "st patrick",
          lat: 43.6548,
          lng: -79.3883,
          entrances: [],
        },
        "parent-king": {
          name: "King Station",
          normalizedName: "king",
          lat: 43.6491,
          lng: -79.3778,
          entrances: [],
        },
      },
      stops: {
        "union-nb-finch": {
          name: "Union Station - Northbound Platform Towards Finch",
          normalizedName: "union",
          lat: 43.6453,
          lng: -79.3806,
          wheelchairBoarding: 1,
          parentStationId: "parent-union",
        },
        "union-nb-vmc": {
          name: "Union Station - Northbound Platform Towards Vaughan Metropolitan Centre",
          normalizedName: "union",
          lat: 43.6454,
          lng: -79.3807,
          wheelchairBoarding: 1,
          parentStationId: "parent-union",
        },
        "stop-st-andrew": {
          name: "St. Andrew Station - Northbound Platform",
          normalizedName: "st andrew",
          lat: 43.6476,
          lng: -79.3848,
          wheelchairBoarding: 1,
          parentStationId: "parent-st-andrew",
        },
        "stop-osgoode": {
          name: "Osgoode Station - Northbound Platform",
          normalizedName: "osgoode",
          lat: 43.6508,
          lng: -79.3867,
          wheelchairBoarding: 1,
          parentStationId: "parent-osgoode",
        },
        "stop-st-patrick": {
          name: "St. Patrick Station - Northbound Platform",
          normalizedName: "st patrick",
          lat: 43.6548,
          lng: -79.3883,
          wheelchairBoarding: 1,
          parentStationId: "parent-st-patrick",
        },
        "stop-king": {
          name: "King Station - Northbound Platform",
          normalizedName: "king",
          lat: 43.6491,
          lng: -79.3778,
          wheelchairBoarding: 2,
          parentStationId: "parent-king",
        },
      },
    };

    const patterns: StaticPatternsFile = {
      schemaVersion: 1,
      routes: {
        "1": {
          routeType: 1,
          routeLongName: "Line 1 (Yonge-University)",
          patterns: [
            {
              directionId: 0,
              headsigns: ["Vaughan Metropolitan Centre"],
              stopIds: ["union-nb-vmc", "stop-st-andrew", "stop-osgoode", "stop-st-patrick"],
            },
            {
              directionId: 0,
              headsigns: ["Finch"],
              stopIds: ["union-nb-finch", "stop-king"],
            },
          ],
        },
      },
    };

    const itineraries: TransitItinerary[] = [
      {
        legs: [
          // Leg 0: Union (closer to union-nb-finch!) -> St. Patrick (3 stops away via union-nb-vmc)
          {
            type: "transit",
            departureStop: { name: "Union Station", location: { lat: 43.6453, lng: -79.3806 } },
            arrivalStop: { name: "St. Patrick Station", location: { lat: 43.6548, lng: -79.3883 } },
            line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY", agencyName: "TTC" },
            stopCount: 3,
            distanceM: 1400,
            durationSec: 300,
            points: [],
            accessibility: "unknown",
          },
          // Leg 1: Union -> St. Andrew (stopCount === 1 -> [])
          {
            type: "transit",
            departureStop: { name: "Union Station", location: { lat: 43.6453, lng: -79.3806 } },
            arrivalStop: { name: "St. Andrew Station", location: { lat: 43.6476, lng: -79.3848 } },
            line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY", agencyName: "TTC" },
            stopCount: 1,
            distanceM: 500,
            durationSec: 90,
            points: [],
            accessibility: "unknown",
          },
        ],
        waitDurationSec: 0,
        totalDistanceM: 1900,
        totalDurationSec: 390,
      },
    ];

    const res = await enrichTransitItineraries(itineraries, {
      staticStore: makeOkStaticStore(makeStaticData(stops, patterns)),
      liveAlertsClient: makeOkAlerts([]),
    });

    const leg0 = res[0].legs[0];
    expect(leg0.type).toBe("transit");
    if (leg0.type === "transit") {
      expect(leg0.accessibility).toBe("accessible");
      expect(leg0.intermediateStops).toEqual([
        { name: "St. Andrew Station", location: { lat: 43.6476, lng: -79.3848 } },
        { name: "Osgoode Station", location: { lat: 43.6508, lng: -79.3867 } },
      ]);
    }

    const leg1 = res[0].legs[1];
    expect(leg1.type).toBe("transit");
    if (leg1.type === "transit") {
      expect(leg1.intermediateStops).toEqual([]);
    }
  });

  it("disambiguates multi-branch surface intermediateStops by headsign then leg.points proximity (<=120m, >=30m margin) or omits when ambiguous", async () => {
    const stops: StaticStopsFile = {
      schemaVersion: 1,
      parents: {},
      stops: {
        "bus-start": {
          name: "Eglinton Station",
          normalizedName: "eglinton",
          lat: 43.706,
          lng: -79.398,
          wheelchairBoarding: 1,
        },
        "bus-end": {
          name: "Pearson Terminal",
          normalizedName: "pearson terminal",
          lat: 43.706,
          lng: -79.42,
          wheelchairBoarding: 1,
        },
        // Branch A (north corridor, lat 43.709, ~330m north of main)
        "branch-a-1": {
          name: "Branch A Stop 1",
          normalizedName: "branch a stop 1",
          lat: 43.709,
          lng: -79.405,
          wheelchairBoarding: 1,
        },
        "branch-a-2": {
          name: "Branch A Stop 2",
          normalizedName: "branch a stop 2",
          lat: 43.709,
          lng: -79.412,
          wheelchairBoarding: 1,
        },
        // Branch B (south corridor, lat 43.706, directly on polyline)
        "branch-b-1": {
          name: "Branch B Stop 1",
          normalizedName: "branch b stop 1",
          lat: 43.706,
          lng: -79.405,
          wheelchairBoarding: 1,
        },
        "branch-b-2": {
          name: "Branch B Stop 2",
          normalizedName: "branch b stop 2",
          lat: 43.706,
          lng: -79.412,
          wheelchairBoarding: 1,
        },
      },
    };

    const patterns: StaticPatternsFile = {
      schemaVersion: 1,
      routes: {
        "32": {
          routeType: 3,
          routeLongName: "32 Eglinton West",
          patterns: [
            {
              directionId: 0,
              headsigns: ["Westbound - 32A Eglinton West towards Renforth"],
              stopIds: ["bus-start", "branch-a-1", "branch-a-2", "bus-end"],
            },
            {
              directionId: 0,
              headsigns: ["Westbound - 32C Eglinton West towards Trethewey"],
              stopIds: ["bus-start", "branch-b-1", "branch-b-2", "bus-end"],
            },
          ],
        },
      },
    };

    const itineraries: TransitItinerary[] = [
      {
        legs: [
          // A: Disambiguated by headsign ("Renforth") -> Branch A even without points
          {
            type: "transit",
            departureStop: { name: "Eglinton Station", location: { lat: 43.706, lng: -79.398 } },
            arrivalStop: { name: "Pearson Terminal", location: { lat: 43.706, lng: -79.42 } },
            line: {
              name: "32 Eglinton West",
              shortName: "32",
              vehicleType: "BUS",
              agencyName: "TTC",
              headsign: "Renforth Station",
            },
            stopCount: 3,
            distanceM: 2000,
            durationSec: 400,
            points: [],
            accessibility: "unknown",
          },
          // B: Headsign doesn't distinguish, leg.points runs along lat 43.706 -> picks Branch B (0m vs ~333m)
          {
            type: "transit",
            departureStop: { name: "Eglinton Station", location: { lat: 43.706, lng: -79.398 } },
            arrivalStop: { name: "Pearson Terminal", location: { lat: 43.706, lng: -79.42 } },
            line: {
              name: "32 Eglinton West",
              shortName: "32",
              vehicleType: "BUS",
              agencyName: "TTC",
              headsign: "Eglinton West",
            },
            stopCount: 3,
            distanceM: 2000,
            durationSec: 400,
            points: [
              [43.706, -79.398],
              [43.706, -79.42],
            ],
            accessibility: "unknown",
          },
          // C: Ambiguous margin < 30m (polyline at midpoint lat 43.70745 -> ~172m vs ~161m, and also >120m)
          // Let's also test margin < 30m specifically where both <= 120m: at lat 43.7069 -> ~233m vs ~100m, wait:
          // branch-a is 43.709, branch-b is 43.706 (333.6m apart). Put polyline at 43.70758 -> 158m/175m (>120m).
          // To test margin <30m within 120m, we'll check a separate route or verify omission here:
          {
            type: "transit",
            departureStop: { name: "Eglinton Station", location: { lat: 43.706, lng: -79.398 } },
            arrivalStop: { name: "Pearson Terminal", location: { lat: 43.706, lng: -79.42 } },
            line: {
              name: "32 Eglinton West",
              shortName: "32",
              vehicleType: "BUS",
              agencyName: "TTC",
            },
            stopCount: 3,
            distanceM: 2000,
            durationSec: 400,
            // ~155m from branch B (>120m threshold) -> omitted
            points: [
              [43.7074, -79.398],
              [43.7074, -79.42],
            ],
            accessibility: "unknown",
          },
          // D: Mismatched stopCount (4) -> 0 matches -> omitted
          {
            type: "transit",
            departureStop: { name: "Eglinton Station", location: { lat: 43.706, lng: -79.398 } },
            arrivalStop: { name: "Pearson Terminal", location: { lat: 43.706, lng: -79.42 } },
            line: {
              name: "32 Eglinton West",
              shortName: "32",
              vehicleType: "BUS",
              agencyName: "TTC",
              headsign: "Renforth",
            },
            stopCount: 4,
            distanceM: 2000,
            durationSec: 400,
            points: [],
            accessibility: "unknown",
          },
        ],
        waitDurationSec: 0,
        totalDistanceM: 8000,
        totalDurationSec: 1600,
      },
    ];

    // Also verify margin < 30m when both branches are <= 120m (100m apart -> midpoint 50m vs 50m -> margin 0 < 30m)
    stops.stops["close-a"] = {
      name: "Close A",
      normalizedName: "close a",
      lat: 43.7068, // ~89m north of 43.7060
      lng: -79.405,
      wheelchairBoarding: 1,
    };
    stops.stops["close-b"] = {
      name: "Close B",
      normalizedName: "close b",
      lat: 43.706,
      lng: -79.405,
      wheelchairBoarding: 1,
    };
    patterns.routes["33"] = {
      routeType: 3,
      routeLongName: "33 Test",
      patterns: [
        { directionId: 0, headsigns: [], stopIds: ["bus-start", "close-a", "bus-end"] },
        { directionId: 0, headsigns: [], stopIds: ["bus-start", "close-b", "bus-end"] },
      ],
    };
    itineraries.push({
      legs: [
        {
          type: "transit",
          departureStop: { name: "Eglinton Station", location: { lat: 43.706, lng: -79.398 } },
          arrivalStop: { name: "Pearson Terminal", location: { lat: 43.706, lng: -79.42 } },
          line: { name: "33 Test", shortName: "33", vehicleType: "BUS", agencyName: "TTC" },
          stopCount: 2,
          distanceM: 2000,
          durationSec: 300,
          // lat 43.70635: ~50m from close-a, ~39m from close-b (both <=120m, margin ~11m < 30m) -> omitted!
          points: [
            [43.70635, -79.398],
            [43.70635, -79.42],
          ],
          accessibility: "unknown",
        },
      ],
      waitDurationSec: 0,
      totalDistanceM: 2000,
      totalDurationSec: 300,
    });

    const res = await enrichTransitItineraries(itineraries, {
      staticStore: makeOkStaticStore(makeStaticData(stops, patterns)),
      liveAlertsClient: makeOkAlerts([]),
    });

    const legA = res[0].legs[0];
    expect(legA.type === "transit" && legA.intermediateStops).toEqual([
      { name: "Branch A Stop 1", location: { lat: 43.709, lng: -79.405 } },
      { name: "Branch A Stop 2", location: { lat: 43.709, lng: -79.412 } },
    ]);

    const legB = res[0].legs[1];
    expect(legB.type === "transit" && legB.intermediateStops).toEqual([
      { name: "Branch B Stop 1", location: { lat: 43.706, lng: -79.405 } },
      { name: "Branch B Stop 2", location: { lat: 43.706, lng: -79.412 } },
    ]);

    const legC = res[0].legs[2];
    expect(legC.type === "transit" && legC.intermediateStops).toBeUndefined();

    const legD = res[0].legs[3];
    expect(legD.type === "transit" && legD.intermediateStops).toBeUndefined();

    const legCloseAmbiguous = res[1].legs[0];
    expect(
      legCloseAmbiguous.type === "transit" && legCloseAmbiguous.intermediateStops,
    ).toBeUndefined();
  });

  it("attaches parent station entrances sorted nearest to adjacent RawWalkLeg connection point (or stop location fallback) without modifying WalkLegs", async () => {
    const stops: StaticStopsFile = {
      schemaVersion: 1,
      parents: {
        "parent-bloor": {
          name: "Bloor-Yonge Station",
          normalizedName: "bloor yonge",
          lat: 43.6709,
          lng: -79.3857,
          entrances: [
            {
              name: "South Entrance (Charles St)",
              lat: 43.6695,
              lng: -79.3857,
              wheelchairBoarding: 2,
            },
            {
              name: "North Entrance (Bloor St)",
              lat: 43.6713,
              lng: -79.3858,
              wheelchairBoarding: 1,
            },
            {
              name: "East Entrance (Hayden St)",
              lat: 43.6707,
              lng: -79.3842,
              wheelchairBoarding: 0,
            },
          ],
        },
        "parent-st-george": {
          name: "St. George Station",
          normalizedName: "st george",
          lat: 43.6682,
          lng: -79.3998,
          entrances: [
            {
              name: "Bedford Rd Entrance",
              lat: 43.6685,
              lng: -79.3982,
              wheelchairBoarding: 1,
            },
            {
              name: "St. George St Entrance",
              lat: 43.6681,
              lng: -79.4004,
              wheelchairBoarding: 2,
            },
          ],
        },
      },
      stops: {
        "stop-bloor": {
          name: "Bloor-Yonge Station - Westbound Platform",
          normalizedName: "bloor yonge",
          lat: 43.6709,
          lng: -79.3857,
          wheelchairBoarding: 1,
          parentStationId: "parent-bloor",
        },
        "stop-st-george": {
          name: "St. George Station - Westbound Platform",
          normalizedName: "st george",
          lat: 43.6682,
          lng: -79.3998,
          wheelchairBoarding: 1,
          parentStationId: "parent-st-george",
        },
      },
    };

    const patterns: StaticPatternsFile = {
      schemaVersion: 1,
      routes: {
        "2": {
          routeType: 1,
          routeLongName: "Line 2 (Bloor-Danforth)",
          patterns: [
            {
              directionId: 1,
              headsigns: ["Kipling"],
              stopIds: ["stop-bloor", "stop-st-george"],
            },
          ],
        },
      },
    };

    const itineraries: TransitItinerary[] = [
      // Itinerary 0: Walk -> Transit -> Walk (adjacent walk legs set reference points)
      {
        legs: [
          {
            type: "walk",
            startLocation: { lat: 43.675, lng: -79.386 },
            // Walk ends right near East Entrance (Hayden St: 43.6707, -79.3842)!
            endLocation: { lat: 43.6707, lng: -79.3843 },
            distanceM: 500,
            durationSec: 400,
            points: [
              [43.675, -79.386],
              [43.6707, -79.3843],
            ],
            instructions: ["Walk south to Hayden St"],
          },
          {
            type: "transit",
            departureStop: {
              name: "Bloor-Yonge Station",
              location: { lat: 43.6709, lng: -79.3857 },
            },
            arrivalStop: {
              name: "St. George Station",
              location: { lat: 43.6682, lng: -79.3998 },
            },
            line: { name: "Line 2", shortName: "2", vehicleType: "SUBWAY", agencyName: "TTC" },
            stopCount: 1,
            distanceM: 1200,
            durationSec: 180,
            points: [],
            accessibility: "unknown",
          },
          {
            type: "walk",
            // Walk starts near Bedford Rd Entrance (43.6685, -79.3982)
            startLocation: { lat: 43.6686, lng: -79.3981 },
            endLocation: { lat: 43.669, lng: -79.395 },
            distanceM: 300,
            durationSec: 240,
            points: [
              [43.6686, -79.3981],
              [43.669, -79.395],
            ],
            instructions: ["Walk east on Bloor St"],
          },
        ],
        waitDurationSec: 0,
        totalDistanceM: 2000,
        totalDurationSec: 820,
      },
      // Itinerary 1: No adjacent walk legs -> falls back to stop location!
      {
        legs: [
          {
            type: "transit",
            departureStop: {
              name: "Bloor-Yonge Station",
              // Nearest to North Entrance (43.6713, -79.3858)
              location: { lat: 43.6712, lng: -79.3858 },
            },
            arrivalStop: {
              name: "St. George Station",
              // Nearest to St. George St Entrance (43.6681, -79.4004)
              location: { lat: 43.6681, lng: -79.4003 },
            },
            line: { name: "Line 2", shortName: "2", vehicleType: "SUBWAY", agencyName: "TTC" },
            stopCount: 1,
            distanceM: 1200,
            durationSec: 180,
            points: [],
            accessibility: "unknown",
          },
        ],
        waitDurationSec: 0,
        totalDistanceM: 1200,
        totalDurationSec: 180,
      },
    ];

    const walk0Before = structuredClone(itineraries[0].legs[0]);
    const walk2Before = structuredClone(itineraries[0].legs[2]);

    const res = await enrichTransitItineraries(itineraries, {
      staticStore: makeOkStaticStore(makeStaticData(stops, patterns)),
      liveAlertsClient: makeOkAlerts([]),
    });

    // WalkLeg anchors were NEVER modified
    expect(res[0].legs[0]).toEqual(walk0Before);
    expect(res[0].legs[2]).toEqual(walk2Before);

    const transit0 = res[0].legs[1];
    expect(transit0.type).toBe("transit");
    if (transit0.type === "transit") {
      expect(transit0.departureStop.entrances).toEqual([
        {
          name: "East Entrance (Hayden St)",
          location: { lat: 43.6707, lng: -79.3842 },
          wheelchairBoarding: "unknown",
        },
        {
          name: "North Entrance (Bloor St)",
          location: { lat: 43.6713, lng: -79.3858 },
          wheelchairBoarding: "accessible",
        },
        {
          name: "South Entrance (Charles St)",
          location: { lat: 43.6695, lng: -79.3857 },
          wheelchairBoarding: "not_accessible",
        },
      ]);
      expect(transit0.arrivalStop.entrances).toEqual([
        {
          name: "Bedford Rd Entrance",
          location: { lat: 43.6685, lng: -79.3982 },
          wheelchairBoarding: "accessible",
        },
        {
          name: "St. George St Entrance",
          location: { lat: 43.6681, lng: -79.4004 },
          wheelchairBoarding: "not_accessible",
        },
      ]);
    }

    const transit1 = res[1].legs[0];
    expect(transit1.type).toBe("transit");
    if (transit1.type === "transit") {
      expect(transit1.departureStop.entrances?.map((e) => e.name)).toEqual([
        "North Entrance (Bloor St)",
        "East Entrance (Hayden St)",
        "South Entrance (Charles St)",
      ]);
      expect(transit1.arrivalStop.entrances?.map((e) => e.name)).toEqual([
        "St. George St Entrance",
        "Bedford Rd Entrance",
      ]);
    }
  });

  it("handles unbounded start (start=0), empty activePeriods, and object-based staticStore/liveAlertsClient", async () => {
    const stops: StaticStopsFile = {
      schemaVersion: 1,
      parents: {
        "parent-spadina": {
          name: "Spadina Station",
          normalizedName: "spadina",
          lat: 43.6672,
          lng: -79.4037,
          entrances: [],
        },
        "parent-dupont": {
          name: "Dupont Station",
          normalizedName: "dupont",
          lat: 43.6746,
          lng: -79.4068,
          entrances: [],
        },
      },
      stops: {
        "stop-spadina": {
          name: "Spadina Station - Northbound Platform",
          normalizedName: "spadina",
          lat: 43.6672,
          lng: -79.4037,
          wheelchairBoarding: 1,
          parentStationId: "parent-spadina",
        },
        "stop-dupont": {
          name: "Dupont Station - Northbound Platform",
          normalizedName: "dupont",
          lat: 43.6746,
          lng: -79.4068,
          wheelchairBoarding: 1,
          parentStationId: "parent-dupont",
        },
      },
    };
    const patterns: StaticPatternsFile = {
      schemaVersion: 1,
      routes: {
        "1": {
          routeType: 1,
          routeLongName: "Line 1",
          patterns: [
            { directionId: 0, headsigns: ["VMC"], stopIds: ["stop-spadina", "stop-dupont"] },
          ],
        },
      },
    };

    const nowMs = Date.parse("2026-12-01T10:00:00Z");
    const nowEpoch = Math.floor(nowMs / 1000);

    const staticData = makeStaticData(stops, patterns);
    const res = await enrichTransitItineraries(
      [
        {
          legs: [
            {
              type: "transit",
              departureStop: { name: "Spadina Station", location: { lat: 43.6672, lng: -79.4037 } },
              arrivalStop: { name: "Dupont Station", location: { lat: 43.6746, lng: -79.4068 } },
              line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY", agencyName: "TTC" },
              stopCount: 1,
              distanceM: 900,
              durationSec: 120,
              points: [],
              accessibility: "unknown",
            },
          ],
          waitDurationSec: 0,
          totalDistanceM: 900,
          totalDurationSec: 120,
        },
      ],
      {
        staticStore: {
          getData: async () => ({ status: "OK", data: staticData }),
        },
        liveAlertsClient: {
          getAlertsForStops: async () => ({
            status: "OK",
            feedTimestamp: nowEpoch,
            alerts: [
              {
                id: "spadina-empty-periods",
                stationName: "Spadina Station",
                stationPrefix: "Spadina",
                headerText: "Spadina: Elevator out of service",
                parentStationIds: ["parent-spadina"],
                stopIds: ["stop-spadina"],
                activePeriods: [],
              },
              {
                id: "dupont-open-start",
                stationName: "Dupont Station",
                stationPrefix: "Dupont",
                headerText: "Dupont: Elevator out until 10:00",
                parentStationIds: ["parent-dupont"],
                stopIds: ["stop-dupont"],
                activePeriods: [{ start: 0, end: nowEpoch }],
              },
            ],
          }),
        },
        now: () => nowMs,
      },
    );

    const leg = res[0].legs[0];
    expect(leg.type).toBe("transit");
    if (leg.type === "transit") {
      expect(leg.accessibility).toBe("elevator_outage");
      expect(leg.elevatorAlerts).toEqual([
        {
          stationName: "Spadina Station",
          headerText: "Spadina: Elevator out of service",
        },
        {
          stationName: "Dupont Station",
          headerText: "Dupont: Elevator out until 10:00",
          activePeriodStart: 0,
          activePeriodEnd: nowEpoch,
        },
      ]);
    }
  });

  it("applies 300m subway/LRT radius to TTC Line 5/6 LRT routes even when routeType is 0 (TRAM)", async () => {
    const stops: StaticStopsFile = {
      schemaVersion: 1,
      parents: {
        "parent-eglinton-lrt": {
          name: "Eglinton Station",
          normalizedName: "eglinton",
          lat: 43.7066,
          lng: -79.3983,
          entrances: [],
        },
        "parent-mount-dennis": {
          name: "Mount Dennis Station",
          normalizedName: "mount dennis",
          lat: 43.6881,
          lng: -79.4867,
          entrances: [],
        },
      },
      stops: {
        "stop-eglinton-lrt": {
          name: "Eglinton Station - Westbound Platform",
          normalizedName: "eglinton",
          lat: 43.7066,
          lng: -79.3983,
          wheelchairBoarding: 1,
          parentStationId: "parent-eglinton-lrt",
        },
        "stop-mount-dennis": {
          name: "Mount Dennis Station - Westbound Platform",
          normalizedName: "mount dennis",
          lat: 43.6881,
          lng: -79.4867,
          wheelchairBoarding: 1,
          parentStationId: "parent-mount-dennis",
        },
      },
    };
    const patterns: StaticPatternsFile = {
      schemaVersion: 1,
      routes: {
        "5": {
          routeType: 0,
          routeLongName: "Line 5 (Eglinton)",
          patterns: [
            {
              directionId: 0,
              headsigns: ["Mount Dennis"],
              stopIds: ["stop-eglinton-lrt", "stop-mount-dennis"],
            },
          ],
        },
      },
    };

    const res = await enrichTransitItineraries(
      [
        {
          legs: [
            {
              type: "transit",
              departureStop: {
                name: "Eglinton Station",
                // ~222m north of stop-eglinton-lrt (outside 150m surface radius, inside 300m LRT radius)
                location: { lat: 43.7086, lng: -79.3983 },
              },
              arrivalStop: {
                name: "Mount Dennis Station",
                location: { lat: 43.6881, lng: -79.4867 },
              },
              line: {
                name: "Line 5 Eglinton",
                shortName: "5",
                vehicleType: "TRAM",
                agencyName: "TTC",
              },
              stopCount: 1,
              distanceM: 7500,
              durationSec: 900,
              points: [],
              accessibility: "unknown",
            },
          ],
          waitDurationSec: 0,
          totalDistanceM: 7500,
          totalDurationSec: 900,
        },
      ],
      {
        staticStore: makeOkStaticStore(makeStaticData(stops, patterns)),
        liveAlertsClient: makeOkAlerts([]),
      },
    );

    const leg = res[0].legs[0];
    expect(leg.type).toBe("transit");
    if (leg.type === "transit") {
      expect(leg.accessibility).toBe("accessible");
    }
  });

  it("populates independent per-stop accessibility and stop-scoped elevatorAlerts while preserving leg-level precedence and RT fail-safe", async () => {
    const stops: StaticStopsFile = {
      schemaVersion: 1,
      parents: {
        "parent-college": {
          name: "College Station",
          normalizedName: "college",
          lat: 43.6614,
          lng: -79.3831,
          entrances: [],
        },
        "parent-queen": {
          name: "Queen Station",
          normalizedName: "queen",
          lat: 43.6524,
          lng: -79.3792,
          entrances: [],
        },
        "parent-osgoode": {
          name: "Osgoode Station",
          normalizedName: "osgoode",
          lat: 43.6508,
          lng: -79.3867,
          entrances: [],
        },
        "parent-museum": {
          name: "Museum Station",
          normalizedName: "museum",
          lat: 43.667,
          lng: -79.3935,
          entrances: [],
        },
        "parent-mystery": {
          name: "Mystery Station",
          normalizedName: "mystery",
          lat: 43.67,
          lng: -79.39,
          entrances: [],
        },
      },
      stops: {
        "stop-college": {
          name: "College Station - Platform",
          normalizedName: "college",
          lat: 43.6614,
          lng: -79.3831,
          wheelchairBoarding: 2,
          parentStationId: "parent-college",
        },
        "stop-queen": {
          name: "Queen Station - Platform",
          normalizedName: "queen",
          lat: 43.6524,
          lng: -79.3792,
          wheelchairBoarding: 1,
          parentStationId: "parent-queen",
        },
        "stop-osgoode": {
          name: "Osgoode Station - Platform",
          normalizedName: "osgoode",
          lat: 43.6508,
          lng: -79.3867,
          wheelchairBoarding: 1,
          parentStationId: "parent-osgoode",
        },
        "stop-museum": {
          name: "Museum Station - Platform",
          normalizedName: "museum",
          lat: 43.667,
          lng: -79.3935,
          wheelchairBoarding: 2,
          parentStationId: "parent-museum",
        },
        "stop-mystery": {
          name: "Mystery Station - Platform",
          normalizedName: "mystery",
          lat: 43.67,
          lng: -79.39,
          wheelchairBoarding: 0,
          parentStationId: "parent-mystery",
        },
      },
    };
    const patterns: StaticPatternsFile = {
      schemaVersion: 1,
      routes: {
        "1": {
          routeType: 1,
          routeLongName: "Line 1",
          patterns: [
            {
              directionId: 0,
              headsigns: ["Finch"],
              stopIds: [
                "stop-college",
                "stop-queen",
                "stop-osgoode",
                "stop-museum",
                "stop-mystery",
              ],
            },
          ],
        },
      },
    };

    const alerts: Extract<LiveElevatorAlertsResult, { status: "OK" }>["alerts"] = [
      {
        id: "osgoode-outage",
        stationName: "Osgoode Station",
        stationPrefix: "Osgoode",
        headerText: "Osgoode: Elevator to concourse out of service.",
        parentStationIds: ["parent-osgoode"],
        stopIds: ["stop-osgoode"],
        activePeriods: [{ start: 1_760_000_000, end: 0 }],
      },
    ];

    const makeSubwayLeg = (
      depName: string,
      depLoc: { lat: number; lng: number },
      arrName: string,
      arrLoc: { lat: number; lng: number },
    ) => ({
      type: "transit" as const,
      departureStop: { name: depName, location: depLoc, timeIso: "2026-12-01T14:00:00Z" },
      arrivalStop: { name: arrName, location: arrLoc, timeIso: "2026-12-01T14:05:00Z" },
      line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY", agencyName: "TTC" },
      stopCount: 1,
      distanceM: 1000,
      durationSec: 180,
      points: [] as [number, number][],
      accessibility: "unknown" as const,
    });

    const itineraries: TransitItinerary[] = [
      {
        legs: [
          // 0: Boarding-only inaccessible
          makeSubwayLeg("College Station", { lat: 43.6614, lng: -79.3831 }, "Queen Station", {
            lat: 43.6524,
            lng: -79.3792,
          }),
          // 1: Alighting-only inaccessible
          makeSubwayLeg("Queen Station", { lat: 43.6524, lng: -79.3792 }, "College Station", {
            lat: 43.6614,
            lng: -79.3831,
          }),
          // 2: Both inaccessible
          makeSubwayLeg("College Station", { lat: 43.6614, lng: -79.3831 }, "Museum Station", {
            lat: 43.667,
            lng: -79.3935,
          }),
          // 3: Boarding inaccessible + alighting elevator outage
          makeSubwayLeg("College Station", { lat: 43.6614, lng: -79.3831 }, "Osgoode Station", {
            lat: 43.6508,
            lng: -79.3867,
          }),
          // 4: Boarding unknown + alighting elevator outage
          makeSubwayLeg("Mystery Station", { lat: 43.67, lng: -79.39 }, "Osgoode Station", {
            lat: 43.6508,
            lng: -79.3867,
          }),
        ],
        waitDurationSec: 0,
        totalDistanceM: 5000,
        totalDurationSec: 900,
      },
    ];

    const res = await enrichTransitItineraries(itineraries, {
      staticStore: makeOkStaticStore(makeStaticData(stops, patterns)),
      liveAlertsClient: makeOkAlerts(alerts),
      now: () => 1_760_000_100 * 1000,
    });

    const legs = res[0]!.legs;
    const leg0 = legs[0]!;
    expect(leg0.type).toBe("transit");
    if (leg0.type === "transit") {
      expect(leg0.accessibility).toBe("not_accessible");
      expect(leg0.departureStop.accessibility).toBe("not_accessible");
      expect(leg0.arrivalStop.accessibility).toBe("accessible");
      expect(leg0.departureStop.elevatorAlerts).toBeUndefined();
      expect(leg0.arrivalStop.elevatorAlerts).toBeUndefined();
    }

    const leg1 = legs[1]!;
    if (leg1.type === "transit") {
      expect(leg1.accessibility).toBe("not_accessible");
      expect(leg1.departureStop.accessibility).toBe("accessible");
      expect(leg1.arrivalStop.accessibility).toBe("not_accessible");
    }

    const leg2 = legs[2]!;
    if (leg2.type === "transit") {
      expect(leg2.accessibility).toBe("not_accessible");
      expect(leg2.departureStop.accessibility).toBe("not_accessible");
      expect(leg2.arrivalStop.accessibility).toBe("not_accessible");
    }

    const leg3 = legs[3]!;
    if (leg3.type === "transit") {
      expect(leg3.accessibility).toBe("not_accessible");
      expect(leg3.departureStop.accessibility).toBe("not_accessible");
      expect(leg3.departureStop.elevatorAlerts).toBeUndefined();
      expect(leg3.arrivalStop.accessibility).toBe("elevator_outage");
      expect(leg3.arrivalStop.elevatorAlerts).toEqual([
        {
          stationName: "Osgoode Station",
          headerText: "Osgoode: Elevator to concourse out of service.",
          activePeriodStart: 1_760_000_000,
          activePeriodEnd: 0,
        },
      ]);
      expect(leg3.elevatorAlerts).toHaveLength(1);
    }

    const leg4 = legs[4]!;
    if (leg4.type === "transit") {
      expect(leg4.accessibility).toBe("elevator_outage");
      expect(leg4.departureStop.accessibility).toBe("unknown");
      expect(leg4.arrivalStop.accessibility).toBe("elevator_outage");
    }

    // RT failure fail-safe: stops with parentStationId become unknown unless static not_accessible
    const resRtDown = await enrichTransitItineraries(itineraries, {
      staticStore: makeOkStaticStore(makeStaticData(stops, patterns)),
      liveAlertsClient: async () => ({
        status: "UNAVAILABLE",
        reason: "TIMEOUT",
        message: "timeout",
      }),
    });
    const rtLeg0 = resRtDown[0]!.legs[0]!;
    if (rtLeg0.type === "transit") {
      expect(rtLeg0.accessibility).toBe("not_accessible");
      expect(rtLeg0.departureStop.accessibility).toBe("not_accessible");
      expect(rtLeg0.arrivalStop.accessibility).toBe("unknown");
    }
  });
});
