"use client";

import { useEffect, useState } from "react";
import type { ApiPlace } from "./useNearby";

export type PlaceDetails = ApiPlace & {
  fullAddress: string;
  website: string | null;
  phone: string | null;
  photo: { name: string; author: string | null } | null;
};

export type DetailsState = { id: string } & (
  | { status: "error"; message: string }
  | { status: "ready"; place: PlaceDetails; photoUrl: string | null }
);

/** One Place Details request per selected place; null while it loads. Nothing is cached. */
export function usePlaceDetails(id: string | null): DetailsState | null {
  const [loaded, setLoaded] = useState<DetailsState | null>(null);
  const [photo, setPhoto] = useState<{ name: string; url: string } | null>(null);
  const photoName = loaded?.status === "ready" ? (loaded.place.photo?.name ?? null) : null;

  // The photo is fetched once here and shared by the panel and the map popup (one Photos request).
  useEffect(() => {
    if (!photoName) return;
    const ctrl = new AbortController();
    let url: string | undefined;
    fetch(`/api/places/photo?name=${encodeURIComponent(photoName)}`, { signal: ctrl.signal })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob || ctrl.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setPhoto({ name: photoName, url });
      })
      .catch(() => {});
    return () => {
      ctrl.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [photoName]);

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
        setLoaded({ id, status: "ready", place: json.place, photoUrl: null });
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

  if (!id || loaded?.id !== id) return null;
  if (loaded.status === "ready" && photo?.name === photoName)
    return { ...loaded, photoUrl: photo?.url ?? null };
  return loaded;
}
