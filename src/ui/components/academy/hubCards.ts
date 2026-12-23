import { countryMastery, type AcademyProgress, type CompletionSummary, type LearningGroup } from "../../../core/academy";
import { el } from "../../dom/createElement";
import { shellIcon } from "../../shell/icons";

export const DIFFICULTY_LABELS: Readonly<Record<LearningGroup["difficulty"], string>> = {
  1: "Starter",
  2: "Regional",
  3: "Deep cuts",
};

/** One dot for each country in a group, coloured like the map. */
export function masteryDots(group: LearningGroup, progress: AcademyProgress): HTMLElement {
  return el("span", { className: "academy-dots", attrs: { "aria-hidden": "true" }, children: group.countryCodes.map((code) => el("i", { attrs: { "data-mastery": countryMastery(progress, code) } })) });
}

export interface GroupCardOptions {
  readonly group: LearningGroup;
  readonly progress: AcademyProgress;
  readonly summary: CompletionSummary;
  readonly isNext: boolean;
  readonly isOpen: boolean;
  readonly onOpen: (group: LearningGroup) => void;
}

/** A group in the list: its name, and how much of it is known. */
export function groupCard(options: GroupCardOptions): HTMLElement {
  const { group, summary } = options;
  const state = summary.completed ? "complete" : summary.started ? "started" : "new";
  const descriptionId = `academy-group-desc-${group.id}`;
  const statusText = summary.completed
    ? `Cleared. ${summary.mastered} of ${summary.total} mastered.`
    : `${summary.percent}% complete. ${summary.mastered} of ${summary.total} mastered.`;

  return el("li", {
    className: `academy-group-card is-${state}${options.isNext ? " is-next" : ""}${options.isOpen ? " is-open" : ""}`,
    attrs: { "data-group-id": group.id },
    children: [
      el("button", {
        className: "academy-group-open",
        attrs: { type: "button", "aria-describedby": descriptionId, "aria-expanded": String(options.isOpen), "data-group-id": group.id },
        children: [
          el("b", { text: group.title }),
          ...(summary.completed ? [el("span", { className: "academy-group-done", attrs: { "aria-hidden": "true" }, children: [shellIcon("check", 18, 2.4)] })] : []),
          masteryDots(group, options.progress),
        ],
        on: { click: () => options.onOpen(group) },
      }),
      el("span", { className: "sr-only", attrs: { id: descriptionId }, text: `${options.isNext ? "Up next. " : ""}${DIFFICULTY_LABELS[group.difficulty]}. ${statusText}` }),
    ],
  });
}
