import { el } from "../dom/createElement";
import type { WikipediaSummary } from "../../core/maptap/wikipedia";

export interface MapTapInfoOverlay {
  readonly element: HTMLElement;
  readonly show: (name: string, summary: WikipediaSummary | null) => void;
  readonly hide: () => void;
}

/** What the place is: its photo and a few sentences, on the card once it's been pinned. */
export function createMapTapInfoOverlay(): MapTapInfoOverlay {
  const photo = el("img", { className: "maptap-info-photo", attrs: { alt: "" } });
  const extract = el("p", { className: "maptap-info-extract" });
  const about = el("div", { className: "maptap-info", attrs: { hidden: "" }, children: [photo, extract] });

  return {
    element: about,
    show(name, summary) {
      const text = summary?.extract ?? "";
      if (!text && !summary?.thumbnail) return;
      photo.hidden = !summary?.thumbnail?.source;
      if (summary?.thumbnail?.source) {
        photo.src = summary.thumbnail.source;
        photo.alt = name;
      }
      // Two sentences are enough between rounds.
      extract.textContent = (text.match(/[^.!?]+[.!?]+/g) ?? []).slice(0, 2).join("").trim() || text;
      about.hidden = false;
    },
    hide() {
      about.hidden = true;
    },
  };
}
