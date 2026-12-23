import { DAILY_MAX_SCORE, DAILY_POINTS_PER_ROUND, formatDailyDate, formatDailyTime, getLocalDailyDate, type DailyRoundMark, type DailyRoundResult } from "../../core/dailyChallenge";
import { dailyThemeForDate } from "../../core/dailyThemes";
import { getCategory } from "../../core/categories";
import type { CountryIndex } from "../../core/countries";
import { findMapTapLocation } from "../../core/maptap/locations";
import type { ShellContext } from "../shell/types";
import { fetchDailyLeaderboard, fetchDailySummary, postGuestDailyResult, type DailyLeaderboardEntry, type DailySummary } from "../../core/auth";
import { recordDailyAchievement, type Achievement } from "../../storage/achievements";
import { readGuestBoardName, saveDailyResult, saveGuestBoardName, type DailyResultSave } from "../../storage/dailySave";
import type { Screen } from "../../app/router";
import { el } from "../dom/createElement";
import { createSitePage } from "../shell/SiteHeader";
import { shareResult } from "../shell/ResultsCard";
import { shareLink } from "../../core/shareLink";
import { shellIcon } from "../shell/icons";
import { createMapHero, showCountries } from "../components/mapHero";
import { earnedColour } from "../map/palette";
import type { LngLat } from "../map/projection";
import { GAME_MODE_GROUPS, gameModeCatalogueEntry, type GameModeId } from "../../core/gameModes";
import { overlandDailyNumber } from "../../core/overland/routes";
import { mysteryDailyNumber } from "../../core/mystery/round";
import "../../styles/daily-result.css";

export interface DailyResultScreenOptions {
  /** Navigation shell (docs/navigation.md). */
  readonly shell: ShellContext;
  readonly result: DailyResultSave;
  readonly storage: Storage;
  readonly countryIndex: CountryIndex;
  readonly onPractice: () => void;
  /** The signed-in player, to find their row on today's leaderboard. */
  readonly currentUserId?: string | null;
}

/** Leaderboard rows shown before the list folds down to the player's own row. */
const LEADERBOARD_TOP = 10;
const MARK_LABELS: Record<DailyRoundMark, string> = { correct: "Full points", hint: "Assisted or partial", miss: "Missed or passed" };

// Each kind of daily round, and the full game it comes from.
const DAILY_ROUND_GAMES: Readonly<Record<string, GameModeId>> = {
  flags: "flags", capitals: "capitals", shapes: "shapes", "pick-country": "click-country", "spot-country": "spot-country",
  overland: "overland", "map-tap": "map-tap", "streetview-country": "streetview-country",
};
// Older dailies have no per-round detail: suggest the games most unlike a quiz.
const FALLBACK_GAMES: readonly GameModeId[] = ["overland", "map-tap", "flags"];
const KEEP_PLAYING_COUNT = 3;
const GAME_COUNT = GAME_MODE_GROUPS.reduce((sum, group) => sum + group.modes.length, 0);

export interface KeepPlayingGame {
  readonly game: GameModeId;
  /** Points dropped on this game's rounds today, or null for an older daily without detail. */
  readonly lost: number | null;
}

/** The full games behind today's rounds, the ones that cost the most points first. */
export function keepPlayingGames(result: Pick<DailyResultSave, "rounds">): readonly KeepPlayingGame[] {
  if (!result.rounds?.length) return FALLBACK_GAMES.map((game) => ({ game, lost: null }));
  const lost = new Map<GameModeId, number>();
  for (const round of result.rounds) {
    const game = DAILY_ROUND_GAMES[round.categoryId];
    if (game) lost.set(game, (lost.get(game) ?? 0) + Math.max(0, DAILY_POINTS_PER_ROUND - round.points));
  }
  // Map order is first appearance, so ties keep the daily's own order.
  return [...lost].sort((a, b) => b[1] - a[1]).slice(0, KEEP_PLAYING_COUNT).map(([game, points]) => ({ game, lost: points }));
}

