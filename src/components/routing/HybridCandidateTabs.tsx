"use client";

import { useRef } from "react";
import { AlertTriangle, Ban } from "lucide-react";
import type { HybridRouteCandidate } from "@/lib/routing";
import {
  candidateTabView,
  hybridStatusBannerSummary,
  nextCandidateTabIndex,
} from "@/lib/routing-client/hybridTransitView";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]";

export function HybridCandidateTabs({
  candidates,
  selectedIndex,
  onSelect,
}: {
  candidates: HybridRouteCandidate[];
  selectedIndex: number;
  onSelect: (index: number) => void;
}) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  if (candidates.length < 2) return null;

  return (
    <div
      role="tablist"
      aria-label="Transit route options"
      className="flex gap-2 overflow-x-auto border-b border-[#dadae4] px-4 py-2.5"
    >
      {candidates.map((candidate, index) => {
        const selected = index === selectedIndex;
        const tab = candidateTabView(candidate);

        return (
          <button
            key={index}
            id={`hybrid-candidate-tab-${index}`}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls="hybrid-candidate-panel"
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelect(index)}
            onKeyDown={(e) => {
              const next = nextCandidateTabIndex(e.key, index, candidates.length);
              if (next === null) return;
              e.preventDefault();
              onSelect(next);
              tabRefs.current[next]?.focus();
            }}
            className={`flex min-w-0 flex-1 cursor-pointer flex-col items-start gap-1 rounded-lg border px-2.5 py-2 text-left transition-colors ${
              selected
                ? "border-[#5654c4] bg-[#f1f0f9] text-[#20202b]"
                : "border-[#dadae4] bg-white text-[#595968] hover:bg-[#f9fafb]"
            } ${focus}`}
          >
            <div className="flex w-full items-center justify-between gap-1">
              <div className="flex flex-wrap items-center gap-1">
                {tab.badges.map((badge, i) => (
                  <span key={i} className="flex items-center gap-1">
                    {i > 0 && (
                      <span aria-hidden className="text-[11px] text-[#595968]">
                        →
                      </span>
                    )}
                    <span
                      className="rounded px-1.5 py-0.5 text-xs leading-none font-bold"
                      style={{
                        backgroundColor: badge.backgroundColor,
                        color: badge.textColor,
                      }}
                    >
                      {badge.label}
                    </span>
                  </span>
                ))}
              </div>
              {tab.accessibilityStatus === "blocked" && (
                <>
                  <Ban size={14} aria-hidden="true" className="shrink-0 text-[#db493b]" />
                  <span className="sr-only">Blocked route</span>
                </>
              )}
              {tab.accessibilityStatus === "partial" && (
                <>
                  <AlertTriangle size={14} aria-hidden="true" className="shrink-0 text-[#b54708]" />
                  <span className="sr-only">Partial accessibility</span>
                </>
              )}
            </div>
            <span className="text-sm leading-5 font-semibold text-[#20202b]">
              {tab.durationLabel}
            </span>
            <span className="text-xs leading-4 text-[#595968]">{tab.departureLabel}</span>
          </button>
        );
      })}
    </div>
  );
}

export function HybridStatusBanner({ candidate }: { candidate: HybridRouteCandidate }) {
  const banner = hybridStatusBannerSummary(candidate);
  if (!banner) return null;

  const isBlocked = banner.status === "blocked";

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
        <span className="font-semibold">{banner.title}:</span> {banner.detail}
      </p>
    </div>
  );
}
