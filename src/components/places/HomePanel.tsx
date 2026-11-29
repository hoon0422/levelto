import type { PlaceCategory } from "@/app/api/places/nearby/categories";

type Tile = { label: string; icon: string; category: PlaceCategory | null };

// Only Cafés and Restaurants map to an existing category; the rest are not designed yet.
const TILES: Tile[][] = [
  [
    { label: "Cafés", icon: "cafe", category: "cafe" },
    { label: "Restaurants", icon: "restaurant", category: "restaurant" },
    { label: "Pharmacies", icon: "pharmacy", category: null },
  ],
  [
    { label: "Washrooms", icon: "washroom", category: null },
    { label: "Libraries", icon: "library", category: null },
    { label: "Transit", icon: "transit", category: null },
  ],
];

/** "Explore nearby" label and category tiles. */
export function ExploreNearby({
  onSelectCategory,
}: {
  onSelectCategory: (c: PlaceCategory) => void;
}) {
  return (
    <div className="flex flex-col gap-4 px-[22px]">
      <h2 className="text-base leading-5 font-medium text-[#475467]">Explore nearby</h2>
      <div className="flex flex-col gap-4">
        {TILES.map((row, i) => (
          <div key={i} className="flex gap-4">
            {row.map(({ label, icon, category }) => (
              <button
                key={label}
                type="button"
                aria-disabled={category ? undefined : "true"}
                onClick={category ? () => onSelectCategory(category) : undefined}
                className="flex w-[108px] flex-col items-center justify-center rounded-lg border border-[#edeff3] px-[11px] py-[9px] text-center text-sm leading-5 font-medium text-[#101828] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
              >
                <span className="flex size-10 items-center justify-center">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/figma/cat-${icon}.svg`} alt="" width={20} height={20} />
                </span>
                {label}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** P1 Home: search field and "Explore nearby" category tiles (Figma 1:3715). */
export function HomePanel({
  onSelectCategory,
  onOpenSearch,
}: {
  onSelectCategory: (c: PlaceCategory) => void;
  onOpenSearch: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="p-2.5">
        <button
          type="button"
          onClick={onOpenSearch}
          className="flex h-11 w-full items-center justify-between rounded-lg border border-[#d0d5dd] bg-white px-[13px] py-2.5 text-left text-base leading-6 text-[#667085] shadow-[0_1px_2px_0_rgba(16,24,40,0.05)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
        >
          Search a place or address
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/figma/search-lg.svg" alt="" width={20} height={20} />
        </button>
      </div>
      <ExploreNearby onSelectCategory={onSelectCategory} />
    </div>
  );
}
