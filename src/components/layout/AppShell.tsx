"use client";

import { useState } from "react";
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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Category typed in the search field; the nearby search is shared by the suggestions and the results.
  const [queryCategory, setQueryCategory] = useState<PlaceCategory | null>(null);
  const nearby = useNearby(origin, category ?? queryCategory);

  return (
    <div className="flex h-dvh flex-col-reverse md:flex-row">
      <section
        aria-label="Results"
        className="panel-scroll min-h-0 flex-[2] overflow-y-auto bg-white md:w-[400px] md:flex-none"
      >
        {category ? (
          <>
            <ResultsBar
              category={category}
              onBack={() => {
                setCategory(null);
                setSelectedId(null);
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
              onSelect={setSelectedId}
              onRanked={setRanked}
            />
          </>
        ) : searching ? (
          <SearchPanel
            origin={origin}
            nearby={nearby}
            onCategoryQuery={setQueryCategory}
            onClose={() => setSearching(false)}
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
            <PlaceMarkers places={ranked} selectedId={selectedId} onSelect={setSelectedId} />
          )}
        </MapShell>
        {category && <PinKey />}
      </div>
    </div>
  );
}
