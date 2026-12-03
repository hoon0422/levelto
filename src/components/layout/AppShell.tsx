"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { LocateFixed } from "lucide-react";
import { SheetHandle, type SheetMode } from "@/components/layout/SheetHandle";
import { PlaceDetailsPanel } from "@/components/places/PlaceDetailsPanel";
import { PlaceHoverCard, PlaceTooltip } from "@/components/places/PlaceTooltip";
import { usePlaceDetails } from "@/components/places/usePlaceDetails";
import { MapShell, type MapFocus } from "@/components/map/MapShell";
import { useGeolocation } from "@/components/location/useGeolocation";
import { useSettledOrigin } from "@/components/location/useSettledOrigin";
import { buildHybridNav } from "@/lib/routing-client/hybridNav";
import { Logo } from "@/components/layout/Logo";
import { SearchPanel } from "@/components/places/SearchPanel";
import { HomePanel } from "@/components/places/HomePanel";
import { PlaceMarkers } from "@/components/places/PlaceMarkers";
import { ResultsBar } from "@/components/places/ResultsBar";
import type { PlaceCategory } from "@/app/api/places/nearby/categories";
import { PlaceList, type SelectedPlace } from "@/components/places/PlaceList";
import { useNearby } from "@/components/places/useNearby";
import { NavigationMapLayer } from "@/components/map/NavigationMapLayer";
import { HybridRouteMapLayer } from "@/components/map/HybridRouteMapLayer";
import { hybridLegendFlags, type HybridActiveStepInput } from "@/components/map/hybridMapModel";
import { RouteMapLayer } from "@/components/map/RouteMapLayer";
import { RouteChoicePanel } from "@/components/routing/RouteChoicePanel";
import { RouteLegend } from "@/components/routing/RouteLegend";
import { RouteStepsPanel } from "@/components/routing/RouteStepsPanel";
import { HybridRouteDetailPanel } from "@/components/routing/HybridRouteDetailPanel";
import {
  directionsReducer,
  initialDirectionsState,
  selectDirectionsView,
  type DirectionsAction,
  type DirectionsState,
} from "@/components/routing/directionsState";
import { useNavigation } from "@/components/routing/useNavigation";
import { useTripRoutes } from "@/components/routing/useTripRoutes";
import type { RouteId } from "@/components/routing/useWalkRoutes";
import type { TripRoutesState } from "@/lib/routing-client/resolveTripRoutes";
import {
  BLOOR_YONGE,
  BLOOR_YONGE_LABEL,
  MY_LOCATION_LABEL,
  failureMessage,
} from "@/lib/location/geolocation";
import {
  blankEndpoint,
  buildEndpoints,
  isBlank,
  MAX_STOPS,
  moveStop,
  stopRows,
  swapEndpoints,
  withStops,
  type RouteEndpoint,
} from "@/lib/routing-client/endpoints";
import { overallLimitPct } from "@/lib/routing/route-options";
import { useRouteOptions } from "@/components/routing/useRouteOptions";
import { formatStepMapLabel, stairCount, stepRows } from "@/lib/routing-client/routeView";
import { useNearbyWalks } from "@/hooks/useWalkRouting";
import type { LatLng, MobilityPresetId } from "@/lib/routing/types";

/** Phone sheet heights. Full stops under the floating search bar. */
const SHEET_HEIGHT: Record<SheetMode, string> = {
  collapsed: "max-md:max-h-[55dvh]",
  half: "max-md:max-h-[55dvh]",
  full: "max-md:max-h-[calc(100dvh-68px)]",
};

