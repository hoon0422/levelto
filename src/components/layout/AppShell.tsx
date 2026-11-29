"use client";

import { useRef, useState } from "react";
import { AdvancedMarker, AdvancedMarkerAnchorPoint } from "@vis.gl/react-google-maps";
import { ArrowLeft } from "lucide-react";
import { PlaceDetailsPanel } from "@/components/places/PlaceDetailsPanel";
import { PlaceHoverCard, PlaceTooltip } from "@/components/places/PlaceTooltip";
import { usePlaceDetails } from "@/components/places/usePlaceDetails";
import { MapShell } from "@/components/map/MapShell";
import { PinKey } from "@/components/map/PinKey";
import { RouteLayer } from "@/components/map/RouteLayer";
import { SearchPanel } from "@/components/places/SearchPanel";
import { HomePanel } from "@/components/places/HomePanel";
import { Pin, PlaceMarkers } from "@/components/places/PlaceMarkers";
import { ResultsBar } from "@/components/places/ResultsBar";
import { RouteDetail } from "@/components/routing/RouteDetail";
import type { PlaceCategory } from "@/app/api/places/nearby/categories";
import { PlaceList, type SelectedPlace } from "@/components/places/PlaceList";
import { useNearby } from "@/components/places/useNearby";
import { useNearbyWalks, useWalkRoute } from "@/hooks/useWalkRouting";
import type { LatLng, MobilityPresetId } from "@/lib/routing/types";

const BLOOR_YONGE: LatLng = { lat: 43.6709, lng: -79.3857 };

/** App state and layout: results panel first in DOM (keyboard/screen reader), map shown on top on mobile. */
export function AppShell() {
  const [origin] = useState<LatLng>(BLOOR_YONGE); // origin picker comes later
  const [preset, setPreset] = useState<MobilityPresetId>("manual");
  const [category, setCategory] = useState<PlaceCategory | null>(null);
  const [searching, setSearching] = useState(false);
  const [ranked, setRanked] = useState<SelectedPlace[]>([]);
  const [selected, setSelected] = useState<SelectedPlace | null>(null);
  const [routePlace, setRoutePlace] = useState<SelectedPlace | null>(null);
  // Category typed in the search field; the nearby search is shared by the suggestions and the results.
  const [queryCategory, setQueryCategory] = useState<PlaceCategory | null>(null);
  const nearby = useNearby(origin, category ?? queryCategory);
  const nearbyWalks = useNearbyWalks(
    origin,
    nearby?.status === "ready" ? nearby.places : null,
    preset,
  );
  const routeState = useWalkRoute(origin, routePlace?.location ?? null, preset);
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
  const openDirections = (place: SelectedPlace) => {
    setSelected(place);
    setRoutePlace(place);
  };
  const openDirectionsById = (id: string) => {
    const target = ranked.find((p) => p.id === id);
    if (target) openDirections(target);
  };

  return (
    <div className="flex h-dvh flex-col-reverse md:flex-row">
      <section
        aria-label="Results"
        className="panel-scroll min-h-0 flex-[2] overflow-y-auto bg-white md:w-[400px] md:flex-none"
      >
        {routePlace ? (
          routeState?.status === "ready" ? (
            <div className="p-4">
              <RouteDetail
                place={routePlace}
                result={routeState.result}
                preset={preset}
                onPresetChange={setPreset}
                onBack={() => setRoutePlace(null)}
              />
            </div>
          ) : (
            <div className="p-4">
              <button
                type="button"
                onClick={() => setRoutePlace(null)}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border)] px-4 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
              >
                <ArrowLeft aria-hidden="true" size={18} />
                Back to places
              </button>
              {routeState?.status === "error" ? (
                <p
                  role="alert"
                  className="mt-4 rounded-lg border-2 border-[var(--border)] p-4 text-sm"
                >
                  Could not calculate route: {routeState.message}
                </p>
              ) : (
                <p role="status" aria-live="polite" className="mt-4 text-sm">
                  Calculating accessible route to {routePlace.name}...
                </p>
              )}
            </div>
          )
        ) : selected ? (
          <PlaceDetailsPanel
            origin={origin}
            selected={selected}
            details={details}
            walk={nearbyWalks?.[selected.id] ?? null}
            onBack={() => {
              setRoutePlace(null);
              setSelected(null);
            }}
            onClose={() => {
              setRoutePlace(null);
              setSelected(null);
              setCategory(null);
            }}
            onOpenSearch={() => {
              setRoutePlace(null);
              setSelected(null);
              setCategory(null);
              setSearching(true);
            }}
            onDirections={() => openDirections(selected)}
          />
        ) : category ? (
          <>
            <ResultsBar
              category={category}
              onBack={() => {
                setRoutePlace(null);
                setCategory(null);
              }}
              onOpenSearch={() => {
                setRoutePlace(null);
                setCategory(null);
                setSearching(true);
              }}
            />
            <PlaceList
              origin={origin}
              state={nearby}
              walksById={nearbyWalks}
              selectedId={selectedId}
              onSelect={selectById}
              onDirections={openDirectionsById}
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
              setRoutePlace(null);
              setSelected(p);
            }}
            onSelectCategory={(c) => {
              setSearching(false);
              setRoutePlace(null);
              setCategory(c);
            }}
          />
        ) : (
          <HomePanel onSelectCategory={setCategory} onOpenSearch={() => setSearching(true)} />
        )}
      </section>
      <div className="relative min-h-0 flex-[3] md:flex-1">
        <MapShell center={origin}>
          {routePlace ? (
            <>
              <RouteLayer result={routeState?.status === "ready" ? routeState.result : null} />
              <AdvancedMarker
                position={routePlace.location}
                title={routePlace.name}
                anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
                zIndex={5}
              >
                <Pin n="" entrance={routePlace.entrance} selected />
              </AdvancedMarker>
            </>
          ) : (
            <>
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
                  onDirections={() => openDirections(selected)}
                  inList={Boolean(category) && ranked.some((p) => p.id === selected.id)}
                />
              )}
            </>
          )}
        </MapShell>
        {!routePlace && (category || selected) && <PinKey />}
      </div>
    </div>
  );
}
