"use client";

import { AlertTriangle, Bus, ChevronDown, ChevronUp, TrainFront, TramFront } from "lucide-react";
import type { TransitLeg, TransitStationEntrance } from "@/lib/routing";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]";

function VehicleIcon({ vehicleType }: { vehicleType: string }) {
  const kind = vehicleType.toUpperCase();
  if (kind === "BUS") return <Bus size={18} aria-hidden className="text-[#20202b]" />;
  if (kind === "TRAM" || kind === "LIGHT_RAIL") {
    return <TramFront size={18} aria-hidden className="text-[#20202b]" />;
  }
  return <TrainFront size={18} aria-hidden className="text-[#20202b]" />;
}

function entranceHint(entrances?: TransitStationEntrance[]): string | null {
  if (!entrances || entrances.length === 0) return null;
  const accessible = entrances.filter((e) => e.wheelchairBoarding === "accessible");
  if (accessible.length > 0) {
    return `Accessible entrance: ${accessible
      .slice(0, 2)
      .map((e) => e.name)
      .join(", ")}`;
  }
  return `Nearest entrance: ${entrances
    .slice(0, 2)
    .map((e) => e.name)
    .join(", ")} (accessibility unverified)`;
}

export function HybridTransitLeg({
  leg,
  legIndex,
  expanded,
  onToggleExpand,
}: {
  leg: TransitLeg;
  legIndex: number;
  expanded: boolean;
  onToggleExpand: () => void;
}) {
  const durationMin = Math.max(1, Math.round(leg.durationSec / 60));
  const intermediateStops = leg.intermediateStops ?? [];
  const hasIntermediate = intermediateStops.length > 0;
  const badgeBg = leg.line.color ?? "#288CA3";
  const badgeFg = leg.line.textColor ?? "#ffffff";
  const depEntrance = entranceHint(leg.departureStop.entrances);
  const arrEntrance = entranceHint(leg.arrivalStop.entrances);
  const stopsListId = `hybrid-transit-stops-${legIndex}`;

  return (
    <li className="border-b border-[#dadae4] px-4 py-3.5">
      <div className="flex gap-3">
        <div className="flex flex-col items-center pt-0.5">
          <VehicleIcon vehicleType={leg.line.vehicleType} />
          <span
            aria-hidden
            className="mt-2 size-2.5 shrink-0 rounded-full border-2 border-[#288CA3] bg-white"
          />
          <span aria-hidden className="w-[3px] flex-1 bg-[#288CA3]" />
          <span
            aria-hidden
            className="size-2.5 shrink-0 rounded-full border-2 border-[#288CA3] bg-white"
          />
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-sm leading-5 font-semibold text-[#20202b]">
                {leg.departureStop.name}
              </p>
              {depEntrance && <p className="text-xs leading-4 text-[#595968]">{depEntrance}</p>}
            </div>
            {leg.departureStop.timeText && (
              <span className="shrink-0 text-xs leading-5 font-semibold text-[#20202b]">
                {leg.departureStop.timeText}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className="rounded px-2 py-0.5 text-xs leading-4 font-bold"
              style={{ backgroundColor: badgeBg, color: badgeFg }}
            >
              {leg.line.shortName?.trim() || leg.line.name}
            </span>
            {leg.line.headsign && (
              <span className="text-xs leading-4 text-[#595968]">{leg.line.headsign}</span>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs leading-5 text-[#595968]">
            <span>
              {leg.stopCount} {leg.stopCount === 1 ? "stop" : "stops"} · {durationMin} min
            </span>
            {hasIntermediate && (
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={stopsListId}
                onClick={onToggleExpand}
                className={`inline-flex cursor-pointer items-center gap-1 font-semibold text-[#5654c4] ${focus}`}
              >
                {expanded ? (
                  <>
                    Hide stops <ChevronUp size={14} aria-hidden />
                  </>
                ) : (
                  <>
                    Show stops <ChevronDown size={14} aria-hidden />
                  </>
                )}
              </button>
            )}
          </div>

          {hasIntermediate && expanded && (
            <ul
              id={stopsListId}
              className="flex flex-col gap-1 border-l-2 border-[#288CA3]/40 pl-3 text-xs leading-4 text-[#595968]"
            >
              {intermediateStops.map((stop, i) => (
                <li key={i}>{stop.name}</li>
              ))}
            </ul>
          )}

          {leg.accessibility === "accessible" && (
            <p className="text-xs leading-4 font-medium text-[#067647]">Wheelchair accessible</p>
          )}
          {leg.accessibility === "unknown" && (
            <p className="text-xs leading-4 text-[#595968]">Station accessibility not verified</p>
          )}
          {leg.accessibility === "not_accessible" && (
            <p className="rounded bg-[#fef3f2] px-2.5 py-1.5 text-xs leading-4 font-medium text-[#912018]">
              Not wheelchair accessible — station lacks step-free access
            </p>
          )}
          {leg.accessibility === "elevator_outage" && (
            <div className="flex flex-col gap-1 rounded bg-[#fffaeb] px-2.5 py-1.5 text-xs leading-4 text-[#b54708]">
              <p className="flex items-center gap-1 font-semibold">
                <AlertTriangle size={13} aria-hidden /> Elevator Outage
              </p>
              {(leg.elevatorAlerts ?? []).map((alert, i) => (
                <p key={i}>{alert.headerText}</p>
              ))}
            </div>
          )}

          <div className="flex items-start justify-between gap-2 pt-1">
            <div>
              <p className="text-sm leading-5 font-semibold text-[#20202b]">
                {leg.arrivalStop.name}
              </p>
              {arrEntrance && <p className="text-xs leading-4 text-[#595968]">{arrEntrance}</p>}
            </div>
            {leg.arrivalStop.timeText && (
              <span className="shrink-0 text-xs leading-5 font-semibold text-[#20202b]">
                {leg.arrivalStop.timeText}
              </span>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}
