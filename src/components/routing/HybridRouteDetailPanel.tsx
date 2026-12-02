"use client";

import type { HybridRouteCandidate } from "@/lib/routing";
import type { RouteEndpoints } from "@/lib/routing-client/endpoints";
import {
  hybridDistanceSubtitle,
  hybridHeaderTitle,
  hybridRangeLabel,
  hybridSteepestNote,
} from "@/lib/routing-client/hybridView";
import type { ActiveHybridStep } from "./directionsState";
import { HybridCandidateTabs, HybridStatusBanner } from "./HybridCandidateTabs";
import { HybridTransitLeg } from "./HybridTransitLeg";
import { HybridWalkLeg } from "./HybridWalkLeg";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]";

const img = (src: string, size: number) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img src={src} alt="" width={size} height={size} className="shrink-0" />
);

export function HybridRouteDetailPanel({
  endpoints,
  candidates,
  candidateIndex,
  limitPct,
  expandedWalkLegs,
  expandedTransitLegs,
  activeHybridStep,
  onBack,
  onSelectCandidate,
  onToggleWalkLeg,
  onToggleTransitStops,
  onSelectStep,
}: {
  endpoints: RouteEndpoints;
  candidates: HybridRouteCandidate[];
  candidateIndex: number;
  limitPct: number;
  expandedWalkLegs: number[];
  expandedTransitLegs: number[];
  activeHybridStep: ActiveHybridStep | null;
  onBack: () => void;
  onSelectCandidate: (index: number) => void;
  onToggleWalkLeg: (legIndex: number) => void;
  onToggleTransitStops: (legIndex: number) => void;
  onSelectStep: (step: ActiveHybridStep | null) => void;
}) {
  const candidate = candidates[candidateIndex] ?? candidates[0];
  if (!candidate) return null;

  const title = hybridHeaderTitle(candidate);
  const timeRange = hybridRangeLabel(candidate.summary);
  const distanceSubtitle = hybridDistanceSubtitle(candidate.summary);
  const steepest = hybridSteepestNote(candidate, limitPct);

  return (
    <div className="flex flex-col bg-white">
      <div className="flex items-center gap-3 px-4 pt-[25px] pb-2.5">
        <button
          type="button"
          aria-label="Back to routes"
          onClick={onBack}
          className={`block cursor-pointer ${focus}`}
        >
          {img("/figma/arrow-left.svg", 24)}
        </button>
        <h2 className="min-w-0 flex-1 truncate text-base leading-6 font-semibold text-[#20202b]">
          {title}
        </h2>
      </div>

      <HybridCandidateTabs
        candidates={candidates}
        selectedIndex={candidateIndex}
        onSelect={onSelectCandidate}
      />

      <div
        id="hybrid-candidate-panel"
        role={candidates.length >= 2 ? "tabpanel" : undefined}
        aria-labelledby={
          candidates.length >= 2 ? `hybrid-candidate-tab-${candidateIndex}` : undefined
        }
      >
        <div className="flex flex-col gap-3 border-b border-[#dadae4] px-4 pt-3 pb-4">
          <div className="flex items-start justify-between">
            <div className="flex items-start gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/figma/wheelchair.png"
                alt=""
                className="pointer-events-none h-[25.435px] w-[20.472px] shrink-0 object-cover"
              />
              <div className="flex flex-col leading-6">
                <p className="text-xl font-semibold whitespace-nowrap text-[#20202b]">
                  {timeRange}
                </p>
                <p className="text-sm font-medium whitespace-nowrap text-[#595968]">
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

          <div className="rounded-lg bg-[#f0eff5] px-3 py-2 text-xs leading-[18px] font-medium text-[#20202b]">
            {steepest.text}
          </div>
        </div>

        <HybridStatusBanner candidate={candidate} />

        <div className="px-4 pt-3 pb-1">
          <p className="text-sm leading-5 font-semibold text-[#20202b]">{endpoints.origin.name}</p>
          {endpoints.origin.address && (
            <p className="text-xs leading-4 text-[#595968]">{endpoints.origin.address}</p>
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
          <p className="text-sm leading-5 font-semibold text-[#20202b]">
            {endpoints.destination.name}
          </p>
          {endpoints.destination.address && (
            <p className="text-xs leading-4 text-[#595968]">{endpoints.destination.address}</p>
          )}
        </div>
      </div>
    </div>
  );
}
