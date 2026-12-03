import {
  ACTIVE_STEP_COLOR,
  SLOPE_STYLES,
  START_RING_COLOR,
  fadeToWhite,
  segmentLabel,
  segmentMidpoint,
} from "@/components/routing/slopeStyle";
import type { OkRoute } from "@/lib/routing-client/routeView";
import { slicePolyline } from "@/lib/routing/geo";
import type { SlopeTier } from "@/lib/routing/types";

export type WalkMapMode = "choice" | "detail" | "step";

export interface WalkActiveStepInput {
  index: number;
  segmentIds: string[];
  label: string;
}

export interface WalkPassedInput {
  alongM: number;
  segmentEndsM: number[];
}

export interface WalkSegmentOverlay {
  edgeId: string;
  path: { lat: number; lng: number }[];
  slopeTier: SlopeTier;
  color: string;
  weight: number;
  casingWeight: number;
  dash: { scale: number; repeatPx: number } | null;
  zIndex: number;
  active: boolean;
  walked: boolean;
  stairsSuspected: boolean;
  walkedPart: {
    path: { lat: number; lng: number }[];
    color: string;
    weight: number;
    dash: { scale: number; repeatPx: number } | null;
  } | null;
}

export interface WalkSegmentCallout {
  edgeId: string;
  position: { lat: number; lng: number };
  text: string;
  slopeTier: SlopeTier;
  stairsSuspected: boolean;
}

export interface ActiveStepCallout {
  position: { lat: number; lng: number };
  label: string;
  backgroundColor: string;
  textColor: string;
}

export interface WalkMapModel {
  segments: WalkSegmentOverlay[];
  segmentCallouts: WalkSegmentCallout[];
  activeStepCallout: ActiveStepCallout | null;
  startRingColor: string;
}

export function buildWalkMapModel({
  route,
  mode,
  activeStep = null,
  passed,
}: {
  route: OkRoute;
  mode: WalkMapMode;
  activeStep?: WalkActiveStepInput | null;
  passed?: WalkPassedInput;
}): WalkMapModel {
  const stepMode = mode === "step" && Boolean(activeStep);

  const segments: WalkSegmentOverlay[] = route.segments.map((seg, i) => {
    const style = SLOPE_STYLES[seg.slopeTier];
    const active = !stepMode || Boolean(activeStep?.segmentIds.includes(seg.edgeId));
    const startM = i === 0 ? 0 : (passed?.segmentEndsM[i - 1] ?? 0);
    const endM = passed?.segmentEndsM[i] ?? 0;
    const walked = passed ? passed.alongM >= endM - 0.5 : false;
    const fadedColor = fadeToWhite(style.color);

    const walkedPart =
      passed && !walked && passed.alongM > startM && endM > startM
        ? {
            path: slicePolyline(seg.points, 0, (passed.alongM - startM) / (endM - startM)).map(
              ([lat, lng]) => ({ lat, lng }),
            ),
            color: fadedColor,
            weight: style.weight,
            dash: style.dash,
          }
        : null;

    return {
      edgeId: seg.edgeId,
      path: seg.points.map(([lat, lng]) => ({ lat, lng })),
      slopeTier: seg.slopeTier,
      color: active && !walked ? style.color : fadedColor,
      weight: style.weight,
      casingWeight: active && stepMode ? style.weight + 6 : style.weight + 4,
      dash: style.dash,
      zIndex: active && stepMode ? 3 : 2,
      active,
      walked,
      stairsSuspected: seg.flags.stairsSuspected,
      walkedPart,
    };
  });

  const stepSeg =
    stepMode && activeStep
      ? route.segments.find((s) => activeStep.segmentIds.includes(s.edgeId))
      : undefined;

  const activeStepCallout: ActiveStepCallout | null =
    stepMode && activeStep && stepSeg
      ? {
          position: segmentMidpoint(stepSeg.points),
          label: activeStep.label,
          backgroundColor: ACTIVE_STEP_COLOR,
          textColor: "#ffffff",
        }
      : null;

  const segmentCallouts: WalkSegmentCallout[] = stepMode
    ? []
    : route.segments.flatMap((seg) => {
        const text = segmentLabel(seg);
        if (!text) return [];
        return [
          {
            edgeId: seg.edgeId,
            position: segmentMidpoint(seg.points),
            text,
            slopeTier: seg.slopeTier,
            stairsSuspected: seg.flags.stairsSuspected,
          },
        ];
      });

  return {
    segments,
    segmentCallouts,
    activeStepCallout,
    startRingColor: START_RING_COLOR,
  };
}
