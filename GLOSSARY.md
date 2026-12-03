# LevelTO

Wheelchair and limited-mobility navigation for Toronto, routing on bare-earth slope, stairs, and reported barriers.

## Language

### Network

**Pedestrian Network**:
The City of Toronto's walkable segments and crossings, enriched with bare-earth elevation and stairs.
_Avoid_: road network, street graph

**Tile**:
A fixed square piece of the Pedestrian Network, roughly 2 km on a side, published as a static file.

**Grade**:
The signed average slope of a segment in the direction of travel, in percent; positive is uphill.
_Avoid_: slope (when a number is meant), incline

**Peak Grade**:
The steepest short stretch inside a segment; shown and warned about, never used to block a route.

**Slope Tier**:
One of five Grade bands for a Segment: `Flat` (0–2%), `Gentle` (2–5%), `Steep` (5–8%), `Very steep` (8–10%), and `Inaccessible` (10%+).

**Stairs**:
A physical flight of steps on or beside a segment, known only with low confidence.
_Avoid_: steps (that word means guidance steps)

**APS Crossing**:
A signalized crossing with an Accessible Pedestrian Signal (audible/vibrotactile).

### Routing

**Mobility Preset**:
One of `manual`, `power`, `mobility_aid`: a named bundle of grade limit, travel speeds, and avoidance strengths.
_Avoid_: profile, mode, user type

**Grade Limit**:
The steepest Grade, uphill or downhill, a Mobility Preset will ever travel.

**Recommended Route**:
The best route that never exceeds the Grade Limit, favouring flat ground and avoiding Stairs and Barriers.

**Shortest Route**:
The shortest-distance route ignoring the Grade Limit, shown only for comparison.

**Minimum Required Grade**:
The smallest Grade Limit under which the origin and destination would be connected; explains why no Recommended Route exists.

**Barrier**:
A segment that is blocked or penalized because of a Road Restriction or a User Report.
_Avoid_: obstacle, closure

**Road Restriction**:
A City-published construction or closure affecting a segment.

**User Report**:
A crowdsourced point report (stairs, blocked, ramp, venue accessibility) mapped onto nearby segments.

**Snap**:
Attaching an origin or destination to the nearest point on the Pedestrian Network.

**Segment**:
One piece of a route, tied to one network edge, with its own Grade and flags.

**Step**:
One guidance instruction covering consecutive Segments on the same street or a single crossing.
_Avoid_: leg, direction

**Unroutable Under Preset**:
The outcome when no Recommended Route exists because of the Grade Limit or Barriers.

### Hybrid Routing

**Hybrid Route**:
A trip combining public transit with Pedestrian Network walking routes.
_Avoid_: multimodal route, mixed route

**Walk Leg**:
A walking stretch within a Hybrid Route, either routed on the Pedestrian Network or kept as an unverified fallback.
_Avoid_: walk segment, walk step

**Transit Leg**:
A single public transit ride within a Hybrid Route between a boarding stop and an alighting stop.
_Avoid_: transit segment, transit step

**Elevator Outage**:
A live TTC accessibility alert reporting an out-of-service elevator at a station, warning riders and demoting affected Transit Legs without blocking the route.
_Avoid_: escalator outage, service alert, disruption

**Station Entrance**:
A named street-level access point of a TTC station surfaced as a navigational hint without changing Walk Leg endpoints.
_Avoid_: exit number, portal
