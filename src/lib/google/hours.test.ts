import { expect, it } from "vitest";
import { openStatusText } from "./hours";

const now = new Date("2026-11-28T15:00:00Z"); // Sat 10am Toronto

it("formats the closing time in Toronto time", () => {
  expect(openStatusText({ openNow: true, nextCloseTime: "2026-11-29T04:00:00Z" }, now)).toBe(
    "Open until 11pm",
  );
  expect(openStatusText({ openNow: true, nextCloseTime: "2026-11-28T21:30:00Z" }, now)).toBe(
    "Open until 4:30pm",
  );
});

it("shows the next opening, with the weekday when it is not today", () => {
  expect(openStatusText({ openNow: false, nextOpenTime: "2026-11-28T22:00:00Z" }, now)).toBe(
    "Closed · Opens 5pm",
  );
  expect(openStatusText({ openNow: false, nextOpenTime: "2026-11-30T14:00:00Z" }, now)).toBe(
    "Closed · Opens Mon 9am",
  );
});

it("returns null without hours data", () => {
  expect(openStatusText(undefined, now)).toBeNull();
  expect(openStatusText({}, now)).toBeNull();
});
