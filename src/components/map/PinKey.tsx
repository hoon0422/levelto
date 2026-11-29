import { Pin } from "@/components/places/PlaceMarkers";

/** Pin legend, bottom left of the map (Figma 1:3824). */
export function PinKey() {
  const rows: [boolean | null, string][] = [
    [true, "Step-free entrance"],
    [null, "No info yet"],
    [false, "Not accessible"],
  ];
  return (
    <div
      role="group"
      aria-label="Pin key"
      className="absolute bottom-6 left-6 z-10 flex flex-col gap-2 rounded-xl border border-[#d0d5dd] bg-white px-3.5 py-3"
    >
      {rows.map(([entrance, label]) => (
        <div key={label} className="flex items-center gap-2.5">
          <Pin n="" entrance={entrance} />
          <span className="text-[13px] leading-[18px] text-[#101828]">{label}</span>
        </div>
      ))}
    </div>
  );
}
