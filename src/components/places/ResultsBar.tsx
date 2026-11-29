const SINGULAR = {
  cafe: "Cafe",
  restaurant: "Restaurant",
  public: "Public place",
  grocery: "Grocery",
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
    <div className="p-2.5">
      <div className="flex items-center justify-between rounded-lg border border-[#d0d5dd] bg-white px-[13px] py-[9px] shadow-[0_1px_2px_0_rgba(16,24,40,0.05)]">
        <div className="flex min-w-0 items-center gap-2.5">
          <button type="button" aria-label="Back to home" onClick={onBack} className={btn}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/figma/arrow-left.svg" alt="" width={20} height={20} />
          </button>
          <button
            type="button"
            onClick={onOpenSearch}
            className="text-left text-base leading-6 text-[#222] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
          >
            {SINGULAR[category]} near me
          </button>
        </div>
        <div className="flex items-center gap-5 p-1.5">
          <button type="button" aria-label="Search" onClick={onOpenSearch} className={btn}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/figma/search-lg.svg" alt="" width={20} height={20} />
          </button>
          <button type="button" aria-label="Clear search" onClick={onBack} className={btn}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/figma/x-close.svg" alt="" width={20} height={20} />
          </button>
        </div>
      </div>
    </div>
  );
}
