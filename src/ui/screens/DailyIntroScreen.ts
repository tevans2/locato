import { DAILY_FORMAT, formatDailyDate, DAILY_FORMAT_WITHOUT_OVERLAND, DAILY_HINT_PENALTY, DAILY_WRONG_GUESS_PENALTY, type DailyChallenge } from "../../core/dailyChallenge";
import type { Screen } from "../../app/router";
import type { ShellContext } from "../shell/types";
import { el } from "../dom/createElement";
import { createSitePage } from "../shell/SiteHeader";
import { shellIcon } from "../shell/icons";
import "../../styles/daily-result.css";

export function createDailyIntroScreen(options: {
  readonly shell: ShellContext;
  readonly challenge: DailyChallenge;
  readonly roundsPlayed: number;
  readonly onStart: () => void;
}): Screen {
  const { challenge, roundsPlayed } = options;
  const format = challenge.challengeVersion === 2 ? (challenge.overlandRoute ? DAILY_FORMAT : DAILY_FORMAT_WITHOUT_OVERLAND) : [
    { label: "Mixed country questions", rounds: "1–8", icon: "flag" as const },
    { label: "Map Tap", rounds: "9", icon: "globe" as const },
    { label: "Street View", rounds: "10", icon: "binoculars" as const },
  ];
  const theme = challenge.theme;
  const stat = (label: string, value: string, mono = false) => el("div", { children: [el("span", { className: "at-cap", text: label }), el("b", { className: mono ? "at-num" : "", text: value })] });
  return createSitePage(options.shell, {
    section: "daily", id: "daily-intro", className: "daily-intro-screen",
    content: [
      // .today: the theme and start button, with today's region beside it.
      el("section", { className: "at-today daily-intro-panel", children: [
        el("div", { className: "daily-intro-lead", children: [
          el("div", { className: "at-no", text: `Daily · ${formatDailyDate(challenge.date)}` }),
          el("h1", { className: "daily-theme-title", text: theme?.title ?? "Today's world tour" }),
          el("p", { text: theme?.description ?? "Ten geography questions, the same for everyone today." }),
          ...(roundsPlayed > 0 ? [el("p", { className: "daily-resume-note at-dim", text: `${roundsPlayed} of 10 rounds completed. Continue where you left off.` })] : []),
          el("div", { className: "at-actions", children: [
            el("button", { className: "at-btn blue daily-start-button", attrs: { type: "button", "data-action": "start-daily" }, children: [
              el("span", { text: roundsPlayed > 0 ? "Resume today's challenge" : "Start today's challenge" }), shellIcon("arrow-right", 17, 1.8),
            ], on: { click: options.onStart } }),
          ] }),
          el("div", { className: "at-meta", children: [stat("Rounds", "10", true), stat("Points", "100", true), stat("Attempts", "One scored")] }),
        ] }),
        el("figure", { className: "at-region", children: theme
          ? [el("img", { attrs: { src: `/assets/field-maps/${theme.id}.svg`, alt: `Featured countries in ${theme.title}`, width: "530", height: "340" } }),
            el("figcaption", { className: "at-cap", text: `${theme.countryCodes.length} countries in today's region` })]
          : [] }),
      ] }),
      el("div", { className: "at-duo", children: [
        el("section", { children: [
          el("div", { className: "at-sec-h", children: [el("h2", { className: "daily-itinerary-title", text: "Today’s rounds" }), el("span", { className: "at-dim", text: `${format.length} stages` })] }),
          el("section", { className: "daily-format at-rows", attrs: { "aria-label": "Today's round order" }, children: format.map((stage) => el("article", { className: "at-row", children: [
            el("span", { className: "at-ic", children: [shellIcon(stage.icon, 17, 1.8)] }), el("strong", { text: stage.label }), el("span", { className: "at-num at-dim", text: stage.rounds }),
          ] })) }),
        ] }),
        el("section", { className: "daily-scoring", children: [
          el("div", { className: "at-sec-h", children: [el("h2", { text: "How scoring works" })] }),
          el("p", { className: "at-text", text: `Each round is worth 10 points. A hint costs ${DAILY_HINT_PENALTY} points and a wrong guess costs ${DAILY_WRONG_GUESS_PENALTY} points. Passing or revealing an answer earns 0. Map Tap awards points for how close you pin the location.${challenge.overlandRoute ? ` In Overland, every guess beyond the shortest route's length counts as a wrong guess.` : ""}` }),
          el("p", { className: "at-text", text: challenge.themeScoped
            ? "Start with familiar flags, then build through country questions and two final rounds. All ten rounds follow today's theme."
            : "Your saved challenge continues with its original questions and order." }),
          el("p", { className: "at-text", text: "Score comes first on the leaderboard; time breaks ties. Your progress saves as you play." }),
        ] }),
      ] }),
    ],
  });
}

export function createDailyPracticeCompleteScreen(shell: ShellContext, count: number, onBack: () => void): Screen {
  return createSitePage(shell, { section: "daily", id: "daily-practice-result", content: [
    el("section", { className: "at-page-h daily-intro-panel", children: [
      el("div", { className: "at-no", text: "Daily practice" }),
      el("h1", { className: "daily-theme-title", text: "Another step forward" }),
      el("p", { text: `You revisited ${count} question${count === 1 ? "" : "s"} from your daily challenge. Your scored daily result stays the same.` }),
      el("div", { className: "at-actions", attrs: { style: "margin-top:24px" }, children: [el("button", { className: "at-btn blue", text: "Back to daily result", attrs: { type: "button" }, on: { click: onBack } })] }),
    ] }),
  ] });
}
