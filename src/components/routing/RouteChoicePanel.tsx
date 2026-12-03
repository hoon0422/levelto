"use client";

import { useEffect, useRef, useState, useId } from "react";
import {
  overallLimitPct,
  summarizeOptions,
  type RouteOptions,
  type RoutePreference,
} from "@/lib/routing/route-options";
import { DEFAULT_GRADE_LIMIT_PCT } from "@/lib/routing/presets";
import {
  Bus,
  GripVertical,
  Info,
  Navigation as NavigationIcon,
  TrainFront,
  TramFront,
  X,
} from "lucide-react";
import {
  isBlank,
  MAX_STOPS,
  moveStop,
  nearestRow,
  stopRows,
  type RouteEndpoint,
  type RouteEndpoints,
} from "@/lib/routing-client/endpoints";
import type { LatLng } from "@/lib/routing/types";
import { MIN_CHARS, usePlaceSuggestions } from "./usePlaceSuggestions";
import { presetBy } from "@/lib/routing-client/presetOptions";
import {
  averageSteepnessPct,
  legSummaries,
  rangeLabel,
  sidewalkLabel,
  stairCount,
  viaName,
  type OkRoute,
} from "@/lib/routing-client/routeView";
import type { TransitVehicleKind } from "@/lib/routing-client/hybridTransitView";
import { hybridChoiceCardView } from "@/lib/routing-client/hybridView";
import type { TripRoutesState } from "@/lib/routing-client/resolveTripRoutes";
import type { MobilityPresetId } from "@/lib/routing/types";
import { routeMessage, walkFallbackNotice } from "./messageText";
import { formatDistance } from "./format";
import { isWalkPromoted } from "./directionsState";
import { Logo } from "@/components/layout/Logo";
import { RouteMessage } from "./RouteMessage";
import type { NotOkResult, RouteId } from "./useWalkRoutes";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-focus";
const link = `cursor-pointer text-sm leading-5 font-semibold text-brand ${focus}`;

const img = (src: string, size: number) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img src={src} alt="" width={size} height={size} className="shrink-0" />
);

/** More legs than this are folded behind a "Show legs" button. */
const LEGS_SHOWN = 3;

/** "Bay → Balzac's": the arrow is for the eye; a screen reader says "to". */
export function LegTitle({ from, to }: { from: string; to: string }) {
  return (
    <>
      {from}
      <span aria-hidden> → </span>
      <span className="sr-only"> to </span>
      {to}
    </>
  );
}

/**
 * One small card per leg of a multi-stop route: its number, "from → to" (two lines at most, the full
 * name is in the tooltip and read out), and its own time and distance. More than LEGS_SHOWN legs are
 * folded behind a "Show legs" button, which sits above the card's click area and does not open it.
 */
