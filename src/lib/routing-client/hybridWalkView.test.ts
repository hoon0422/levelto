import { describe, expect, it } from "vitest";
import type { WalkLeg } from "@/lib/routing";
import type { WalkStep } from "@/lib/routing/types";
import { testRoute } from "./testRoutes";
import {
  blockedWalkSummary,
  googleFallbackSummary,
  leveltoWalkLegSummary,
  stepManeuverIcon,
} from "./hybridWalkView";

describe("hybridWalkView", () => {
  describe("leveltoWalkLegSummary", () => {
    it("formats duration range, distance, 1-decimal max grade, and zero stairs", () => {
      const bay = testRoute("recommended"); // 450 m, 830 s, max 6.8%, 0 stairs
      expect(leveltoWalkLegSummary(bay)).toEqual({
        timeRange: "12–18 min",
        distanceLabel: "450 m",
        maxPct: 6.8,
        maxGradeLabel: "max 6.8%",
        stairCount: 0,
        stairBadgeLabel: null,
      });
    });

    it("counts suspected stairs and builds a stair warning badge label", () => {
      const yonge = testRoute("shortest"); // 400 m, 700 s, max 3.4%, 1 stair
      expect(leveltoWalkLegSummary(yonge)).toEqual({
        timeRange: "10–15 min",
        distanceLabel: "400 m",
        maxPct: 3.4,
        maxGradeLabel: "max 3.4%",
        stairCount: 1,
        stairBadgeLabel: "1 possible stair",
      });

      const multiStair = {
        ...yonge,
        segments: yonge.segments.map((s, i) =>
          i < 2 ? { ...s, flags: { ...s.flags, stairsSuspected: true } } : s,
        ),
      };
      expect(leveltoWalkLegSummary(multiStair).stairCount).toBe(2);
      expect(leveltoWalkLegSummary(multiStair).stairBadgeLabel).toBe("2 possible stairs");
    });
  });

  describe("stepManeuverIcon", () => {
    const makeStep = (maneuver: WalkStep["maneuver"], turn?: WalkStep["turn"]): WalkStep => ({
      instruction: "Step",
      maneuver,
      distanceM: 50,
      durationSec: 40,
      maxGradePct: 1,
      location: { lat: 43.66, lng: -79.39 },
      ...(turn ? { turn } : {}),
    });

    it("maps maneuvers and crosswalk turns to /figma/r-*.svg matching RouteStepsPanel", () => {
      expect(stepManeuverIcon(makeStep("depart"))).toBe("/figma/r-arrow-up.svg");
      expect(stepManeuverIcon(makeStep("straight"))).toBe("/figma/r-arrow-up.svg");
      expect(stepManeuverIcon(makeStep("arrive"))).toBe("/figma/r-arrow-up.svg");
      expect(stepManeuverIcon(makeStep("right"))).toBe("/figma/r-corner-up-right.svg");
      expect(stepManeuverIcon(makeStep("left"))).toBe("/figma/r-corner-up-left.svg");
      expect(stepManeuverIcon(makeStep("crosswalk"))).toBe("/figma/r-arrow-up.svg");
      expect(stepManeuverIcon(makeStep("crosswalk", "right"))).toBe("/figma/r-corner-up-right.svg");
      expect(stepManeuverIcon(makeStep("crosswalk", "left"))).toBe("/figma/r-corner-up-left.svg");
    });
  });

  describe("googleFallbackSummary", () => {
    const makeFallback = (
      reason: Extract<WalkLeg, { source: "google_fallback" }>["reason"],
      distanceM = 180,
    ): Extract<WalkLeg, { source: "google_fallback" }> => ({
      type: "walk",
      source: "google_fallback",
      reason,
      origin: { lat: 43.659, lng: -79.389 },
      destination: { lat: 43.66, lng: -79.39 },
      distanceM,
      durationSec: 150,
      points: [
        [43.659, -79.389],
        [43.66, -79.39],
      ],
      instructions: ["Walk through concourse"],
    });

    it("distinguishes INDOOR_TRANSFER, OUT_OF_COVERAGE, and DISCONNECTED", () => {
      const indoor = googleFallbackSummary(makeFallback("INDOOR_TRANSFER", 65));
      expect(indoor.isIndoorTransfer).toBe(true);
      expect(indoor.reason).toBe("INDOOR_TRANSFER");
      expect(indoor.distanceLabel).toBe("65 m");
      expect(indoor.headline).toBe("Indoor transfer · ~65 m · accessibility not verified");

      const out = googleFallbackSummary(makeFallback("OUT_OF_COVERAGE", 1250));
      expect(out.isIndoorTransfer).toBe(false);
      expect(out.reason).toBe("OUT_OF_COVERAGE");
      expect(out.distanceLabel).toBe("1.3 km");
      expect(out.headline).toBe("Unverified walk · 1.3 km — outside LevelTO slope coverage");

      const gap = googleFallbackSummary(makeFallback("DISCONNECTED", 220));
      expect(gap.isIndoorTransfer).toBe(false);
      expect(gap.reason).toBe("DISCONNECTED");
      expect(gap.distanceLabel).toBe("220 m");
      expect(gap.headline).toBe("Unverified walk · 220 m — walking network gap");
    });
  });

  describe("blockedWalkSummary", () => {
    it("formats minimum required grade vs user limit and fallback preview distance/minutes", () => {
      const blockedLeg: Extract<WalkLeg, { source: "blocked" }> = {
        type: "walk",
        source: "blocked",
        reason: "SLOPE_LIMIT_EXCEEDED",
        origin: { lat: 43.667, lng: -79.3935 },
        destination: { lat: 43.6677, lng: -79.3948 },
        diagnostic: {
          minRequiredGradePct: 11.24,
          blockingWarnings: ["Slope 11.2% on St George St exceeds 8.33% limit"],
        },
        fallbackPreview: {
          distanceM: 180,
          durationSec: 150,
          points: [
            [43.667, -79.3935],
            [43.6677, -79.3948],
          ],
        },
      };

      expect(blockedWalkSummary(blockedLeg, 8.33)).toEqual({
        minRequiredGradePct: 11.2,
        limitPct: 8.33,
        headline: "Walk blocked — gentlest slope is 11.2% (exceeds your 8.33% limit)",
        fallbackDistanceLabel: "180 m",
        fallbackMinutes: 3,
        fallbackPreviewLabel: "Approximate distance: 180 m (~3 min unverified preview)",
        blockingWarnings: ["Slope 11.2% on St George St exceeds 8.33% limit"],
      });
    });
  });
});
