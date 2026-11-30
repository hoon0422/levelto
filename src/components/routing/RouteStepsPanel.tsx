"use client";

import { Fragment, useEffect, useRef } from "react";
import { Check, Navigation as NavigationIcon, Square } from "lucide-react";
import type { RouteEndpoints } from "@/lib/routing-client/endpoints";
import {
  legSummaries,
  rangeLabel,
  steepestNote,
  stepGradeText,
  stepHasAps,
  stepRows,
  stepSidewalkLabel,
  viaName,
  type OkRoute,
} from "@/lib/routing-client/routeView";
import { presetBy } from "@/lib/routing-client/presetOptions";
import type { MobilityPresetId, WalkStep } from "@/lib/routing/types";
import { formatDistance } from "./format";
import { ElevationChart } from "./ElevationChart";
import { LegTitle } from "./RouteChoicePanel";
import type { Navigation } from "./useNavigation";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]";
const trim = "[text-box:trim-both_cap_alphabetic]";

const img = (src: string, w: number, h = w, cls = "") => (
  // eslint-disable-next-line @next/next/no-img-element
  <img src={src} alt="" width={w} height={h} className={`shrink-0 ${cls}`} />
);

const dot = img("/figma/r-ellipse92.svg", 2.5);

const MANEUVER_ICON: Record<WalkStep["maneuver"], string> = {
  depart: "/figma/r-arrow-up.svg",
  straight: "/figma/r-arrow-up.svg",
  crosswalk: "/figma/r-arrow-up.svg",
  right: "/figma/r-corner-up-right.svg",
  left: "/figma/r-corner-up-left.svg",
  arrive: "/figma/r-arrow-up.svg",
};

/** A crosswalk entered with a turn shows that turn's arrow. */
const stepIcon = (step: WalkStep) =>
  MANEUVER_ICON[step.maneuver === "crosswalk" && step.turn ? step.turn : step.maneuver];

/** A step row: a button that selects the step, or a plain block while navigation follows the user. */
function Row({
  as: Tag,
  pressed,
  onClick,
  className,
  children,
}: {
  as: "button" | "div";
  pressed: boolean;
  onClick: () => void;
  className: string;
  children: React.ReactNode;
}) {
  return Tag === "button" ? (
    <button type="button" aria-pressed={pressed} onClick={onClick} className={className}>
      {children}
    </button>
  ) : (
    <div className={className}>{children}</div>
  );
}

/** "about 12 min" for the time left; never below a minute. */
const timeLeft = (sec: number) => `about ${Math.max(1, Math.round(sec / 60))} min`;

const NOTICE_TEXT: Record<NonNullable<Navigation["notice"]>, string> = {
  rerouting: "Rerouting",
  reroute_failed: "Could not find a new route from here. Keeping your original route.",
  reroute_no_coverage:
    "You are outside the area this app has walking data for, so it cannot reroute. Keeping your original route.",
};

const navButton = `flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] px-4 text-base font-semibold ${focus}`;

/**
 * P7 and P8: one route, step by step. Picking a step highlights it (P8) and picking it again clears it.
 * While navigation is on, the steps follow the user instead: passed, current and upcoming.
 */
