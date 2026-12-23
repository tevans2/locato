import type { CompletionSummary, LearningGroup } from "../../../core/academy";
import type { CountryIndex } from "../../../core/countries";
import { el } from "../../dom/createElement";
import { shellIcon } from "../../shell/icons";

export const DIFFICULTY_LABELS: Readonly<Record<LearningGroup["difficulty"], string>> = {
  1: "Starter",
  2: "Regional",
  3: "Deep cuts",
};

export function regionFlags(group: LearningGroup, countryIndex: CountryIndex): HTMLElement {
  const flags = group.countryCodes.slice(0, 3).flatMap((code) => {
    const country = countryIndex.byCode.get(code);
    return country ? [el("img", { attrs: { src: country.flagSrc, alt: "", width: "26", height: "18", loading: "lazy", decoding: "async" } })] : [];
  });
  return el("span", { className: "region-flags", attrs: { "aria-hidden": "true" }, children: flags });
}

export interface GroupCardOptions {
  readonly group: LearningGroup;
  readonly countryIndex: CountryIndex;
  readonly summary: CompletionSummary;
  readonly isNext: boolean;
  readonly isOpen: boolean;
  readonly onOpen: (group: LearningGroup) => void;
}

/** A region in the lesson list. Once started, replace its difficulty hint with progress. */
export function groupCard(options: GroupCardOptions): HTMLElement {
  const { group, summary } = options;
  const state = summary.completed ? "complete" : summary.started ? "started" : "new";
  const descriptionId = `academy-group-desc-${group.id}`;
  const statusText = summary.completed
    ? `Cleared. ${summary.mastered} of ${summary.total} mastered.`
    : `${summary.percent}% complete. ${summary.mastered} of ${summary.total} mastered.`;
  const difficulty = DIFFICULTY_LABELS[group.difficulty];
  const detail = summary.completed ? `${summary.mastered} of ${summary.total} mastered`
    : `${summary.total} countries · ${summary.started ? `${summary.percent}% complete` : difficulty}`;

  return el("li", {
    className: `academy-group-card is-${state}${options.isNext ? " is-next" : ""}${options.isOpen ? " is-open" : ""}`,
    attrs: { "data-group-id": group.id },
    children: [
      el("button", {
        className: "academy-group-open",
        attrs: { type: "button", "aria-describedby": descriptionId, "aria-expanded": String(options.isOpen), "data-group-id": group.id },
        children: [
          regionFlags(group, options.countryIndex),
          el("span", {
            className: "academy-group-label",
            children: [el("b", { text: group.title }), el("small", { text: detail, attrs: { "aria-hidden": "true" } })],
          }),
          ...(summary.completed ? [el("span", { className: "academy-group-done", attrs: { "aria-hidden": "true" }, children: [shellIcon("check", 16, 2.4)] })] : []),
          shellIcon("chevron-down", 18, 2),
        ],
        on: { click: () => options.onOpen(group) },
      }),
      el("span", { className: "sr-only", attrs: { id: descriptionId }, text: `${options.isNext ? "Up next. " : ""}${difficulty}. ${statusText}` }),
    ],
  });
}