type BoardResult = Pick<DailyResultSave, "score" | "timeMs" | "hintsUsed">;

/** Where `result` would place among `entries`, by the board's order: score, then time, then hints. */
export function dailyPlacement(entries: readonly { readonly result: BoardResult }[], result: BoardResult): number {
  return 1 + entries.filter(({ result: other }) => other.score !== result.score ? other.score > result.score
    : other.timeMs !== result.timeMs ? other.timeMs < result.timeMs : other.hintsUsed < result.hintsUsed).length;
}

/**
 * The board with this guest's own entry in place. A result kept off other players' boards still
 * shows to its own player, as it does for accounts (the server can't tell who's viewing).
 */
export function withGuestEntry(entries: readonly DailyLeaderboardEntry[], result: DailyResultSave, guestEntry: { readonly id: string; readonly name: string }): readonly DailyLeaderboardEntry[] {
  const id = `guest:${guestEntry.id}`;
  if (entries.some((entry) => entry.user.id === id)) return entries;
  const { rounds: _rounds, version: _version, startTicket: _ticket, guestEntry: _entry, ...publicResult } = result;
  const own: DailyLeaderboardEntry = { rank: 0, user: { id, username: guestEntry.name, avatarEmoji: null }, result: publicResult, guest: true };
  const at = dailyPlacement(entries, result) - 1;
  return [...entries.slice(0, at), own, ...entries.slice(at)].map((entry, index) => ({ ...entry, rank: index + 1 }));
}

export { formatDailyDate } from "../../core/dailyChallenge";

