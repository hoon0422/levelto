import { describe, expect, it } from "vitest";
import { parseWorkZones, runsAlongWorkZone, type WorkZone } from "./road-work";

const NOW = 1_000_000;
const closure = (over: object) => ({
  description: "Sidewalk closure",
  startTime: "0",
  endTime: String(NOW + 1),
  expired: 0,
  geoPolyline: "[-79.39,43.67],[-79.38,43.67]",
  ...over,
});

describe("parseWorkZones", () => {
  it("keeps running zones that mention sidewalks, as [lat, lng]", () => {
    const feed = {
      Closure: [
        closure({}),
        closure({ description: "Lane closure" }),
        closure({ endTime: String(NOW - 1) }),
        closure({ startTime: String(NOW + 1) }),
        closure({ expired: 1 }),
        closure({ geoPolyline: "nonsense" }),
        closure({ geoPolyline: null }),
      ],
    };
    expect(parseWorkZones(feed, NOW)).toEqual([
      [
        [43.67, -79.39],
        [43.67, -79.38],
      ],
    ]);
  });

  it("throws on an unexpected feed", () => {
    expect(() => parseWorkZones({ nope: [] }, NOW)).toThrow();
  });
});

describe("runsAlongWorkZone", () => {
  const zone: WorkZone = [
    [43.67, -79.39],
    [43.67, -79.38],
  ];

  it("matches a segment on the zone", () => {
    expect(
      runsAlongWorkZone(
        [
          [43.67005, -79.388],
          [43.67005, -79.386],
        ],
        [zone],
      ),
    ).toBe(true);
  });

  it("ignores a parallel street and a long cross street touching the zone", () => {
    expect(
      runsAlongWorkZone(
        [
          [43.671, -79.388],
          [43.671, -79.386],
        ],
        [zone],
      ),
    ).toBe(false);
    expect(
      runsAlongWorkZone(
        [
          [43.67, -79.385],
          [43.671, -79.385],
        ],
        [zone],
      ),
    ).toBe(false);
  });

  it("matches a long segment with a short zone in the middle of it", () => {
    const short: WorkZone = [
      [43.67, -79.3851],
      [43.67, -79.3849],
    ];
    expect(
      runsAlongWorkZone(
        [
          [43.67, -79.386],
          [43.67, -79.384],
        ],
        [short],
      ),
    ).toBe(true);
  });
});
