import {
  ACADEMY_SKILLS,
  boxOf,
  countryMastery,
  groupCompletion,
  lookalikesFor,
  MAX_BOX,
  type AcademyProgress,
  type AcademySkill,
  type LearningGroup,
} from "../../../core/academy";
import type { CountryCode, CountryIndex } from "../../../core/countries";
import { el } from "../../dom/createElement";
import { shellIcon } from "../../shell/icons";
import { MASTERY_LABELS } from "./MasteryMap";

export const SKILL_LABELS: Readonly<Record<AcademySkill, string>> = {
  flag: "Flag",
  shape: "Shape",
  capital: "Capital",
  map: "Map",
};

export interface GroupPanelOptions {
  readonly group: LearningGroup;
  readonly progress: AcademyProgress;
  readonly countryIndex: CountryIndex;
  readonly pickedCode: CountryCode | null;
  readonly onClose: () => void;
  readonly onStartLesson: (lessonId: string) => void;
  readonly onOpenCountry: (code: CountryCode) => void;
  readonly onHoverCountry: (code: CountryCode | null) => void;
}

/** The weakest country in the group that has a lookalike set: the drill most worth doing. */
export function lookalikeTarget(group: LearningGroup, progress: AcademyProgress): CountryCode | null {
  const candidates = group.countryCodes.filter((code) => lookalikesFor(code).length > 0);
  if (candidates.length === 0) return null;
  const strength = (code: CountryCode) => ACADEMY_SKILLS.reduce((sum, skill) => sum + boxOf(progress, code, skill), 0);
  return [...candidates].sort((a, b) => strength(a) - strength(b))[0] ?? null;
}

/** Four short bars, one for each thing to know about a country. */
function skillBars(progress: AcademyProgress, code: CountryCode): HTMLElement {
  return el("span", {
    className: "academy-skill-bars",
    children: ACADEMY_SKILLS.map((skill) => {
      const box = boxOf(progress, code, skill);
      return el("i", { attrs: { "data-skill": skill, title: `${SKILL_LABELS[skill]}, ${box} of ${MAX_BOX}`, style: `--v:${box / MAX_BOX}` } });
    }),
  });
}

function countryRow(options: GroupPanelOptions, code: CountryCode): HTMLElement | null {
  const country = options.countryIndex.byCode.get(code);
  if (!country) return null;
  const level = countryMastery(options.progress, code);
  const skillSummary = ACADEMY_SKILLS.map((skill) => `${SKILL_LABELS[skill]} ${boxOf(options.progress, code, skill)} of ${MAX_BOX}`).join(", ");
  const button = el("button", {
    className: "academy-country-row",
    attrs: {
      type: "button",
      "data-country": code,
      "aria-label": `${country.name}, capital ${country.capital}. ${MASTERY_LABELS[level]}. ${skillSummary}. Open country profile.`,
    },
    children: [
      el("img", { className: "academy-country-flag", attrs: { src: country.flagSrc, alt: "", width: "36", height: "24", loading: "lazy", decoding: "async" } }),
      el("span", { className: "academy-country-text", children: [el("strong", { text: country.name }), el("span", { text: country.capital })] }),
      skillBars(options.progress, code),
    ],
    on: {
      click: () => options.onOpenCountry(code),
      pointerenter: () => options.onHoverCountry(code),
      pointerleave: () => options.onHoverCountry(null),
      focus: () => options.onHoverCountry(code),
      blur: () => options.onHoverCountry(null),
    },
  });
  return el("li", { className: code === options.pickedCode ? "is-picked" : "", children: [button] });
}

export function groupPanel(options: GroupPanelOptions): HTMLElement {
  const { group, progress } = options;
  const summary = groupCompletion(progress, group);
  const titleId = `academy-panel-title-${group.id}`;
  const lookalikeCode = lookalikeTarget(group, progress);
  const startLabel = summary.completed ? "Practise again" : summary.started ? "Continue lesson" : "Start lesson";

  const title = el("h2", { className: "academy-panel-title", text: group.title, attrs: { id: titleId, tabindex: "-1" } });
  const rows = group.countryCodes.map((code) => countryRow(options, code)).filter((row): row is HTMLElement => row !== null);

  return el("section", {
    className: `academy-panel${summary.completed ? " is-complete" : ""}`,
    attrs: { "aria-labelledby": titleId, "data-group-id": group.id },
    children: [
      el("button", { className: "shell-back academy-panel-close", attrs: { type: "button" }, children: [shellIcon("arrow-left", 20, 2), el("span", { text: "All regions" })], on: { click: () => options.onClose() } }),
      title,
      el("p", { className: "academy-panel-blurb", text: `${group.blurb}.`.replace(/([.!?])\.$/, "$1") }),
      el("div", {
        className: "academy-panel-actions",
        children: [
          el("button", { className: "primary-action academy-panel-start", attrs: { type: "button" }, text: startLabel, on: { click: () => options.onStartLesson(group.id) } }),
          ...(lookalikeCode
            ? [el("button", {
                className: "secondary-action academy-panel-lookalikes",
                attrs: { type: "button", title: "Practise the countries people mix up with each other" },
                text: "Lookalikes",
                on: { click: () => options.onStartLesson(`lookalikes:${lookalikeCode}`) },
              })]
            : []),
        ],
      }),
      el("p", { className: "academy-panel-list-head", text: `${summary.mastered} of ${summary.total} mastered. The bars are flag, shape, capital and map.` }),
      el("ul", { className: "academy-country-list", attrs: { "aria-label": `Countries in ${group.title}` }, children: rows }),
    ],
  });
}
