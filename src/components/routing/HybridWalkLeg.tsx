"use client";

import { AlertTriangle, Ban, ChevronDown, ChevronUp, Footprints } from "lucide-react";
import type { WalkLeg } from "@/lib/routing";
import {
  rangeLabel,
  stepGradeText,
  stepHasAps,
  stepRows,
  stepSidewalkLabel,
} from "@/lib/routing-client/routeView";
import { formatDistance } from "./format";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]";

export function HybridWalkLeg({
  leg,
  legIndex,
  limitPct,
  expanded,
  activeStepIndex,
  onToggleExpand,
  onSelectStep,
}: {
  leg: WalkLeg;
  legIndex: number;
  limitPct: number;
  expanded: boolean;
  activeStepIndex: number | null;
  onToggleExpand: () => void;
  onSelectStep: (stepIndex: number | null) => void;
}) {
  if (leg.source === "levelto") {
    const { summary, warnings } = leg.route;
    const rows = stepRows(leg.route);
    const stairWarnings = warnings.filter((w) => w.code === "STAIR_SUSPECTED").length;
    const maxPct = Number(summary.maxAbsGradePct.toFixed(1));
    const listId = `hybrid-walk-steps-${legIndex}`;

    return (
      <li className="border-b border-[#dadae4] px-4 py-3">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={onToggleExpand}
          className={`flex w-full cursor-pointer items-center justify-between gap-3 text-left ${focus}`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <Footprints size={18} aria-hidden className="shrink-0 text-[#595968]" />
            <div className="flex min-w-0 flex-col">
              <span className="text-sm leading-5 font-semibold text-[#20202b]">
                Walk {rangeLabel(summary.durationSec)} ({formatDistance(summary.distanceM)})
              </span>
              <span className="text-xs leading-4 text-[#595968]">
                max {maxPct}%
                {stairWarnings > 0
                  ? ` · ${stairWarnings} possible stair${stairWarnings > 1 ? "s" : ""}`
                  : ""}
              </span>
            </div>
          </div>
          {expanded ? (
            <ChevronUp size={18} aria-hidden className="shrink-0 text-[#595968]" />
          ) : (
            <ChevronDown size={18} aria-hidden className="shrink-0 text-[#595968]" />
          )}
        </button>

        {expanded && (
          <ol
            id={listId}
            aria-label={`Walk leg ${legIndex + 1} steps`}
            className="mt-3 flex flex-col gap-2 pl-6"
          >
            {rows.map((row, stepIdx) => {
              const active = activeStepIndex === stepIdx;
              const surface = stepSidewalkLabel(row.segments);
              const grade = stepGradeText(row.gradePct, limitPct);
              const aps = stepHasAps(row.segments);
              return (
                <li key={stepIdx} className="relative">
                  {active && (
                    <span
                      aria-hidden
                      className="absolute top-0 bottom-0 left-0 w-1 rounded-l bg-[#5654c4]"
                    />
                  )}
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSelectStep(active ? null : stepIdx)}
                    className={`flex w-full cursor-pointer flex-col gap-1 rounded px-3 py-2 text-left ${
                      active ? "bg-[#f1f0f9]" : "hover:bg-[#f9fafb]"
                    } ${focus}`}
                  >
                    <span className="text-sm leading-5 font-medium text-[#20202b]">
                      {row.step.instruction}
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5 text-xs leading-4 text-[#595968]">
                      <span>{Math.round(row.step.distanceM)} m</span>
                      {surface && <span>· {surface}</span>}
                      {aps && <span>· APS</span>}
                      {grade && <span className="font-semibold text-[#20202b]">· {grade}</span>}
                    </span>
                    {row.notes.map((note) => (
                      <span key={note} className="text-xs leading-4 text-[#595968]">
                        {note}
                      </span>
                    ))}
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </li>
    );
  }

  if (leg.source === "google_fallback") {
    const isIndoor = leg.reason === "INDOOR_TRANSFER";
    const summaryText = isIndoor
      ? `Indoor transfer · ~${formatDistance(leg.distanceM)} · accessibility not verified`
      : leg.reason === "OUT_OF_COVERAGE"
        ? `Unverified walk · ${formatDistance(leg.distanceM)} — outside LevelTO slope coverage`
        : `Unverified walk · ${formatDistance(leg.distanceM)} — walking network gap`;

    return (
      <li className="border-b border-[#dadae4] px-4 py-3">
        <div className="flex items-start gap-2.5 rounded-lg border border-[#dadae4] bg-[#f9fafb] p-3 text-xs leading-[18px] text-[#595968]">
          <AlertTriangle
            size={16}
            aria-hidden
            className={`mt-0.5 shrink-0 ${isIndoor ? "text-[#595968]" : "text-[#b54708]"}`}
          />
          <div className="flex flex-col gap-1">
            <p className="font-semibold text-[#20202b]">{summaryText}</p>
            {leg.instructions.length > 0 && (
              <ul className="list-disc pl-4">
                {leg.instructions.map((inst, i) => (
                  <li key={i}>{inst}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </li>
    );
  }

  return (
    <li className="border-b border-[#dadae4] px-4 py-3">
      <div className="flex items-start gap-2.5 rounded-lg border border-[#fecdca] bg-[#fef3f2] p-3 text-xs leading-[18px] text-[#912018]">
        <Ban size={16} aria-hidden className="mt-0.5 shrink-0" />
        <div className="flex flex-col gap-1">
          <p className="font-semibold">
            Walk blocked — gentlest slope is {Number(leg.diagnostic.minRequiredGradePct.toFixed(1))}
            % (exceeds your {limitPct}% limit)
          </p>
          <p>Approximate distance: {formatDistance(leg.fallbackPreview.distanceM)}</p>
        </div>
      </div>
    </li>
  );
}
