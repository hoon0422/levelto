"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import {
  isBlank,
  MAX_STOPS,
  stopRows,
  type RouteEndpoint,
  type RouteEndpoints,
} from "@/lib/routing-client/endpoints";
import type { LatLng } from "@/lib/routing/types";
import { MIN_CHARS, usePlaceSuggestions } from "./usePlaceSuggestions";
import { presetBy, presetLimitPct } from "@/lib/routing-client/presetOptions";
import {
  averageSteepnessPct,
  legSummaries,
  rangeLabel,
  sidewalkLabel,
  stairCount,
  viaName,
  type OkRoute,
} from "@/lib/routing-client/routeView";
import type { MobilityPresetId } from "@/lib/routing/types";
import { RouteMessage } from "./RouteMessage";
import type { RouteId, WalkRoutesState } from "./useWalkRoutes";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]";
const trim = "[text-box:trim-both_cap_alphabetic]";
/** Figma text boxes are cut to the cap height; the 1px border sits inside, so padding is 1px smaller. */
const link = `cursor-pointer text-sm leading-6 font-bold text-[#206ade] ${focus}`;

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

/** Time and distance of each leg of a multi-stop route, as text. */
function LegList({ route, placeNames }: { route: OkRoute; placeNames: string[] }) {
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
          aria-controls="route-legs"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(!open);
          }}
          className={`self-start ${link}`}
        >
          {open ? "Hide legs" : "Show legs"}
        </button>
      )}
      <ul
        id="route-legs"
        aria-label="Legs"
        hidden={folded && !open}
        className="flex flex-col gap-1.5 text-sm leading-5 font-medium text-[#655f5f]"
      >
        {legs.map((leg, i) => (
          <li key={i} className="flex items-start justify-between gap-3">
            <span className="min-w-px flex-1 break-words">
              <LegTitle from={leg.from} to={leg.to} />
            </span>
            <span className="shrink-0 whitespace-nowrap">
              {leg.time} · {Math.round(leg.distanceM)} m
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
        className={`w-full rounded-lg border border-[#d0d5dd] bg-white py-[9px] pl-[13px] text-left text-base leading-6 text-[#101828] shadow-[0_1px_2px_0_rgba(16,24,40,0.05)] ${padEnd ? "pr-10" : "pr-[13px]"} ${focus}`}
      />
      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
      <ul
        id={listId}
        role="listbox"
        aria-label={`${label} suggestions`}
        hidden={!open}
        className="absolute top-full right-0 left-0 z-10 mt-1 max-h-64 overflow-y-auto rounded-lg border border-[#eaecf0] bg-white shadow-[0_4px_12px_rgba(16,24,40,0.12)]"
      >
        {places.map((p, i) => (
          <li
            key={`${p.name}-${p.location.lat}-${p.location.lng}`}
            id={`${id}-opt-${i}`}
            role="option"
            aria-selected={i === active}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(p)}
            className={`cursor-pointer px-3 py-2 text-sm leading-5 ${i === active ? "bg-[#eff4ff]" : ""}`}
          >
            <span className="block font-semibold text-[#101828]">{p.name}</span>
            {p.address && <span className="block text-[#655f5f]">{p.address}</span>}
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
      className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[#1b58b9] text-xs leading-none font-bold text-white"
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
  onSwap,
}: {
  origin: RouteEndpoint;
  stops: RouteEndpoint[];
  canSwap: boolean;
  onStartChange: (e: RouteEndpoint) => void;
  onStopChange: (index: number, e: RouteEndpoint) => void;
  onAddStop: () => void;
  onRemoveStop: (index: number) => void;
  onSwap: () => void;
}) {
  // Where focus goes after the rows change: a new row gets it so you can type at once; after a removal it
  // moves to the row before, so it is never lost with the button that was pressed.
  const pendingFocus = useRef<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    if (pendingFocus.current) document.getElementById(pendingFocus.current)?.focus();
    pendingFocus.current = null;
  }, [stops.length]);
  const last = stops.length - 1;
  const labelOf = (i: number) => (i === last ? "Destination" : `Stop ${i + 1}`);
  return (
    <div className="relative flex flex-col gap-4 border-b border-[#e3e3e3] px-4 pt-2.5 pb-4">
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
          {stops.map((stop, i) => (
            <div key={i} className="relative flex items-center gap-4">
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
                  aria-label={`Remove ${labelOf(i).toLowerCase()}${stop.name ? `, ${stop.name}` : ""}`}
                  onClick={() => {
                    pendingFocus.current = `route-stop-${Math.max(0, i - 1)}`;
                    setAnnouncement(`${labelOf(i)} removed.`);
                    onRemoveStop(i);
                  }}
                  className={`absolute top-1/2 right-2 flex size-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-[#475467] hover:bg-[#f2f4f7] ${focus}`}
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
          className={`flex w-[188.5px] cursor-pointer items-center gap-4 text-left text-sm leading-6 text-[#222] ${focus}`}
        >
          {img("/figma/r-plus-circle.svg", 20)}
          Add destination
        </button>
      ) : (
        <p className="flex items-center gap-4 text-sm leading-6 text-[#655f5f]">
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
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
  radio?: boolean;
  name?: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2">
      <span className="flex items-center justify-center pt-0.5">
        <input
          type={radio ? "radio" : "checkbox"}
          name={name}
          checked={checked}
          onChange={onChange}
          className={`peer sr-only`}
        />
        <span
          aria-hidden
          className={`relative block size-4 border border-[#d0d5dd] bg-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--primary)] ${radio ? "rounded-lg" : "rounded"} ${checked ? "border-[#206ade] bg-[#eff4ff]" : ""}`}
        >
          {checked && radio && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src="/figma/r-p6-radio-checked.svg"
              alt=""
              className="absolute -inset-px size-[calc(100%+2px)]"
            />
          )}
          {checked && !radio && (
            <span className="absolute inset-0 flex items-center justify-center text-[11px] leading-none font-bold text-[#206ade]">
              ✓
            </span>
          )}
        </span>
      </span>
      <span className="text-sm leading-5 font-medium text-[#344054]">{label}</span>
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
      <p className="text-sm leading-6 text-[#655f5f]">{label}</p>
      <div className="relative h-6 w-full">
        <div className="absolute top-2 right-0 left-0 h-2 rounded bg-[#eaecf0]" />
        <div
          className="absolute top-2 left-0 h-2 rounded bg-[#206ade]"
          style={{ width: `${pct}%` }}
        />
        <span
          aria-hidden
          className="absolute top-1 size-4 -translate-x-1/2 rounded-xl border-[1.5px] border-[#206ade] bg-white"
          style={{ left: `${pct}%` }}
        />
        <input
          type="range"
          min={0}
          max={max}
          step={0.01}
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

/**
 * P6 Route options. shortcut: the choices are kept on screen only; routes ignore them until the
 * request type carries limits and preferences (WalkRouteRequest has only a preset).
 */
function OptionsBlock({ limitPct }: { limitPct: number }) {
  const [avoid, setAvoid] = useState({ stairs: false, roadWork: false, curbs: false });
  const [prefer, setPrefer] = useState("shortest");
  const [up, setUp] = useState<number>(limitPct);
  const [down, setDown] = useState<number>(limitPct);
  const pct = (n: number) => `${Number(n.toFixed(2))}%`;
  const toggle = (k: keyof typeof avoid) => setAvoid((a) => ({ ...a, [k]: !a[k] }));
  return (
    <>
      <div className="flex flex-col gap-2.5 rounded bg-[#f5f5f5] p-4 text-sm leading-5 text-[#655f5f]">
        <p className={trim}>Maximum uphill steepness: {pct(up)}</p>
        <p className={trim}>Maximum downhill steepness: {pct(down)}</p>
        <p className={trim}>Sidewalks only</p>
        <p className={trim}>Avoid stairs</p>
      </div>
      <div className="flex gap-4">
        <fieldset className="flex min-w-px flex-1 flex-col gap-4">
          <legend className="text-sm leading-6 font-semibold text-[#101828]">Avoid</legend>
          <Checkbox label="Stairs" checked={avoid.stairs} onChange={() => toggle("stairs")} />
          <Checkbox
            label="Road work zones"
            checked={avoid.roadWork}
            onChange={() => toggle("roadWork")}
          />
          <Checkbox label="Raised curbs" checked={avoid.curbs} onChange={() => toggle("curbs")} />
        </fieldset>
        <fieldset className="flex min-w-px flex-1 flex-col gap-4">
          <legend className="text-sm leading-6 font-semibold text-[#101828]">Prefer</legend>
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
              onChange={() => setPrefer(id)}
            />
          ))}
        </fieldset>
      </div>
      <h3 className="text-sm leading-6 font-semibold text-[#101828]">Steepness</h3>
      {/* shortcut: slider ranges are chosen so the handles sit where the frame draws them (25% and 47%). */}
      <Slider
        label={`Maximum uphill steepness: ${pct(up)}`}
        value={up}
        max={33.32}
        onChange={setUp}
        valueText={pct(up)}
      />
      <Slider
        label={`Maximum downhill steepness: ${pct(down)}`}
        value={down}
        max={21.25}
        onChange={setDown}
        valueText={pct(down)}
      />
    </>
  );
}

/** P5 and P6: pick between route alternatives, with the route options open or closed. */
export function RouteChoicePanel({
  endpoints,
  state,
  selectedId,
  preset,
  optionsOpen,
  onSelect,
  onDetails,
  onToggleOptions,
  onStartChange,
  onStopChange,
  onAddStop,
  onRemoveStop,
  onSwap,
  onClose,
}: {
  endpoints: RouteEndpoints;
  /** Routes to choose from, or the reason there are none. */
  state: WalkRoutesState;
  selectedId: RouteId | null;
  preset: MobilityPresetId;
  optionsOpen: boolean;
  onSelect: (id: RouteId) => void;
  onDetails: (id: RouteId) => void;
  onToggleOptions: () => void;
  onStartChange: (e: RouteEndpoint) => void;
  /** `index` counts the stop rows, the destination being the last. */
  onStopChange: (index: number, e: RouteEndpoint) => void;
  onAddStop: () => void;
  onRemoveStop: (index: number) => void;
  onSwap: () => void;
  onClose: () => void;
}) {
  const stops = stopRows(endpoints);
  const placeNames = [endpoints.origin.name, ...stops.map((e) => e.name)];
  const limit = presetLimitPct(preset);
  const routes = state.status === "ready" ? state.routes : [];
  return (
    <div>
      <div className="flex items-start justify-between px-4 pt-[25px] pb-2.5">
        {/* shortcut: the menu has no design beyond the icon, so it does nothing yet. */}
        <button type="button" aria-label="Menu" aria-disabled="true" className={`block ${focus}`}>
          {img("/figma/r-menu.svg", 24)}
        </button>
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
      <Fields
        origin={endpoints.origin}
        stops={stops}
        canSwap={endpoints.origin.name !== "" && !stops.some(isBlank)}
        onStartChange={onStartChange}
        onStopChange={onStopChange}
        onAddStop={onAddStop}
        onRemoveStop={onRemoveStop}
        onSwap={onSwap}
      />

      <div className="flex flex-col gap-4 border-b-8 border-[#f5f5f5] px-4 pt-4 pb-4">
        <div className="flex items-start justify-between">
          <h3 className="min-w-px flex-1 text-base leading-6 font-semibold text-[#101828]">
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
          <OptionsBlock limitPct={limit} />
        ) : (
          <div className="flex flex-col gap-2.5 rounded bg-[#f5f5f5] p-4 text-sm leading-5 text-[#655f5f]">
            <p className={trim}>Up to {limit}% uphill</p>
            <p className={trim}>Up to {limit}% downhill</p>
            <p className={trim}>Sidewalks only</p>
            <p className={trim}>No stairs</p>
          </div>
        )}
      </div>

      {state.status !== "ready" && (
        <RouteMessage state={state} limitPct={limit} placeNames={placeNames} />
      )}
      <div role="radiogroup" aria-label="Routes">
        {routes.map(({ id, result }) => {
          const selected = id === selectedId;
          const stairs = stairCount(result);
          return (
            <div key={id} className="border-b border-[#e3e3e3]">
              <div
                role="radio"
                aria-checked={selected}
                tabIndex={selected ? 0 : -1}
                onClick={() => onSelect(id)}
                onKeyDown={(e) => {
                  if (e.key === " " || e.key === "Enter") {
                    e.preventDefault();
                    onSelect(id);
                  }
                }}
                className={`flex cursor-pointer gap-4 border-l-[6px] pt-2.5 pr-[25px] pb-4 pl-4 ${selected ? "border-[#206ade]" : "border-white"} ${focus}`}
              >
                {/* self-start: as a flex item the image would stretch to the card height and squash the circle */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/figma/r-route-radio.svg"
                  alt=""
                  width={24}
                  height={24}
                  className="shrink-0 self-start"
                />
                <div className="flex min-w-px flex-1 flex-col gap-2.5">
                  <div className="flex items-start justify-between">
                    <div className="flex flex-col gap-2.5">
                      <p className="text-base leading-6 font-semibold whitespace-nowrap text-[#222]">
                        {viaName(result)}
                      </p>
                      <div className="flex flex-col gap-2 text-sm leading-5 font-medium text-[#655f5f]">
                        <p className={trim}>Steepness {averageSteepnessPct(result).toFixed(1)}%</p>
                        <p className={trim}>{sidewalkLabel(result)}</p>
                        <p className={`${trim} ${stairs ? "text-[#757575]" : "font-bold"}`}>
                          {stairs ? (
                            <>
                              <span className="font-bold">{stairs} </span>possible stair
                              {stairs > 1 ? "s" : ""}
                            </>
                          ) : (
                            "No stairs"
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="flex w-[168px] flex-col items-end justify-center text-sm leading-6">
                      <p
                        className="flex items-center gap-1 font-semibold text-[#222]"
                        aria-label={`About ${rangeLabel(result.summary.durationSec).replace("–", " to ")} ${presetBy(preset)}, estimate`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src="/figma/wheelchair.png"
                          alt=""
                          className="pointer-events-none h-[19.089px] w-[15.365px] object-cover"
                        />
                        {rangeLabel(result.summary.durationSec)}
                      </p>
                      <p className="font-medium text-[#655f5f]">
                        {Math.round(result.summary.distanceM)} m
                      </p>
                    </div>
                  </div>
                  <LegList route={result} placeNames={placeNames} />
                  {selected && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDetails(id);
                      }}
                      className={`self-start ${link}`}
                    >
                      Details<span className="sr-only"> for {viaName(result)}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