function LegList({ id, route, placeNames }: { id: string; route: OkRoute; placeNames: string[] }) {
  const [open, setOpen] = useState(false);
  const legs = legSummaries(route, placeNames);
  if (legs.length === 0) return null;
  const folded = legs.length > LEGS_SHOWN;
  return (
    <div className="flex flex-col gap-2">
      {folded && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className={`pointer-events-auto self-start ${link}`}
        >
          {open ? "Hide legs" : "Show legs"}
        </button>
      )}
      <ul id={id} aria-label="Legs" hidden={folded && !open} className="flex flex-col gap-2">
        {legs.map((leg, i) => (
          <li
            key={i}
            className="flex items-start gap-2.5 rounded-lg border border-line bg-surface p-2.5"
          >
            <span
              aria-hidden
              className="flex size-5 shrink-0 items-center justify-center rounded-full border border-brand text-xs leading-none font-bold text-brand"
            >
              {i + 1}
            </span>
            <span className="sr-only">Leg {i + 1}: </span>
            <span
              title={`${leg.from} to ${leg.to}`}
              className="line-clamp-2 min-w-px flex-1 text-sm leading-5 font-medium break-words text-text"
            >
              <LegTitle from={leg.from} to={leg.to} />
            </span>
            <span className="shrink-0 text-right text-sm leading-5 font-medium whitespace-nowrap text-text-secondary">
              <span className="block font-semibold text-text">{leg.time}</span>
              <span className="block">{Math.round(leg.distanceM)} m</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export type RouteChoice = { id: RouteId; result: OkRoute };

/** One route field: a text box that suggests places from 3 characters (ARIA combobox with a listbox). */
export function EndpointField({
  id,
  label,
  placeholder,
  endpoint,
  bias,
  padEnd,
  onPick,
}: {
  id: string;
  label: string;
  placeholder?: string;
  endpoint: RouteEndpoint;
  bias: LatLng;
  /** Leaves room at the right end for a button laid over the field. */
  padEnd?: boolean;
  onPick: (e: RouteEndpoint) => void;
}) {
  // null: not editing, the box shows the chosen endpoint.
  const [text, setText] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const suggestions = usePlaceSuggestions(text ?? "", bias);
  const typed = (text ?? "").trim().length >= MIN_CHARS;
  const places = suggestions?.status === "ready" ? suggestions.places : [];
  const open = places.length > 0;
  const listId = `${id}-list`;
  const pick = (p: RouteEndpoint) => {
    setText(null);
    onPick(p);
  };
  let status = "";
  if (typed) {
    if (!suggestions) status = "Searching.";
    else if (suggestions.status === "error") status = suggestions.message;
    else status = places.length ? `${places.length} suggestions.` : "No places found.";
  }
  return (
    <div
      className="relative flex min-w-px flex-1 flex-col"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setText(null);
      }}
    >
      <input
        id={id}
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open ? `${id}-opt-${active}` : undefined}
        autoComplete="off"
        value={text ?? endpoint.name}
        placeholder={placeholder}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && text !== null) {
            e.stopPropagation();
            setText(null);
          } else if (open && e.key === "ArrowDown") {
            e.preventDefault();
            setActive((active + 1) % places.length);
          } else if (open && e.key === "ArrowUp") {
            e.preventDefault();
            setActive((active + places.length - 1) % places.length);
          } else if (open && e.key === "Enter") {
            e.preventDefault();
            pick(places[active]);
          }
        }}
        className={`w-full rounded-lg border border-line-control bg-surface py-[9px] pl-[13px] text-left text-base leading-6 text-text shadow-[0_1px_2px_0_rgba(16,24,40,0.05)] ${padEnd ? "pr-[72px]" : "pr-[13px]"} ${focus}`}
      />
      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
      <ul
        id={listId}
        role="listbox"
        aria-label={`${label} suggestions`}
        hidden={!open}
        className="absolute top-full right-0 left-0 z-10 mt-1 max-h-64 overflow-y-auto rounded-lg border border-line bg-surface shadow-floating"
      >
        {places.map((p, i) => (
          <li
            key={`${p.name}-${p.location.lat}-${p.location.lng}`}
            id={`${id}-opt-${i}`}
            role="option"
            aria-selected={i === active}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(p)}
            className={`cursor-pointer px-3 py-2 text-sm leading-5 ${i === active ? "bg-surface-selected" : ""}`}
          >
            <span className="block font-semibold text-text">{p.name}</span>
            {p.address && <span className="block text-text-secondary">{p.address}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Number on a stop row, the same badge the map draws for that stop. */
function StopBadge({ n }: { n: number }) {
  return (
    <span
      aria-hidden
      className="flex size-5 shrink-0 items-center justify-center rounded-full bg-brand text-xs leading-none font-bold text-white"
    >
      {n}
    </span>
  );
}

/**
 * Start, one row per stop (the last one is the destination), the swap button and "Add destination".
 * A row without a name is waiting for a place.
 */
function Fields({
  origin,
  stops,
  canSwap,
  onStartChange,
  onStopChange,
  onAddStop,
  onRemoveStop,
  onReorderStop,
  onSwap,
}: {
  origin: RouteEndpoint;
  stops: RouteEndpoint[];
  canSwap: boolean;
  onStartChange: (e: RouteEndpoint) => void;
  onStopChange: (index: number, e: RouteEndpoint) => void;
  onAddStop: () => void;
  onRemoveStop: (index: number) => void;
  onReorderStop: (from: number, to: number) => void;
  onSwap: () => void;
}) {
  // Where focus goes after the rows change: a new row gets it so you can type at once; after a removal it
  // moves to the row before, so it is never lost with the button that was pressed.
  const pendingFocus = useRef<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    if (pendingFocus.current) document.getElementById(pendingFocus.current)?.focus();
    pendingFocus.current = null;
  }, [stops]);
  // A row being dragged by its grip: where it started and where it would land. The rows show that order
  // while the pointer is down; the trip changes (and routes again) only when it is let go.
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const rowEls = useRef<(HTMLDivElement | null)[]>([]);
  const shown = drag ? moveStop(stops, drag.from, drag.to) : stops;
  const last = stops.length - 1;
  const labelOf = (i: number) => (i === last ? "Destination" : `Stop ${i + 1}`);
  const reorder = (from: number, to: number) => {
    if (from === to) return;
    const name = stops[from].name || labelOf(from);
    pendingFocus.current = `route-handle-${to}`;
    setAnnouncement(`${name} moved to position ${to + 1} of ${stops.length}.`);
    onReorderStop(from, to);
  };
  return (
    <div className="relative flex flex-col gap-4 border-b border-line px-4 pt-2.5 pb-4">
      <div className="flex items-center gap-4">
        <div className="flex min-w-px flex-1 flex-col gap-2">
          <div className="flex items-center gap-4">
            {img("/figma/r-origin-circle.svg", 20)}
            <EndpointField
              id="route-start"
              label="Start"
              placeholder="Choose start point"
              endpoint={origin}
              bias={origin.location}
              onPick={onStartChange}
            />
          </div>
          {stops.length > 1 && (
            <span id="route-reorder-help" className="sr-only">
              Drag the grip to reorder, or press Arrow Up or Arrow Down.
            </span>
          )}
          {shown.map((stop, i) => (
            <div
              key={i}
              ref={(el) => {
                rowEls.current[i] = el;
              }}
              className={`relative flex items-center gap-4 rounded-lg ${drag?.to === i ? "bg-surface-selected shadow-[0_0_0_4px_var(--surface-selected)]" : ""}`}
            >
              {/* connector in the 8px gap above this row, centred on it (Figma: 3 x 19 dots between the rows) */}
              <span aria-hidden className="absolute top-[-13.5px] left-[8.5px] h-[19px] w-[3px]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/figma/r-dots.svg" alt="" className="size-full" />
              </span>
              {i === last ? img("/figma/r-marker-pin.svg", 20) : <StopBadge n={i + 1} />}
              <EndpointField
                id={`route-stop-${i}`}
                label={labelOf(i)}
                placeholder={stops.length > 1 ? "Search for a place" : undefined}
                endpoint={stop}
                bias={origin.location}
                padEnd={stops.length > 1}
                onPick={(e) => onStopChange(i, e)}
              />
              {stops.length > 1 && (
                <button
                  type="button"
                  id={`route-handle-${i}`}
                  aria-label={`Reorder ${labelOf(i).toLowerCase()}${stop.name ? `, ${stop.name}` : ""}`}
                  aria-describedby="route-reorder-help"
                  title="Drag to reorder"
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDrag({ from: i, to: i });
                  }}
                  onPointerMove={(e) => {
                    if (!drag) return;
                    const centers = rowEls.current
                      .slice(0, stops.length)
                      .map((el) => (el ? el.getBoundingClientRect().top + el.offsetHeight / 2 : 0));
                    const to = nearestRow(centers, e.clientY);
                    if (to !== drag.to) setDrag({ from: drag.from, to });
                  }}
                  onPointerUp={() => {
                    if (drag) reorder(drag.from, drag.to);
                    setDrag(null);
                  }}
                  onPointerCancel={() => setDrag(null)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && drag) setDrag(null);
                    const step = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
                    if (!step) return;
                    e.preventDefault();
                    if (i + step >= 0 && i + step < stops.length) reorder(i, i + step);
                  }}
                  className={`absolute top-1/2 right-9 flex size-7 -translate-y-1/2 touch-none items-center justify-center rounded text-text-secondary hover:bg-surface-neutral ${drag ? "cursor-grabbing" : "cursor-grab"} ${focus}`}
                >
                  <GripVertical aria-hidden size={16} />
                </button>
              )}
              {stops.length > 1 && (
                <button
                  type="button"
                  aria-label={`Remove ${labelOf(i).toLowerCase()}${stop.name ? `, ${stop.name}` : ""}`}
                  onClick={() => {
                    pendingFocus.current = `route-stop-${Math.max(0, i - 1)}`;
                    setAnnouncement(`${labelOf(i)} removed.`);
                    onRemoveStop(i);
                  }}
                  className={`absolute top-1/2 right-2 flex size-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-text-secondary hover:bg-surface-neutral ${focus}`}
                >
                  <X aria-hidden size={16} />
                </button>
              )}
            </div>
          ))}
        </div>
        <button
          type="button"
          aria-label="Reverse the trip: swap start and destination"
          aria-disabled={!canSwap}
          onClick={() => canSwap && onSwap()}
          className={`block ${canSwap ? "cursor-pointer" : "opacity-40"} ${focus}`}
        >
          {img("/figma/r-switch-vertical.svg", 20)}
        </button>
      </div>
      {stops.length < MAX_STOPS ? (
        <button
          type="button"
          onClick={() => {
            pendingFocus.current = `route-stop-${stops.length}`;
            setAnnouncement("Stop added.");
            onAddStop();
          }}
          className={`flex w-[188.5px] cursor-pointer items-center gap-4 text-left text-sm leading-6 text-text ${focus}`}
        >
          {img("/figma/r-plus-circle.svg", 20)}
          Add destination
        </button>
      ) : (
        <p className="flex items-center gap-4 text-sm leading-6 text-text-secondary">
          <span className="w-5 shrink-0" />A trip can have up to {MAX_STOPS} stops.
        </p>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}

function Checkbox({
  label,
  checked,
  onChange,
  radio,
  name,
  comingSoon,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
  radio?: boolean;
  name?: string;
  /** Greyed out; hover, focus or tap says it comes later. */
  comingSoon?: boolean;
}) {
  const tipId = useId();
  return (
    // aria-disabled rather than disabled, so keyboard and screen reader users can still reach the note.
    <label
      tabIndex={comingSoon ? -1 : undefined}
      className={`group relative flex items-start gap-2 ${comingSoon ? "cursor-not-allowed" : "cursor-pointer"}`}
    >
      <span className="flex items-center justify-center pt-0.5">
        <input
          type={radio ? "radio" : "checkbox"}
          name={name}
          checked={checked}
          onChange={comingSoon ? () => {} : onChange}
          aria-disabled={comingSoon || undefined}
          aria-describedby={comingSoon ? tipId : undefined}
          className={`peer sr-only`}
        />
        <span
          aria-hidden
          className={`relative flex size-4 items-center justify-center border peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-focus ${radio ? "rounded-full" : "rounded"} ${comingSoon ? "border-line-control bg-surface-track" : checked ? (radio ? "border-brand bg-surface" : "border-brand bg-brand") : "border-line-control bg-surface"}`}
        >
          {checked && radio && <span className="size-1.5 rounded-full bg-brand" />}
          {checked && !radio && (
            <span className="text-[11px] leading-none font-bold text-white">✓</span>
          )}
        </span>
      </span>
      <span
        className={`text-sm leading-5 tracking-[-0.08px] ${comingSoon ? "text-text-secondary opacity-60" : "text-text"}`}
      >
        {label}
      </span>
      {comingSoon && (
        <span
          id={tipId}
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-0 z-10 mb-1 rounded-lg bg-text px-2 py-1 text-xs leading-4 whitespace-nowrap text-white opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 group-focus:opacity-100"
        >
          Coming soon
        </span>
      )}
    </label>
  );
}

function Slider({
  label,
  value,
  max,
  onChange,
  valueText,
}: {
  label: string;
  value: number;
  max: number;
  onChange: (v: number) => void;
  valueText: string;
}) {
  const pct = (value / max) * 100;
  return (
    <div className="flex w-full flex-col">
      <p className="text-[13px] leading-5 tracking-[-0.23px] text-text-secondary">{label}</p>
      <div className="relative h-6 w-full">
        <div className="absolute top-2 right-0 left-0 h-2 rounded bg-surface-track" />
        <div className="absolute top-2 left-0 h-2 rounded bg-brand" style={{ width: `${pct}%` }} />
        <span
          aria-hidden
          className="absolute top-1 size-4 -translate-x-1/2 rounded-xl border-[1.5px] border-brand bg-surface"
          style={{ left: `${pct}%` }}
        />
        <input
          type="range"
          min={0}
          max={max}
          step={0.5}
          value={value}
          aria-label={label}
          aria-valuetext={valueText}
          onChange={(e) => onChange(Number(e.target.value))}
          className={`absolute inset-0 w-full cursor-pointer opacity-0 ${focus}`}
        />
      </div>
    </div>
  );
}

/** The "i" beside Road work zones: a small card, closed by its X, Escape or a press outside. */
function RoadWorkInfo() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return (
    <div
      ref={wrap}
      className="relative -my-0.5"
      onKeyDown={(e) => {
        if (!open || e.key !== "Escape") return;
        e.stopPropagation();
        close();
      }}
    >
      <button
        ref={button}
        type="button"
        aria-label="About road work avoidance"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className={`flex size-6 cursor-pointer items-center justify-center rounded-full text-text-secondary ${focus}`}
      >
        <Info aria-hidden className="size-4" />
      </button>
      <div
        id={id}
        role="group"
        aria-label="Road work avoidance"
        hidden={!open}
        className="absolute -top-2 left-full z-20 ml-1 w-[min(12rem,calc(100vw-13rem))] rounded-lg border border-line bg-surface p-3 pr-8 shadow-lg"
      >
        <p className="text-xs leading-4 text-text-secondary">
          Detours around City-reported work that mentions sidewalks. It may not list every closure.
          Source: City of Toronto Open Data.
        </p>
        <button
          type="button"
          aria-label="Close"
          onClick={close}
          className={`absolute top-1 right-1 flex size-6 cursor-pointer items-center justify-center rounded text-text-secondary ${focus}`}
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>
    </div>
  );
}