/** "7h 12m" until the next local midnight, when a new daily opens. */
export function formatUntilNextDaily(now: Date): string {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const minutes = Math.max(1, Math.ceil((next.getTime() - now.getTime()) / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

/** "3 min 32 s". */
function readableTime(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min${seconds % 60 ? ` ${seconds % 60} s` : ""}`;
}

export function createDailyResultScreen(options: DailyResultScreenOptions): Screen {
  let destroyed = false;
  const { result } = options;
  const isToday = result.date === getLocalDailyDate();
  const achievementResult = recordDailyAchievement(options.storage, result.date);
  const shareLabel = el("span", { text: "Share", attrs: { "aria-live": "polite" } });
  const shareButton = el("button", { className: "shell-btn shell-btn-primary", attrs: { type: "button", "data-action": "share" }, children: [shellIcon("share-2", 16), shareLabel] });
  const homeButton = el("button", { className: "shell-btn shell-btn-quiet", attrs: { type: "button", "data-action": "more-games" }, children: [el("span", { text: "Play more games" })] });
  // Streak: this device's count until the account's (every device) arrives.
  const streakLine = el("b");
  const showStreak = (days: number) => streakLine.replaceChildren(shellIcon("trophy", 16), `${days} day${days === 1 ? "" : "s"} running`);
  showStreak(achievementResult.streak);
  const rankBadge = el("p", { className: "daily-result-rank", attrs: { hidden: "" } });
  const nextDaily = el("span", { className: "daily-next-countdown" });
  const leaderboardPanel = el("section", { className: "daily-side-panel daily-leaderboard-panel", children: [el("h2", { text: "Today's leaderboard" }), el("p", { className: "muted", text: "Loading today's leaderboard…" })] });
  const retentionPanel = el("div", { className: "daily-retention-panel" });
  const practiceRounds = result.rounds?.filter((round) => round.points < DAILY_POINTS_PER_ROUND) ?? [];
  // Signed out, today: where this result would place, and the way onto the board (an account first,
  // or just a name). Filled in once the board loads.
  const claimPanel = el("section", { className: "daily-claim", attrs: { hidden: "", "aria-live": "polite", "data-testid": "daily-claim" } });
  let guestEntry = options.currentUserId ? null : result.guestEntry ?? null;
  let board: readonly DailyLeaderboardEntry[] | null = null;

  function roundExplanation(round: DailyRoundResult): string {
    if (round.missed) return "Passed";
    if (round.categoryId === "map-tap") return `${Math.round(round.distanceKm ?? 0).toLocaleString("en-US")} km away`;
    if (round.points === DAILY_POINTS_PER_ROUND) return "Right first time";
    const wrong = round.categoryId === "overland" ? "extra guess" : "wrong guess";
    return [round.hintsUsed > 0 ? `${round.hintsUsed} hint${round.hintsUsed === 1 ? "" : "s"}` : "", round.wrongGuesses > 0 ? `${round.wrongGuesses} ${wrong}${round.wrongGuesses === 1 ? "" : "es"}` : ""].filter(Boolean).join(", ");
  }

  /** What each round asked for: its answer in words, its flag, and where it is on the map. */
  const answers = (result.rounds ?? []).map((round) => {
    const country = round.countryCode ? options.countryIndex.byCode.get(round.countryCode) : undefined;
    const location = round.targetId && round.categoryId === "map-tap" ? findMapTapLocation(round.targetId) : undefined;
    const routeEnds = round.categoryId === "overland" ? (round.targetId ?? "").split("-") : null;
    const nameOf = (code: string) => options.countryIndex.byCode.get(code)?.name ?? code;
    const text = routeEnds ? routeEnds.map(nameOf).join(" to ") : location ? location.name
      : round.categoryId === "capitals" ? country?.capital ?? "" : country?.name ?? round.countryCode ?? "";
    const label = round.categoryId === "map-tap" ? "Map Tap" : round.categoryId === "streetview-country" ? "Street View" : round.categoryId === "overland" ? "Overland" : getCategory(round.categoryId)?.label ?? round.categoryId;
    const codes = routeEnds ? routeEnds.filter((code) => options.countryIndex.byCode.has(code)) : country ? [country.code] : [];
    const place: LngLat | null = location ? [location.lng, location.lat] : null;
    return { round, text, label, codes, place };
  });

  const theme = result.challengeVersion === 2 ? dailyThemeForDate(result.date) : null;
  /** Rounds counted in so far: straight after the last answer they arrive one by one. */
  const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const fresh = !calm && answers.length > 0 && Math.abs(Date.now() - result.completedAt) < 8_000;
  let counted = fresh ? 0 : answers.length;
  let pointedAt: number | null = null;
  const scoreText = el("strong", { attrs: { "aria-hidden": "true" }, text: String(fresh ? 0 : result.score) });

  function drawAnswers(): void {
    const seen = answers.slice(0, counted);
    const fills: Record<string, string> = {};
    // A country asked about twice takes the colour of its worse round.
    for (const { codes, round } of [...seen].sort((a, b) => b.round.points - a.round.points)) for (const code of codes) fills[code] = earnedColour(round.points, DAILY_POINTS_PER_ROUND);
    const placeOf = (answer: (typeof answers)[number]) => answer.place ?? hero.map.labelPlace(answer.codes[0] ?? "");
    const named = new Set<string>();
    const pointed = pointedAt === null ? undefined : answers[pointedAt];
    const pointedPlace = pointed ? placeOf(pointed) : null;
    hero.map.set({
      fills,
      dots: Object.keys(fills),
      pins: seen.flatMap(({ place, round }) => (place ? [{ at: place, dot: true, fill: earnedColour(round.points, DAILY_POINTS_PER_ROUND) }] : [])),
      names: seen.flatMap((answer) => {
        if (answer === pointed) return [];
        if (answer.place) return [{ text: answer.text, at: answer.place }];
        return answer.codes.flatMap((code) => {
          const at = hero.map.labelPlace(code);
          if (named.has(code)) return [];
          named.add(code);
          return at ? [{ text: options.countryIndex.byCode.get(code)?.name ?? code, at }] : [];
        });
      }),
      tags: pointed && pointedPlace ? [{ text: pointed.text, at: pointedPlace }] : [],
    });
  }
  function pointAt(position: number | null): void {
    if (pointedAt === position) return;
    pointedAt = position;
    hero.map.whenReady(drawAnswers);
  }

  const recapRows = answers.map(({ round, text, label, codes }, position) => {
    const mark = result.marks[position] ?? (round.points === DAILY_POINTS_PER_ROUND ? "correct" : round.points > 0 ? "hint" : "miss");
    const code = codes[0];
    const content = [
      el("i", { className: "daily-recap-bar", attrs: { "aria-hidden": "true", style: `--v:${round.points / DAILY_POINTS_PER_ROUND}` } }),
      el("span", { className: "daily-recap-flags", attrs: { "aria-hidden": "true" }, children: codes.length
        ? codes.map((each) => el("img", { attrs: { src: `/assets/flags/${each.toLowerCase()}.svg`, alt: "" } }))
        : [shellIcon("map-pin", 28, 1.8)] }),
      el("strong", { className: "daily-recap-points", attrs: { "aria-label": `${round.points} out of ${DAILY_POINTS_PER_ROUND}` }, text: String(round.points) }),
      el("span", { className: "daily-recap-answer", children: [el("b", { text }), el("span", { className: "daily-recap-mode", text: label }), el("span", { className: "daily-recap-reason", text: roundExplanation(round) })] }),
    ];
    const row = el("li", { className: `daily-recap-row is-${mark}${position < counted ? " is-in" : ""}`, children: [
      code && codes.length === 1
        ? el("button", { attrs: { type: "button", title: `About ${options.countryIndex.byCode.get(code)?.name ?? code}` }, on: { click: () => options.shell.openCountry(code) }, children: content })
        : el("div", { children: content }),
    ] });
    row.addEventListener("pointerenter", (event) => { if (event.pointerType === "mouse") pointAt(position); });
    row.addEventListener("pointerleave", () => pointAt(null));
    row.addEventListener("focusin", () => pointAt(position));
    row.addEventListener("focusout", () => pointAt(null));
    return row;
  });

  const recap = el("section", { className: "daily-recap", attrs: { "aria-label": "Round by round review" }, children: [
    answers.length
      ? el("ol", { className: "daily-recap-list", children: recapRows })
      : el("ol", { className: "marks", attrs: { "aria-label": "Rounds at a glance" }, children: result.marks.map((mark, position) => el("li", { className: `is-${mark}`, attrs: { "aria-label": `Round ${position + 1}: ${MARK_LABELS[mark]}` } })) }),
    ...(practiceRounds.length ? [el("div", { className: "daily-practice-cta", children: [
        el("button", { className: "shell-btn shell-btn-quiet", text: "Practise what you missed", attrs: { type: "button", "data-action": "practice-daily" }, on: { click: options.onPractice } }),
        el("p", { text: `Revisit ${practiceRounds.length} question${practiceRounds.length === 1 ? "" : "s"} where you lost points. Your daily score won't change.` })] })]
      : []),
  ] });

  // The games behind today's rounds, so the daily leads into the rest of Locato.
  const keepPlaying = el("section", { className: "daily-keep-playing", attrs: { "aria-labelledby": "daily-keep-playing-title", tabindex: "-1" }, children: [
    el("div", { className: "daily-keep-heading", children: [
      el("h2", { attrs: { id: "daily-keep-playing-title" }, text: "Keep playing" }),
    ] }),
    el("ul", { className: "daily-keep-games", children: keepPlayingGames(result).map(({ game, lost }) => {
      const mode = gameModeCatalogueEntry(game);
      const note = lost === null ? null : lost > 0 ? `You dropped ${lost} point${lost === 1 ? "" : "s"} here today` : "Full marks today";
      return el("li", { children: [el("button", {
        className: "daily-keep-card", attrs: { type: "button", "data-action": "keep-playing", "data-game": game },
        on: { click: () => options.shell.openGame(game, "practice") },
        children: [
          el("strong", { text: mode.label }),
          el("span", { className: "daily-keep-note", text: note ?? mode.blurb }),
          shellIcon("arrow-right", 20, 2),
        ],
      })] });
    }) }),
    ...(isToday && options.shell.openDailyPuzzle ? [
      el("h3", { text: "Also new today" }),
      el("ul", { className: "daily-keep-games", children: ([["overland", `Overland ${overlandDailyNumber(result.date)}`, "Cross the map by land"], ["mystery", `Mystery country ${mysteryDailyNumber(result.date)}`, "Eight guesses"]] as const).map(([game, title, note]) =>
        el("li", { children: [el("button", { className: "daily-keep-link", attrs: { type: "button", "data-action": `daily-${game}` }, on: { click: () => options.shell.openDailyPuzzle?.(game) }, children: [
          el("strong", { text: title }), el("span", { className: "daily-keep-note", text: note }), shellIcon("arrow-right", 20, 2),
        ] })] })) }),
    ] : []),
    el("button", { className: "text-link", attrs: { type: "button", "data-action": "all-games" }, on: { click: () => options.shell.openGamePicker() }, text: `Browse all ${GAME_COUNT} games` }),
  ] });

  function playerName(user: { readonly avatarEmoji: string | null; readonly username: string }, guest = false): HTMLElement {
    return el("span", { className: "daily-friend-name", children: [
      el("span", { className: `daily-avatar${user.avatarEmoji ? " is-emoji" : ""}`, text: user.avatarEmoji ?? user.username.slice(0, 1).toUpperCase(), attrs: { "aria-hidden": "true" } }),
      el("span", { text: user.username }),
      ...(guest ? [el("span", { className: "daily-guest-tag", text: "guest", attrs: { title: "Posted without an account" } })] : []),
    ] });
  }

  function leaderboardRow(entry: DailyLeaderboardEntry, mine: boolean): HTMLElement {
    return el("li", {
      className: `daily-history-row daily-board-row${mine ? " is-you" : ""}`,
      children: [
        el("span", { className: "daily-board-rank", text: String(entry.rank) }),
        playerName(entry.user, entry.guest === true),
        ...(mine ? [el("span", { className: "daily-you-pill", text: "You" })] : []),
        el("strong", { text: `${entry.result.score}` }),
        el("span", { className: "daily-board-time", text: formatDailyTime(entry.result.timeMs) }),
      ],
    });
  }

  /** The board API returns at most 100 rows, so a full page means "100 or more". */
  function playerCount(entries: readonly DailyLeaderboardEntry[]): string {
    return entries.length >= 100 ? "100+" : String(entries.length);
  }

  function renderLeaderboard(loaded: readonly DailyLeaderboardEntry[] | null): void {
    board = loaded;
    const entries = loaded && guestEntry ? withGuestEntry(loaded, result, guestEntry) : loaded;
    renderClaim();
    const heading = el("div", { className: "daily-side-heading", children: [el("h2", { text: isToday ? "Today's leaderboard" : "Leaderboard" }), ...(entries?.length ? [el("span", { className: "muted", text: `${playerCount(entries)} player${entries.length === 1 ? "" : "s"}` })] : [])] });
    if (!entries) {
      leaderboardPanel.replaceChildren(heading, el("p", { className: "muted", text: "The leaderboard isn't available right now." }));
      return;
    }
    const myId = options.currentUserId ?? (guestEntry ? `guest:${guestEntry.id}` : null);
    const mine = myId ? entries.find((entry) => entry.user.id === myId) : undefined;
    if (mine) {
      rankBadge.hidden = false;
      rankBadge.replaceChildren(el("strong", { text: `#${mine.rank}` }), el("span", { text: ` of ${playerCount(entries)} today` }));
    }
    const top = entries.slice(0, LEADERBOARD_TOP);
    const rows = top.map((entry) => leaderboardRow(entry, entry === mine));
    if (mine && mine.rank > LEADERBOARD_TOP) rows.push(el("li", { className: "daily-board-gap", text: "…", attrs: { "aria-hidden": "true" } }), leaderboardRow(mine, true));
    leaderboardPanel.replaceChildren(
      heading,
      el("ol", { className: "daily-history-list daily-leaderboard-list", children: rows.length > 0 ? rows : [el("li", { className: "daily-history-row", text: "Nobody has finished yet." })] }),
    );
  }

  /** "would place #4 of 38 today" for a result not on the board yet. */
  function wouldPlace(entries: readonly DailyLeaderboardEntry[]): HTMLElement {
    const rank = dailyPlacement(entries, result);
    if (entries.length === 0) return el("p", { className: "daily-claim-headline", children: [el("span", { text: "Nobody's on today's board yet. Your " }), el("strong", { text: String(result.score) }), el("span", { text: " would put you " }), el("strong", { text: "first" }), el("span", { text: "." })] });
    const outside = entries.length >= 100 && rank > entries.length;
    return el("p", { className: "daily-claim-headline", children: [
      el("span", { text: "Your " }), el("strong", { text: String(result.score) }),
      ...(outside ? [el("span", { text: " would place outside today's top 100." })]
        : [el("span", { text: " would place " }), el("strong", { text: `#${rank}` }), el("span", { text: ` of ${entries.length >= 100 ? "100+" : entries.length + 1} today.` })]),
    ] });
  }

  function renderClaim(): void {
    // Accounts post automatically; an older day's board is closed.
    if (options.currentUserId || !isToday || !board) {
      claimPanel.hidden = true;
      return;
    }
    claimPanel.hidden = false;
    const signIn = el("button", { className: "shell-btn shell-btn-primary", attrs: { type: "button", "data-action": "claim-sign-in" }, on: { click: () => options.shell.openAccount() }, children: [el("span", { text: guestEntry ? "Sign in" : "Sign in to claim it" })] });
    if (guestEntry) {
      claimPanel.replaceChildren(
        el("p", { className: "daily-claim-headline", children: [el("span", { text: "You're on today's board as " }), el("strong", { text: guestEntry.name }), el("span", { text: "." })] }),
        el("p", { className: "daily-claim-note", text: "Make an account to keep your streak, see your history on any device and play friends. Today's result comes with you." }),
        el("div", { className: "daily-claim-actions", children: [signIn] }),
      );
      return;
    }
    const children: HTMLElement[] = [
      wouldPlace(board),
      el("p", { className: "daily-claim-note", text: "Sign in to post it, keep your streak on every device and compare with friends." }),
    ];
    // A guest result needs its start ticket so the server has something to check it against.
    if (!result.startTicket) {
      claimPanel.replaceChildren(...children, el("div", { className: "daily-claim-actions", children: [signIn] }));
      return;
    }
    const nameInput = el("input", { className: "daily-claim-input", attrs: {
      type: "text", name: "leaderboard-name", placeholder: "Leaderboard name", "aria-label": "Leaderboard name", autocomplete: "nickname",
      minlength: "3", maxlength: "20", pattern: "[A-Za-z0-9_\\-]+", required: "", spellcheck: "false", value: readGuestBoardName(options.storage),
    } }) as HTMLInputElement;
    const postButton = el("button", { className: "shell-btn shell-btn-primary", attrs: { type: "submit" }, children: [el("span", { text: "Post" })] }) as HTMLButtonElement;
    const error = el("p", { className: "daily-claim-error", attrs: { hidden: "", role: "alert" } });
    const form = el("form", { className: "daily-claim-form", attrs: { hidden: "", "data-testid": "daily-guest-form" }, children: [
      el("div", { className: "daily-claim-field", children: [nameInput, postButton] }),
      error,
      el("p", { className: "daily-claim-fine", text: "Today only, from this device. Sign in later and it moves to your account." }),
    ] }) as HTMLFormElement;
    const reveal = el("button", { className: "text-link daily-claim-link", attrs: { type: "button", "data-action": "post-as-guest", "aria-expanded": "false" }, text: "Or post with just a name" });
    reveal.addEventListener("click", () => {
      form.hidden = false;
      reveal.hidden = true;
      reveal.setAttribute("aria-expanded", "true");
      nameInput.focus();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const name = nameInput.value.trim();
      postButton.disabled = true;
      error.hidden = true;
      void postGuestDailyResult(dailyPayload(), name).then((posted) => {
        if (destroyed) return;
        postButton.disabled = false;
        if ("error" in posted) {
          error.textContent = posted.error;
          error.hidden = false;
          return;
        }
        guestEntry = posted.entry;
        saveGuestBoardName(options.storage, posted.entry.name);
        saveDailyResult(options.storage, { ...result, guestEntry: posted.entry }, null);
        void fetchDailyLeaderboard(result.date).then((entries) => {
          if (!destroyed) renderLeaderboard(entries ?? board);
        });
      });
    });
    claimPanel.replaceChildren(...children, el("div", { className: "daily-claim-actions", children: [signIn, reveal] }), form);
  }

  function dailyPayload() {
    const { version: _version, guestEntry: _entry, ...payload } = result;
    return payload;
  }

  function renderSummary(summary: DailySummary | null): void {
    if (!summary) {
      // Today's claim already says it.
      if (isToday && !options.currentUserId) return;
      retentionPanel.replaceChildren(el("section", { className: "daily-side-panel daily-guest-cta", children: [
        el("h2", { text: "Keep your streak" }),
        el("p", { className: "muted", text: "Sign in to save this result to your account, keep your streak on every device and compare with friends." }),
        el("button", { className: "shell-btn shell-btn-primary", text: "Sign in", attrs: { type: "button" }, on: { click: () => options.shell.openAccount() } }),
      ] }));
      return;
    }

    showStreak(summary.streak);
    const friendRows = summary.friendsToday.map((entry) =>
      el("li", {
        className: "daily-history-row daily-friend-row",
        children: [playerName(entry.user), el("strong", { text: `${entry.result.score}` }), el("span", { className: "daily-board-time", text: formatDailyTime(entry.result.timeMs) })],
      }),
    );
    const best = summary.best;

    retentionPanel.replaceChildren(
      el("section", { className: "daily-side-panel", children: [
        el("div", { className: "daily-side-heading", children: [el("h2", { text: "Friends today" })] }),
        el("ul", { className: "daily-history-list", children: friendRows.length > 0 ? friendRows : [el("li", { className: "daily-history-row daily-empty-row", text: "No friend results yet." })] }),
      ] }),
      el("section", { className: "daily-side-panel", children: [
        el("div", { className: "daily-side-heading", children: [el("h2", { text: "Your recent dailies" }), ...(best ? [el("span", { className: "muted", text: `Best ${best.score}` })] : [])] }),
        el("ul", { className: "daily-history-list", children: summary.history.length > 0
          ? summary.history.map((entry) => el("li", {
              className: `daily-history-row${entry.date === result.date ? " is-you" : ""}`,
              children: [
                el("span", { text: formatDailyDate(entry.date, "short") }),
                el("span", { className: "daily-history-bar", attrs: { "aria-hidden": "true", style: `--v:${entry.score / DAILY_MAX_SCORE}` } }),
                el("strong", { text: `${entry.score}` }),
              ],
            }))
          : [el("li", { className: "daily-history-row daily-empty-row", text: "No recent results." })] }),
      ] }),
    );
  }

  shareButton.addEventListener("click", () => {
    void shareResult({ text: `${result.shareText}\n${shareLink({ view: "daily-challenge" })}`, title: "Locato daily challenge" }).then((outcome) => {
      if (destroyed || outcome === "shared") return;
      shareLabel.textContent = outcome === "copied" ? "Copied" : "Couldn't share";
      window.setTimeout(() => { shareLabel.textContent = "Share"; }, 1600);
    });
  });
  homeButton.addEventListener("click", () => {
    keepPlaying.scrollIntoView({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    keepPlaying.focus({ preventScroll: true });
  });

  const renderCountdown = () => { nextDaily.textContent = `Next in ${formatUntilNextDaily(new Date())}`; };
  renderCountdown();
  const countdownTimer = isToday ? window.setInterval(renderCountdown, 30_000) : null;

  const rightFirstTime = result.marks.filter((mark) => mark === "correct").length;
  const hero = createMapHero({
    label: `Map with today's answers filled in${theme ? `, ${theme.title}` : ""}`,
    className: "daily-card finish",
    onPick: (code) => options.shell.openCountry(code),
    nameOf: (code) => options.countryIndex.byCode.get(code)?.name ?? null,
    show: (map) => {
      drawAnswers();
      showCountries(map, theme?.countryCodes ?? answers.flatMap(({ codes }) => codes), true);
    },
    words: [
      el("p", { className: "hero-when", children: [
        el("b", { children: [shellIcon("calendar-days", 17), document.createTextNode("Daily results")] }),
        el("time", { attrs: { datetime: result.date }, text: formatDailyDate(result.date, "short") }),
      ] }),
      ...(theme ? [el("h1", { className: "daily-result-theme", text: theme.title })] : []),
      el(theme ? "p" : "h1", { className: "daily-result-score", attrs: { "aria-label": `${result.score} out of ${DAILY_MAX_SCORE}` }, children: [scoreText, el("span", { attrs: { "aria-hidden": "true" }, text: `out of ${DAILY_MAX_SCORE}` })] }),
      el("p", { className: "lead", text: `${rightFirstTime === result.marks.length ? "Every one right first time" : `${rightFirstTime} of ${result.marks.length} right first time`}, in ${readableTime(result.timeMs)}.` }),
      rankBadge,
      el("div", { className: "hero-actions", children: [shareButton, homeButton] }),
      el("p", { className: "hero-foot note daily-result-stats", children: [streakLine, ...(isToday ? [nextDaily] : [])] }),
    ],
  });

  let countTimer: number | null = null;
  function countIn(): void {
    counted += 1;
    recapRows[counted - 1]?.classList.add("is-in");
    scoreText.textContent = String(counted >= answers.length ? result.score : answers.slice(0, counted).reduce((sum, { round }) => sum + round.points, 0));
    hero.map.whenReady(drawAnswers);
    countTimer = counted < answers.length ? window.setTimeout(countIn, 170) : null;
  }
  if (fresh) countTimer = window.setTimeout(countIn, 700);

  const page = createSitePage(options.shell, {
    section: "daily",
    id: "daily-result",
    className: `is-full daily-result-screen${fresh ? " is-fresh" : ""}`,
    content: [
      hero.element,
      recap,
      el("div", { className: "daily-after", children: [
        ...(achievementResult.unlocked.length > 0 ? [el("section", { className: "daily-unlocked", children: [
          el("h2", { text: achievementResult.unlocked.length === 1 ? "New achievement" : "New achievements" }),
          el("ul", { className: "achievement-list", children: achievementResult.unlocked.map((achievement: Achievement) => el("li", { className: "achievement-chip", children: [el("strong", { text: achievement.title }), el("span", { text: achievement.description })] })) }),
        ] })] : []),
        el("div", { className: "daily-after-board", children: [claimPanel, leaderboardPanel] }),
        keepPlaying,
        retentionPanel,
      ] }),
    ],
  });
  const element = page.element;

  void fetchDailySummary(result.date).then((summary) => {
    if (!destroyed) renderSummary(summary);
  });
  void fetchDailyLeaderboard(result.date).then((entries) => {
    if (!destroyed) renderLeaderboard(entries);
  });
  // Signed in from here: the daily page reloads as the account, which now holds this result.
  const offAuth = !options.currentUserId && isToday ? options.shell.onAuthChange?.(() => {
    if (!destroyed && options.shell.signedIn()) options.shell.openSection("daily");
  }) : undefined;

  return {
    element,
    destroy: () => {
      destroyed = true;
      offAuth?.();
      if (countdownTimer !== null) window.clearInterval(countdownTimer);
      if (countTimer !== null) window.clearTimeout(countTimer);
      hero.destroy();
      page.destroy();
    },
  };
}
