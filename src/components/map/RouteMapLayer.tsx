"use client";

import { Fragment, useEffect, useRef, type ReactNode } from "react";
import {
  AdvancedMarker,
  AdvancedMarkerAnchorPoint,
  Polyline,
  useMap,
} from "@vis.gl/react-google-maps";
import {
  rangeLabel,
  slopeColor,
  steepestNote,
  viaName,
  type OkRoute,
} from "@/lib/routing-client/routeView";
import type { RouteEndpoints } from "@/lib/routing-client/endpoints";
import { slicePolyline } from "@/lib/routing/geo";
import type { WalkRouteSegment } from "@/lib/routing/types";
import type { RouteId } from "@/components/routing/useWalkRoutes";
import { segmentMidpoint } from "@/components/routing/slopeStyle";

export type RouteMapRoute = { id: RouteId; result: OkRoute };
export type RouteMapMode = "choice" | "detail" | "step";

const path = (s: WalkRouteSegment) => s.points.map(([lat, lng]) => ({ lat, lng }));

/** Dashed black line used for sections the user cannot pass (stairs). 4.08px dash every 10.2px. */
const BLOCKED_ICON = {
  path: "M 0,-1 0,1",
  strokeOpacity: 1,
  strokeColor: "#101828",
  strokeWeight: 5,
  scale: 2.04,
};

