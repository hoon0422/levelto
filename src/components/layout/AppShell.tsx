"use client";

import { useRef, useState } from "react";
import { PlaceDetailsPanel } from "@/components/places/PlaceDetailsPanel";
import { PlaceHoverCard, PlaceTooltip } from "@/components/places/PlaceTooltip";
import { usePlaceDetails } from "@/components/places/usePlaceDetails";
import { MapShell } from "@/components/map/MapShell";
import { PinKey } from "@/components/map/PinKey";
import { SearchPanel } from "@/components/places/SearchPanel";
import { HomePanel } from "@/components/places/HomePanel";
import { PlaceMarkers } from "@/components/places/PlaceMarkers";
import { ResultsBar } from "@/components/places/ResultsBar";
import type { PlaceCategory } from "@/app/api/places/nearby/categories";
import { PlaceList, type SelectedPlace } from "@/components/places/PlaceList";
import { useNearby } from "@/components/places/useNearby";
import type { LatLng } from "@/lib/routing/types";

const BLOOR_YONGE: LatLng = { lat: 43.6709, lng: -79.3857 };

/** App state and layout: results panel first in DOM (keyboard/screen reader), map shown on top on mobile. */
export function AppShell() {
  const [origin] = useState<LatLng>(BLOOR_YONGE); // origin picker comes later
  const [category, setCategory] = useState<PlaceCategory | null>(null);
  const [searching, setSearching] = useState(false);
  const [ranked, setRanked] = useState<SelectedPlace[]>([]);
  const [selected, setSelected] = useState<SelectedPlace | null>(null);
  // Category typed in the search field; the nearby search is shared by the suggestions and the results.
  const [queryCategory, setQueryCategory] = useState<PlaceCategory | null>(null);
  const nearby = useNearby(origin, category ?? queryCategory);
  // Card above the pin can be closed to see more of the map; a new selection opens it again.
  const [closedId, setClosedId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  // Show the preview only after the pointer rests on a pin, so passing over pins does not flicker.
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onHover = (id: string | null) => {
    clearTimeout(hoverTimer.current);
    if (id) hoverTimer.current = setTimeout(() => setHoverId(id), 250);
    else setHoverId(null);
  };
  const details = usePlaceDetails(selected?.id ?? null);
  const selectedId = selected?.id ?? null;
  // Hover preview uses the nearby data already loaded, so it costs no Google request.
  const hoverPlace =
    hoverId && hoverId !== selectedId && nearby?.status === "ready"
      ? nearby.places.find((p) => p.id === hoverId)
      : undefined;
  // Cards and pins pick from the ranked list; search rows pass the whole place.
  const selectById = (id: string) => setSelected(ranked.find((p) => p.id === id) ?? null);

  return (
    <div className="flex h-dvh flex-col-reverse md:flex-row">
      <section
        aria-label="Results"
        className="panel-scroll min-h-0 flex-[2] overflow-y-auto bg-white md:w-[400px] md:flex-none"
      >
        {selected ? (
          <PlaceDetailsPanel
            origin={origin}
            selected={selected}
            details={details}
            onBack={() => setSelected(null)}
            onClose={() => {
              setSelected(null);
              setCategory(null);
            }}
            onOpenSearch={() => {
              setSelected(null);
              setCategory(null);
              setSearching(true);
            }}
          />
        ) : category ? (
          <>
            <ResultsBar
              category={category}
              onBack={() => {
                setCategory(null);
              }}
              onOpenSearch={() => {
                setCategory(null);
                setSearching(true);
              }}
            />
            <PlaceList
              origin={origin}
              state={nearby}
              selectedId={selectedId}
              onSelect={selectById}
              onRanked={setRanked}
            />
          </>
        ) : searching ? (
          <SearchPanel
            origin={origin}
            nearby={nearby}
            onCategoryQuery={setQueryCategory}
            onClose={() => setSearching(false)}
            onSelectPlace={(p) => {
              setSearching(false);
              setSelected(p);
            }}
            onSelectCategory={(c) => {
              setSearching(false);
              setCategory(c);
            }}
          />
        ) : (
          <HomePanel onSelectCategory={setCategory} onOpenSearch={() => setSearching(true)} />
        )}
      </section>
      <div className="relative min-h-0 flex-[3] md:flex-1">
        <MapShell center={origin}>
          {category && (
            <PlaceMarkers
              places={ranked}
              selectedId={selectedId}
              onSelect={selectById}
              onHover={onHover}
            />
          )}
          {hoverPlace && <PlaceHoverCard place={hoverPlace} />}
          {selected && (
            <PlaceTooltip
              selected={selected}
              details={details?.status === "ready" && closedId !== selected.id ? details : null}
              onClose={() => setClosedId(selected.id)}
              inList={Boolean(category) && ranked.some((p) => p.id === selected.id)}
            />
          )}
        </MapShell>
        {(category || selected) && <PinKey />}
      </div>
    </div>
  );
}
