# Router integration

The route screens (Figma P5 to P8) get every route from one function, `getWalkRoute` in `src/lib/routing-client/getWalkRoute.ts`. It runs the real router (`routeWalk` in `src/lib/routing/`) over the static pedestrian tiles.

## How it is wired

| Piece                                 | What it does                                                                                                                                                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `routing-client/tileSource.ts`        | One shared tile source for the page (index fetched once, tiles cached), built from `NEXT_PUBLIC_TILES_BASE_URL`. A failed load retries on the next call. Walking times in the place list use the same source. |
| `routing-client/getWalkRoute.ts`      | `routeWalk(await getSharedTileSource(), req)`. Rejects only when the tiles cannot load.                                                                                                                       |
| `routing-client/endpoints.ts`         | `buildEndpoints(origin, place, address)`: start is AppShell's origin (placeholder "Bloor St & Yonge St" until the origin picker exists), destination is the selected place.                                   |
| `routing-client/presetOptions.ts`     | Wheelchair = `manual`, Powered = `power`, Cane = `mobility_aid`. Limits come from `PRESETS[id].gradeLimitPct`.                                                                                                |
| `components/routing/useWalkRoutes.ts` | Two calls, `recommended` and `shortest`. `combineRoutes` decides what the screen gets (see below).                                                                                                            |
| `components/routing/messageText.ts`   | Words for loading, failure, same place and every non-OK status.                                                                                                                                               |

## What the screens do with a result

- **Alternatives.** `recommended` is shown first. `shortest` is dropped when it is not `OK`, has no segments, or has the same distance.
- **Non-OK `recommended`.** The route cards are replaced by a message and the start, destination and preset fields stay, so the user can pick another preset:
  - `UNROUTABLE_UNDER_PRESET`: "No route within your limits." with the grade that would be needed (`diagnostic.minRequiredGradePct`) and the first blocking warning.
  - `OUT_OF_COVERAGE`: "Walking routes are not available here yet." This is a normal answer: tiles exist for a pilot area only.
  - `DISCONNECTED`: "We could not connect these two places on the walking network." No Google Maps fallback yet (the routing spec leaves that for later).
- **OK with no segments** (start and destination snap to the same spot): "Start and destination are the same place."
- **`summary`**: `distanceM`, `durationSec` (shown as a 0.85x to 1.3x range and called an estimate; the speeds behind it are the router's assumed values), `totalClimbM`, `totalDescentM`.
- **`segments`** drive the map colours (from `gradePct`), dashed black for `flags.stairsSuspected`, and the sidewalk text.
- **`steps`**: a step owns the segments that fit inside its distance (`stepRows` in `routeView.ts`). The router's `arrive` step is shown as a note under the last turn. A step with no segment (the router's "Depart at origin" before a crosswalk) is listed without a grade and cannot highlight anything on the map.
- **`elevationProfile`** has a point at every vertex, not one per segment. The chart finds the steepest stretch by length.

## What is not covered, and why

1. **Surface.** The tiles have no surface type. The screens say what is known instead of "Concrete": the sidewalk kind per segment and `unpavedPossible`.
2. **Road work.** Routing spec v1 has no road-work flag, so no road-work glyph, callout or step note is drawn.
3. **Blocked stretches that are not on a returned route.** P7 draws a dashed "over your limit" cross street. That needs a list of blocked edges from the router, which does not exist. Only stairs on returned segments are drawn, and the legend row says so.
4. **Preferences and sliders (P6).** `WalkRouteRequest` has only `preset`, `mode` and `snapRadiusM`. Avoid, prefer and the two steepness sliders keep their state on screen and do not change routes. The slider start values follow the preset.
5. **Separate uphill and downhill limits.** `PRESETS` has one `gradeLimitPct`, so both limits are shown with the same number (8.33, 12.5, 6). The Figma frame showed 10% downhill for Wheelchair.
6. **Steepness on the route card.** Length-weighted mean of |grade|. The frames do not say what the number is.
7. **Origin.** Fixed placeholder until an origin picker is designed.
