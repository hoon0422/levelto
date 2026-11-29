"use client";

import { useState } from "react";
import type { RouteEndpoint } from "@/lib/routing-client/endpoints";
import { PRESET_OPTIONS, presetBy, presetLimitPct } from "@/lib/routing-client/presetOptions";
import {
  averageSteepnessPct,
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

export type RouteChoice = { id: RouteId; result: OkRoute };

/** Origin and destination fields. shortcut: not editable yet (search and swap are not designed), so they are read-only. */
function Fields({ origin, destination }: { origin: RouteEndpoint; destination: RouteEndpoint }) {
  const field = (name: string, label: string) => (
    <div
      role="group"
      aria-label={label}
      className="flex min-w-px flex-1 items-center rounded-lg border border-[#d0d5dd] bg-white px-[13px] py-[9px] text-left text-base leading-6 text-[#101828] shadow-[0_1px_2px_0_rgba(16,24,40,0.05)]"
    >
      {name}
    </div>
  );
  return (
    <div className="relative flex flex-col gap-4 border-b border-[#e3e3e3] px-4 pt-2.5 pb-4">
      <span className="absolute top-[48.5px] left-[24.5px] h-[19px] w-[3px]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/figma/r-dots.svg" alt="" className="size-full" />
      </span>
      <div className="flex items-center gap-4">
        <div className="flex min-w-px flex-1 flex-col gap-2">
          <div className="flex items-center gap-4">
            {img("/figma/r-origin-circle.svg", 20)}
            {field(origin.name, "Start")}
          </div>
          <div className="flex items-center gap-4">
            {img("/figma/r-marker-pin.svg", 20)}
            {field(destination.name, "Destination")}
          </div>
        </div>
        {/* shortcut: swapping the trip is not designed beyond the icon, so it does nothing yet. */}
        <button
          type="button"
          aria-label="Swap start and destination"
          aria-disabled="true"
          className={`block ${focus}`}
        >
          {img("/figma/r-switch-vertical.svg", 20)}
        </button>
      </div>
      <div className="flex w-[188.5px] items-center gap-4">
        {img("/figma/r-plus-circle.svg", 20)}
        {/* shortcut: extra stops are not designed beyond the row, so it does nothing yet. */}
        <button
          type="button"
          aria-disabled="true"
          className={`text-sm leading-6 text-[#222] ${focus}`}
        >
          Add destination
        </button>
      </div>
    </div>
  );
}

function Presets({
  preset,
  onChange,
}: {
  preset: MobilityPresetId;
  onChange: (id: MobilityPresetId) => void;
}) {
  return (
    <ul aria-label="Mobility preset" className="flex items-start">
      {PRESET_OPTIONS.map(({ id, label }) => {
        const active = id === preset;
        return (
          <li key={id} className="flex min-w-px flex-1 rounded-lg">
            <button
              type="button"
              aria-pressed={active}
              onClick={() => onChange(id)}
              className={`flex w-full cursor-pointer flex-col items-center gap-1.5 rounded-lg px-2 ${focus}`}
            >
              <span
                className={`relative size-10 rounded-[20px] ${active ? "bg-[#206ade]" : ""}`}
                aria-hidden
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={active ? "/figma/r-preset-active.svg" : "/figma/r-preset-idle.svg"}
                  alt=""
                  width={20}
                  height={20}
                  className="absolute top-2.5 left-2.5"
                />
              </span>
              <span
                className={`w-full text-center text-xs text-[#101828] ${active ? "leading-[14px] font-semibold" : "leading-5 font-medium"}`}
              >
                {label}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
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
function OptionsBlock({ limitPct, onClose }: { limitPct: number; onClose: () => void }) {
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
      <div className="flex items-start justify-between">
        <h3 className="min-w-px flex-1 text-base leading-6 font-semibold text-[#101828]">
          Route options
        </h3>
        <button type="button" onClick={onClose} className={link}>
          Close
        </button>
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
  onPresetChange,
  optionsOpen,
  onSelect,
  onDetails,
  onToggleOptions,
  onClose,
}: {
  endpoints: { origin: RouteEndpoint; destination: RouteEndpoint };
  /** Routes to choose from, or the reason there are none. */
  state: WalkRoutesState;
  selectedId: RouteId | null;
  preset: MobilityPresetId;
  onPresetChange: (id: MobilityPresetId) => void;
  optionsOpen: boolean;
  onSelect: (id: RouteId) => void;
  onDetails: (id: RouteId) => void;
  onToggleOptions: () => void;
  onClose: () => void;
}) {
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
      <Fields origin={endpoints.origin} destination={endpoints.destination} />

      <div className="flex flex-col gap-4 border-b-8 border-[#f5f5f5] px-4 pt-4 pb-4">
        <Presets preset={preset} onChange={onPresetChange} />
        {optionsOpen ? (
          // keyed by preset so the slider start values follow the chosen preset
          <OptionsBlock key={preset} limitPct={limit} onClose={onToggleOptions} />
        ) : (
          <>
            <div className="flex flex-col gap-2.5 rounded bg-[#f5f5f5] p-4 text-sm leading-5 text-[#655f5f]">
              <p className={trim}>Up to {limit}% uphill</p>
              <p className={trim}>Up to {limit}% downhill</p>
              <p className={trim}>Sidewalks only</p>
              <p className={trim}>No stairs</p>
            </div>
            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={onToggleOptions}
                aria-expanded={false}
                className={link}
              >
                Options
              </button>
            </div>
          </>
        )}
      </div>

      {state.status !== "ready" && <RouteMessage state={state} limitPct={limit} />}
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
