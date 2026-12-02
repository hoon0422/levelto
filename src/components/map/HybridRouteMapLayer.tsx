"use client";

import { Fragment, useEffect, useRef } from "react";
import {
  AdvancedMarker,
  AdvancedMarkerAnchorPoint,
  Polyline,
  useMap,
} from "@vis.gl/react-google-maps";
import { Ban, Bus, TrainFront, TramFront } from "lucide-react";
import type { HybridRouteCandidate } from "@/lib/routing";
import type { RouteEndpoints } from "@/lib/routing-client/endpoints";
import type { TransitVehicleKind } from "@/lib/routing-client/hybridTransitView";
import { hybridHeaderTitle, hybridRangeLabel } from "@/lib/routing-client/hybridView";
import { buildHybridMapModel, type HybridActiveStepInput } from "@/components/map/hybridMapModel";
import {
  Callout,
  DestinationMarker,
  Hazard,
  SlopeSegmentPolyline,
  StartMarker,
} from "@/components/map/mapPrimitives";

function TransitVehicleIcon({ kind, color }: { kind: TransitVehicleKind; color: string }) {
  if (kind === "bus") return <Bus size={16} aria-hidden style={{ color }} />;
  if (kind === "tram") return <TramFront size={16} aria-hidden style={{ color }} />;
  return <TrainFront size={16} aria-hidden style={{ color }} />;
}

/**
 * Map overlay for a single selected HybridRouteCandidate.
 * Renders 5-tier sloped walk legs, teal transit legs, unverified fallback walks, blocked legs,
 * intermediate stop dots when expanded, active step focus, and refits bounds per candidate tab.
 */
