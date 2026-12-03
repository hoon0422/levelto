"use client";

import { Navigation as NavigationIcon, Square } from "lucide-react";
import { formatDistance } from "./format";
import type { Navigation } from "./useNavigation";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-focus";

/** "about 12 min" for the time left; never below a minute. */
const timeLeft = (sec: number) => `about ${Math.max(1, Math.round(sec / 60))} min`;

export const NOTICE_TEXT: Record<NonNullable<Navigation["notice"]>, string> = {
  rerouting: "Rerouting",
  reroute_failed: "Could not find a new route from here. Keeping your original route.",
  reroute_no_coverage:
    "You are outside the area this app has walking data for, so it cannot reroute. Keeping your original route.",
};

const navButton = `flex min-h-[50px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg px-4 text-base leading-5 font-semibold ${focus}`;

/** Start and stop navigation, with what is left of the trip while it runs. Sticks to the top then. */
export function NavigationSection({
  navigation,
  originName,
  spoken,
  sectionRef,
  children,
}: {
  navigation: Navigation;
  originName: string;
  /** Read out by a screen reader when it changes. */
  spoken: string;
  sectionRef?: React.Ref<HTMLElement>;
  /** Shown under the time left while navigating. */
  children?: React.ReactNode;
}) {
  const nav = navigation.status === "idle" ? null : navigation;
  const progress = nav?.progress ?? null;
  const arrived = nav?.status === "arrived";
  return (
    <section
      aria-label="Navigation"
      ref={sectionRef}
      className={`flex flex-col gap-3 border-b border-line bg-surface px-[25px] py-3 ${nav ? "sticky top-0 z-10" : ""}`}
    >
      {nav ? (
        <>
          {arrived ? (
            <p className="text-xl leading-7 font-semibold text-text">You have arrived</p>
          ) : nav.status === "locating" ? (
            <p className="text-sm leading-6 font-medium text-text-secondary">
              Finding your location…
            </p>
          ) : (
            progress && (
              <p className="text-base leading-6 font-semibold text-text">
                {formatDistance(progress.remainingM)} left · {timeLeft(progress.remainingSec)}
              </p>
            )
          )}
          {nav.status === "active" && progress && !progress.joined && (
            <p className="rounded-lg border border-line bg-bg p-3 text-sm leading-5 text-text">
              You are {formatDistance(progress.offRouteM)} from this route. Head to {originName} to
              begin.
            </p>
          )}
          {nav.notice && (
            <p className="rounded-lg border border-line bg-bg p-3 text-sm leading-5 text-text">
              {NOTICE_TEXT[nav.notice]}
            </p>
          )}
          {children}
          <button
            type="button"
            onClick={nav.stop}
            className={`${navButton} border border-line bg-surface text-brand`}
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
          className={`${navButton} bg-brand text-text-on-brand hover:bg-brand-hover active:bg-brand-pressed`}
        >
          <NavigationIcon size={18} aria-hidden /> Start navigation
        </button>
      )}
      {navigation.error && (
        <p
          role="alert"
          className="rounded-lg border border-line bg-bg p-3 text-sm leading-5 text-text"
        >
          {navigation.error}
        </p>
      )}
      <p aria-live="polite" className="sr-only">
        {spoken}
      </p>
    </section>
  );
}
