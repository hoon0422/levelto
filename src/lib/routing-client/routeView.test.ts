import { describe, expect, it } from "vitest";
import {
  averageSteepnessPct,
  formatStepMapLabel,
  gradeText,
  legSummaries,
  rangeLabel,
  sidewalkLabel,
  stairCount,
  steepestNote,
  steepestNoteFromSegments,
  stepGradeText,
  stepHasAps,
  stepRows,
  stepSidewalkLabel,
  viaName,
} from "./routeView";
import type { WalkStep } from "@/lib/routing/types";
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
    expect(steepestNoteFromSegments([], 8.33)).toBeNull();
    expect(steepestNoteFromSegments(bay.segments, 8.33)).toEqual(steepestNote(bay, 8.33));
  });
  it("formats active step map callout labels with optional max grade", () => {
    expect(formatStepMapLabel(1, { distanceM: 220.4, maxGradePct: 6.84 })).toBe(
      "Step 2 · 220 m · up to 6.8%",
    );
    expect(formatStepMapLabel(0, { distanceM: 45, maxGradePct: 0 })).toBe("Step 1 · 45 m");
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
    expect(stepSidewalkLabel([first])).toBeNull();
    expect(stepSidewalkLabel([{ ...second, sidewalk: "crosswalk" }])).toBe("Crosswalk");
    expect(stepSidewalkLabel([{ ...second, sidewalk: "none" }])).toBe("No sidewalk");
    expect(stepSidewalkLabel([])).toBeNull();
    expect(
      stepHasAps([
        { ...second, sidewalk: "crosswalk", flags: { ...second.flags, apsSignal: true } },
      ]),
    ).toBe(true);
    expect(stepHasAps([{ ...second, flags: { ...second.flags, apsSignal: true } }])).toBe(false);
  });
});

describe("stepGradeText", () => {
  it("shows an uphill from half the limit and a downhill steeper than -5%", () => {
    expect(stepGradeText(0.4, 10)).toBeNull();
    expect(stepGradeText(4.9, 10)).toBeNull();
    expect(stepGradeText(5, 10)).toBe("Uphill 5%");
    expect(stepGradeText(4.5, 6)).toBe("Uphill 4.5%");
    expect(stepGradeText(-4.9, 10)).toBeNull();
    expect(stepGradeText(-5.5, 10)).toBe("Downhill 5.5%");
    expect(stepGradeText(null, 10)).toBeNull();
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

const walkStep = (
  maneuver: WalkStep["maneuver"],
  instruction: string,
  distanceM = 0,
): WalkStep => ({
  instruction,
  maneuver,
  distanceM,
  durationSec: 0,
  maxGradePct: 0,
  location: { lat: 43.67, lng: -79.39 },
});

/** A joined route of `seconds.length` legs of 100 m each, with one walking step per leg. */
function legRoute(seconds: number[]) {
  const steps = seconds.flatMap((_, i) => [
    walkStep(i === 0 ? "depart" : "straight", `Walk ${i + 1}`, 100),
    walkStep(
      "arrive",
      i === seconds.length - 1 ? "Arrive at destination" : `Arrive at Stop ${i + 1}`,
    ),
  ]);
  return {
    ...bay,
    segments: seconds.map((_, i) => ({ ...bay.segments[0], edgeId: `e${i}`, lengthM: 100 })),
    steps,
    legs: seconds.map((durationSec) => ({ distanceM: 100.4, durationSec })),
  };
}

describe("legSummaries", () => {
  it("is empty for a route without legs", () => {
    expect(legSummaries(bay, ["A", "B"])).toEqual([]);
  });

  it("names two legs after start, stop and destination, with each leg's own range and distance", () => {
    const [a, b] = legSummaries(legRoute([600, 1200]), ["Bay", "Balzac's", "Union"]);
    expect([a.from, a.to, a.time, a.distanceM]).toEqual(["Bay", "Balzac's", "9–13 min", 100.4]);
    expect([b.from, b.to, b.time]).toEqual(["Balzac's", "Union", "17–26 min"]);
    expect(a.text).toBe("Bay to Balzac's, 9–13 min, 100 m");
  });

  it("rounds each leg on its own seconds, so ranges of short legs do not add up to the total", () => {
    const seconds = [30, 30, 30, 30];
    const legs = legSummaries(legRoute(seconds), ["A", "B", "C", "D", "E"]);
    expect(legs.map((l) => l.time)).toEqual(Array(4).fill("1 min"));
    // 120 s in total is 2 to 3 min; adding the four rounded legs would claim 4 min.
    expect(rangeLabel(seconds.reduce((t, x) => t + x, 0))).toBe("2–3 min");
  });

  it("keeps four legs in order", () => {
    const legs = legSummaries(legRoute([300, 600, 900, 1200]), ["A", "B", "C", "D", "E"]);
    expect(legs.map((l) => `${l.from}>${l.to}`)).toEqual(["A>B", "B>C", "C>D", "D>E"]);
  });
});

describe("stepRows legs", () => {
  it("numbers the leg of each row; an arrival at a stop closes its leg, the last arrival does not start one", () => {
    const rows = stepRows(legRoute([600, 600, 600]));
    expect(rows.map((r) => r.leg)).toEqual([0, 1, 2]);
    expect(rows[0].notes).toEqual(["Arrive at Stop 1"]);
  });
  it("is 0 for every row of a single-destination route", () => {
    expect(stepRows(bay).every((r) => r.leg === 0)).toBe(true);
  });
});
