import type { PromptContent } from "../../core/categories";
import { el } from "./createElement";

/** The clue: a flag as it is, or an outline or a word on a plate. */
export interface PromptView {
  readonly element: HTMLElement;
  readonly imageSlot: HTMLElement;
}

function isCountryShapePrompt(src: string): boolean {
  return src.includes("country-shapes/");
}

export function promptImageClass(src: string, presentation?: PromptContent["presentation"]): string {
  return presentation === "shape" || isCountryShapePrompt(src) ? "flag-image country-shape-image" : "flag-image";
}

export function createPromptView(): PromptView {
  const imageSlot = el("div", { className: "flag-slot", attrs: { "aria-live": "polite" } });
  return { element: el("section", { className: "flag-card", attrs: { "aria-label": "Prompt to guess" }, children: [imageSlot] }), imageSlot };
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
  const flag = el("img", { className: "flag-image", attrs: { alt } });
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

export function updatePromptView(view: PromptView, content: PromptContent | null): void {
  view.imageSlot.replaceChildren(...(content ? [createClue(content)] : []));
}
