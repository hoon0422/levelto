"use client";

import type { HybridRouteCandidate } from "@/lib/routing";
import type { RouteEndpoints } from "@/lib/routing-client/endpoints";
import {
  hybridDistanceSubtitle,
  hybridHeaderTitle,
  hybridRangeLabel,
  hybridSteepestNote,
} from "@/lib/routing-client/hybridView";
import type { HybridNav } from "@/lib/routing-client/hybridNav";
import type { ActiveHybridStep } from "./directionsState";
import { NavigationSection, NOTICE_TEXT } from "./NavigationSection";
import type { Navigation } from "./useNavigation";
import { HybridStatusBanner } from "./HybridStatusBanner";
import { HybridTransitLeg } from "./HybridTransitLeg";
import { HybridWalkLeg } from "./HybridWalkLeg";
import { formatDistance } from "./format";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-focus";

const img = (src: string, size: number) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img src={src} alt="" width={size} height={size} className="shrink-0" />
);

export function HybridRouteDetailPanel({
  endpoints,
  candidate,
  limitPct,
  expandedWalkLegs,
  expandedTransitLegs,
  activeHybridStep,
  onBack,
  onToggleWalkLeg,
  onToggleTransitStops,
  onSelectStep,
  nav,
  navigation,
}: {
  endpoints: RouteEndpoints;
  candidate: HybridRouteCandidate;
  limitPct: number;
  expandedWalkLegs: number[];
  expandedTransitLegs: number[];
  activeHybridStep: ActiveHybridStep | null;
  onBack: () => void;
  onToggleWalkLeg: (legIndex: number) => void;
  onToggleTransitStops: (legIndex: number) => void;
  onSelectStep: (step: ActiveHybridStep | null) => void;
  /** The route made ready for following; null when part of it is blocked. */
  nav: HybridNav | null;
  navigation: Navigation;
}) {
  const title = hybridHeaderTitle(candidate);
  const timeRange = hybridRangeLabel(candidate.summary);
  const distanceSubtitle = hybridDistanceSubtitle(candidate.summary);
  const steepest = hybridSteepestNote(candidate, limitPct);

  const progress = navigation.status === "idle" ? null : navigation.progress;
  const step = nav && progress ? nav.steps[progress.stepIndex] : undefined;
  const stepEnd = nav && progress ? nav.line.stepEndsM[progress.stepIndex] : 0;
  const spoken =
    navigation.status === "arrived"
      ? "You have arrived"
      : navigation.notice
        ? NOTICE_TEXT[navigation.notice]
        : navigation.status === "active" && step && nav && progress
          ? `Step ${progress.stepIndex + 1} of ${nav.steps.length}: ${step.instruction}`
          : "";

  return (
    <div className="flex flex-col bg-surface">
      <div className="flex items-center gap-3 px-4 pt-[25px] pb-2.5">
        <button
          type="button"
          aria-label="Back to routes"
          onClick={onBack}
          className={`block cursor-pointer ${focus}`}
        >
          {img("/figma/arrow-left.svg", 24)}
        </button>
        <h2 className="line-clamp-2 min-w-0 flex-1 text-base leading-6 font-semibold text-text">
          {title}
        </h2>
      </div>

      <div className="flex flex-col gap-3 border-b border-line px-4 pt-3 pb-4">
        <div className="flex items-start justify-between">
          <div className="flex items-start gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/figma/wheelchair.png"
              alt=""
              className="pointer-events-none h-[25.435px] w-[20.472px] shrink-0 object-cover"
            />
            <div className="flex flex-col leading-6">
              <p className="text-xl font-semibold whitespace-nowrap text-text">{timeRange}</p>
              <p className="text-sm font-medium whitespace-nowrap text-text-secondary">
                {distanceSubtitle}
              </p>
            </div>
          </div>
          <div className="flex items-center justify-end gap-5">
            <button
              type="button"
              aria-label="Share route"
              aria-disabled="true"
              className={`block ${focus}`}
            >
              {img("/figma/r-share.svg", 20)}
            </button>
            <button
              type="button"
              aria-label="Print route"
              aria-disabled="true"
              className={`block ${focus}`}
            >
              {img("/figma/r-printer.svg", 20)}
            </button>
          </div>
        </div>

        <div className="rounded-lg bg-surface-neutral px-3 py-2 text-xs leading-[18px] font-medium text-text">
          {steepest.text}
        </div>
      </div>

      <HybridStatusBanner candidate={candidate} />

      {nav ? (
        <NavigationSection
          navigation={navigation}
          originName={endpoints.origin.name}
          spoken={spoken}
        >
          {navigation.status === "active" && step && progress && (
            <p className="rounded-lg bg-surface-selected p-3 text-sm leading-5 font-semibold text-text">
              Now: {step.instruction} · {formatDistance(Math.max(0, stepEnd - progress.alongM))} to
              go
            </p>
          )}
        </NavigationSection>
      ) : (
        <p className="border-b border-line px-4 py-3 text-sm leading-5 text-text-secondary">
          Navigation is off for this route because part of it is blocked.
        </p>
      )}

      <div className="px-4 pt-3 pb-1">
        <p className="text-sm leading-5 font-semibold text-text">{endpoints.origin.name}</p>
        {endpoints.origin.address && (
          <p className="text-xs leading-4 text-text-secondary">{endpoints.origin.address}</p>
        )}
      </div>

      <ol aria-label="Hybrid route legs" className="flex flex-col">
        {candidate.legs.map((leg, legIndex) =>
          leg.type === "transit" ? (
            <HybridTransitLeg
              key={legIndex}
              leg={leg}
              legIndex={legIndex}
              expanded={expandedTransitLegs.includes(legIndex)}
              onToggleExpand={() => onToggleTransitStops(legIndex)}
            />
          ) : (
            <HybridWalkLeg
              key={legIndex}
              leg={leg}
              legIndex={legIndex}
              limitPct={limitPct}
              expanded={expandedWalkLegs.includes(legIndex)}
              activeStepIndex={
                activeHybridStep?.legIndex === legIndex ? activeHybridStep.stepIndex : null
              }
              onToggleExpand={() => onToggleWalkLeg(legIndex)}
              onSelectStep={(stepIndex) =>
                onSelectStep(stepIndex === null ? null : { legIndex, stepIndex })
              }
            />
          ),
        )}
      </ol>

      <div className="px-4 py-3">
        <p className="text-sm leading-5 font-semibold text-text">{endpoints.destination.name}</p>
        {endpoints.destination.address && (
          <p className="text-xs leading-4 text-text-secondary">{endpoints.destination.address}</p>
        )}
      </div>
    </div>
  );
}
