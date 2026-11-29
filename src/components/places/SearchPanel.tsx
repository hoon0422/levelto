"use client";

import { useEffect, useState } from "react";
import type { PlaceCategory } from "@/app/api/places/nearby/categories";
import { ExploreNearby } from "./HomePanel";
import { durationRangeMin, formatDistance } from "@/components/routing/format";
import { estimateWalk } from "@/lib/scoring";
import type { LatLng } from "@/lib/routing/types";

const MIN_CHARS = 3;
const DEBOUNCE_MS = 800;

// Typed words that offer a category row (client only, no request).
const CATEGORY_WORDS: { category: PlaceCategory; label: string; words: string[] }[] = [
  { category: "cafe", label: "Cafés", words: ["cafe", "cafes", "coffee"] },
  { category: "restaurant", label: "Restaurants", words: ["restaurant", "restaurants", "food"] },
];

type Suggestion = { id: string; name: string; address: string; location: LatLng };
type Loaded = { query: string } & (
  { status: "error"; message: string } | { status: "ready"; places: Suggestion[] }
);

const strip = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const rowClass =
  "flex w-full items-center gap-3 px-3.5 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--primary)]";

/** P2 Search suggestions (Figma 1:3774): the field plus category and place suggestions. */
export function SearchPanel({
  origin,
  onSelectCategory,
  onClose,
}: {
  origin: LatLng;
  onSelectCategory: (c: PlaceCategory) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const q = value.trim();

  // One request per pause in typing, only from 3 characters; a new keystroke cancels the previous one.
  useEffect(() => {
    if (q.length < MIN_CHARS) return;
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
  }, [q, origin]);

  const state = q.length >= MIN_CHARS && loaded?.query === q ? loaded : null;
  const nq = strip(q);
  const categoryRow =
    nq.length >= 2 ? CATEGORY_WORDS.find((c) => c.words.some((w) => w.startsWith(nq))) : undefined;

  let status = "";
  if (q.length >= MIN_CHARS) {
    if (!state) status = "Searching.";
    else if (state.status === "error") status = state.message;
    else status = `${state.places.length} suggestions.`;
  }

  return (
    <div className="flex flex-col" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="p-2.5">
        <div className="flex h-11 items-center justify-between rounded-lg border border-[#d0d5dd] bg-white px-3.5 shadow-[0_1px_2px_0_rgba(16,24,40,0.05)] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--primary)]">
          <input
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
            className="min-w-0 flex-1 bg-transparent text-base leading-6 text-[#667085] outline-none placeholder:text-[#667085]"
          />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/figma/search-lg.svg" alt="" width={20} height={20} />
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
      {(categoryRow || (state?.status === "ready" && state.places.length > 0)) && (
        <ul
          id="search-suggestions"
          className="overflow-hidden rounded-[10px] border border-[#eaecf0] bg-white [&>li+li]:border-t [&>li+li]:border-[#eaecf0]"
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
          {state?.status === "ready" &&
            state.places.map((p) => {
              const walk = estimateWalk(origin, p.location);
              const { lo, hi } = durationRangeMin(walk.durationSec ?? 0);
              return (
                <li key={p.id}>
                  {/* shortcut: selecting a place opens P4 (place selected), not built yet, so this does nothing. */}
                  <button type="button" aria-disabled="true" className={rowClass}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/figma/icon-pin.svg" alt="" width={20} height={20} />
                    <span className="flex min-w-0 flex-1 flex-col text-sm leading-5">
                      <span className="font-semibold text-[#101828]">{p.name}</span>
                      <span className="text-[#475467]">
                        {p.address} · {formatDistance(walk.distanceM ?? 0)}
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
