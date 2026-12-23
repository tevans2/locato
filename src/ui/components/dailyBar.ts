import { DAILY_MAX_SCORE, DAILY_POINTS_PER_ROUND } from "../../core/dailyChallenge";
import { el } from "../dom/createElement";
import { createFocusBar, type FocusBarHandle } from "../shell/FocusBar";

export interface DailyBarOptions {
  /** The day's theme. */
  readonly title: string;
  /** Optional live value alongside the round number, e.g. the route's remaining points. */
  readonly roundDetail?: HTMLElement;
  /** Replaying the rounds that lost points: nothing is scored. */
  readonly practice?: boolean;
  readonly onClose: () => void;
}

export interface DailyBarState {
  /** The round being played, from 1. */
  readonly round: number;
  readonly total: number;
  /** Points won in each finished round; `null` where the round was only practice. */
  readonly points: readonly (number | null)[];
  /** What the round being played is still worth. */
  readonly worth?: number;
}

export interface DailyBarHandle {
  readonly element: FocusBarHandle["element"];
  readonly update: (state: DailyBarState) => void;
}

/** The bar over every daily round: ✕, today's theme, ten marks and the score so far. */
export function createDailyBar(options: DailyBarOptions): DailyBarHandle {
  const label = el("small", { className: "daily-round-label" });
  const marks = el("ol", { className: "daily-ticks", attrs: { "aria-hidden": "true" } });
  const score = el("strong", { className: "daily-score" });
  const bar = createFocusBar({
    onClose: options.onClose,
    closeLabel: options.practice ? "Back to daily result" : "Leave the daily challenge (progress is saved)",
    title: options.title,
    detail: options.roundDetail
      ? el("div", { className: "daily-round-info", children: [label, options.roundDetail] })
      : label,
    progress: marks,
    ...(options.practice ? {} : { trailing: score }),
  });
  bar.element.classList.add("daily-bar");
  return {
    element: bar.element,
    update({ round, total, points, worth }) {
      const won = points.reduce<number>((sum, value) => sum + (value ?? 0), 0);
      label.textContent = `${options.practice ? "Review" : "Round"} ${Math.min(round, total)} of ${total}`;
      if (score.textContent !== String(won)) score.replaceChildren(el("span", { text: String(won) }));
      score.setAttribute("aria-label", `Score ${won} of ${DAILY_MAX_SCORE}`);
      while (marks.children.length < total) marks.append(el("li"));
      [...marks.children].forEach((mark, index) => {
        const done = index < points.length;
        const live = !done && index === round - 1;
        mark.className = done ? "is-done" : live ? "is-current" : "";
        const value = done ? points[index] ?? DAILY_POINTS_PER_ROUND : live ? worth ?? DAILY_POINTS_PER_ROUND : 0;
        (mark as HTMLElement).style.setProperty("--v", String(value / DAILY_POINTS_PER_ROUND));
      });
    },
  };
}
