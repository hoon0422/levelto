import type { PlaceCategory } from "@/app/api/places/nearby/categories";

type Tile = { label: string; icon: string | null; bg: string; category: PlaceCategory };

// Figma A1 / M1: a white card with a coloured circle and a white glyph. Washrooms has no glyph, just "WC".
const TILES: Tile[][] = [
  [
    { label: "Cafés", icon: "cafe", bg: "bg-cat-cafe", category: "cafe" },
    { label: "Restaurants", icon: "restaurant", bg: "bg-cat-restaurant", category: "restaurant" },
    { label: "Pharmacies", icon: "pharmacy", bg: "bg-cat-pharmacy", category: "pharmacy" },
  ],
  [
    { label: "Washrooms", icon: null, bg: "bg-cat-washroom", category: "washroom" },
    { label: "Libraries", icon: "library", bg: "bg-cat-library", category: "library" },
    { label: "Transit", icon: "transit", bg: "bg-cat-transit", category: "transit" },
  ],
];

/** "Explore nearby" header and category tiles. */
export function ExploreNearby({
  onSelectCategory,
}: {
  onSelectCategory: (c: PlaceCategory) => void;
}) {
  return (
    <div className="flex flex-col gap-4 px-5 pt-1.5 pb-6">
      <div className="flex items-center justify-between">
        <h2 className="text-base leading-[normal] font-medium tracking-[-0.45px] text-text">
          Explore nearby
        </h2>
        <span className="text-xs leading-[normal] tracking-[-0.23px] text-text-secondary">
          Within 1 km
        </span>
      </div>
      {TILES.map((row, i) => (
        <div key={i} className="flex gap-3">
          {row.map(({ label, icon, bg, category }) => (
            <button
              key={label}
              type="button"
              onClick={() => onSelectCategory(category)}
              className="flex min-w-0 flex-1 flex-col items-center gap-2 rounded-[16px] bg-surface px-2 pt-3.5 pb-3 text-[13px] leading-[normal] font-medium tracking-[-0.08px] text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-focus"
            >
              <span className={`flex size-11 items-center justify-center rounded-full ${bg}`}>
                {icon ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`/figma/home-${icon}.svg`}
                    alt=""
                    // The restaurant glyph is drawn on a 40px canvas inside the 24px slot.
                    className={icon === "restaurant" ? "size-10" : "size-6"}
                  />
                ) : (
                  <span aria-hidden className="text-[15px] font-bold tracking-[-0.23px] text-white">
                    WC
                  </span>
                )}
              </span>
              {label}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Home: search field and "Explore nearby" category tiles (Figma A1 desktop, M1 phone). */
export function HomePanel({
  onSelectCategory,
  onOpenSearch,
}: {
  onSelectCategory: (c: PlaceCategory) => void;
  onOpenSearch: () => void;
}) {
  return (
    <div className="flex flex-col">
      {/* Phone (M1): the search bar floats over the map as a pill. Desktop (A1): a field at the top of the panel. */}
      <div className="p-2.5 max-md:visible max-md:fixed max-md:inset-x-4 max-md:top-[max(12px,env(safe-area-inset-top))] max-md:z-20 max-md:p-0">
        <button
          type="button"
          onClick={onOpenSearch}
          className="flex w-full items-center justify-between rounded-lg border border-line-control bg-surface px-3.5 py-2.5 text-left text-base leading-6 text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-focus max-md:h-12 max-md:justify-start max-md:gap-3 max-md:rounded-3xl max-md:border-0 max-md:px-[18px] max-md:tracking-[-0.23px] max-md:shadow-floating"
        >
          <span className="max-md:hidden">Search a place or address</span>
          <span className="md:hidden">Search accessible places</span>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/figma/search-lg.svg"
            alt=""
            width={20}
            height={20}
            className="max-md:order-first max-md:size-[22px]"
          />
        </button>
      </div>
      <ExploreNearby onSelectCategory={onSelectCategory} />
    </div>
  );
}
