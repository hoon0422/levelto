type Hours = { openNow?: boolean; nextOpenTime?: string; nextCloseTime?: string };

const TZ = "America/Toronto";
const clock = (d: Date) =>
  new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ })
    .format(d)
    .replace(":00", "")
    .replace(" ", "")
    .toLowerCase();
const day = (d: Date) =>
  new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: TZ }).format(d);
const sameDay = (a: Date, b: Date) => day(a) === day(b) && a.getTime() - b.getTime() < 864e5;

/** "Open until 11pm", "Closed · Opens Mon 9am", or null when Google has no hours. */
export function openStatusText(h: Hours | undefined, now = new Date()): string | null {
  if (!h || h.openNow === undefined) return null;
  if (h.openNow)
    return h.nextCloseTime ? `Open until ${clock(new Date(h.nextCloseTime))}` : "Open now";
  if (!h.nextOpenTime) return "Closed";
  const t = new Date(h.nextOpenTime);
  return `Closed · Opens ${sameDay(t, now) ? "" : day(t) + " "}${clock(t)}`;
}
