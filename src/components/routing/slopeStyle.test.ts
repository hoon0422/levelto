import { describe, expect, it } from "vitest";
import { FIXTURE_ROUTES } from "@/lib/routing/fixtures";
import {
  ACTIVE_STEP_COLOR,
  SLOPE_STYLES,
  SLOPE_TIER_ORDER,
  START_RING_COLOR,
  TRANSIT_BADGE_FALLBACK_BG,
  TRANSIT_COLOR,
  UNVERIFIED_WALK_COLOR,
  fadeToWhite,
  segmentLabel,
  segmentMidpoint,
} from "./slopeStyle";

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

  it("uses the Figma 156:* 5-tier palette, labels, range descriptions, and shared map tokens", () => {
    expect(SLOPE_TIER_ORDER).toEqual(["flat", "gentle", "steep", "very_steep", "inaccessible"]);
    expect(SLOPE_STYLES.flat).toMatchObject({
      label: "Flat",
      range: "0–2%",
      color: "#5654C4",
    });
    expect(SLOPE_STYLES.gentle).toMatchObject({
      label: "Gentle",
      range: "2–5%",
      color: "#FFB700",
    });
    expect(SLOPE_STYLES.steep).toMatchObject({
      label: "Steep",
      range: "5–8%",
      color: "#FF8A2A",
    });
    expect(SLOPE_STYLES.very_steep).toMatchObject({
      label: "Very steep",
      range: "8–10%",
      color: "#DB493B",
    });
    expect(SLOPE_STYLES.inaccessible).toMatchObject({
      label: "Inaccessible",
      range: "10%+",
      color: "#DB493B",
    });
    expect(TRANSIT_COLOR).toBe("#288CA3");
    expect(TRANSIT_BADGE_FALLBACK_BG).toBe("#1F7488");
    expect(UNVERIFIED_WALK_COLOR).toBe("#667085");
    expect(START_RING_COLOR).toBe("#20202b");
    expect(ACTIVE_STEP_COLOR).toBe("#5654c4");
  });
});

describe("segmentLabel", () => {
  it("labels steep, very steep, and inaccessible segments and suspected stairs", () => {
    expect(segmentLabel(flat)).toBeNull();
    expect(segmentLabel(gentle)).toBeNull();
    expect(segmentLabel(steep)).toBe("6%");
    expect(segmentLabel(verySteep)).toBe("9%");
    expect(segmentLabel(inaccessible)).toBe("11% Inaccessible");
    expect(segmentLabel(stairs)).toBe("Possible stairs");
    expect(segmentLabel({ ...gentle, flags: { ...gentle.flags, stairsSuspected: true } })).toBe(
      "Possible stairs",
    );
    expect(segmentLabel({ ...steep, flags: { ...steep.flags, stairsSuspected: true } })).toBe(
      "6% · Possible stairs",
    );
    expect(
      segmentLabel({ ...verySteep, flags: { ...verySteep.flags, stairsSuspected: true } }),
    ).toBe("9% · Possible stairs");
    expect(
      segmentLabel({ ...inaccessible, flags: { ...inaccessible.flags, stairsSuspected: true } }),
    ).toBe("11% Inaccessible · Possible stairs");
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

describe("fadeToWhite", () => {
  it("blends hex colors toward white with default keep=0.35 and clamped bounds", () => {
    expect(fadeToWhite("#000000", 0)).toBe("#ffffff");
    expect(fadeToWhite("#5654C4", 1)).toBe("#5654c4");
    expect(fadeToWhite("#5654C4")).toBe("#c4c3ea");
  });
});
