import type { CountryCode, CountryIndex } from "../../../core/countries";
import type { CompletionSummary, AcademyLevelStatus, LearningGroup } from "../../../core/academy";
import { el } from "../../dom/createElement";
import { createFocusBar } from "../../shell/FocusBar";
import { shellIcon } from "../../shell/icons";
import { createMapHero, showCountries, type MapHero } from "../mapHero";
import { MAP_COLOURS } from "../../map/palette";
import { countryName, countryOf, flagImage } from "./lessonMedia";

/** The frame around a lesson: the bar on top, the page at the end, and what to say when there is nothing to learn. */

export interface LessonTopBar {
  readonly element: HTMLElement;
  readonly setProgress: (done: number, total: number) => void;
  readonly setStreak: (streak: number) => void;
}

export function createLessonTopBar(options: { readonly title: string; readonly exitLabel?: string; readonly onExit: () => void }): LessonTopBar {
  const streakCount = el("span", { className: "lx-streak-count", text: "0" });
  const streak = el("span", {
    className: "lx-streak",
    attrs: { "aria-live": "polite" },
    children: [streakCount, document.createTextNode(" in a row")],
  });
  streak.hidden = true;

  const bar = createFocusBar({
    onClose: options.onExit,
    closeLabel: options.exitLabel ?? "Leave lesson",
    title: options.title,
    titleTag: "h1",
    progress: 0,
    progressLabel: "Lesson progress",
    trailing: streak,
    classNames: {
      root: "shell-focusbar lx-top",
      close: "shell-icon-btn shell-focusbar-close lx-exit",
      title: "shell-focusbar-title lx-top-title",
      progressWrap: "shell-focusbar-progress lx-top-progress",
      progress: "shell-progress lx-progress",
      progressFill: "shell-progress-fill",
    },
  });
  bar.close.removeAttribute("title");
  const element = bar.element;

  return {
    element,
    setProgress: (done, total) => bar.setProgress(total <= 0 ? 0 : done / total, `${done} of ${total} steps`),
    setStreak: (value) => {
      const show = value >= 2;
      streak.hidden = !show;
      streakCount.textContent = String(value);
    },
  };
}

// ---------------------------------------------------------------------------------------------

export interface CompletionAction {
  readonly label: string;
  readonly run: () => void;
}

export interface CompletionModel {
  readonly title: string;
  readonly subtitle: string;
  readonly correct: number;
  readonly total: number;
  readonly bestStreak: number;
  readonly newCodes: readonly CountryCode[];
  readonly practicedCodes: readonly CountryCode[];
  readonly group: LearningGroup | null;
  readonly groupBefore: CompletionSummary | null;
  readonly groupAfter: CompletionSummary | null;
  readonly levelBefore: AcademyLevelStatus;
  readonly levelAfter: AcademyLevelStatus;
  readonly primary: CompletionAction | null;
  readonly review: CompletionAction | null;
  readonly back: CompletionAction;
  readonly onOpenCountry?: (code: CountryCode) => void;
  readonly countryIndex: CountryIndex;
}

function meter(className: string, before: number, after: number, labelText: string): HTMLElement {
  const fill = el("span", { className: "lx-meter-fill" });
  fill.style.setProperty("--v", String(before));
  fill.dataset.target = String(after);
  return el("div", { className: `lx-meter ${className}`, attrs: { role: "img", "aria-label": labelText }, children: [fill] });
}

/** Moves every bar from where it was to where it is now, once it can be seen. */
function animateMeters(root: HTMLElement): void {
  const run = (): void => {
    for (const fill of root.querySelectorAll<HTMLElement>(".lx-meter-fill[data-target]")) fill.style.setProperty("--v", fill.dataset.target ?? "0");
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(run));
  else run();
}

