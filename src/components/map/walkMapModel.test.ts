import { describe, expect, it } from "vitest";
import { FIXTURE_ROUTES } from "@/lib/routing/fixtures";
import type { OkRoute } from "@/lib/routing-client/routeView";
import { buildWalkMapModel } from "./walkMapModel";

const baseOk = FIXTURE_ROUTES.ok;
if (baseOk.status !== "OK") throw new Error("Expected OK fixture route");

function makeFiveTierRoute(): OkRoute {
  const [flat, steep, verySteep, , stairs] = baseOk.segments;
  const gentle = {
    ...flat,
    edgeId: "seg-gentle",
    gradePct: 3.4,
    slopeTier: "gentle" as const,
  };
  const inaccessible = {
    ...verySteep,
    edgeId: "seg-inacc",
    gradePct: 11.4,
    slopeTier: "inaccessible" as const,
  };
  return {
    ...baseOk,
    segments: [flat, gentle, steep, verySteep, inaccessible, stairs],
  };
}

describe("buildWalkMapModel", () => {
  it("builds white casing and 5-tier SLOPE_STYLES color + dash configs for all segments plus startRingColor", () => {
    const model = buildWalkMapModel({
      route: makeFiveTierRoute(),
      mode: "detail",
    });

    expect(model.startRingColor).toBe("#20202b");
    expect(model.segments).toHaveLength(6);

    const [flatSeg, gentleSeg, steepSeg, verySteepSeg, inaccSeg] = model.segments;
    expect(flatSeg).toMatchObject({
      edgeId: "fx-1",
      slopeTier: "flat",
      color: "#5654C4",
      weight: 5,
      casingWeight: 9,
      dash: null,
      active: true,
      walked: false,
    });
    expect(gentleSeg).toMatchObject({
      slopeTier: "gentle",
      color: "#FFB700",
      dash: { scale: 10, repeatPx: 26 },
    });
    expect(steepSeg).toMatchObject({
      slopeTier: "steep",
      color: "#FF8A2A",
      dash: { scale: 6, repeatPx: 18 },
    });
    expect(verySteepSeg).toMatchObject({
      slopeTier: "very_steep",
      color: "#DB493B",
      weight: 6,
      casingWeight: 10,
      dash: { scale: 3, repeatPx: 11 },
    });
    expect(inaccSeg).toMatchObject({
      slopeTier: "inaccessible",
      color: "#DB493B",
      dash: { scale: 1.5, repeatPx: 7 },
    });
  });

  it("fades inactive segments in step mode, produces #5654c4 activeStepCallout, and fades walked segments", () => {
    const stepModel = buildWalkMapModel({
      route: baseOk,
      mode: "step",
      activeStep: {
        index: 1,
        segmentIds: ["fx-3"],
        label: "Step 2 · 160 m · up to 10.2%",
      },
    });

    const activeSeg = stepModel.segments.find((s) => s.edgeId === "fx-3");
    const inactiveSeg = stepModel.segments.find((s) => s.edgeId === "fx-1");
    expect(activeSeg).toMatchObject({
      active: true,
      color: "#DB493B",
      zIndex: 3,
    });
    expect(inactiveSeg).toMatchObject({
      active: false,
      color: "#c4c3ea",
      zIndex: 2,
    });
    expect(stepModel.activeStepCallout).toEqual({
      position: { lat: 43.66815, lng: -79.38485 },
      label: "Step 2 · 160 m · up to 10.2%",
      backgroundColor: "#5654c4",
      textColor: "#ffffff",
    });

    const walkedModel = buildWalkMapModel({
      route: baseOk,
      mode: "detail",
      passed: {
        alongM: 455,
        segmentEndsM: [300, 610, 770, 795, 905],
      },
    });
    expect(walkedModel.segments[0]).toMatchObject({
      edgeId: "fx-1",
      walked: true,
      color: "#c4c3ea",
      walkedPart: null,
    });
    expect(walkedModel.segments[1]).toMatchObject({
      edgeId: "fx-2",
      walked: false,
      color: "#FF8A2A",
    });
    expect(walkedModel.segments[1].walkedPart).toMatchObject({
      color: "#ffd6b4",
      weight: 5,
      dash: { scale: 6, repeatPx: 18 },
    });
    expect(walkedModel.segments[1].walkedPart!.path).toHaveLength(2);
  });

  it("emits segmentLabel callouts for Steep+ and Possible stairs segments outside step mode", () => {
    const detailModel = buildWalkMapModel({
      route: makeFiveTierRoute(),
      mode: "detail",
    });
    expect(detailModel.segmentCallouts.map((c) => [c.edgeId, c.text])).toEqual([
      ["fx-2", "6%"],
      ["fx-3", "9%"],
      ["seg-inacc", "11% Inaccessible"],
      ["fx-5", "Possible stairs"],
    ]);

    const combinedRoute = makeFiveTierRoute();
    const combinedModel = buildWalkMapModel({
      route: {
        ...combinedRoute,
        segments: combinedRoute.segments.map((s) =>
          s.edgeId === "fx-3" || s.edgeId === "seg-inacc"
            ? { ...s, flags: { ...s.flags, stairsSuspected: true } }
            : s,
        ),
      },
      mode: "detail",
    });
    expect(combinedModel.segmentCallouts.map((c) => [c.edgeId, c.text])).toEqual([
      ["fx-2", "6%"],
      ["fx-3", "9% · Possible stairs"],
      ["seg-inacc", "11% Inaccessible · Possible stairs"],
      ["fx-5", "Possible stairs"],
    ]);

    const stepModel = buildWalkMapModel({
      route: makeFiveTierRoute(),
      mode: "step",
      activeStep: {
        index: 0,
        segmentIds: ["fx-1"],
        label: "Step 1 · 300 m",
      },
    });
    expect(stepModel.segmentCallouts).toEqual([]);
  });
});