/** Shown only while road work is being avoided; never claims more than the City data says. */
function RoadWorkChip({ route }: { route: OkRoute }) {
  if (!route.roadWork) return null;
  const passes = route.segments.some((s) => s.flags.roadWork);
  const clear = route.roadWork === "checked" && !passes;
  return (
    <span
      className={`flex h-[26px] items-center gap-1 self-start rounded-full px-2 py-1 text-[13px] leading-[normal] font-medium tracking-[-0.08px] whitespace-nowrap ${clear ? "bg-status-yes-bg text-status-yes" : "bg-status-caution-bg text-status-caution"}`}
    >
      {img(clear ? "/figma/chip-check.svg" : "/figma/chip-alert.svg", 14)}
      {route.roadWork === "unavailable"
        ? "Road work not checked"
        : passes
          ? "Passes reported road work"
          : "No reported road work"}
    </span>
  );
}

/** P6 Route options: a controlled form; the choices live in AppShell and drive the routes. */
function OptionsBlock({
  options,
  onChange,
}: {
  options: RouteOptions;
  onChange: (o: RouteOptions) => void;
}) {
  const { prefer } = options;
  const up = options.maxUpPct;
  const down = options.maxDownPct;
  const avoid = { stairs: options.avoidStairs, roadWork: options.avoidRoadWork };
  const setUp = (maxUpPct: number) => onChange({ ...options, maxUpPct });
  const setDown = (maxDownPct: number) => onChange({ ...options, maxDownPct });
  const setPrefer = (p: RoutePreference) => onChange({ ...options, prefer: p });
  const pct = (n: number) => `${Number(n.toFixed(2))}%`;
  const toggle = (k: keyof typeof avoid) =>
    onChange({
      ...options,
      ...(k === "stairs" && { avoidStairs: !avoid.stairs }),
      ...(k === "roadWork" && { avoidRoadWork: !avoid.roadWork }),
    });
  return (
    <>
      <div className="flex gap-4">
        <fieldset className="flex min-w-px flex-1 flex-col gap-4">
          <legend className="mb-4 text-sm leading-5 font-semibold tracking-[-0.08px] text-text">
            Avoid
          </legend>
          <Checkbox label="Stairs" checked={avoid.stairs} onChange={() => toggle("stairs")} />
          <div className="flex items-start gap-1">
            <Checkbox
              label="Road work zones"
              checked={avoid.roadWork}
              onChange={() => toggle("roadWork")}
            />
            <RoadWorkInfo />
          </div>
          <Checkbox label="Raised curbs" checked={false} onChange={() => {}} comingSoon />
        </fieldset>
        <fieldset className="flex min-w-px flex-1 flex-col gap-4">
          <legend className="mb-4 text-sm leading-5 font-semibold tracking-[-0.08px] text-text">
            Prefer
          </legend>
          {[
            ["shortest", "Shortest route"],
            ["gentle", "Gentlest slopes"],
            ["sidewalk", "Sidewalk only"],
            ["underground", "Prefer underground"],
          ].map(([id, label]) => (
            <Checkbox
              key={id}
              radio
              name="route-prefer"
              label={label}
              checked={prefer === id}
              onChange={() => setPrefer(id as RoutePreference)}
              comingSoon={id === "underground"}
            />
          ))}
        </fieldset>
      </div>
      <h3 className="text-sm leading-5 font-semibold tracking-[-0.08px] text-text">Steepness</h3>
      {/* One scale for both, ending at the router's safety limit: higher values would change nothing. */}
      <Slider
        label={`Maximum uphill steepness: ${pct(up)}`}
        value={up}
        max={DEFAULT_GRADE_LIMIT_PCT}
        onChange={setUp}
        valueText={pct(up)}
      />
      <Slider
        label={`Maximum downhill steepness: ${pct(down)}`}
        value={down}
        max={DEFAULT_GRADE_LIMIT_PCT}
        onChange={setDown}
        valueText={pct(down)}
      />
    </>
  );
}

