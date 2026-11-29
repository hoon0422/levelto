const SINGULAR = {
  cafe: "Cafe",
  restaurant: "Restaurant",
  public: "Public place",
  grocery: "Grocery",
  pharmacy: "Pharmacy",
  library: "Library",
  transit: "Transit stop",
  washroom: "Washroom",
};

/** Search field at the top of the results panel (Figma 1:3837): back, query, search and clear. */
export function ResultsBar({
  category,
  onBack,
  onOpenSearch,
}: {
  category: keyof typeof SINGULAR;
  onBack: () => void;
  onOpenSearch: () => void;
}) {
  const btn =
    "block size-5 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]";
  return (
    // Phone (Figma PM3): a pill floating over the map that stays when the sheet is collapsed.
    <div className="p-2.5 max-md:visible max-md:fixed max-md:inset-x-4 max-md:top-3 max-md:z-20 max-md:p-0">
      <div className="flex items-center justify-between rounded-lg border border-[#d0d5dd] bg-white px-[13px] py-[9px] shadow-[0_1px_2px_0_rgba(16,24,40,0.05)] max-md:h-12 max-md:rounded-3xl max-md:border-0 max-md:px-4 max-md:py-0 max-md:shadow-[0_2px_12px_0_rgba(15,23,41,0.14)]">
        <div className="flex min-w-0 items-center gap-2.5">
          <button type="button" aria-label="Back to home" onClick={onBack} className={btn}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/figma/arrow-left.svg"
              alt=""
              width={20}
              height={20}
              className="max-md:size-[22px]"
            />
          </button>
          <button
            type="button"
            onClick={onOpenSearch}
            className="text-left text-base leading-6 text-[#222] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)] max-md:font-medium max-md:text-[#101828]"
          >
            {SINGULAR[category]} near me
          </button>
        </div>
        <div className="flex items-center gap-5 p-1.5 max-md:p-0">
          <button
            type="button"
            aria-label="Search"
            onClick={onOpenSearch}
            className={`${btn} max-md:hidden`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/figma/search-lg.svg" alt="" width={20} height={20} />
          </button>
          <button type="button" aria-label="Clear search" onClick={onBack} className={btn}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/figma/x-close.svg"
              alt=""
              width={20}
              height={20}
              className="max-md:size-[22px]"
            />
          </button>
        </div>
      </div>
    </div>
  );
}