export function RouteStepsPanel({
  endpoints,
  route,
  preset,
  limitPct,
  activeStep,
  onSelectStep,
  onBack,
  navigation,
}: {
  endpoints: RouteEndpoints;
  route: OkRoute;
  preset: MobilityPresetId;
  limitPct: number;
  activeStep: number | null;
  onSelectStep: (index: number | null) => void;
  onBack: () => void;
  navigation: Navigation;
}) {
  const note = steepestNote(route, limitPct);
  const rows = stepRows(route);
  const climb = Math.round(route.summary.totalClimbM);
  const descent = Math.round(route.summary.totalDescentM);
  const title = viaName(route);
  const legs = legSummaries(route, [
    endpoints.origin.name,
    ...endpoints.via.map((e) => e.name),
    endpoints.destination.name,
  ]);

  const nav = navigation.status === "idle" ? null : navigation;
  const progress = nav?.progress ?? null;
  const current = nav && progress ? Math.min(progress.stepIndex, rows.length - 1) : -1;
  const arrived = nav?.status === "arrived";
  const currentRef = useRef<HTMLLIElement>(null);
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (current < 0) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const behavior = calm ? "auto" : "smooth";
    // On arrival the message matters more than the last step.
    if (arrived) navRef.current?.scrollIntoView({ block: "start", behavior });
    else currentRef.current?.scrollIntoView({ block: "nearest", behavior });
  }, [current, arrived]);

  // What a screen reader hears when it changes: arrival, a rerouting notice, or the step now being walked.
  const spoken = arrived
    ? "You have arrived"
    : nav?.notice
      ? NOTICE_TEXT[nav.notice]
      : nav && current >= 0 && nav.status === "active"
        ? `Step ${current + 1} of ${rows.length}: ${rows[current].step.instruction}`
        : "";

  return (
    <div>
      <div className="flex items-center gap-4 px-4 pt-[25px] pb-2.5">
        <button
          type="button"
          aria-label="Back to routes"
          onClick={onBack}
          className={`block ${focus}`}
        >
          {img("/figma/arrow-left.svg", 24)}
        </button>
        <h2 className="text-base leading-6 font-medium whitespace-nowrap text-[#222]">{title}</h2>
      </div>

      <div className="flex flex-col gap-4 border-b border-[#e3e3e3] px-4 pt-2.5 pb-4">
        <div className="flex items-start justify-between">
          <div className="flex items-start gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/figma/wheelchair.png"
              alt=""
              className="pointer-events-none h-[25.435px] w-[20.472px] object-cover"
            />
            <div className="flex flex-col justify-center leading-6">
              <p
                className="text-xl font-semibold whitespace-nowrap text-[#222]"
                aria-label={`About ${rangeLabel(route.summary.durationSec).replace("–", " to ")} ${presetBy(preset)}, estimate`}
              >
                {rangeLabel(route.summary.durationSec)}
              </p>
              <p className="flex items-center gap-2 text-sm font-medium whitespace-nowrap text-[#5e5e5e]">
                {Math.round(route.summary.distanceM)} m
              </p>
            </div>
          </div>
          {/* shortcut: share and print are not designed beyond the icons, so they do nothing yet. */}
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
        <section
          aria-label="Elevation along the route"
          className="flex flex-col gap-2 overflow-clip rounded-[10px] border border-[#eaecf0] bg-white p-[13px]"
        >
          <div className="flex items-start gap-2 text-xs leading-[18px]">
            <p className="min-w-px flex-1 font-medium text-[#101828]">Elevation along the route</p>
            <p className="whitespace-nowrap text-[#475467]">
              Up {climb} m · down {descent} m
            </p>
          </div>
          <ElevationChart route={route} limitPct={limitPct} />
          {note.level !== "within" && (
            <p className="text-xs leading-[18px] text-[#101828]">{note.text}</p>
          )}
        </section>
      </div>

      <section
        aria-label="Navigation"
        ref={navRef}
        className={`flex flex-col gap-3 border-b border-[#e3e3e3] bg-white px-4 py-3 ${nav ? "sticky top-0 z-10" : ""}`}
      >
        {nav ? (
          <>
            {arrived ? (
              <p className="text-xl leading-7 font-semibold text-[#101828]">You have arrived</p>
            ) : nav.status === "locating" ? (
              <p className="text-sm leading-6 font-medium text-[#475467]">Finding your location…</p>
            ) : (
              progress && (
                <p className="text-base leading-6 font-semibold text-[#101828]">
                  {formatDistance(progress.remainingM)} left · {timeLeft(progress.remainingSec)}
                </p>
              )
            )}
            {nav.status === "active" && progress && !progress.joined && (
              <p className="rounded-lg border border-[#e3e3e3] bg-[#f9fafb] p-3 text-sm leading-5 text-[#101828]">
                You are {formatDistance(progress.offRouteM)} from this route. Head to{" "}
                {endpoints.origin.name} to begin.
              </p>
            )}
            {nav.notice && (
              <p className="rounded-lg border border-[#e3e3e3] bg-[#f9fafb] p-3 text-sm leading-5 text-[#101828]">
                {NOTICE_TEXT[nav.notice]}
              </p>
            )}
            <button
              type="button"
              onClick={nav.stop}
              className={`${navButton} border border-[#344054] bg-white text-[#344054]`}
            >
              {arrived ? (
                "Done"
              ) : (
                <>
                  <Square size={16} aria-hidden /> Stop navigation
                </>
              )}
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={navigation.start}
            className={`${navButton} bg-[#206ade] text-white`}
          >
            <NavigationIcon size={18} aria-hidden /> Start navigation
          </button>
        )}
        {navigation.error && (
          <p
            role="alert"
            className="rounded-lg border border-[#e3e3e3] bg-[#f9fafb] p-3 text-sm leading-5 text-[#101828]"
          >
            {navigation.error}
          </p>
        )}
        <p aria-live="polite" className="sr-only">
          {spoken}
        </p>
      </section>

      <div className="flex flex-col gap-5 px-4 pt-2.5 pb-4">
        <div className="flex flex-col leading-6">
          <p className="text-base font-semibold whitespace-nowrap text-[#222]">
            {endpoints.origin.name}
          </p>
          {endpoints.origin.address && (
            <p className="text-sm font-medium whitespace-nowrap text-[#5e5e5e]">
              {endpoints.origin.address}
            </p>
          )}
        </div>
        <ol aria-label="Steps" className="flex flex-col gap-4">
          {rows.map((row, i) => {
            // While navigating, "active" is the step being walked; the map step view is off.
            const state =
              current < 0
                ? null
                : i < current || arrived
                  ? "passed"
                  : i === current
                    ? "current"
                    : "upcoming";
            const active = nav ? state === "current" : activeStep === i;
            const surface = stepSidewalkLabel(row.segments);
            const grade = stepGradeText(row.gradePct, limitPct);
            const leg = legs[row.leg];
            const startsLeg = leg && (i === 0 || rows[i - 1].leg !== row.leg);
            return (
              <Fragment key={i}>
                {startsLeg && (
                  <li className="text-sm leading-6 font-semibold text-[#101828]">
                    <h3>
                      <LegTitle from={leg.from} to={leg.to} /> · {leg.time} ·{" "}
                      {Math.round(leg.distanceM)} m
                    </h3>
                  </li>
                )}
                <li
                  ref={state === "current" ? currentRef : undefined}
                  aria-current={state === "current" ? "step" : undefined}
                  className="relative scroll-mt-28"
                >
                  {active && (
                    <>
                      <span
                        aria-hidden
                        className="absolute top-[-8px] -right-4 bottom-[-8px] -left-4 bg-[rgba(27,88,185,0.08)]"
                      />
                      <span
                        aria-hidden
                        className="absolute top-[-8px] bottom-[-8px] -left-4 w-1 bg-[#206ade]"
                      />
                    </>
                  )}
                  <Row
                    as={nav ? "div" : "button"}
                    pressed={active}
                    onClick={() => onSelectStep(active ? null : i)}
                    className={`relative flex w-full gap-4 py-0.5 pr-[9px] pl-4 text-left ${nav ? "" : `cursor-pointer ${focus}`}`}
                  >
                    {img(stepIcon(row.step), 20, 20, "mt-0.5 self-start")}
                    <div className="flex min-w-px flex-1 flex-col gap-2.5 border-b border-[#e3e3e3] pb-4">
                      {state && state !== "upcoming" && (
                        <p className="flex items-center gap-1 text-xs leading-[18px] font-semibold text-[#344054]">
                          {state === "passed" ? (
                            <>
                              <Check size={14} aria-hidden /> Passed
                            </>
                          ) : (
                            <>
                              Now ·{" "}
                              {Math.round(row.step.distanceM * (1 - (progress?.stepProgress ?? 0)))}{" "}
                              m to go
                            </>
                          )}
                        </p>
                      )}
                      <p
                        className={`text-sm leading-6 font-medium ${state === "passed" ? "text-[#5e5e5e]" : "text-[#222]"}`}
                      >
                        {row.step.instruction}
                      </p>
                      <div className="flex items-center gap-[5px] text-xs leading-[18px] font-medium whitespace-nowrap text-[#655f5f]">
                        <span className={trim}>{Math.round(row.step.distanceM)} m</span>
                        {surface && (
                          <>
                            {dot}
                            <span className={trim}>{surface}</span>
                          </>
                        )}
                        {stepHasAps(row.segments) && (
                          <>
                            {dot}
                            <abbr
                              title="Accessible pedestrian signal"
                              aria-label="Accessible pedestrian signal"
                              className={`${trim} font-bold no-underline`}
                            >
                              APS
                            </abbr>
                          </>
                        )}
                        {grade && (
                          <>
                            {dot}
                            <span aria-hidden className={row.gradePct! < 0 ? "-scale-y-100" : ""}>
                              {img("/figma/r-icon-up.svg", 9.5, 9.5, "-m-px")}
                            </span>
                            <span className={`${trim} font-bold text-[#606060]`}>{grade}</span>
                          </>
                        )}
                      </div>
                      {row.notes.map((n) => (
                        <p
                          key={n}
                          className="flex items-center gap-[5px] text-xs leading-[18px] font-medium whitespace-nowrap text-[#5e5e5e]"
                        >
                          {img("/figma/r-alert-circle.svg", 14)}
                          <span className={trim}>{n}</span>
                        </p>
                      ))}
                    </div>
                  </Row>
                </li>
              </Fragment>
            );
          })}
        </ol>
        <div className="flex flex-col leading-6">
          <p className="text-base font-semibold whitespace-nowrap text-[#222]">
            {endpoints.destination.name}
          </p>
          {endpoints.destination.address && (
            <p className="text-sm font-medium whitespace-nowrap text-[#5e5e5e]">
              {endpoints.destination.address}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
