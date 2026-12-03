"use client";

import { AlertTriangle, Ban } from "lucide-react";
import type { HybridRouteCandidate } from "@/lib/routing";
import { hybridStatusBannerSummary } from "@/lib/routing-client/hybridTransitView";

export function HybridStatusBanner({ candidate }: { candidate: HybridRouteCandidate }) {
  const banner = hybridStatusBannerSummary(candidate);
  if (!banner) return null;

  const isBlocked = banner.status === "blocked";

  return (
    <div
      role="status"
      className={`mx-4 mt-2 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-[18px] ${
        isBlocked
          ? "border-status-no/30 bg-status-no-bg text-status-no"
          : "border-status-caution/30 bg-status-caution-bg text-status-caution"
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