/** "#rrggbb" mixed with white (share 0 to 1 of the original colour kept). */
function fadeToWhite(hex: string, keep = 0.35): string {
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `#${ch
    .map((c) =>
      Math.round(255 - (255 - c) * keep)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

const box = "border-[1.5px] border-[#101828] bg-white px-2.5 py-1.5 rounded-lg shadow-none";
const text = "text-[13px] leading-[18px] font-semibold whitespace-nowrap text-[#101828]";

/** Text bubble next to a line (Figma Map/Callout). `onClick` makes it a button. */
function Callout({
  position,
  place,
  children,
  onClick,
  title,
}: {
  position: google.maps.LatLngLiteral;
  place: "right" | "above";
  children: ReactNode;
  onClick?: () => void;
  title?: string;
}) {
  return (
    <AdvancedMarker
      position={position}
      anchorPoint={
        place === "right" ? AdvancedMarkerAnchorPoint.LEFT : AdvancedMarkerAnchorPoint.BOTTOM
      }
      zIndex={5}
      clickable={Boolean(onClick)}
      onClick={onClick}
      title={title}
    >
      <div
        className={`${box} ${text} ${place === "right" ? "ml-[18px]" : "mb-[18px]"} ${onClick ? "cursor-pointer" : "pointer-events-none"}`}
      >
        {children}
      </div>
    </AdvancedMarker>
  );
}

const hazardBox =
  "flex size-[30px] items-center justify-center rounded-lg border-2 border-[#101828] bg-white";

function Hazard({ position }: { position: google.maps.LatLngLiteral }) {
  return (
    <AdvancedMarker position={position} anchorPoint={AdvancedMarkerAnchorPoint.CENTER} zIndex={4}>
      <div className={`${hazardBox} pointer-events-none`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/figma/r-stairs-glyph.svg" alt="" width={15.15} height={12.9} />
      </div>
    </AdvancedMarker>
  );
}

/**
 * Routes on the map for P5 to P8. The selected route is coloured by slope per segment; other routes
 * are gray lines you can click. Stretches with suspected stairs are drawn dashed black.
 */
export function RouteMapLayer({
  routes,
  selectedId,
  mode,
  activeStep,
  limitPct,
  onSelect,
  endpoints,
  passed,
}: {
  routes: RouteMapRoute[];
  selectedId: RouteId;
  mode: RouteMapMode;
  /** Index into the selected route's stepRows, only in "step" mode. */
  activeStep?: { index: number; segmentIds: string[]; label: string } | null;
  /** Grade limit of the chosen preset, in percent. */
  limitPct: number;
  onSelect: (id: RouteId) => void;
  endpoints: RouteEndpoints;
  /** While following the route: metres walked, and where each segment ends. The walked part is drawn paler. */
  passed?: { alongM: number; segmentEndsM: number[] };
}) {
  const map = useMap();
  const fitted = useRef(false);
  const selected = routes.find((r) => r.id === selectedId)?.result;
  const others = routes.filter((r) => r.id !== selectedId);

  // Fit once to the whole trip (every route, every leg) so choosing a route or a step does not move the map.
  useEffect(() => {
    if (!map || fitted.current || !routes.length) return;
    fitted.current = true;
    const pts = routes.flatMap((r) => r.result.segments.flatMap((s) => s.points));
    map.fitBounds(
      {
        south: Math.min(...pts.map((p) => p[0])),
        north: Math.max(...pts.map((p) => p[0])),
        west: Math.min(...pts.map((p) => p[1])),
        east: Math.max(...pts.map((p) => p[1])),
      },
      { top: 90, right: 90, bottom: 60, left: 90 },
    );
  }, [map, routes]);

  if (!selected) return null;

  // Stairs are shown on every route, because they are why a route is "not passable" or not chosen.
  const stairs = routes.flatMap((r) =>
    r.result.segments.filter((s) => s.flags.stairsSuspected).map((s) => ({ id: r.id, seg: s })),
  );
  const stairsOnSelected = stairs.some((x) => x.id === selectedId);
  const steepest = steepestNote(selected, limitPct);
  const steepSeg = selected.segments.find(
    (s) => Math.abs(s.gradePct) === Math.max(...selected.segments.map((x) => Math.abs(x.gradePct))),
  );
  const stepMode = mode === "step" && activeStep;
  // A step can own no segment (the router's "Depart at origin" before a crosswalk), so there may be nothing to label.
  const stepSeg = stepMode
    ? selected.segments.find((s) => activeStep.segmentIds.includes(s.edgeId))
    : undefined;

  return (
    <>
      {mode === "choice" &&
        others.map((r) => {
          const pts = r.result.segments.flatMap(path);
          const mid = segmentMidpoint(
            r.result.segments[Math.floor(r.result.segments.length / 2)].points,
          );
          return (
            <Fragment key={r.id}>
              <Polyline path={pts} strokeColor="#ffffff" strokeWeight={9} zIndex={1} />
              <Polyline path={pts} strokeColor="#98a2b3" strokeWeight={4} zIndex={2} />
              {/* wide near-invisible line so the thin gray route is easy to click (0 opacity gets no mouse events) */}
              <Polyline
                path={pts}
                strokeOpacity={0.01}
                strokeWeight={18}
                zIndex={3}
                clickable
                onClick={() => onSelect(r.id)}
              />
              <Callout
                position={mid}
                place="right"
                onClick={() => onSelect(r.id)}
                title={`Choose ${viaName(r.result)}`}
              >
                {viaName(r.result)} · {rangeLabel(r.result.summary.durationSec)}
              </Callout>
            </Fragment>
          );
        })}

      {selected.segments.map((s, i) => {
        const blocked = s.flags.stairsSuspected && !stepMode;
        const active = !stepMode || activeStep.segmentIds.includes(s.edgeId);
        const startM = i === 0 ? 0 : (passed?.segmentEndsM[i - 1] ?? 0);
        const endM = passed?.segmentEndsM[i] ?? 0;
        const walked = passed ? passed.alongM >= endM - 0.5 : false;
        // Part of a segment walked so far, drawn paler on top of the segment.
        const walkedPart =
          passed && !walked && passed.alongM > startM && endM > startM
            ? slicePolyline(s.points, 0, (passed.alongM - startM) / (endM - startM)).map(
                ([lat, lng]) => ({ lat, lng }),
              )
            : null;
        // Not-active stretches are pale but opaque: with transparency, the ends of neighbouring stretches overlap into dark dots.
        const color =
          active && !walked ? slopeColor(s.gradePct) : fadeToWhite(slopeColor(s.gradePct));
        return (
          <Fragment key={s.edgeId}>
            <Polyline
              path={path(s)}
              strokeColor="#ffffff"
              strokeWeight={blocked ? 9 : active && stepMode ? 18 : 16}
              zIndex={1}
            />
            {blocked ? (
              <Polyline
                path={path(s)}
                strokeOpacity={0}
                zIndex={2}
                icons={[{ icon: BLOCKED_ICON, offset: "0", repeat: "10.2px" }]}
              />
            ) : (
              <Polyline
                path={path(s)}
                strokeColor={color}
                strokeWeight={12}
                zIndex={active && stepMode ? 3 : 2}
              />
            )}
            {walkedPart && !blocked && (
              <Polyline
                path={walkedPart}
                strokeColor={fadeToWhite(slopeColor(s.gradePct))}
                strokeWeight={12}
                zIndex={3}
              />
            )}
          </Fragment>
        );
      })}

      {/* stairs on the route that is not drawn as chosen */}
      {!stepMode &&
        stairs
          .filter((x) => x.id !== selectedId)
          .map(({ id, seg }) => (
            <Polyline
              key={`${id}-${seg.edgeId}`}
              path={path(seg)}
              strokeOpacity={0}
              zIndex={2}
              icons={[{ icon: BLOCKED_ICON, offset: "0", repeat: "10.2px" }]}
            />
          ))}

      {!stepMode &&
        stairs.map(({ id, seg }) => (
          <Fragment key={`${id}-${seg.edgeId}-marker`}>
            <Hazard position={segmentMidpoint(seg.points)} />
            {(mode === "choice" || (mode === "detail" && stairsOnSelected)) && (
              <Callout position={segmentMidpoint(seg.points)} place="right">
                Stairs · not passable with No stairs on
              </Callout>
            )}
          </Fragment>
        ))}

      {mode === "choice" &&
        (() => {
          // Label a stretch without stairs, so it does not sit on the stairs callout.
          const plain = selected.segments.filter((x) => !x.flags.stairsSuspected);
          const s = plain[Math.floor(plain.length / 4)] ?? selected.segments[0];
          return (
            <Callout position={segmentMidpoint(s.points)} place="right">
              {viaName(selected)} · {rangeLabel(selected.summary.durationSec)}
            </Callout>
          );
        })()}

      {mode === "detail" && steepSeg && steepest.level !== "within" && (
        <Callout position={segmentMidpoint(steepSeg.points)} place="right">
          {steepest.maxPct}% ·{" "}
          {steepest.level === "over" ? "over your limit" : "close to your limit"}
        </Callout>
      )}
      {stepMode && stepSeg && (
        <Callout position={segmentMidpoint(stepSeg.points)} place="right">
          {activeStep.label}
        </Callout>
      )}

      <AdvancedMarker
        position={endpoints.origin.location}
        anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
        title={`Start: ${endpoints.origin.name}`}
        zIndex={6}
      >
        <div className="pointer-events-none size-[22px] rounded-full border-[6px] border-[#1b58b9] bg-white" />
      </AdvancedMarker>
      {endpoints.via.map((stop, i) => (
        <AdvancedMarker
          key={i}
          position={stop.location}
          anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
          title={`Stop ${i + 1}: ${stop.name}`}
          zIndex={6}
        >
          <div
            aria-hidden
            className="pointer-events-none flex size-7 items-center justify-center rounded-full border-2 border-white bg-[#1b58b9] text-sm leading-none font-bold text-white shadow-[0_1px_3px_rgba(16,24,40,0.4)]"
          >
            {i + 1}
          </div>
        </AdvancedMarker>
      ))}
      <AdvancedMarker
        position={endpoints.destination.location}
        anchorPoint={AdvancedMarkerAnchorPoint.BOTTOM}
        title={`Destination: ${endpoints.destination.name}`}
        zIndex={6}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/figma/r-dest.svg"
          alt=""
          width={32}
          height={40}
          className="pointer-events-none"
        />
      </AdvancedMarker>
      <p className="sr-only" role="status">
        Route shown on the map: {viaName(selected)}, {rangeLabel(selected.summary.durationSec)}{" "}
        estimate
        {endpoints.via.length > 0 && `, with ${endpoints.via.length + 1} stops`}.
      </p>
    </>
  );
}
