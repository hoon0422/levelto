import { SLOPE_SCALE_GRADIENT } from "@/lib/routing-client/routeView";

const row = "flex items-center gap-2.5 overflow-clip";
const label = "text-[13px] leading-[18px] text-[#101828]";

/** Map legend (Figma Map/Legend 1:2356 and 1:4539). The "Your route" row only shows while routes are being compared. */
export function RouteLegend({
  showYourRoute,
  limitPct,
}: {
  showYourRoute: boolean;
  limitPct: number;
}) {
  return (
    <div
      role="group"
      aria-label="Map legend"
      className="absolute top-4 left-6 z-10 flex w-[362px] flex-col gap-3 rounded-xl border border-[#d0d5dd] bg-white px-4 py-3.5"
    >
      {showYourRoute && (
        <div className={row}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/figma/r-p5-legend-route.svg" alt="" width={36} height={16} />
          <p className={label}>Your route</p>
        </div>
      )}
      <div className="flex flex-col gap-1 overflow-clip">
        <p className="text-[13px] leading-[18px] font-medium text-[#101828]">
          Slope along the route
        </p>
        <div
          aria-hidden
          className="h-2.5 w-[196px] rounded-[5px]"
          style={{ backgroundImage: SLOPE_SCALE_GRADIENT }}
        />
        <div className="flex w-[196px] justify-between text-xs leading-4 whitespace-nowrap text-[#475467]">
          <p>Flat</p>
          <p>Your limit {limitPct}%</p>
        </div>
      </div>
      <div className={row}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/figma/r-p5-legend-blocked.svg" alt="" width={36} height={16} />
        <p className={label}>Possible stairs on the route</p>
      </div>
      <div className={row}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/figma/r-p5-legend-other.svg" alt="" width={36} height={16} />
        <p className={label}>Other route</p>
      </div>
    </div>
  );
}
