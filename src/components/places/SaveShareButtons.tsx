"use client";

import { useState, useSyncExternalStore } from "react";
import { Heart, Share2 } from "lucide-react";

const KEY = "levelto:saved-places";
const listeners = new Set<() => void>();

// Only Google place ids are stored (the Places terms allow keeping ids, not names or details).
// shortcut: saved on this device only, no account; upgrade when sign-in exists.
function read(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
// useSyncExternalStore needs a stable snapshot, so compare the raw string.
const snapshot = () => localStorage.getItem(KEY) ?? "[]";

function toggleSaved(id: string) {
  const ids = read();
  const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    return; // storage full or blocked: leave the heart as it was
  }
  listeners.forEach((l) => l());
}

function useSaved(id: string) {
  const raw = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      window.addEventListener("storage", cb);
      return () => {
        listeners.delete(cb);
        window.removeEventListener("storage", cb);
      };
    },
    snapshot,
    () => "[]",
  );
  return (JSON.parse(raw) as string[]).includes(id);
}

const btn =
  "flex size-[50px] shrink-0 cursor-pointer items-center justify-center rounded-lg bg-surface-neutral text-text hover:bg-surface-track focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-focus";

/** Heart (save on this device) and Share (system share sheet, else copy the link) for one place. */
export function SaveShareButtons({ id, name }: { id: string; name: string }) {
  const saved = useSaved(id);
  const [note, setNote] = useState("");

  const share = async () => {
    const url = `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(id)}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: name, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setNote("Link copied");
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return; // the person closed the sheet
      setNote("Could not share this place");
    }
    setTimeout(() => setNote(""), 2500);
  };

  return (
    <>
      <button
        type="button"
        aria-pressed={saved}
        aria-label={saved ? `Remove ${name} from saved places` : `Save ${name}`}
        onClick={() => toggleSaved(id)}
        className={btn}
      >
        <Heart aria-hidden size={20} className={saved ? "fill-status-no text-status-no" : ""} />
      </button>
      <button type="button" aria-label={`Share ${name}`} onClick={share} className={btn}>
        <Share2 aria-hidden size={20} />
      </button>
      <span role="status" aria-live="polite" className="sr-only">
        {note}
      </span>
    </>
  );
}