/** App state and layout: results panel first in DOM (keyboard/screen reader), map shown on top on mobile. */
export function AppShell() {
  // The user's position once the browser shares it (memory only). Without it the map and Explore nearby
  // anchor at Bloor St & Yonge St. The route start is separate: it begins as the position, or blank.
  const [located, setLocated] = useState<RouteEndpoint | null>(null);
  const [start, setStart] = useState<RouteEndpoint | null>(null);
  // The trip's stop rows once the user has changed them (the last is the destination); null while the
  // trip is just the selected place. A row without a name is waiting for a place.
  const [stops, setStops] = useState<RouteEndpoint[] | null>(null);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const [notice, setNotice] = useState(true);
  const geo = useGeolocation((location) => {
    setLocated({ name: MY_LOCATION_LABEL, address: null, location });
    setFocus({ location });
  });
  const origin: LatLng = located?.location ?? BLOOR_YONGE;
  // Nearby search and its list follow the position once it has moved more than ~200 m (API quota).
  const searchOrigin: LatLng = useSettledOrigin(origin) ?? origin;
  const preset: MobilityPresetId = "manual"; // Wheelchair only for now
  const [routeOptions, setRouteOptions] = useRouteOptions();
  const [category, setCategory] = useState<PlaceCategory | null>(null);
  const [searching, setSearching] = useState(false);
  const [sheet, setSheet] = useState<{ view: string; mode: SheetMode }>({ view: "", mode: "half" });
  const [ranked, setRanked] = useState<SelectedPlace[]>([]);
  const [selected, setSelected] = useState<SelectedPlace | null>(null);
  // Category typed in the search field; the nearby search is shared by the suggestions and the results.
  const [queryCategory, setQueryCategory] = useState<PlaceCategory | null>(null);
  const nearby = useNearby(searchOrigin, category ?? queryCategory);
  // Real walking times for the list and the place page, from the tile router.
  const nearbyWalks = useNearbyWalks(
    searchOrigin,
    nearby?.status === "ready" ? nearby.places : null,
    preset,
  );
  const [hoverId, setHoverId] = useState<string | null>(null);
  // Show the preview only after the pointer rests on a pin, so passing over pins does not flicker.
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onHover = (id: string | null) => {
    clearTimeout(hoverTimer.current);
    if (id) hoverTimer.current = setTimeout(() => setHoverId(id), 250);
    else setHoverId(null);
  };
  const [directions, setDirections] = useState<DirectionsState | null>(null);
  const dispatchDirections = (action: DirectionsAction) =>
    setDirections((d) => (d ? directionsReducer(d, action) : d));
  const details = usePlaceDetails(selected?.id ?? null);
  // Directions need a chosen place; the panel opens only from a place card, so this is always set then.
  const pickedDest = stops?.[0] ?? null;
  const destination = pickedDest?.location ?? selected?.location ?? origin;
  const address = details?.status === "ready" ? details.place.fullAddress || null : null;
  const endpoints = useMemo(() => {
    const first = buildEndpoints(
      start ?? blankEndpoint(origin),
      pickedDest,
      { name: selected?.name ?? "", location: destination },
      address,
    );
    return withStops(first.origin, [first.destination, ...(stops?.slice(1) ?? [])]);
  }, [start, pickedDest, stops, selected?.name, destination, address, origin]);
  const rows = stopRows(endpoints);
  const hasBlankStop = rows.some(isBlank);
  const routed = useTripRoutes(
    directions !== null && selected !== null && start !== null && !hasBlankStop,
    start?.location ?? origin,
    rows,
    preset,
    routeOptions,
  );
  const trip: TripRoutesState = !start
    ? { status: "no_start" }
    : hasBlankStop
      ? { status: "no_stop" }
      : routed;
  const directionsView = directions ? selectDirectionsView(directions, trip) : null;
  const walkRoutes =
    trip.status === "ready"
      ? trip.routes
      : trip.status === "hybrid" &&
          trip.walkRoute?.status === "OK" &&
          trip.walkRoute.segments.length > 0
        ? [{ id: "recommended" as const, result: trip.walkRoute }]
        : [];
  // Falls back to the first route if the chosen one is not in the answer.
  const current = directions
    ? (walkRoutes.find((r) => r.id === directions.routeId) ?? walkRoutes[0])
    : undefined;
  const limitPct = overallLimitPct(routeOptions);
  // Live navigation runs on the Details screen only. After a reroute it follows its own, newer route.
  const hybridDetail = directionsView?.screen === "hybrid_detail" ? directionsView : null;
  const hybridNav = hybridDetail?.candidate
    ? buildHybridNav(hybridDetail.candidate, endpoints.destination.name)
    : null;
  const nav = useNavigation(
    current?.result ?? null,
    endpoints,
    preset,
    directionsView?.screen === "walk_detail" || hybridDetail !== null,
    routeOptions,
    hybridNav?.line,
  );
  const navigating = nav.status !== "idle";
  // "Start navigation" on a route card: open that route's Details screen, then start once it is there.
  const startOnDetail = useRef(false);
  const startNav = nav.start;
  useEffect(() => {
    if (!startOnDetail.current || directionsView?.screen !== "walk_detail" || !current) return;
    startOnDetail.current = false;
    startNav();
  }, [directionsView?.screen, current, startNav]);
  // Route under the mouse in the list; the map shows it as the chosen one until the pointer leaves.
  const [previewId, setPreviewId] = useState<RouteId | null>(null);
  const [hybridPreviewIndex, setHybridPreviewIndex] = useState<number | null>(null);
  const shownId =
    directionsView?.screen === "choice" && walkRoutes.some((r) => r.id === previewId)
      ? previewId
      : current?.id;
  const tripRoute = nav.trip?.route ?? current?.result;
  const tripEndpoints = nav.trip?.endpoints ?? endpoints;
  const stepList = current ? stepRows(current.result) : [];
  const activeRow =
    directionsView?.screen === "walk_detail" && directionsView.walkStep !== null && !navigating
      ? stepList[directionsView.walkStep]
      : undefined;
  const hybridCandidateIndex =
    directionsView?.screen === "hybrid_detail" || directionsView?.screen === "choice"
      ? directionsView.candidateIndex
      : 0;
  const shownHybridIndex =
    directionsView?.screen === "choice" &&
    trip.status === "hybrid" &&
    hybridPreviewIndex !== null &&
    hybridPreviewIndex >= 0 &&
    hybridPreviewIndex < trip.candidates.length
      ? hybridPreviewIndex
      : hybridCandidateIndex;
  const hybridCandidate =
    trip.status === "hybrid"
      ? (trip.candidates[shownHybridIndex] ?? trip.candidates[0])
      : undefined;
  const hybridExpandedTransitLegs =
    directionsView?.screen === "hybrid_detail" ? directionsView.expandedTransitLegs : [];
  let hybridActiveStep: HybridActiveStepInput | null = null;
  if (
    directionsView?.screen === "hybrid_detail" &&
    directionsView.activeHybridStep !== null &&
    hybridCandidate
  ) {
    const { legIndex, stepIndex } = directionsView.activeHybridStep;
    const leg = hybridCandidate.legs[legIndex];
    if (leg && leg.type === "walk" && leg.source === "levelto") {
      const row = stepRows(leg.route)[stepIndex];
      if (row) {
        hybridActiveStep = {
          legIndex,
          segmentIds: row.segments.map((s) => s.edgeId),
          label: formatStepMapLabel(stepIndex, row.step),
        };
      }
    }
  }
  const hybridLegend = hybridCandidate ? hybridLegendFlags(hybridCandidate) : null;
  const showHybridWalkOnMap =
    trip.status === "hybrid" &&
    current !== undefined &&
    (directionsView?.screen === "walk_detail" ||
      (directionsView?.screen === "choice" &&
        (previewId === "recommended" ||
          (directionsView.hybridChoice === "walk" && hybridPreviewIndex === null))));
  const selectedWalkId: RouteId | null =
    trip.status === "hybrid"
      ? directionsView?.screen === "choice" && directionsView.hybridChoice === "walk"
        ? "recommended"
        : null
      : (current?.id ?? null);
  const selectedId = selected?.id ?? null;
  // Hover preview uses the nearby data already loaded, so it costs no Google request.
  const hoverPlace =
    hoverId && hoverId !== selectedId && nearby?.status === "ready"
      ? nearby.places.find((p) => p.id === hoverId)
      : undefined;
  // Cards and pins pick from the ranked list; search rows pass the whole place.
  const startDirections = () => {
    setStops(null);
    setStart(located);
    setPreviewId(null);
    setHybridPreviewIndex(null);
    setDirections(initialDirectionsState());
  };
  const markTripEdited = () => {
    setPreviewId(null);
    setHybridPreviewIndex(null);
    dispatchDirections({ type: "TRIP_EDITED" });
  };
  const closeDirections = () => {
    setPreviewId(null);
    setHybridPreviewIndex(null);
    setDirections(null);
  };
  // Phone sheet height. A new screen opens at half height again, so the mode belongs to one screen.
  const view = directionsView
    ? directionsView.screen === "choice"
      ? "choice"
      : "detail"
    : selected
      ? "place"
      : category
        ? "results"
        : searching
          ? "search"
          : "home";
  // Place details open full height: they are long, and the card on the map is hidden behind them anyway.
  const sheetMode = sheet.view === view ? sheet.mode : view === "place" ? "full" : "half";
  // Phone place details (PM4): the photo fills the top and the sheet starts under it; half height is the
  // peek (PM4a) with the pin visible above.
  const heroUrl = details?.status === "ready" && details.place.photo ? details.photoUrl : null;
  const placeHero = view === "place" && sheetMode === "full" && Boolean(heroUrl);
  // A place sheet has a fixed height, so it does not grow when the photo or the details arrive and the map does not move twice.
  const sheetHeight =
    view === "place" && sheetMode === "full"
      ? "max-md:h-[calc(100dvh-238px)]"
      : view === "place" && sheetMode === "half"
        ? "max-md:h-[40dvh]"
        : SHEET_HEIGHT[sheetMode];
  // Two ways in on a phone (Figma PM3): a pin on the map opens the low "peek" sheet (PM4a) and the
  // pin stays in view; a list card or a search result opens the full place page (PM4).
  const selectPlace = (p: SelectedPlace | null, mode: SheetMode) => {
    setSelected(p);
    if (p) setSheet({ view: "place", mode });
  };
  const rankedById = (id: string) => ranked.find((p) => p.id === id) ?? null;
  const selectFromList = (id: string) => selectPlace(rankedById(id), "full");
  const selectFromPin = (id: string) => selectPlace(rankedById(id), "half");

  return (
    <div className="flex h-dvh flex-col-reverse bg-[#e9ecef] md:flex-row">
      {placeHero && heroUrl && (
        <>
          <div className="fixed inset-x-0 top-0 z-[15] h-[264px] bg-[#f2f4f7] md:hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={heroUrl} alt="" className="size-full object-cover" />
            {details?.status === "ready" && details.place.photo?.author && (
              <span className="absolute bottom-8 left-2 rounded bg-black/60 px-1.5 text-[11px] leading-4 text-white">
                Photo: {details.place.photo.author}
              </span>
            )}
          </div>
          <button
            type="button"
            aria-label="Back"
            onClick={() => setSelected(null)}
            className="fixed top-3 left-4 z-30 flex size-10 cursor-pointer items-center justify-center rounded-full bg-white shadow-[0_2px_8px_rgba(15,23,41,0.18)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)] md:hidden"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/figma/arrow-left.svg" alt="" width={22} height={22} />
          </button>
        </>
      )}
      {directionsView?.screen === "choice" && (
        <button
          type="button"
          aria-label="Close directions"
          onClick={closeDirections}
          className="fixed top-3 left-4 z-30 flex size-10 cursor-pointer items-center justify-center rounded-full bg-surface shadow-[0_2px_8px_rgba(15,23,41,0.18)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-focus md:hidden"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/figma/arrow-left.svg" alt="" width={22} height={22} />
        </button>
      )}
      {/* Phone: a bottom sheet with rounded top corners that the handle collapses. Desktop: the 400px side panel. */}
      <div
        className={`relative z-20 flex min-h-0 flex-col ${view === "home" ? "bg-bg" : "bg-white"} motion-reduce:transition-none max-md:overflow-hidden max-md:transition-[max-height] max-md:duration-200 ${sheetHeight} max-md:rounded-t-[20px] max-md:shadow-[0_-2px_16px_rgba(15,23,41,0.12)] md:w-[400px] md:flex-none`}
      >
        <SheetHandle
          mode={sheetMode}
          canFull={view !== "home"}
          onChange={(mode) => setSheet({ view, mode })}
          controls="results-panel"
        />
        <section
          id="results-panel"
          aria-label="Results"
          className={`panel-scroll min-h-0 flex-1 overflow-y-auto ${view === "home" ? "bg-bg" : "bg-white"} ${sheetMode === "collapsed" ? "max-md:invisible max-md:h-0 max-md:flex-none" : ""}`}
        >
          {/* Desktop only (the phone frames have no logo). Route choice puts it in its own top row. */}
          {directionsView?.screen !== "choice" && (
            <div className="px-5 pt-5 pb-2.5 max-md:hidden">
              <Logo />
            </div>
          )}
          {directionsView ? (
            directionsView.screen === "hybrid_detail" &&
            trip.status === "hybrid" &&
            directionsView.candidate ? (
              <HybridRouteDetailPanel
                endpoints={endpoints}
                candidate={directionsView.candidate}
                limitPct={limitPct}
                expandedWalkLegs={directionsView.expandedWalkLegs}
                expandedTransitLegs={directionsView.expandedTransitLegs}
                activeHybridStep={directionsView.activeHybridStep}
                nav={hybridNav}
                navigation={nav}
                onBack={() =>
                  dispatchDirections({
                    type: "BACK_FROM_HYBRID",
                    tripKey: directionsView.tripKey,
                  })
                }
                onToggleWalkLeg={(legIndex) =>
                  dispatchDirections({
                    type: "TOGGLE_WALK_LEG",
                    tripKey: directionsView.tripKey,
                    legIndex,
                  })
                }
                onToggleTransitStops={(legIndex) =>
                  dispatchDirections({
                    type: "TOGGLE_TRANSIT_STOPS",
                    tripKey: directionsView.tripKey,
                    legIndex,
                  })
                }
                onSelectStep={(step) =>
                  dispatchDirections({
                    type: "SELECT_HYBRID_STEP",
                    tripKey: directionsView.tripKey,
                    step,
                  })
                }
              />
            ) : directionsView.screen === "walk_detail" && current ? (
              <RouteStepsPanel
                endpoints={tripEndpoints}
                route={tripRoute ?? current.result}
                preset={preset}
                limitPct={limitPct}
                activeStep={directionsView.walkStep}
                onSelectStep={(step) => dispatchDirections({ type: "SELECT_WALK_STEP", step })}
                onBack={() => {
                  nav.stop();
                  dispatchDirections({ type: "BACK_FROM_WALK" });
                }}
                navigation={nav}
              />
            ) : (
              <RouteChoicePanel
                endpoints={endpoints}
                state={trip}
                selectedId={selectedWalkId}
                hybridCandidateIndex={hybridCandidateIndex}
                preset={preset}
                options={routeOptions}
                onOptionsChange={setRouteOptions}
                optionsOpen={
                  directionsView.screen === "choice" ? directionsView.optionsOpen : false
                }
                onPreview={(id) => {
                  if (id !== null) setHybridPreviewIndex(null);
                  setPreviewId(id);
                }}
                onDetails={(routeId) => {
                  setPreviewId(null);
                  setHybridPreviewIndex(null);
                  dispatchDirections({
                    type: "OPEN_WALK_DETAIL",
                    routeId,
                    ...(trip.status === "hybrid" ? { tripKey: trip.tripKey } : {}),
                  });
                }}
                onStart={(routeId) => {
                  setPreviewId(null);
                  setHybridPreviewIndex(null);
                  startOnDetail.current = true;
                  dispatchDirections({
                    type: "OPEN_WALK_DETAIL",
                    routeId,
                    ...(trip.status === "hybrid" ? { tripKey: trip.tripKey } : {}),
                  });
                }}
                onPreviewHybrid={
                  trip.status === "hybrid"
                    ? (index) => {
                        if (index !== null) setPreviewId(null);
                        setHybridPreviewIndex(index);
                      }
                    : undefined
                }
                onOpenHybridDetail={
                  trip.status === "hybrid"
                    ? (index) => {
                        setHybridPreviewIndex(null);
                        dispatchDirections({
                          type: "OPEN_HYBRID_DETAIL",
                          tripKey: trip.tripKey,
                          index,
                        });
                      }
                    : undefined
                }
                onToggleOptions={() => dispatchDirections({ type: "TOGGLE_OPTIONS" })}
                onStartChange={(e) => {
                  setStart(e);
                  markTripEdited();
                }}
                onStopChange={(i, e) => {
                  setStops(rows.map((r, j) => (j === i ? e : r)));
                  markTripEdited();
                }}
                onAddStop={() => {
                  if (rows.length >= MAX_STOPS) return;
                  setStops([...rows, blankEndpoint(origin)]);
                  markTripEdited();
                }}
                onReorderStop={(from, to) => {
                  setStops(moveStop(rows, from, to));
                  markTripEdited();
                }}
                onRemoveStop={(i) => {
                  if (rows.length <= 1) return;
                  setStops(rows.filter((_, j) => j !== i));
                  markTripEdited();
                }}
                onSwap={() => {
                  if (!start || hasBlankStop) return;
                  const swapped = swapEndpoints(endpoints);
                  setStart(swapped.origin);
                  setStops(stopRows(swapped));
                  markTripEdited();
                }}
                onClose={closeDirections}
              />
            )
          ) : selected ? (
            <PlaceDetailsPanel
              phoneFull={placeHero}
              origin={searchOrigin}
              selected={selected}
              details={details}
              walk={nearbyWalks?.[selected.id] ?? null}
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
              onDirections={startDirections}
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
                origin={searchOrigin}
                state={nearby}
                selectedId={selectedId}
                onSelect={selectFromList}
                walksById={nearbyWalks}
                onDirections={(id) => {
                  const target = rankedById(id);
                  if (target) {
                    selectPlace(target, "full");
                    startDirections();
                  }
                }}
                onRanked={setRanked}
              />
            </>
          ) : searching ? (
            <SearchPanel
              origin={searchOrigin}
              nearby={nearby}
              onCategoryQuery={setQueryCategory}
              onClose={() => setSearching(false)}
              onSelectPlace={(p) => {
                setSearching(false);
                selectPlace(p, "full");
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
      </div>
      <div className="relative min-h-0 flex-1">
        <MapShell
          center={origin}
          showCurrentLocation={!directions && located !== null}
          focus={focus}
          locating={geo.state.status === "asking"}
          onLocate={() => {
            setNotice(true);
            geo.request();
          }}
        >
          {directionsView &&
            trip.status === "hybrid" &&
            hybridCandidate &&
            !showHybridWalkOnMap && (
              <HybridRouteMapLayer
                candidate={hybridCandidate}
                tripKey={trip.tripKey}
                candidateIndex={shownHybridIndex}
                fitCandidateIndex={hybridCandidateIndex}
                expandedTransitLegs={hybridExpandedTransitLegs}
                activeStep={hybridActiveStep}
                endpoints={endpoints}
              />
            )}
          {directionsView && current && (trip.status !== "hybrid" || showHybridWalkOnMap) && (
            <RouteMapLayer
              routes={nav.trip ? [{ id: current.id, result: nav.trip.route }] : walkRoutes}
              selectedId={shownId ?? current.id}
              mode={
                directionsView.screen === "walk_detail" ? (activeRow ? "step" : "detail") : "choice"
              }
              activeStep={
                activeRow &&
                directionsView.screen === "walk_detail" &&
                directionsView.walkStep !== null
                  ? {
                      index: directionsView.walkStep,
                      segmentIds: activeRow.segments.map((s) => s.edgeId),
                      label: formatStepMapLabel(directionsView.walkStep, activeRow.step),
                    }
                  : null
              }
              limitPct={limitPct}
              onSelect={(routeId) =>
                dispatchDirections({
                  type: "SELECT_WALK_ROUTE",
                  routeId,
                  ...(trip.status === "hybrid" ? { tripKey: trip.tripKey } : {}),
                })
              }
              endpoints={tripEndpoints}
              passed={
                nav.line && nav.progress
                  ? { alongM: nav.progress.alongM, segmentEndsM: nav.line.segmentEndsM }
                  : undefined
              }
            />
          )}
          {navigating && (
            <NavigationMapLayer
              position={nav.position}
              following={nav.following}
              onUserPan={nav.userPanned}
            />
          )}
          {!directions && category && (
            <PlaceMarkers
              places={ranked}
              selectedId={selectedId}
              onSelect={selectFromPin}
              onHover={onHover}
            />
          )}
          {!directions && hoverPlace && <PlaceHoverCard place={hoverPlace} />}
          {!directions && selected && (
            <PlaceTooltip
              selected={selected}
              details={details?.status === "ready" ? details : null}
              inList={Boolean(category) && ranked.some((p) => p.id === selected.id)}
            />
          )}
        </MapShell>
        {notice && geo.state.status === "failed" && (
          <div
            role="alert"
            className="absolute right-6 bottom-[183px] z-10 flex max-w-[280px] items-start gap-2 rounded-lg bg-white p-3 text-sm leading-5 text-[#101828] shadow-[0_2px_8px_rgba(15,23,41,0.18)]"
          >
            <p>
              {failureMessage(geo.state.reason)}
              {!located && ` Showing places near ${BLOOR_YONGE_LABEL}.`}
            </p>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => setNotice(false)}
              className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-[#475467] focus-visible:outline-2 focus-visible:outline-[var(--primary)]"
            >
              ×
            </button>
          </div>
        )}
        {navigating && !nav.following && (
          <button
            type="button"
            onClick={nav.recenter}
            className="absolute right-6 bottom-[183px] z-10 flex min-h-11 cursor-pointer items-center gap-2 rounded-[10px] border border-[#d0d5dd] bg-white px-3 text-sm font-semibold text-[#344054] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
          >
            <LocateFixed size={18} aria-hidden /> Recenter
          </button>
        )}
        {directionsView && trip.status === "hybrid" && hybridLegend && !showHybridWalkOnMap ? (
          <RouteLegend
            mode="hybrid"
            showYourRoute={false}
            limitPct={limitPct}
            showUnverifiedWalk={hybridLegend.hasFallbackWalk}
            showStairs={hybridLegend.hasStairs}
            showBlocked={hybridLegend.hasBlocked}
            shiftForMobileBack={directionsView.screen === "choice"}
          />
        ) : (
          directionsView &&
          current && (
            <RouteLegend
              showYourRoute={directionsView.screen !== "walk_detail" && walkRoutes.length > 1}
              showStairs={walkRoutes.some((r) => stairCount(r.result) > 0)}
              limitPct={limitPct}
              shiftForMobileBack={directionsView.screen === "choice"}
            />
          )
        )}
      </div>
    </div>
  );
}
