import type { PlaceCategory } from "@/app/api/places/nearby/categories";

type Tile = { label: string; category: PlaceCategory | null };

// Only Cafés and Restaurants map to an existing category; the rest are not designed yet.
const TILES: Tile[][] = [
  [
    { label: "Cafés", category: "cafe" },
    { label: "Restaurants", category: "restaurant" },
    { label: "Pharmacies", category: null },
  ],
  [
    { label: "Washrooms", category: null },
    { label: "Libraries", category: null },
    { label: "Transit", category: null },
  ],
];

/** P1 Home: search field and "Explore nearby" category tiles (Figma 1:3715). */
export function HomePanel({ onSelectCategory }: { onSelectCategory: (c: PlaceCategory) => void }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="p-2.5">
        {/* shortcut: search opens P2 (suggestions), not built yet, so this does nothing. */}
        <button
          type="button"
          aria-disabled="true"
          className="flex h-11 w-full items-center justify-between rounded-lg border border-[#d0d5dd] bg-white px-3.5 py-2.5 text-left text-base leading-6 text-[#667085] shadow-[0_1px_2px_0_rgba(16,24,40,0.05)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
        >
          Search a place or address
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/figma/search-lg.svg" alt="" width={20} height={20} />
        </button>
      </div>
      <div className="flex flex-col gap-4 px-[22px]">
        <h2 className="text-base leading-5 font-medium text-[#475467]">Explore nearby</h2>
        <div className="flex flex-col gap-4">
          {TILES.map((row, i) => (
            <div key={i} className="flex gap-4">
              {row.map(({ label, category }) => (
                <button
                  key={label}
                  type="button"
                  aria-disabled={category ? undefined : "true"}
                  onClick={category ? () => onSelectCategory(category) : undefined}
                  className="flex w-[108px] flex-col items-center justify-center rounded-lg border border-[#edeff3] px-[11px] py-[9px] text-center text-sm leading-5 font-medium text-[#101828] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
                >
                  <span className="flex size-10 items-center justify-center">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/figma/placeholder.svg" alt="" width={20} height={20} />
                  </span>
                  {label}
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
