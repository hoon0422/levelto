"use client";

import { useEffect, useState } from "react";
import type { RouteEndpoint } from "@/lib/routing-client/endpoints";
import type { LatLng } from "@/lib/routing/types";

export const MIN_CHARS = 3;
const DEBOUNCE_MS = 800;

export type Suggestions =
  { status: "error"; message: string } | { status: "ready"; places: RouteEndpoint[] };
type Loaded = { query: string } & Suggestions;

/**
 * Suggestions for what is typed in a route field, from POST /api/places/search (the server proxies Google
 * and takes the quota; nothing is stored here). Returns null while nothing is typed or the answer is pending.
 */
export function usePlaceSuggestions(query: string, bias: LatLng): Suggestions | null {
  const q = query.trim();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const { lat, lng } = bias;
  useEffect(() => {
    if (q.length < MIN_CHARS) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      fetch("/api/places/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q, origin: { lat, lng } }),
        signal: ctrl.signal,
      })
        .then(async (res) => {
          const json = await res.json().catch(() => null);
          if (!res.ok) throw new Error(json?.error?.message ?? `Request failed (${res.status}).`);
          const places: RouteEndpoint[] = (
            json.places as { name: string; address: string; location: LatLng }[]
          ).map((p) => ({ name: p.name, address: p.address || null, location: p.location }));
          setLoaded({ query: q, status: "ready", places });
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
  }, [q, lat, lng]);
  return q.length >= MIN_CHARS && loaded?.query === q ? loaded : null;
}