export function createCompletionView(model: CompletionModel): MapHero {
  const met = model.newCodes.length;
  const stats = el("div", {
    className: "lx-done-stats",
    children: [
      ...(model.total ? [stat(`${model.correct} of ${model.total}`, "right first time")] : []),
      stat(String(met || model.practicedCodes.length), met ? "new countries" : "countries practised"),
      stat(String(model.bestStreak), "in a row"),
    ],
  });

  const bars: HTMLElement[] = [];
  if (model.group && model.groupBefore && model.groupAfter) {
    const before = model.groupBefore.percent;
    const after = model.groupAfter.percent;
    bars.push(
      el("section", {
        className: "lx-done-bar",
        children: [
          el("h3", { text: model.group.title }),
          el("span", { className: "lx-done-delta", text: after > before ? `${before}% to ${after}%` : `${after}%` }),
          meter("is-group", before / 100, after / 100, `${model.group.title}: ${before}% to ${after}% complete`),
        ],
      }),
    );
  }
  const levelUp = model.levelAfter.level.index > model.levelBefore.level.index;
  const next = model.levelAfter.next;
  bars.push(
    el("section", {
      className: `lx-done-bar lx-done-rank${levelUp ? " is-level-up" : ""}`,
      children: [
        el("h3", { text: levelUp ? `New rank, ${model.levelAfter.level.title}` : model.levelAfter.level.title }),
        el("span", {
          className: "lx-done-delta",
          text: next ? `${Math.max(0, next.minMastered - model.levelAfter.mastered)} more to master for ${next.title}` : "Top rank",
        }),
        meter("is-rank", levelUp ? 0 : model.levelBefore.progressToNext, model.levelAfter.progressToNext, `Progress towards ${next?.title ?? "the top"}`),
      ],
    }),
  );

  const buttons: HTMLElement[] = [];
  if (model.primary) buttons.push(actionButton(model.primary, "lx-btn lx-btn-primary next-action lx-done-next", true));
  if (model.review) buttons.push(actionButton(model.review, "lx-btn lx-btn-ghost lx-done-review"));
  buttons.push(actionButton(model.back, `lx-btn ${model.primary ? "lx-btn-ghost" : "lx-btn-primary"} lx-done-back`));

  const codes = [...new Set([...model.newCodes, ...model.practicedCodes])];
  const hero = createMapHero({
    label: "The countries in this lesson",
    className: "lx-done",
    words: [
      el("h2", { className: "lx-done-title", text: model.title, attrs: { tabindex: "-1" } }),
      el("p", { className: "lx-done-sub", text: model.subtitle }),
      stats,
      ...bars,
      el("div", { className: "lx-done-actions", children: buttons }),
    ],
    nameOf: (code) => countryName(model.countryIndex, code),
    ...(model.onOpenCountry ? { onPick: model.onOpenCountry } : {}),
    show: (map) => {
      map.set({
        fills: Object.fromEntries(codes.map((code) => [code, MAP_COLOURS.right])),
        names: codes.flatMap((code) => {
          const at = map.labelPlace(code);
          return at ? [{ text: countryName(model.countryIndex, code), at }] : [];
        }),
      });
      showCountries(map, codes, true);
    },
  });
  hero.element.dataset.phase = "complete";
  const flags = codes.slice(0, 12).map((code) =>
    el("button", {
      className: "lx-chip",
      attrs: { type: "button", "aria-label": `About ${countryName(model.countryIndex, code)}` },
      children: [flagImage(countryOf(model.countryIndex, code), "lx-flag lx-flag-chip", true), el("span", { text: countryName(model.countryIndex, code) })],
      on: { click: () => model.onOpenCountry?.(code) },
    }),
  );
  const element = el("div", {
    className: "lx-done-page",
    children: [hero.element, ...(flags.length ? [el("section", { className: "lx-done-chips", attrs: { "aria-label": "Countries in this lesson" }, children: flags })] : [])],
  });
  animateMeters(element);
  return { ...hero, element };
}

export function stat(value: string, label: string, note = ""): HTMLElement {
  return el("div", {
    className: "lx-stat",
    children: [el("strong", { text: value }), el("span", { className: "lx-stat-label", text: label }), ...(note ? [el("span", { className: "lx-stat-note", text: note })] : [])],
  });
}

function actionButton(action: CompletionAction, className: string, withArrow = false): HTMLButtonElement {
  return el("button", {
    className,
    attrs: { type: "button" },
    children: [el("span", { text: action.label }), ...(withArrow ? [shellIcon("arrow-right", 20, 2)] : [])],
    on: { click: action.run },
  });
}

// ---------------------------------------------------------------------------------------------

/** A page with one thing to say, beside the still world map. */
export function createMessageView(options: {
  readonly title: string;
  readonly body: string;
  readonly actions: readonly (CompletionAction & { readonly primary?: boolean })[];
}): MapHero {
  return createMapHero({
    label: "World map",
    className: "lx-page lx-message",
    words: [
      el("h2", { className: "lx-message-title", text: options.title, attrs: { tabindex: "-1" } }),
      el("p", { className: "lx-message-body", text: options.body }),
      el("div", {
        className: "lx-message-actions",
        children: options.actions.map((action) => actionButton(action, `lx-btn ${action.primary ? "lx-btn-primary" : "lx-btn-ghost"}`)),
      }),
    ],
    show: (map) => map.whole({ now: true }),
  });
}
