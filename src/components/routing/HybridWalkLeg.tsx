"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  Ban,
  ChevronDown,
  ChevronUp,
  Footprints,
} from "lucide-react";
import type { WalkLeg } from "@/lib/routing";
import {
  blockedWalkSummary,
  googleFallbackSummary,
  leveltoWalkLegSummary,
  stepManeuverIcon,
} from "@/lib/routing-client/hybridWalkView";
import {
  stepGradeText,
  stepHasAps,
  stepRows,
  stepSidewalkLabel,
} from "@/lib/routing-client/routeView";
import { ACTIVE_STEP_COLOR } from "./slopeStyle";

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
  defaultInstructionsOpen = false,
}: {
  leg: WalkLeg;
  legIndex: number;
  limitPct: number;
  expanded: boolean;
  activeStepIndex: number | null;
  onToggleExpand: () => void;
  onSelectStep: (stepIndex: number | null) => void;
  defaultInstructionsOpen?: boolean;
}) {
  const [instructionsOpen, setInstructionsOpen] = useState(defaultInstructionsOpen);

  if (leg.source === "levelto") {
    const legSummary = leveltoWalkLegSummary(leg.route);
    const rows = stepRows(leg.route);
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
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm leading-5 font-semibold text-[#20202b]">
                Walk {legSummary.timeRange} ({legSummary.distanceLabel})
              </span>
              <span className="flex flex-wrap items-center gap-1.5 text-xs leading-4 text-[#595968]">
                <span>{legSummary.maxGradeLabel}</span>
                {legSummary.stairBadgeLabel && (
                  <span className="inline-flex items-center gap-1 rounded border border-[#fedf89] bg-[#fffaeb] px-1.5 py-0.5 text-[11px] leading-none font-semibold text-[#b54708]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src="/figma/r-stairs-glyph.svg"
                      alt=""
                      width={12}
                      height={10}
                      className="shrink-0"
                    />
                    {legSummary.stairBadgeLabel}
                  </span>
                )}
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
                      className="absolute top-0 bottom-0 left-0 w-1 rounded-l"
                      style={{ backgroundColor: ACTIVE_STEP_COLOR }}
                    />
                  )}
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSelectStep(active ? null : stepIdx)}
                    className={`flex w-full cursor-pointer items-start gap-2.5 rounded px-3 py-2 text-left ${
                      active ? "bg-[#f1f0f9]" : "hover:bg-[#f9fafb]"
                    } ${focus}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={stepManeuverIcon(row.step)}
                      alt=""
                      width={18}
                      height={18}
                      className="mt-0.5 shrink-0"
                    />
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="text-sm leading-5 font-medium text-[#20202b]">
                        {row.step.instruction}
                      </span>
                      <span className="flex flex-wrap items-center gap-1.5 text-xs leading-4 text-[#595968]">
                        <span>{Math.round(row.step.distanceM)} m</span>
                        {surface && <span>· {surface}</span>}
                        {aps && (
                          <>
                            <span aria-hidden>·</span>
                            <abbr
                              title="Accessible pedestrian signal"
                              aria-label="Accessible pedestrian signal"
                              className="font-bold no-underline"
                            >
                              APS
                            </abbr>
                          </>
                        )}
                        {grade && (
                          <>
                            <span aria-hidden>·</span>
                            <span className="inline-flex items-center gap-1 font-semibold text-[#20202b]">
                              <span
                                aria-hidden
                                className={
                                  row.gradePct !== null && row.gradePct < 0 ? "-scale-y-100" : ""
                                }
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src="/figma/r-icon-up.svg"
                                  alt=""
                                  width={9.5}
                                  height={9.5}
                                  className="shrink-0"
                                />
                              </span>
                              <span>{grade}</span>
                            </span>
                          </>
                        )}
                      </span>
                      {row.notes.map((note) => (
                        <span
                          key={note}
                          className="flex items-center gap-1.5 text-xs leading-4 text-[#595968]"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src="/figma/r-alert-circle.svg"
                            alt=""
                            width={14}
                            height={14}
                            className="shrink-0"
                          />
                          <span>{note}</span>
                        </span>
                      ))}
                    </div>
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
    const summary = googleFallbackSummary(leg);
    const instructionsId = `hybrid-walk-instructions-${legIndex}`;

    return (
      <li className="border-b border-[#dadae4] px-4 py-3">
        <div
          className={`flex items-start gap-2.5 rounded-lg border p-3 text-xs leading-[18px] ${
            summary.isIndoorTransfer
              ? "border-[#dadae4] bg-[#f8f9fb] text-[#595968]"
              : "border-[#fedf89] bg-[#fffaeb] text-[#595968]"
          }`}
        >
          {summary.isIndoorTransfer ? (
            <ArrowRightLeft size={16} aria-hidden className="mt-0.5 shrink-0 text-[#595968]" />
          ) : (
            <AlertTriangle size={16} aria-hidden className="mt-0.5 shrink-0 text-[#b54708]" />
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="font-semibold text-[#20202b]">{summary.headline}</p>
            <p className="text-[#595968]">{summary.detail}</p>
            {leg.instructions.length > 0 && (
              <>
                <button
                  type="button"
                  aria-expanded={instructionsOpen}
                  aria-controls={instructionsId}
                  onClick={() => setInstructionsOpen((open) => !open)}
                  className={`mt-1 inline-flex min-h-6 w-fit cursor-pointer items-center gap-1 px-1.5 py-0.5 font-semibold text-[#5654c4] ${focus}`}
                >
                  {instructionsOpen ? (
                    <>
                      Hide instructions <ChevronUp size={14} aria-hidden />
                    </>
                  ) : (
                    <>
                      Show instructions ({leg.instructions.length}){" "}
                      <ChevronDown size={14} aria-hidden />
                    </>
                  )}
                </button>
                {instructionsOpen && (
                  <ol id={instructionsId} className="mt-1 list-disc space-y-1 pl-4 text-[#20202b]">
                    {leg.instructions.map((inst, i) => (
                      <li key={i}>{inst}</li>
                    ))}
                  </ol>
                )}
              </>
            )}
          </div>
        </div>
      </li>
    );
  }

  const blocked = blockedWalkSummary(leg, limitPct);

  return (
    <li className="border-b border-[#dadae4] px-4 py-3">
      <div className="flex items-start gap-2.5 rounded-lg border border-[#fecdca] bg-[#fef3f2] p-3 text-xs leading-[18px] text-[#912018]">
        <Ban size={16} aria-hidden className="mt-0.5 shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <p className="font-semibold">{blocked.headline}</p>
          <dl className="grid grid-cols-2 gap-2 rounded bg-white/70 px-2.5 py-1.5 text-[#20202b]">
            <div>
              <dt className="text-[11px] leading-4 text-[#595968]">Minimum Required Grade</dt>
              <dd className="font-semibold text-[#912018]">{blocked.minRequiredGradePct}%</dd>
            </div>
            <div>
              <dt className="text-[11px] leading-4 text-[#595968]">Grade Limit</dt>
              <dd className="font-semibold text-[#20202b]">{blocked.limitPct}%</dd>
            </div>
          </dl>
          <p>{blocked.fallbackPreviewLabel}</p>
          {blocked.blockingWarnings.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-4">
              {blocked.blockingWarnings.map((warning, i) => (
                <li key={i}>{warning}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </li>
  );
}
