"use client";

import { useEffect, useState } from "react";
import type { ApiPlace } from "./useNearby";

export type PlaceDetails = ApiPlace & {
  fullAddress: string;
  website: string | null;
  phone: string | null;
  photo: { name: string; author: string | null } | null;
};

type State = { id: string } & (
  { status: "error"; message: string } | { status: "ready"; place: PlaceDetails }
);

/** One Place Details request per selected place; null while it loads. Nothing is cached. */
export function usePlaceDetails(id: string | null): State | null {
  const [loaded, setLoaded] = useState<State | null>(null);

  useEffect(() => {
    if (!id) return;
    const ctrl = new AbortController();
    fetch("/api/places/details", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
      signal: ctrl.signal,
    })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok) throw new Error(json?.error?.message ?? `Request failed (${res.status}).`);
        setLoaded({ id, status: "ready", place: json.place });
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        setLoaded({
          id,
          status: "error",
          message: e instanceof Error ? e.message : "Could not load place details.",
        });
      });
    return () => ctrl.abort();
  }, [id]);

  return id && loaded?.id === id ? loaded : null;
}
