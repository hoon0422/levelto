import { describe, expect, it } from "vitest";
import {
  averageSteepnessPct,
  gradeText,
  rangeLabel,
  sidewalkLabel,
  stairCount,
  steepestNote,
  stepRows,
  stepSidewalkLabel,
  viaName,
} from "./routeView";
import { testRoute } from "./testRoutes";

const bay = testRoute("recommended");
const yonge = testRoute("shortest");

describe("route summary helpers", () => {
  it("names the street with the most metres", () => {
    expect(viaName(bay)).toBe("via Bay St");
    expect(viaName(yonge)).toBe("via Yonge St");
  });
  it("does not name a route after an unnamed edge or a plain path", () => {
    const onlyPath = {
      ...bay,
      segments: bay.segments.map((s) => ({ ...s, streetName: s.streetName ? "path" : "" })),
    };
    expect(viaName(onlyPath)).toBe("via local paths");
  });
  it("counts suspected stairs and averages steepness by length", () => {
    expect(stairCount(bay)).toBe(0);
    expect(stairCount(yonge)).toBe(1);
    expect(averageSteepnessPct(bay)).toBeCloseTo(2.8, 1);
  });
  it("formats the time range with an en dash", () => {
    expect(rangeLabel(700)).toBe("10–15 min");
  });
  it("describes the steepest part against the limit of the preset", () => {
    expect(steepestNote(bay, 8.33).text).toBe(
      "Steepest part 6.8% for 84 m · close to your 8.33% limit",
    );
    expect(steepestNote(yonge, 8.33).level).toBe("within");
    expect(steepestNote(bay, 6).level).toBe("over");
    expect(steepestNote(bay, 12.5).level).toBe("within");
  });
  it("formats grade direction", () => {
    expect(gradeText(1.2)).toBe("Uphill 1.2%");
    expect(gradeText(-0.8)).toBe("Downhill 0.8%");
  });
});

describe("sidewalk labels", () => {
  const withSegment = (patch: object) => ({
    ...bay,
    segments: bay.segments.map((s, i) => (i === 1 ? { ...s, ...patch } : s)),
  });
  it("says sidewalk the whole way when nothing is missing", () => {
    expect(sidewalkLabel(bay)).toBe("Sidewalk the whole way");
  });
  it("reports the metres without a sidewalk before anything else", () => {
    expect(sidewalkLabel(withSegment({ sidewalk: "none" }))).toBe("No sidewalk for 90 m");
  });
  it("mentions a possibly unpaved stretch", () => {
    const r = withSegment({ flags: { ...bay.segments[1].flags, unpavedPossible: true } });
    expect(sidewalkLabel(r)).toBe("Possibly unpaved in parts");
  });
  it("labels one step", () => {
    const [first, second] = bay.segments;
    expect(stepSidewalkLabel([first])).toBe("Sidewalk");
    expect(stepSidewalkLabel([{ ...second, sidewalk: "crosswalk" }])).toBe("Crosswalk");
    expect(stepSidewalkLabel([{ ...second, sidewalk: "none" }])).toBe("No sidewalk");
    expect(stepSidewalkLabel([])).toBe("Sidewalk");
  });
});

describe("stepRows", () => {
  it("gives each step its segments and the steepest signed grade", () => {
    const rows = stepRows(bay);
    expect(rows.map((r) => r.step.distanceM)).toEqual([100, 220, 100, 30]);
    expect(rows[1].segments).toHaveLength(3);
    expect(rows[1].gradePct).toBe(6.8);
    expect(rows[2].gradePct).toBe(-0.8);
  });
  it("turns stairs and the arrive step into notes", () => {
    expect(stepRows(bay)[3].notes).toEqual(["Destination will be on the right"]);
    expect(stepRows(yonge)[1].notes).toContain("Possible stair · you chose No stairs");
  });
  it("keeps a step without segments (depart before a crosswalk) with no grade", () => {
    const depart = { ...bay.steps[0], instruction: "Depart at origin", distanceM: 0 };
    const rows = stepRows({ ...bay, steps: [depart, ...bay.steps] });
    expect(rows[0].segments).toEqual([]);
    expect(rows[0].gradePct).toBeNull();
    expect(rows[1].segments).toHaveLength(1);
  });
});
