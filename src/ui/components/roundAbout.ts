import type { Country, CountryIndex } from "../../core/countries";
import { COUNTRY_BORDERS } from "../../core/countries/borders.data";
import { el } from "../dom/createElement";

const WITH_THE = new Set("US GB AE NL PH GM BS MV MH SB KM CF DO CD CG SC".split(" "));

/** A country's name inside a sentence: "the Netherlands", but "Peru". */
export function nameInSentence(country: Country): string {
  return WITH_THE.has(country.code) ? `the ${country.name}` : country.name;
}

export function listNames(names: readonly string[], most = 3): string {
  const shown = names.slice(0, most);
  const rest = names.length - shown.length;
  if (rest > 0) return `${shown.join(", ")} and ${rest} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown.join("");
}

/** The curated notes are typed with straight quotes; set them properly. */
export function typeset(text: string): string {
  return text.replace(/(^|[\s(—])'/g, "$1‘").replace(/'/g, "’").replace(/(^|[\s(—])"/g, "$1“").replace(/"/g, "”");
}

/** Something worth knowing about the country a round was about, shown once it is over. */
export function createRoundAbout(country: Country, countryIndex: CountryIndex): HTMLElement {
  const fact = el("p", { className: "round-fact" });
  // The notes are a separate download, asked for the first time one is needed.
  void import("../../core/countries/profiles").then(({ getCountryProfile }) => {
    fact.textContent = typeset(getCountryProfile(country.code)?.hook ?? "");
  }, () => undefined);
  const neighbours = (COUNTRY_BORDERS[country.code] ?? []).flatMap((code) => countryIndex.byCode.get(code) ?? []);
  return el("div", {
    className: "round-about",
    children: [
      fact,
      el("p", {
        className: "round-more",
        text: [
          country.capital ? `The capital is ${country.capital}.` : "",
          neighbours.length ? `Next to ${listNames(neighbours.map(nameInSentence))}.` : "",
        ].filter(Boolean).join(" "),
      }),
    ],
  });
}
