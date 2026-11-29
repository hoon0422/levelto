# Router integration (demo routes today)

The route screens (Figma P5 to P8) call one function, `getWalkRoute`, and today it returns hand-authored demo routes. This page says what the real router has to provide and where to swap it in.

## The seam

`src/lib/routing-client/getWalkRoute.ts` is the only file the screens import routes from:

| Export                                | Today (demo)                                          | Real router                                                     |
| ------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------- |
| `getWalkRoute(req: WalkRouteRequest)` | returns `demo/demoRoutes.ts`, ignores the coordinates | route over the tiles in `src/lib/routing/`                      |
| `ROUTES_ARE_DEMO`                     | `true`, so every screen shows a "Demo route" badge    | set to `false`; the badge and the legend note disappear         |
| `routeEndpoints()`                    | fixed College Station to Toronto Reference Library    | return the chosen origin and the selected place (name, address) |

To swap: change the body of `getWalkRoute`, set `ROUTES_ARE_DEMO = false`, make `routeEndpoints` take the real trip, then delete `src/lib/routing-client/demo/`. Nothing else imports the demo module.

## What the screens need from `WalkRouteResult`

Types are in `src/lib/routing/types.ts` (not changed). The UI reads:

- **Alternatives.** `useWalkRoutes` calls `getWalkRoute` twice: `mode: "recommended"` (avoids stairs, shown as the first route) and `mode: "shortest"`. The second is dropped when it is not `OK` or has the same distance. If the router returns real alternatives in one call, change that hook only.
- **`summary`**: `distanceM`, `durationSec` (shown as a 0.85x to 1.3x range, spoken as "estimate"), `totalClimbM`, `totalDescentM`.
- **`segments`** in route order, with a signed `gradePct` (positive is uphill), `lengthM`, `streetName`, `points`, `flags.stairsSuspected` (drawn dashed black and listed as "possible stair") (road work has no flag in routing spec v1, so the demo marks one edge through `isRoadWork` in `getWalkRoute.ts` and real routes show none). Segment colours come from `gradePct`.
- **`steps`** in order. `distanceM` of the steps must add up to the segments' `lengthM`, because a step owns the segments that fit inside its distance (`stepRows` in `routeView.ts`). A final `maneuver: "arrive"` step with `distanceM: 0` is shown as a note under the last turn (the demo uses "Destination will be on the right").
- **`elevationProfile`**: one point per segment boundary is enough; it draws the elevation chart.
- Non-`OK` results for the recommended route show "No route found with your limits." Nothing else is designed for them yet.

## Gaps Young needs to decide

1. **Surface.** The frames show "Concrete". The types have no surface field, so `surfaceLabel()` in `routeView.ts` always says "Concrete" (shortcut comment there).
2. **Blocked stretches that are not on a returned route.** P7 also draws a dashed "10.2% · over your limit" cross street. That needs a diagnostic list of blocked edges. It is not built; only stairs on returned segments are drawn.
3. **Preferences.** P6 has avoid and prefer choices and two steepness sliders. `WalkRouteRequest` has only a `preset`, so the controls keep their state on screen and do not change the routes.
4. **Limits.** "8.33% uphill, 10% downhill" is fixed (`WHEELCHAIR_LIMITS` in `routeView.ts`). It should come from the preset. Powered and Cane have no numbers in the frames and are not selectable.
5. **Time.** The demo durations are authored to land near the frames (about 12 to 18 min and 10 to 15 min for 450 m and 400 m). Those do not follow from the wheelchair speed in `src/lib/scoring`, so expect different numbers once routing is real.
6. **Steepness on the route card.** Shown as the length-weighted mean of |grade|. The frames do not say what the number is (the demo shows 2.8% where the frame says 4.2%).
