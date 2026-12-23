import type { PromptContent } from "../../core/categories";
import { el } from "./createElement";

/** The clue: a flag as it is, or an outline or a word on a plate. */
export interface PromptView {
  readonly element: HTMLElement;
  /** Shows a clue: at once if it was prepared, and without touching it if it is already there. */
  readonly show: (content: PromptContent | null) => void;
  /** Shows something else in the clue's place: a map, or the answer. */
  readonly showElement: (element: HTMLElement) => boolean;
  /**
   * Loads the clues that come next, in the order they will be asked. They wait behind the current one,
   * drawn and out of sight, so an answer never has to wait for a download.
   */
  readonly prepare: (upcoming: readonly PromptContent[]) => void;
}

function isCountryShapePrompt(src: string): boolean {
  return src.includes("country-shapes/");
}

export function promptImageClass(src: string, presentation?: PromptContent["presentation"]): string {
  return presentation === "shape" || isCountryShapePrompt(src) ? "flag-image country-shape-image" : "flag-image";
}

export function createPromptView(): PromptView {
  const slot = el("div", { className: "flag-slot", attrs: { "aria-live": "polite" } });
  const early = new Map<string, HTMLElement>();
  const outlines = new WeakMap<HTMLElement, HTMLImageElement>();
  let current: HTMLElement | null = null;
  let currentKey: string | null = null;

  function place(next: HTMLElement | null, key: string | null): void {
    currentKey = key;
    if (next === current) return;
    current?.remove();
    current = next;
    if (!next) return;
    next.classList.remove("is-early");
    next.removeAttribute("aria-hidden");
    if (next.parentNode !== slot) slot.prepend(next);
  }

  return {
    element: el("section", { className: "flag-card", attrs: { "aria-label": "Prompt to guess" }, children: [slot] }),
    show(content) {
      const key = content && clueKey(content);
      if (key === currentKey && (key !== null || current === null)) return;
      const ready = key === null ? undefined : early.get(key);
      if (key !== null) early.delete(key);
      const clue = ready ?? (content && createClue(content));
      // More of the same hidden flag: what is already uncovered stays until the new picture is here.
      if (clue instanceof HTMLImageElement && currentKey && key && currentKey.split("?")[0] === key.split("?")[0]) {
        currentKey = key;
        void decoded(clue).then(() => { if (currentKey === key) place(clue, key); });
        return;
      }
      place(clue, key);
    },
    showElement(element) {
      if (current === element) return false;
      place(element, null);
      return true;
    },
    prepare(upcoming) {
      const pictures = new Map(upcoming.filter((content) => content.kind === "image").map((content) => [clueKey(content), content]));
      for (const [key, clue] of early) {
        if (pictures.has(key)) continue;
        clue.remove();
        early.delete(key);
      }
      for (const [key, content] of pictures) {
        if (early.has(key) || key === currentKey) continue;
        const clue = createClue(content);
        clue.classList.add("is-early");
        clue.setAttribute("aria-hidden", "true");
        early.set(key, clue);
        slot.append(clue);
        let picture: HTMLImageElement;
        if (clue instanceof HTMLImageElement) picture = clue;
        else {
          // An outline is a mask. Its picture is held here too, or one still loading would start again once it is on screen.
          picture = new Image();
          picture.crossOrigin = "anonymous";
          picture.src = content.value;
          outlines.set(clue, picture);
        }
        // One that didn't load is asked for again, not shown broken.
        picture.addEventListener("error", () => {
          if (early.get(key) !== clue) return;
          early.delete(key);
          clue.remove();
        });
        void decoded(picture);
      }
      for (const content of upcoming) if (content.kind === "flag-colors") fetchEarly(content.value);
    },
  };
}

function clueKey(content: PromptContent): string {
  return `${content.kind} ${content.presentation ?? ""} ${content.value}`;
}

/** Resolves once the picture can be put on screen without a gap, or can't be loaded at all. */
function decoded(image: HTMLImageElement): Promise<void> {
  return typeof image.decode === "function" ? image.decode().catch(() => {}) : Promise.resolve();
}

const fetched = new Set<string>();
/** Gets a picture into the browser's cache before it is needed. */
export function fetchEarly(src: string): void {
  if (fetched.has(src)) return;
  fetched.add(src);
  new Image().src = src;
}

/** A country's outline, on the sea. `colour` says how the round went once it is over. */
export function createOutline(src: string, label: string, colour?: "won" | "missed"): HTMLElement {
  const outline = el("div", { className: "country-shape-prompt" });
  outline.style.setProperty("--shape", `url("${new URL(src, document.baseURI).href.replace(/["\\]/g, "\\$&")}")`);
  return el("div", {
    className: `clue-plate is-outline${colour ? ` is-${colour}` : ""}`,
    attrs: { role: "img", "aria-label": label },
    children: [outline],
  });
}

/** A flag at its own proportions, as large as the space allows. */
export function createFlagImage(src: string, alt: string): HTMLImageElement {
  // Decoded with the frame it appears in, so it is never a blank box first.
  const flag = el("img", { className: "flag-image", attrs: { alt, decoding: "sync" } });
  flag.addEventListener("load", () => {
    if (flag.naturalWidth && flag.naturalHeight) flag.style.setProperty("--ratio", String(flag.naturalWidth / flag.naturalHeight));
  });
  flag.src = src;
  return flag;
}

/** A word on a plate (a capital, a code), sized to its length so long names fit. */
function createWord(value: string): HTMLElement {
  const text = el("div", { className: "prompt-text", text: value });
  // Size to the longest word (names may wrap between words), but keep short names on one line.
  const longestWord = Math.max(...value.split(/\s+/).map((word) => word.length));
  text.style.setProperty("--prompt-len", String(Math.max(2, longestWord, Math.ceil(value.length / 2))));
  return el("div", { className: "clue-plate", children: [text] });
}

export function createClue(content: PromptContent): HTMLElement {
  if (content.kind !== "image") return createWord(content.value);
  if (content.presentation === "shape" || isCountryShapePrompt(content.value)) return createOutline(content.value, "Country outline prompt");
  return createFlagImage(content.value, content.presentation === "flag-colors" ? "Revealed part of the hidden flag" : "Prompt to guess");
}
