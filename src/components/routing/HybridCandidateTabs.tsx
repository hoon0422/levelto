"use client";

import { AlertTriangle, Ban } from "lucide-react";
import type { HybridRouteCandidate, TransitLeg } from "@/lib/routing";
import { hybridRangeLabel } from "@/lib/routing-client/hybridView";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]";

function transitLineBadges(candidate: HybridRouteCandidate): TransitLeg[] {
  return candidate.legs.filter((leg): leg is TransitLeg => leg.type === "transit");
}

function firstDepartureTime(candidate: HybridRouteCandidate): string | null {
  const firstTransit = candidate.legs.find((leg): leg is TransitLeg => leg.type === "transit");
  return firstTransit?.departureStop.timeText ?? null;
}

export function HybridCandidateTabs({
  candidates,
  selectedIndex,
  onSelect,
}: {
  candidates: HybridRouteCandidate[];
  selectedIndex: number;
  onSelect: (index: number) => void;
}) {
  if (candidates.length < 2) return null;

  return (
    <div
      role="tablist"
      aria-label="Transit route options"
      className="flex gap-2 overflow-x-auto border-b border-[#dadae4] px-4 py-2.5"
    >
      {candidates.map((candidate, index) => {
        const selected = index === selectedIndex;
        const transitLegs = transitLineBadges(candidate);
        const depTime = firstDepartureTime(candidate);

        return (
          <button
            key={index}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelect(index)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") {
                e.preventDefault();
                onSelect((index + 1) % candidates.length);
              } else if (e.key === "ArrowLeft") {
                e.preventDefault();
                onSelect((index - 1 + candidates.length) % candidates.length);
              }
            }}
            className={`flex min-w-0 flex-1 cursor-pointer flex-col items-start gap-1 rounded-lg border px-2.5 py-2 text-left transition-colors ${
              selected
                ? "border-[#5654c4] bg-[#f1f0f9] text-[#20202b]"
                : "border-[#dadae4] bg-white text-[#595968] hover:bg-[#f9fafb]"
            } ${focus}`}
          >
            <div className="flex w-full items-center justify-between gap-1">
              <div className="flex flex-wrap items-center gap-1">
                {transitLegs.map((leg, i) => (
                  <span key={i} className="flex items-center gap-1">
                    {i > 0 && (
                      <span aria-hidden className="text-[11px] text-[#595968]">
                        →
                      </span>
                    )}
                    <span
                      className="rounded px-1.5 py-0.5 text-xs leading-none font-bold"
                      style={{
                        backgroundColor: leg.line.color ?? "#288CA3",
                        color: leg.line.textColor ?? "#ffffff",
                      }}
                    >
                      {leg.line.shortName?.trim() || leg.line.name}
                    </span>
                  </span>
                ))}
              </div>
              {candidate.accessibilityStatus === "blocked" && (
                <Ban size={14} aria-label="Blocked route" className="shrink-0 text-[#db493b]" />
              )}
              {candidate.accessibilityStatus === "partial" && (
                <AlertTriangle
                  size={14}
                  aria-label="Partial accessibility"
                  className="shrink-0 text-[#b54708]"
                />
              )}
            </div>
            <span className="text-sm leading-5 font-semibold text-[#20202b]">
              {hybridRangeLabel(candidate.summary)}
            </span>
            {depTime && <span className="text-xs leading-4 text-[#595968]">{depTime}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function HybridStatusBanner({ candidate }: { candidate: HybridRouteCandidate }) {
  if (candidate.accessibilityStatus === "accessible") return null;

  const { summary } = candidate;
  const parts: string[] = [];
  if (summary.elevatorOutageCount > 0) {
    parts.push(
      `${summary.elevatorOutageCount} elevator outage${summary.elevatorOutageCount > 1 ? "s" : ""}`,
    );
  }
  if (summary.notAccessibleTransitLegCount > 0) {
    parts.push(
      `${summary.notAccessibleTransitLegCount} inaccessible station${summary.notAccessibleTransitLegCount > 1 ? "s" : ""}`,
    );
  }
  if (summary.blockedWalkLegCount > 0) {
    parts.push(
      `${summary.blockedWalkLegCount} blocked walk leg${summary.blockedWalkLegCount > 1 ? "s" : ""}`,
    );
  }
  if (summary.unverifiedWalkLegCount > 0) {
    parts.push(
      `${summary.unverifiedWalkLegCount} unverified walk leg${summary.unverifiedWalkLegCount > 1 ? "s" : ""}`,
    );
  }

  const isBlocked = candidate.accessibilityStatus === "blocked";
  const detail = parts.length > 0 ? parts.join(" · ") : "Review leg details below.";

  return (
    <div
      role="status"
      className={`mx-4 mt-2 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-[18px] ${
        isBlocked
          ? "border-[#fecdca] bg-[#fef3f2] text-[#912018]"
          : "border-[#fedf89] bg-[#fffaeb] text-[#b54708]"
      }`}
    >
      {isBlocked ? (
        <Ban size={14} aria-hidden className="mt-0.5 shrink-0" />
      ) : (
        <AlertTriangle size={14} aria-hidden className="mt-0.5 shrink-0" />
      )}
      <p>
        <span className="font-semibold">
          {isBlocked ? "Route blocked" : "Partial accessibility"}:
        </span>{" "}
        {detail}
      </p>
    </div>
  );
}
