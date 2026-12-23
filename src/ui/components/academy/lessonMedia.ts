import type { Country, CountryCode, CountryIndex } from "../../../core/countries";
import type { AcademySkill } from "../../../core/academy";
import { el } from "../../dom/createElement";

/** Shared visual atoms for lesson and placement steps: flags, outlines, icons and copy. */

export function outlineSrc(code: CountryCode): string {
  return `assets/country-shapes/${code.toLowerCase()}.svg`;
}

export function countryOf(index: CountryIndex, code: CountryCode): Country | undefined {
  return index.byCode.get(code.toUpperCase());
}

export function countryName(index: CountryIndex, code: CountryCode): string {
  return countryOf(index, code)?.name ?? code;
}

export function flagImage(country: Country | undefined, className = "lx-flag", decorative = false): HTMLElement {
  if (!country) return el("span", { className: `${className} is-missing` });
  const image = el("img", {
    className,
    attrs: {
      src: country.flagSrc,
      alt: decorative ? "" : "A country's flag",
      draggable: "false",
      decoding: "async",
    },
  });
  return image;
}

/** Silhouette drawn with a CSS mask so it takes the theme's ink colour in light and dark. */
export function outlineImage(code: CountryCode, className = "lx-outline"): HTMLElement {
  // Resolve against the page: a relative url() inside a custom property resolves against the
  // stylesheet that uses it (dist/assets/*.css in production), which would 404 the shape.
  const src = `url("${new URL(outlineSrc(code), document.baseURI).href}")`;
  const shape = el("span", { className, attrs: { role: "img", "aria-label": "A country's outline" } });
  shape.style.setProperty("--lx-shape", src);
  return shape;
}

export function choicePromptTitle(skill: AcademySkill): string {
  switch (skill) {
    case "flag":
      return "Whose flag is this?";
    case "shape":
      return "Which country has this shape?";
    case "capital":
      return "What is its capital?";
    case "map":
      return "Which country is this?";
  }
}

export function typePromptTitle(skill: Exclude<AcademySkill, "map">): string {
  switch (skill) {
    case "flag":
      return "Whose flag is this?";
    case "shape":
      return "Which country has this shape?";
    case "capital":
      return "What is its capital?";
  }
}

/** The answer label for a country under a skill: capitals for the capital skill, names otherwise. */
export function answerLabel(index: CountryIndex, code: CountryCode, skill: AcademySkill): string {
  const country = countryOf(index, code);
  if (!country) return code;
  return skill === "capital" ? country.capital : country.name;
}

const CORRECT_LINES = ["Correct", "That’s right", "Got it", "Yes, that’s it"];
const MISS_LINES = ["Not quite", "Not this time"];

export function pickLine(lines: readonly string[], random: () => number): string {
  return lines[Math.floor(random() * lines.length) % lines.length] ?? lines[0] ?? "";
}

export function correctHeadline(streak: number, random: () => number): string {
  return streak >= 3 ? `${streak} in a row` : pickLine(CORRECT_LINES, random);
}

export function missHeadline(random: () => number): string {
  return pickLine(MISS_LINES, random);
}
