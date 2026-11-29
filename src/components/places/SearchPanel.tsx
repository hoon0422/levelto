"use client";

import { useEffect, useRef, useState } from "react";
import type { PlaceCategory } from "@/app/api/places/nearby/categories";
import { ExploreNearby } from "./HomePanel";
import { durationRangeMin, formatDistance } from "@/components/routing/format";
import type { Access } from "@/lib/scoring";
import { categoryFor } from "@/lib/places/categoryQuery";
import { withinLimit } from "@/lib/places/suggestions";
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
  "flex w-full items-center gap-3 px-3.5 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--primary)]";

/** P2 Search suggestions (Figma 1:3774): the field plus category and place suggestions. */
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

  // Same ranking as the results list: category searches like the P3 default (accessible only),
  // name searches keep every match but rank unknown or inaccessible entrances later.
  const found =
    nearbyReady?.status === "ready"
      ? nearbyReady.places
      : state?.status === "ready"
        ? state.places
        : null;
  const rows: Row[] = found
    ? withinLimit(
        rankNearby(found, origin, Boolean(category)).map(({ p, place }) => ({
          id: p.id,
          name: p.name,
          location: p.location,
          entrance: p.entrance,
          address: place.address,
          distanceM: p.walk.distanceM ?? 0,
          durationSec: p.walk.durationSec ?? 0,
        })),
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
    // Phone (Figma PM2): the search takes the whole screen, with a round field and a back arrow.
    <div
      className="flex flex-col max-md:fixed max-md:inset-0 max-md:z-40 max-md:overflow-y-auto max-md:bg-white"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <div className="p-2.5 max-md:px-4 max-md:pt-3 max-md:pb-0">
        <div className="flex h-11 items-center justify-between rounded-lg border border-[#d0d5dd] bg-white px-[13px] shadow-[0_1px_2px_0_rgba(16,24,40,0.05)] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--primary)] max-md:gap-2.5 max-md:rounded-[22px] max-md:border-0 max-md:bg-[#f2f4f7] max-md:px-4 max-md:shadow-none">
          <button
            type="button"
            aria-label="Back"
            onClick={onClose}
            className="block size-6 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)] md:hidden"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/figma/arrow-left.svg" alt="" width={24} height={24} />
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
            className="min-w-0 flex-1 bg-transparent text-base leading-6 text-[#667085] outline-none placeholder:text-[#667085] max-md:text-[#101828]"
          />
          <div className="flex items-center gap-5 max-md:gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/figma/search-lg.svg" alt="" width={20} height={20} />
            {value && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setValue("");
                  inputRef.current?.focus();
                }}
                className="block size-5 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/figma/x-close.svg" alt="" width={20} height={20} />
              </button>
            )}
          </div>
        </div>
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
      {q.length === 0 && (
        <div className="mt-4">
          <ExploreNearby onSelectCategory={onSelectCategory} />
        </div>
      )}
      {(categoryRow || rows.length > 0) && (
        <ul
          id="search-suggestions"
          className="overflow-hidden rounded-[10px] border border-[#eaecf0] bg-white max-md:mt-3 [&>li+li]:border-t [&>li+li]:border-[#eaecf0]"
        >
          {categoryRow && (
            <li>
              <button
                type="button"
                onClick={() => onSelectCategory(categoryRow.category)}
                className={`${rowClass} bg-[#f9fafb]`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/figma/icon-search.svg" alt="" width={20} height={20} />
                <span className="flex min-w-0 flex-1 flex-col text-sm leading-5">
                  <span className="font-semibold text-[#101828]">{categoryRow.label} near you</span>
                  <span className="text-[#475467]">Sorted by easiest to reach</span>
                </span>
              </button>
            </li>
          )}
          {rows.map((r) => {
            const { lo, hi } = durationRangeMin(r.durationSec);
            return (
              <li key={r.id}>
                <button type="button" onClick={() => onSelectPlace(r)} className={rowClass}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/figma/icon-pin.svg" alt="" width={20} height={20} />
                  <span className="flex min-w-0 flex-1 flex-col text-sm leading-5">
                    <span className="font-semibold text-[#101828]">{r.name}</span>
                    <span className="text-[#475467]">
                      {r.address} · {formatDistance(r.distanceM)}
                    </span>
                  </span>
                  <span className="text-sm leading-5 font-medium whitespace-nowrap text-[#101828]">
                    {lo === hi ? `${lo} min` : `${lo}–${hi} min`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
