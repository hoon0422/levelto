import { describe, expect, it } from "vitest";
import { FIXTURE_ROUTES } from "@/lib/routing/fixtures";
import { SLOPE_STYLES, segmentLabel, segmentMidpoint } from "./slopeStyle";

const ok = FIXTURE_ROUTES.ok;
if (ok.status !== "OK") throw new Error("fixture");
const [flat, steep, verySteep, , stairs] = ok.segments;
const gentle = { ...flat, gradePct: 3.5, slopeTier: "gentle" as const };
const inaccessible = { ...verySteep, gradePct: 11.2, slopeTier: "inaccessible" as const };

describe("SLOPE_STYLES", () => {
  it("tells all 5 tiers apart by dash shape, not only color", () => {
    expect(SLOPE_STYLES.flat.dash).toBeNull();
    const g = SLOPE_STYLES.gentle.dash!;
    const s = SLOPE_STYLES.steep.dash!;
    const v = SLOPE_STYLES.very_steep.dash!;
    const i = SLOPE_STYLES.inaccessible.dash!;
    expect(g.scale).toBeGreaterThan(s.scale);
    expect(s.scale).toBeGreaterThan(v.scale);
    expect(v.scale).toBeGreaterThan(i.scale);
    expect(g.repeatPx).toBeGreaterThan(s.repeatPx);
    expect(s.repeatPx).toBeGreaterThan(v.repeatPx);
    expect(v.repeatPx).toBeGreaterThan(i.repeatPx);
    expect(new Set(Object.values(SLOPE_STYLES).map((t) => t.svgDash)).size).toBe(5);
  });
});

describe("segmentLabel", () => {
  it("labels steep, very steep, and inaccessible segments and suspected stairs", () => {
    expect(segmentLabel(flat)).toBeNull();
    expect(segmentLabel(gentle)).toBeNull();
    expect(segmentLabel(steep)).toBe("6%");
    expect(segmentLabel(verySteep)).toBe("9%");
    expect(segmentLabel(inaccessible)).toBe("11% Inaccessible");
    expect(segmentLabel(stairs)).toBe("Stairs?");
    expect(
      segmentLabel({ ...verySteep, flags: { ...verySteep.flags, stairsSuspected: true } }),
    ).toBe("9% Stairs?");
    expect(
      segmentLabel({ ...inaccessible, flags: { ...inaccessible.flags, stairsSuspected: true } }),
    ).toBe("11% Inaccessible Stairs?");
  });
});

describe("segmentMidpoint", () => {
  it("uses the middle vertex or the average of the two middle ones", () => {
    expect(
      segmentMidpoint([
        [0, 0],
        [2, 4],
      ]),
    ).toEqual({ lat: 1, lng: 2 });
    expect(
      segmentMidpoint([
        [0, 0],
        [1, 1],
        [5, 5],
      ]),
    ).toEqual({ lat: 1, lng: 1 });
  });
});