function VehicleKindIcon({ kind }: { kind: TransitVehicleKind }) {
  if (kind === "bus") return <Bus size={14} aria-hidden className="shrink-0 text-text" />;
  if (kind === "tram") return <TramFront size={14} aria-hidden className="shrink-0 text-text" />;
  return <TrainFront size={14} aria-hidden className="shrink-0 text-text" />;
}

/**
 * The card's travel mode, in the 24px slot at its left (Figma A6). Decorative: the title names it.
 * The wheelchair PNG is opaque white, so it is multiplied onto the card colour.
 */
function ModeIcon({ kind }: { kind?: TransitVehicleKind }) {
  const file = !kind ? "wheelchair.png" : kind === "bus" ? "bus.svg" : "train.svg";
  return (
    <span aria-hidden className="flex size-6 shrink-0 items-start">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/figma/mode-${file}`}
        alt=""
        width={kind ? 22 : 18}
        height={22}
        className={kind ? "mt-0.5" : "h-[22px] w-[18px] object-cover mix-blend-multiply"}
      />
    </span>
  );
}

function WalkRouteCard({
  id,
  result,
  selected,
  preset,
  placeNames,
  onPreview,
  onDetails,
  onStart,
}: {
  id: RouteId;
  result: OkRoute;
  selected: boolean;
  preset: MobilityPresetId;
  placeNames: string[];
  onPreview: (id: RouteId | null) => void;
  onDetails: (id: RouteId) => void;
  onStart: (id: RouteId) => void;
}) {
  const stairs = stairCount(result);
  const via = viaName(result);
  const legCount = result.legs?.length ?? 0;
  const distanceLabel = formatDistance(result.summary.distanceM);
  return (
    <li className="border-b border-line">
      {/* The whole card shows its route on the map through one button laid over it (a mouse resting
        on the card previews it); the content above lets clicks through, except the buttons
        that have their own job: "Start navigation", "Details" and "Show legs". */}
      <div
        onPointerEnter={(e) => e.pointerType === "mouse" && onPreview(id)}
        onPointerLeave={() => onPreview(null)}
        className={`relative border-l-[6px] pt-2.5 pb-4 ${selected ? "border-brand bg-surface-selected" : "border-surface hover:bg-bg"}`}
      >
        <button
          type="button"
          aria-current={selected ? "true" : undefined}
          aria-label={`Open details for ${via}, about ${rangeLabel(result.summary.durationSec).replace("–", " to ")}, ${distanceLabel}${legCount > 1 ? `, ${legCount} legs` : ""}`}
          onClick={() => onDetails(id)}
          className={`absolute inset-0 cursor-pointer ${focus}`}
        />
        <div className="pointer-events-none relative flex items-start gap-4 py-0.5 pr-[25px] pl-[19px]">
          <ModeIcon />
          <div className="flex min-w-px flex-1 flex-col gap-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-px flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <p className="text-[17px] leading-6 font-semibold tracking-[-0.0136px] text-text">
                    {via}
                  </p>
                  <p className="text-[13px] leading-5 tracking-[-0.23px] text-text-secondary">
                    Steepness {averageSteepnessPct(result).toFixed(1)}% · {sidewalkLabel(result)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {stairs ? (
                    <span className="flex items-center gap-1 self-start rounded-[100px] bg-status-caution-bg py-[5px] pr-2.5 pl-2 text-[13px] leading-[normal] font-medium tracking-[-0.08px] whitespace-nowrap text-status-caution">
                      {img("/figma/chip-alert.svg", 14)}
                      {stairs} possible stair{stairs > 1 ? "s" : ""}
                    </span>
                  ) : (
                    <span className="flex h-[26px] items-center gap-1 self-start rounded-full bg-status-yes-bg px-2 py-1 text-[13px] leading-[normal] font-medium tracking-[-0.08px] whitespace-nowrap text-status-yes">
                      {img("/figma/chip-check.svg", 14)}
                      No stairs
                    </span>
                  )}
                  <RoadWorkChip route={result} />
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end justify-center gap-1">
                <p
                  className="flex items-center gap-1 text-[17px] leading-6 font-semibold text-text"
                  aria-label={`About ${rangeLabel(result.summary.durationSec).replace("–", " to ")} ${presetBy(preset)}, estimate`}
                >
                  {img("/figma/wheelchair.svg", 20)}
                  {rangeLabel(result.summary.durationSec)}
                </p>
                <p className="text-[13px] leading-5 tracking-[-0.23px] whitespace-nowrap text-text-secondary">
                  {distanceLabel}
                </p>
              </div>
            </div>
            <LegList id={`route-legs-${id}`} route={result} placeNames={placeNames} />
            {selected && (
              <div className="flex justify-end">
                <button
                  type="button"
                  aria-label={`Start navigation via ${via}`}
                  onClick={() => onStart(id)}
                  className={`pointer-events-auto flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-2.5 text-[13px] leading-5 font-semibold text-text-on-brand hover:bg-brand-hover active:bg-brand-pressed ${focus}`}
                >
                  <NavigationIcon size={16} aria-hidden /> Start navigation
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}

function BlockedWalkCard({
  result,
  limitPct,
  placeNames,
}: {
  result: NotOkResult;
  limitPct: number;
  placeNames: string[];
}) {
  const { title, detail } = routeMessage({ status: "blocked", result }, limitPct, placeNames);
  return (
    <li className="border-b border-line">
      <div className="border-l-[6px] border-surface pt-2.5 pb-4">
        <div className="flex items-start gap-4 py-0.5 pr-[25px] pl-[19px]">
          <ModeIcon />
          <div className="flex min-w-px flex-1 flex-col gap-1.5">
            <p className="text-[17px] leading-6 font-semibold tracking-[-0.0136px] text-text">
              {title}
            </p>
            {detail && (
              <p className="text-[13px] leading-5 tracking-[-0.23px] text-text-secondary">
                {detail}
              </p>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}

/** P5 and P6: pick between route alternatives, with the route options open or closed. */
export function RouteChoicePanel({
  endpoints,
  state,
  selectedId,
  hybridCandidateIndex = 0,
  preset,
  options,
  onOptionsChange,
  optionsOpen,
  onPreview,
  onDetails,
  onStart,
  onPreviewHybrid,
  onOpenHybridDetail,
  onToggleOptions,
  onStartChange,
  onStopChange,
  onAddStop,
  onRemoveStop,
  onReorderStop,
  onSwap,
  onClose,
}: {
  endpoints: RouteEndpoints;
  /** Routes to choose from, or the reason there are none. */
  state: TripRoutesState;
  selectedId: RouteId | null;
  hybridCandidateIndex?: number;
  preset: MobilityPresetId;
  options: RouteOptions;
  onOptionsChange: (o: RouteOptions) => void;
  optionsOpen: boolean;
  /** A mouse resting on a card previews its route on the map; null when it leaves. */
  onPreview: (id: RouteId | null) => void;
  onDetails: (id: RouteId) => void;
  /** Opens the route's details and starts navigation at once. */
  onStart: (id: RouteId) => void;
  onPreviewHybrid?: (index: number | null) => void;
  onOpenHybridDetail?: (index: number) => void;
  onToggleOptions: () => void;
  onStartChange: (e: RouteEndpoint) => void;
  /** `index` counts the stop rows, the destination being the last. */
  onStopChange: (index: number, e: RouteEndpoint) => void;
  onAddStop: () => void;
  onRemoveStop: (index: number) => void;
  /** Moves the stop row at `from` to position `to`; the last row is the destination. */
  onReorderStop: (from: number, to: number) => void;
  onSwap: () => void;
  onClose: () => void;
}) {
  const stops = stopRows(endpoints);
  const placeNames = [endpoints.origin.name, ...stops.map((e) => e.name)];
  const summary = summarizeOptions(options);
  const routes = state.status === "ready" ? state.routes : [];
  const fallback =
    (state.status === "ready" || state.status === "blocked") && state.fallbackReason
      ? walkFallbackNotice(state.fallbackReason, state.straightDistanceM)
      : null;
  const hybridCandidates = state.status === "hybrid" ? state.candidates : [];
  const companionWalk =
    state.status === "hybrid" &&
    state.walkRoute?.status === "OK" &&
    state.walkRoute.segments.length > 0
      ? state.walkRoute
      : null;
  const blockedCompanionWalk =
    state.status === "hybrid" && state.walkRoute && state.walkRoute.status !== "OK"
      ? state.walkRoute
      : null;
  const walkPromoted = isWalkPromoted(state);
  const walkSelected =
    state.status === "hybrid" && selectedId === "recommended" && companionWalk !== null;
  const selectedHybridIndex =
    hybridCandidateIndex >= 0 && hybridCandidateIndex < hybridCandidates.length
      ? hybridCandidateIndex
      : 0;
  const companionWalkList = companionWalk ? (
    <ul aria-label="Walking route">
      <WalkRouteCard
        id="recommended"
        result={companionWalk}
        selected={walkSelected}
        preset={preset}
        placeNames={placeNames}
        onPreview={onPreview}
        onDetails={onDetails}
        onStart={onStart}
      />
    </ul>
  ) : blockedCompanionWalk ? (
    <ul aria-label="Walking route">
      <BlockedWalkCard
        result={blockedCompanionWalk}
        limitPct={overallLimitPct(options)}
        placeNames={placeNames}
      />
    </ul>
  ) : null;
  return (
    <div>
      {/* Phone (Figma M5): no menu or close row; the round back button on the map closes the directions. */}
      <div className="flex items-start justify-between px-4 pt-[25px] pb-2.5 max-md:hidden">
        <Logo />
        <button
          type="button"
          aria-label="Close directions"
          onClick={onClose}
          className={`block ${focus}`}
        >
          {img("/figma/r-x-close24.svg", 24)}
        </button>
      </div>
      <h2 className="sr-only">Directions</h2>
      {/* Phone (Figma M6): with the options open the sheet starts at "Route options"; the fields come back on Close. */}
      <div className={optionsOpen ? "max-md:hidden" : undefined}>
        <Fields
          origin={endpoints.origin}
          stops={stops}
          canSwap={endpoints.origin.name !== "" && !stops.some(isBlank)}
          onStartChange={onStartChange}
          onStopChange={onStopChange}
          onAddStop={onAddStop}
          onRemoveStop={onRemoveStop}
          onReorderStop={onReorderStop}
          onSwap={onSwap}
        />
      </div>

      <div
        className={`flex flex-col gap-4 ${optionsOpen ? "border-b border-line px-[25px] pt-2.5 pb-[25px]" : "border-b-8 border-bg p-4"}`}
      >
        <div className="flex items-start justify-between">
          <h3 className="min-w-px flex-1 text-base leading-[normal] font-medium tracking-[-0.45px] text-text">
            Route options
          </h3>
          <button
            type="button"
            onClick={onToggleOptions}
            aria-expanded={optionsOpen}
            className={link}
          >
            {optionsOpen ? "Close" : "Options"}
          </button>
        </div>
        {optionsOpen ? (
          <OptionsBlock options={options} onChange={onOptionsChange} />
        ) : (
          <div className="flex flex-col gap-2 rounded bg-surface-neutral px-4 py-3 max-md:gap-1.5 max-md:py-2.5">
            <p className="text-[13px] leading-5 tracking-[-0.23px] text-text-secondary">
              {summary.slopes}
            </p>
            <ul aria-label="Selected options" className="flex flex-wrap gap-1.5">
              {summary.chips.map((chip) => (
                <li
                  key={chip}
                  className="rounded-full bg-surface px-2.5 py-0.5 text-[13px] leading-5 font-medium tracking-[-0.08px] text-text"
                >
                  {chip}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {fallback && (
        <div
          role="status"
          className="mx-4 mt-3 rounded-lg border border-line bg-bg px-3 py-2 text-xs leading-[18px] text-text-secondary"
        >
          <p className="font-semibold text-text">{fallback.title}</p>
          <p>{fallback.detail}</p>
        </div>
      )}
      {state.status !== "ready" && state.status !== "hybrid" && (
        <RouteMessage state={state} limitPct={overallLimitPct(options)} placeNames={placeNames} />
      )}
      {walkPromoted && companionWalkList}
      {hybridCandidates.length > 0 && (
        <ul aria-label="Transit routes">
          {hybridCandidates.map((candidate, index) => {
            const selected = !walkSelected && index === selectedHybridIndex;
            const card = hybridChoiceCardView(candidate);
            const statusChip =
              card.accessibilityStatus === "accessible"
                ? {
                    cls: "bg-status-yes-bg text-status-yes",
                    icon: "/figma/chip-check.svg",
                  }
                : card.accessibilityStatus === "blocked"
                  ? {
                      cls: "bg-status-no-bg text-status-no",
                      icon: "/figma/chip-slash.svg",
                    }
                  : {
                      cls: "bg-status-caution-bg text-status-caution",
                      icon: "/figma/chip-alert.svg",
                    };

            return (
              <li key={index} className="border-b border-line">
                <div
                  onPointerEnter={(e) => e.pointerType === "mouse" && onPreviewHybrid?.(index)}
                  onPointerLeave={() => onPreviewHybrid?.(null)}
                  className={`relative border-l-[6px] pt-2.5 pb-4 ${selected ? "border-brand bg-surface-selected" : "border-surface hover:bg-bg"}`}
                >
                  <button
                    type="button"
                    aria-current={selected ? "true" : undefined}
                    aria-label={`Open details for ${card.title}, about ${card.timeLabel.replace("–", " to ")}, ${card.totalDistanceLabel}`}
                    onClick={() => onOpenHybridDetail?.(index)}
                    className={`absolute inset-0 cursor-pointer ${focus}`}
                  />
                  <div className="pointer-events-none relative flex items-start gap-4 py-0.5 pr-[25px] pl-[19px]">
                    <ModeIcon kind={card.badges[0]?.vehicleKind} />
                    <div className="flex min-w-px flex-1 flex-col gap-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-px flex-col gap-4">
                          <div className="flex flex-col gap-1.5">
                            {card.badges.length > 0 && (
                              <div
                                aria-hidden="true"
                                className="flex flex-wrap items-center gap-1.5"
                              >
                                {card.badges.map((badge, badgeIndex) => (
                                  <span key={badgeIndex} className="inline-flex items-center gap-1">
                                    {badgeIndex > 0 && (
                                      <span className="text-xs leading-none text-text-secondary">
                                        →
                                      </span>
                                    )}
                                    {/* The card's mode icon covers a single line; mixed trips mark each one. */}
                                    {card.badges.length > 1 && (
                                      <VehicleKindIcon kind={badge.vehicleKind} />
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
                            )}
                            <p className="text-[17px] leading-6 font-semibold tracking-[-0.0136px] text-text">
                              {card.title}
                            </p>
                            {card.metaLine && (
                              <p className="text-[13px] leading-5 tracking-[-0.23px] text-text-secondary">
                                {card.metaLine}
                              </p>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <span
                              className={`flex h-[26px] items-center gap-1 self-start rounded-full px-2 py-1 text-[13px] leading-[normal] font-medium tracking-[-0.08px] whitespace-nowrap ${statusChip.cls}`}
                            >
                              {img(statusChip.icon, 14)}
                              {card.accessibilityLabel}
                            </span>
                            {card.stairCount > 0 && (
                              <span className="flex items-center gap-1 self-start rounded-[100px] bg-status-caution-bg py-[5px] pr-2.5 pl-2 text-[13px] leading-[normal] font-medium tracking-[-0.08px] whitespace-nowrap text-status-caution">
                                {img("/figma/chip-alert.svg", 14)}
                                {card.stairCount} possible stair{card.stairCount > 1 ? "s" : ""}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-col items-end justify-center gap-1">
                          <p
                            className="flex items-center gap-1 text-[17px] leading-6 font-semibold whitespace-nowrap text-text"
                            aria-label={`About ${card.timeLabel.replace("–", " to ")} ${presetBy(preset)}, estimate`}
                          >
                            {img("/figma/wheelchair.svg", 20)}
                            {card.timeLabel}
                          </p>
                          <p className="text-[13px] leading-5 tracking-[-0.23px] whitespace-nowrap text-text-secondary">
                            {card.totalDistanceLabel}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {!walkPromoted && companionWalkList}
      {routes.length > 0 && (
        <ul aria-label="Routes">
          {routes.map(({ id, result }) => (
            <WalkRouteCard
              key={id}
              id={id}
              result={result}
              selected={id === selectedId}
              preset={preset}
              placeNames={placeNames}
              onPreview={onPreview}
              onDetails={onDetails}
              onStart={onStart}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
