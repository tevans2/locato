import { DAILY_FORMAT, formatDailyDate, DAILY_FORMAT_WITHOUT_OVERLAND, DAILY_HINT_PENALTY, DAILY_WRONG_GUESS_PENALTY, type DailyChallenge } from "../../core/dailyChallenge";
import type { Screen } from "../../app/router";
import type { ShellContext } from "../shell/types";
import { el } from "../dom/createElement";
import { shellIcon } from "../shell/icons";
import { createSitePage } from "../shell/SiteHeader";
import { createMapHero, showCountries } from "../components/mapHero";
import "../../styles/daily-result.css";

export function createDailyIntroScreen(options: {
  readonly shell: ShellContext;
  readonly challenge: DailyChallenge;
  readonly roundsPlayed: number;
  readonly onStart: () => void;
}): Screen {
  const { challenge, roundsPlayed } = options;
  const format = challenge.challengeVersion === 2 ? (challenge.overlandRoute ? DAILY_FORMAT : DAILY_FORMAT_WITHOUT_OVERLAND) : [
    { label: "Mixed country questions", rounds: "1–8" },
    { label: "Map Tap", rounds: "9" },
    { label: "Street View", rounds: "10" },
  ];
  const theme = challenge.theme;
  const hero = createMapHero({
    className: "daily-card",
    label: theme ? `Map of today's part of the world, ${theme.title}` : "World map",
    show: (map) => { map.set({ dots: false }); showCountries(map, theme?.countryCodes ?? [], true); },
    words: [
      el("p", { className: "hero-when", children: [
        el("b", { children: [shellIcon("calendar-days", 17), document.createTextNode("Daily challenge")] }),
        el("time", { attrs: { datetime: challenge.date }, text: formatDailyDate(challenge.date, "short") }),
      ] }),
      el("h1", { className: "daily-theme-title", text: theme?.title ?? "Today's world tour" }),
      el("p", { className: "lead", text: theme?.description ?? "Ten geography questions, the same for everyone today." }),
      ...(roundsPlayed > 0 ? [el("p", { className: "daily-resume-note", text: `${roundsPlayed} of 10 rounds completed. Continue where you left off.` })] : []),
      el("div", { className: "hero-actions", children: [
        el("button", { className: "shell-btn shell-btn-primary daily-start-button", text: roundsPlayed > 0 ? "Resume today's challenge" : "Start today's challenge", attrs: { type: "button", "data-action": "start-daily" }, on: { click: options.onStart } }),
      ] }),
      el("p", { className: "hero-foot note", text: "Ten rounds, 100 points, one scored attempt." }),
    ],
  });
  const page = createSitePage(options.shell, {
    section: "daily", id: "daily-intro", className: "is-full daily-intro-screen",
    content: [
      hero.element,
      el("div", { className: "daily-about", children: [
        el("section", { children: [
          el("h2", { className: "daily-itinerary-title", text: "Today's rounds" }),
          el("section", { className: "daily-format", attrs: { "aria-label": "Today's round order" }, children: format.map((stage) => el("article", { children: [
            el("span", { text: stage.rounds }), el("strong", { text: stage.label }),
          ] })) }),
        ] }),
        el("section", { className: "daily-scoring", children: [
          el("h2", { text: "How scoring works" }),
          el("p", { text: `Each round is worth 10 points. A hint costs ${DAILY_HINT_PENALTY} points and a wrong guess costs ${DAILY_WRONG_GUESS_PENALTY} points. Passing or revealing an answer earns 0. Map Tap awards points for how close you pin the location.${challenge.overlandRoute ? ` In Overland, every guess beyond the shortest route's length counts as a wrong guess.` : ""}` }),
          el("p", { text: challenge.themeScoped
            ? "It starts with flags most people know and gets harder. All ten rounds follow today's theme."
            : "Your saved challenge continues with its original questions and order." }),
          el("p", { text: "Score comes first on the leaderboard; time breaks ties. Your progress saves as you play." }),
        ] }),
      ] }),
    ],
  });
  return { element: page.element, destroy: () => { hero.destroy(); page.destroy(); } };
}

export function createDailyPracticeCompleteScreen(shell: ShellContext, count: number, onBack: () => void): Screen {
  const hero = createMapHero({
    className: "daily-card",
    label: "World map",
    show: (map) => map.whole({ now: true }),
    words: [
      el("p", { className: "hero-when", text: "Daily practice" }),
      el("h1", { className: "daily-theme-title", text: "That's all of them" }),
      el("p", { className: "lead", text: `You went back over ${count} question${count === 1 ? "" : "s"} from today's challenge. Your scored result stays the same.` }),
      el("div", { className: "hero-actions", children: [el("button", { className: "shell-btn shell-btn-primary", text: "Back to daily result", attrs: { type: "button" }, on: { click: onBack } })] }),
    ],
  });
  const page = createSitePage(shell, { section: "daily", id: "daily-practice-result", className: "is-full", content: [hero.element] });
  return { element: page.element, destroy: () => { hero.destroy(); page.destroy(); } };
}
