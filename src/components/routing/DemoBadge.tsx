/** Marks every demo route screen so nobody mistakes it for real routing. Rendered only while ROUTES_ARE_DEMO. */
export function DemoBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded border border-[#fedf89] bg-[#fffaeb] px-1.5 text-xs leading-5 font-semibold text-[#93370d] ${className}`}
    >
      Demo route
    </span>
  );
}
