import { describe, expect, it } from "vitest";
import { demoWalkRoute } from "./demo/demoRoutes";
import { getWalkRoute } from "./getWalkRoute";
import {
  averageSteepnessPct,
  gradeText,
  isOk,
  rangeLabel,
  stairCount,
  steepestNote,
  stepRows,
  viaName,
} from "./routeView";

const bay = demoWalkRoute("recommended");
const yonge = demoWalkRoute("shortest");

describe("getWalkRoute (demo seam)", () => {
  const req = {
    origin: { lat: 43.66, lng: -79.38 },
    destination: { lat: 43.67, lng: -79.39 },
    preset: "manual" as const,
  };
  it("returns two different OK alternatives by mode", async () => {
    const a = await getWalkRoute({ ...req, mode: "recommended" });
    const b = await getWalkRoute({ ...req, mode: "shortest" });
    expect(isOk(a) && isOk(b)).toBe(true);
    if (isOk(a) && isOk(b)) {
      expect(viaName(a)).toBe("via Bay St");
      expect(viaName(b)).toBe("via Yonge St");
      expect(a.summary.distanceM).toBe(450);
      expect(b.summary.distanceM).toBe(400);
    }
  });
});

describe("route summary helpers", () => {
  it("counts suspected stairs and averages steepness by length", () => {
    expect(stairCount(bay)).toBe(0);
    expect(stairCount(yonge)).toBe(1);
    expect(averageSteepnessPct(bay)).toBeCloseTo(2.8, 1);
  });
  it("formats the time range with an en dash", () => {
    expect(rangeLabel(700)).toBe("10–15 min");
  });
  it("describes the steepest part against the limit", () => {
    expect(steepestNote(bay).text).toBe("Steepest part 6.8% for 84 m · close to your 8.33% limit");
    expect(steepestNote(yonge).level).toBe("within");
    expect(steepestNote(bay, 6).level).toBe("over");
  });
  it("formats grade direction", () => {
    expect(gradeText(1.2)).toBe("Uphill 1.2%");
    expect(gradeText(-0.8)).toBe("Downhill 0.8%");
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
  it("turns road work, stairs and the arrive step into notes", () => {
    const rows = stepRows(bay);
    expect(rows[2].notes).toEqual(["Road work · sidewalk may be narrower"]);
    expect(rows[3].notes).toEqual(["Destination will be on the right"]);
    expect(stepRows(yonge)[1].notes).toContain("Possible stair · you chose No stairs");
  });
});
