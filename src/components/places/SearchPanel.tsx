"use client";

import { useEffect, useRef, useState } from "react";
import type { PlaceCategory } from "@/app/api/places/nearby/categories";
import { ExploreNearby } from "./HomePanel";
import { durationRangeMin, formatDistance } from "@/components/routing/format";
import { estimateWalk, type Access } from "@/lib/scoring";
import { categoryFor } from "@/lib/places/categoryQuery";
import { capSuggestions, shouldShowWalkTime } from "@/lib/places/suggestions";
import { rankNearby, type Nearby } from "./useNearby";
import type { LatLng } from "@/lib/routing/types";
import type { SelectedPlace } from "./PlaceList";

const MIN_CHARS = 3;
const DEBOUNCE_MS = 800;

type Suggestion = {
  id: string;
  name: string;
  address: string;
  location: LatLng;
  entrance: Access;
  washroom: Access;
};
type Loaded = { query: string } & (
  { status: "error"; message: string } | { status: "ready"; places: Suggestion[] }
);

type Row = SelectedPlace & { address: string; distanceM: number; durationSec: number };

const rowClass =
  "flex w-full gap-3 px-3.5 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-focus";
const titleClass = "text-sm leading-5 font-semibold tracking-[-0.08px] text-text";
const subClass = "text-[13px] leading-5 tracking-[-0.23px] text-text-secondary";