export function HybridRouteMapLayer({
  candidate,
  tripKey,
  candidateIndex,
  expandedTransitLegs,
  activeStep,
  endpoints,
}: {
  candidate: HybridRouteCandidate;
  tripKey: string;
  candidateIndex: number;
  expandedTransitLegs: number[];
  activeStep: HybridActiveStepInput | null;
  endpoints: RouteEndpoints;
}) {
  const map = useMap();
  const lastFitKey = useRef<string | null>(null);
  const fitKey = `${tripKey}:${candidateIndex}`;

  const model = buildHybridMapModel({
    candidate,
    expandedTransitLegs,
    activeStep,
    endpoints,
    fitKey,
  });

  useEffect(() => {
    if (!map || !model.bounds) return;
    if (lastFitKey.current === fitKey) return;
    lastFitKey.current = fitKey;
    map.fitBounds(model.bounds, { top: 90, right: 90, bottom: 60, left: 90 });
  }, [map, fitKey, model.bounds]);

  return (
    <>
      {model.walkSegments.map((seg) => (
        <Fragment key={`walk-${seg.legIndex}-${seg.edgeId}`}>
          <Polyline
            path={seg.path}
            strokeColor="#ffffff"
            strokeWeight={seg.casingWeight}
            zIndex={1}
          />
          <SlopeSegmentPolyline
            segmentPath={seg.path}
            color={seg.color}
            weight={seg.weight}
            dash={seg.dash}
            zIndex={seg.zIndex}
          />
        </Fragment>
      ))}

      {model.fallbackWalks.map((fb) => (
        <Fragment key={`fallback-${fb.legIndex}`}>
          <Polyline
            path={fb.path}
            strokeColor="#ffffff"
            strokeWeight={fb.casingWeight}
            zIndex={1}
          />
          <SlopeSegmentPolyline
            segmentPath={fb.path}
            color={fb.color}
            weight={fb.weight}
            dash={fb.dash}
            zIndex={fb.zIndex}
          />
          {fb.callout && (
            <Callout position={fb.callout.position} place="right">
              {fb.callout.text}
            </Callout>
          )}
        </Fragment>
      ))}

      {model.blockedWalks.map((bl) => (
        <Fragment key={`blocked-${bl.legIndex}`}>
          <Polyline
            path={bl.path}
            strokeColor="#ffffff"
            strokeWeight={bl.casingWeight}
            zIndex={1}
          />
          <SlopeSegmentPolyline
            segmentPath={bl.path}
            color={bl.color}
            weight={bl.weight}
            dash={bl.dash}
            zIndex={bl.zIndex}
          />
          {bl.markerPosition && (
            <AdvancedMarker
              position={bl.markerPosition}
              anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
              zIndex={4}
            >
              <div className="pointer-events-none flex size-[30px] items-center justify-center rounded-lg border-2 border-[#DB493B] bg-white text-[#DB493B]">
                <Ban size={16} aria-hidden />
              </div>
            </AdvancedMarker>
          )}
          {bl.callout && (
            <Callout position={bl.callout.position} place="right">
              {bl.callout.text}
            </Callout>
          )}
        </Fragment>
      ))}

      {model.transitLegs.map((tr) => (
        <Fragment key={`transit-${tr.legIndex}`}>
          <Polyline
            path={tr.path}
            strokeColor="#ffffff"
            strokeWeight={tr.casingWeight}
            zIndex={1}
          />
          <SlopeSegmentPolyline
            segmentPath={tr.path}
            color={tr.color}
            weight={tr.weight}
            dash={null}
            zIndex={tr.zIndex}
          />
          {tr.departurePosition && (
            <AdvancedMarker
              position={tr.departurePosition}
              anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
              zIndex={4}
            >
              <div
                className="pointer-events-none size-3.5 rounded-full border-2 border-white shadow-[0_1px_2px_rgba(16,24,40,0.3)]"
                style={{ backgroundColor: tr.color }}
              />
            </AdvancedMarker>
          )}
          {tr.arrivalPosition && (
            <AdvancedMarker
              position={tr.arrivalPosition}
              anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
              zIndex={4}
            >
              <div
                className="pointer-events-none size-3.5 rounded-full border-2 border-white shadow-[0_1px_2px_rgba(16,24,40,0.3)]"
                style={{ backgroundColor: tr.color }}
              />
            </AdvancedMarker>
          )}
          {tr.vehicleBoxPosition && (
            <AdvancedMarker
              position={tr.vehicleBoxPosition}
              anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
              zIndex={5}
            >
              <div
                className="pointer-events-none flex items-center gap-1.5 rounded-lg border-2 bg-white px-2 py-1 shadow-[0_1px_3px_rgba(16,24,40,0.2)]"
                style={{ borderColor: tr.borderColor }}
              >
                <TransitVehicleIcon kind={tr.vehicleKind} color={tr.borderColor} />
                <span
                  className="rounded px-1.5 py-0.5 text-xs leading-none font-bold"
                  style={{
                    backgroundColor: tr.lineColor,
                    color: tr.lineTextColor,
                  }}
                >
                  {tr.badgeLabel}
                </span>
              </div>
            </AdvancedMarker>
          )}
        </Fragment>
      ))}

      {model.intermediateStopMarkers.map((stop, i) => (
        <AdvancedMarker
          key={`intermediate-${stop.legIndex}-${i}`}
          position={stop.position}
          anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
          title={stop.name}
          zIndex={4}
        >
          <div
            className="pointer-events-none size-2.5 rounded-full border-2 border-white shadow-[0_1px_2px_rgba(16,24,40,0.25)]"
            style={{ backgroundColor: stop.color }}
          />
        </AdvancedMarker>
      ))}

      {model.stairHazards.map((h) => (
        <Hazard key={`hazard-${h.legIndex}-${h.edgeId}`} position={h.position} />
      ))}

      {model.segmentCallouts.map((c) => (
        <Callout key={`callout-${c.legIndex}-${c.edgeId}`} position={c.position} place="right">
          {c.text}
        </Callout>
      ))}

      {model.activeStepCallout && (
        <Callout
          position={model.activeStepCallout.position}
          place="right"
          backgroundColor={model.activeStepCallout.backgroundColor}
          textColor={model.activeStepCallout.textColor}
        >
          {model.activeStepCallout.label}
        </Callout>
      )}

      <StartMarker
        position={model.endpoints.origin.location}
        name={model.endpoints.origin.name}
        ringColor={model.startRingColor}
      />
      <DestinationMarker
        position={model.endpoints.destination.location}
        name={model.endpoints.destination.name}
      />

      <p className="sr-only" role="status">
        Hybrid route shown on the map: {hybridHeaderTitle(candidate)},{" "}
        {hybridRangeLabel(candidate.summary)} estimate.
      </p>
    </>
  );
}
