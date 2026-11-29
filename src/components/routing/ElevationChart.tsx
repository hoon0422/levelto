import { steepestNote, type OkRoute } from "@/lib/routing-client/routeView";

const W = 330;
const H = 56;

/**
 * Elevation along the route (Figma 1:4563). Drawn from elevationProfile; when the steepest part is
 * close to or over the user's limit it is marked red on a gray band (and spelled out in the text
 * under the chart, so colour is not the only cue).
 */
export function ElevationChart({ route, limitPct }: { route: OkRoute; limitPct: number }) {
  const pts = route.elevationProfile;
  const total = pts[pts.length - 1].distM || 1;
  const zs = pts.map((p) => p.elevM);
  const lo = Math.min(...zs);
  const span = Math.max(...zs) - lo || 1;
  // keep the line inside the box, with room at the top like the frame
  const x = (d: number) => (d / total) * W;
  const y = (z: number) => 46 - ((z - lo) / span) * 30;
  const line = pts.map(
    (p, i) => `${i ? "L" : "M"}${x(p.distM).toFixed(1)} ${y(p.elevM).toFixed(1)}`,
  );
  const note = steepestNote(route, limitPct);
  const peak = Math.max(...route.segments.map((s) => Math.abs(s.gradePct)));
  const peakIdx = route.segments.findIndex((s) => Math.abs(s.gradePct) === peak);
  // The router's profile has a point at every vertex, so the steepest stretch is found by length, not by index.
  const hotStart = route.segments.slice(0, peakIdx).reduce((m, x) => m + x.lengthM, 0);
  const hot = { a: hotStart, b: hotStart + route.segments[peakIdx].lengthM };
  const showHot = note.level !== "within";
  return (
    <svg
      role="img"
      aria-label={`Elevation chart. ${note.text}`}
      width={W}
      height={H}
      viewBox={`0 0 ${W} ${H}`}
      className="block"
    >
      {showHot && <rect x={x(hot.a)} y={0} width={x(hot.b) - x(hot.a)} height={H} fill="#f2f4f7" />}
      <path d={`${line.join("")}V${H}H0Z`} fill="#f9fafb" />
      <path d={line.join("")} fill="none" stroke="#afafaf" strokeWidth={2} />
      {showHot && (
        <path
          d={pts
            .filter((p) => p.distM >= hot.a && p.distM <= hot.b)
            .map((p, i) => `${i ? "L" : "M"}${x(p.distM).toFixed(1)} ${y(p.elevM).toFixed(1)}`)
            .join("")}
          fill="none"
          stroke="#d9483b"
          strokeWidth={2}
        />
      )}
    </svg>
  );
}