/** Search suggestions (Figma A2 desktop, M2 phone): the field plus category and place suggestions. */
export function SearchPanel({
  origin,
  nearby,
  onCategoryQuery,
  onSelectCategory,
  onSelectPlace,
  onClose,
}: {
  origin: LatLng;
  /** Shared nearby search for the category being typed (same data as the results list). */
  nearby: Nearby | null;
  onCategoryQuery: (c: PlaceCategory | null) => void;
  onSelectCategory: (c: PlaceCategory) => void;
  onSelectPlace: (p: SelectedPlace) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const q = value.trim();
  const inputRef = useRef<HTMLInputElement>(null);

  // One request per pause in typing, only from 3 characters; a new keystroke cancels the previous one.
  const categoryRow = categoryFor(q);
  const category = q.length >= MIN_CHARS ? categoryRow?.category : undefined;

  // A category word is answered by the nearby search shared with the results list, not by text search.
  useEffect(() => {
    if (!category) return onCategoryQuery(null);
    const timer = setTimeout(() => onCategoryQuery(category), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [category, onCategoryQuery]);
  useEffect(() => () => onCategoryQuery(null), [onCategoryQuery]);

  useEffect(() => {
    if (q.length < MIN_CHARS || category) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      fetch("/api/places/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q, origin }),
        signal: ctrl.signal,
      })
        .then(async (res) => {
          const json = await res.json().catch(() => null);
          if (!res.ok) throw new Error(json?.error?.message ?? `Request failed (${res.status}).`);
          setLoaded({ query: q, status: "ready", places: json.places });
        })
        .catch((e: unknown) => {
          if (ctrl.signal.aborted) return;
          setLoaded({
            query: q,
            status: "error",
            message: e instanceof Error ? e.message : "Could not load suggestions.",
          });
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q, origin, category]);

  const state = q.length >= MIN_CHARS && !category && loaded?.query === q ? loaded : null;
  const nearbyReady = category && nearby?.category === category ? nearby : null;

  // Category searches keep nearby accessibility-first ordering (without dropping unverified places);
  // text searches preserve the server's Toronto-only famous-first, then nearby ranking.
  const rows: Row[] =
    nearbyReady?.status === "ready"
      ? capSuggestions(
          rankNearby(nearbyReady.places, origin, false).map(({ p, place }) => ({
            id: p.id,
            name: p.name,
            location: p.location,
            entrance: p.entrance,
            address: place.address,
            distanceM: p.walk.distanceM ?? 0,
            durationSec: p.walk.durationSec ?? 0,
          })),
        )
      : state?.status === "ready"
        ? capSuggestions(
            state.places.map((place) => {
              const walk = estimateWalk(origin, place.location);
              return {
                id: place.id,
                name: place.name,
                location: place.location,
                entrance: place.entrance,
                address: place.address,
                distanceM: walk.distanceM ?? 0,
                durationSec: walk.durationSec ?? 0,
              };
            }),
          )
        : [];

  const result = category ? nearbyReady : state;
  let status = "";
  if (q.length >= MIN_CHARS) {
    if (!result) status = "Searching.";
    else if (result.status === "error") status = result.message;
    else status = `${rows.length} suggestions.`;
  }

  return (
    // Phone (Figma M2): the search takes the whole screen, with a round field and a back arrow.
    <div
      className="flex flex-col max-md:fixed max-md:inset-0 max-md:z-40 max-md:overflow-y-auto max-md:bg-white"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <div className="p-2.5 max-md:px-4 max-md:pt-[max(12px,env(safe-area-inset-top))] max-md:pb-0.5">
        <div className="flex items-center justify-between rounded-lg border border-line-control bg-surface px-3.5 py-2.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-focus max-md:h-12 max-md:gap-2.5 max-md:rounded-3xl max-md:border-0 max-md:px-4 max-md:py-0 max-md:shadow-floating">
          <button
            type="button"
            aria-label="Back"
            onClick={onClose}
            className="block size-[22px] shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-focus md:hidden"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/figma/arrow-left.svg" alt="" width={22} height={22} />
          </button>
          <input
            ref={inputRef}
            autoFocus
            type="text"
            role="combobox"
            aria-expanded
            aria-controls="search-suggestions"
            aria-autocomplete="list"
            aria-label="Search a place or address"
            placeholder="Search a place or address"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-base leading-6 text-text outline-none placeholder:text-text-placeholder max-md:leading-[normal] max-md:font-medium max-md:tracking-[-0.43px]"
          />
          <div className="flex items-center gap-5 max-md:gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/figma/search-lg.svg"
              alt=""
              width={20}
              height={20}
              className="max-md:hidden"
            />
            {value && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setValue("");
                  inputRef.current?.focus();
                }}
                className="block size-5 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-focus max-md:size-[22px]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/figma/x-close.svg" alt="" className="size-full" />
              </button>
            )}
          </div>
        </div>
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
      {q.length === 0 && (
        <div className="mt-4 bg-bg">
          <ExploreNearby onSelectCategory={onSelectCategory} />
        </div>
      )}
      {(categoryRow || rows.length > 0) && (
        <div className="px-4 py-2.5">
          <ul
            id="search-suggestions"
            className="overflow-hidden rounded-[10px] border border-line bg-surface [&>li+li]:border-t [&>li+li]:border-line"
          >
            {categoryRow && (
              <li>
                <button
                  type="button"
                  onClick={() => onSelectCategory(categoryRow.category)}
                  className={`${rowClass} items-center bg-surface-selected`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/figma/icon-search.svg"
                    alt=""
                    width={20}
                    height={20}
                    className="shrink-0"
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className={titleClass}>{categoryRow.label} near you</span>
                    <span className={subClass}>Sorted by easiest to reach</span>
                  </span>
                </button>
              </li>
            )}
            {rows.map((r) => {
              const showWalk = shouldShowWalkTime(r.durationSec);
              const { lo, hi } = durationRangeMin(r.durationSec);
              return (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => onSelectPlace(r)}
                    className={`${rowClass} items-start`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src="/figma/icon-pin.svg"
                      alt=""
                      width={20}
                      height={20}
                      className="shrink-0"
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className={titleClass}>{r.name}</span>
                      <span className={subClass}>
                        {r.address
                          ? `${r.address} · ${formatDistance(r.distanceM)}`
                          : formatDistance(r.distanceM)}
                      </span>
                    </span>
                    {showWalk && (
                      <span className={`${subClass} font-medium whitespace-nowrap`}>
                        {lo === hi ? `${lo} min` : `${lo}–${hi} min`}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
