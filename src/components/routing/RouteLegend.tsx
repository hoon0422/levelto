"use client";

import { useId, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import {
  SLOPE_STYLES,
  SLOPE_TIER_ORDER,
  TRANSIT_COLOR,
  UNVERIFIED_WALK_COLOR,
} from "@/components/routing/slopeStyle";

export interface RouteLegendProps {
  showYourRoute?: boolean;
  limitPct: number;
  mode?: "walk" | "hybrid";
  showUnverifiedWalk?: boolean;
  showStairs?: boolean;
  showBlocked?: boolean;
  defaultMobileOpen?: boolean;
}

function LegendLineSwatch({
  color,
  dash,
  strokeWidth = 4,
}: {
  color: string;
  dash?: string;
  strokeWidth?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      width={36}
      height={14}
      viewBox="0 0 36 14"
      fill="none"
      className="shrink-0"
    >
      <line
        x1={0}
        y1={7}
        x2={36}
        y2={7}
        stroke={color}
        strokeWidth={strokeWidth}
        strokeDasharray={dash}
      />
    </svg>
  );
}

/** 5-tier WCAG 2.1 AA slope guide and route legend. */
export function RouteLegend({
  showYourRoute = false,
  limitPct,
  mode = "walk",
  showUnverifiedWalk = false,
  showStairs,
  showBlocked = false,
  defaultMobileOpen = false,
}: RouteLegendProps) {
  const [mobileOpen, setMobileOpen] = useState(defaultMobileOpen);
  const panelId = useId();
  const showWalkStairs = showStairs !== false;
  const showHybridStairs = Boolean(showStairs);
  const showWalkExtras = mode === "walk" && (showYourRoute || showWalkStairs);

  return (
    <div className="pointer-events-none absolute top-3 left-3 z-10 flex flex-col items-start gap-2 md:top-auto md:bottom-6 md:left-6">
      <button
        type="button"
        aria-expanded={mobileOpen}
        aria-controls={panelId}
        onClick={() => setMobileOpen((open) => !open)}
        className="pointer-events-auto flex min-h-10 items-center gap-1.5 rounded-full border border-[#dadae4] bg-white px-3.5 py-2 text-[13px] leading-[18px] font-semibold text-[#20202b] shadow-[0_2px_8px_rgba(15,23,41,0.12)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5654c4] md:hidden"
      >
        <span>Slope guide</span>
        {mobileOpen ? (
          <ChevronUp className="size-4 text-[#595968]" aria-hidden="true" />
        ) : (
          <ChevronDown className="size-4 text-[#595968]" aria-hidden="true" />
        )}
      </button>

      <div
        id={panelId}
        role="group"
        aria-label="Slope guide"
        className={`pointer-events-auto w-[280px] flex-col gap-2.5 rounded-xl border border-[#dadae4] bg-white px-4 py-3.5 shadow-[0_2px_8px_rgba(15,23,41,0.12)] ${mobileOpen ? "flex" : "flex max-md:hidden"}`}
      >
        <div className="flex items-center justify-between gap-2">
          <p className="text-[13px] leading-[18px] font-semibold text-[#20202b]">Slope guide</p>
          <span className="text-xs leading-4 text-[#595968]">Limit {limitPct}%</span>
        </div>

        <ul className="flex flex-col gap-1.5">
          {SLOPE_TIER_ORDER.map((tier) => {
            const style = SLOPE_STYLES[tier];
            return (
              <li key={tier} className="flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5">
                  <LegendLineSwatch color={style.color} dash={style.svgDash} />
                  <span className="text-[13px] leading-[18px] text-[#20202b]">{style.label}</span>
                </div>
                <span className="text-xs leading-4 font-medium text-[#595968] tabular-nums">
                  {style.range}
                </span>
              </li>
            );
          })}
        </ul>

        {mode === "hybrid" ? (
          <div className="flex flex-col gap-1.5 border-t border-[#dadae4] pt-2">
            <div className="flex items-center gap-2.5">
              <LegendLineSwatch color={TRANSIT_COLOR} />
              <span className="text-[13px] leading-[18px] text-[#20202b]">Transit</span>
            </div>
            {showUnverifiedWalk && (
              <div className="flex items-center gap-2.5">
                <LegendLineSwatch color={UNVERIFIED_WALK_COLOR} dash="6 4" />
                <span className="text-[13px] leading-[18px] text-[#20202b]">Unverified walk</span>
              </div>
            )}
            {showHybridStairs && (
              <div className="flex items-center gap-2.5">
                <LegendLineSwatch color="#20202b" dash="4 4" />
                <span className="text-[13px] leading-[18px] text-[#20202b]">Possible stairs</span>
              </div>
            )}
            {showBlocked && (
              <div className="flex items-center gap-2.5">
                <LegendLineSwatch
                  color={SLOPE_STYLES.inaccessible.color}
                  dash={SLOPE_STYLES.inaccessible.svgDash}
                />
                <span className="text-[13px] leading-[18px] text-[#20202b]">Blocked walk</span>
              </div>
            )}
          </div>
        ) : (
          showWalkExtras && (
            <div className="flex flex-col gap-1.5 border-t border-[#dadae4] pt-2">
              {showYourRoute && (
                <>
                  <div className="flex items-center gap-2.5">
                    <LegendLineSwatch color={SLOPE_STYLES.flat.color} />
                    <span className="text-[13px] leading-[18px] text-[#20202b]">Your route</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <LegendLineSwatch color="#98a2b3" />
                    <span className="text-[13px] leading-[18px] text-[#20202b]">Other route</span>
                  </div>
                </>
              )}
              {showWalkStairs && (
                <div className="flex items-center gap-2.5">
                  <LegendLineSwatch color="#20202b" dash="4 4" />
                  <span className="text-[13px] leading-[18px] text-[#20202b]">
                    Possible stairs on the route
                  </span>
                </div>
              )}
            </div>
          )
        )}
      </div>
    </div>
  );
}
