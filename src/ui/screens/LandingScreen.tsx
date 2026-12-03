import { createRoot, type Root } from "react-dom/client";
import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import type { ShellContext } from "../shell/types";
import { SiteHeaderMount } from "../shell/react";
import { isSoloSaveResumable, readLatestSoloSave, readSoloSave } from "../../storage/localSave";
import { readAcademyProgress } from "../../storage/academySave";
import { getAchievementState } from "../../storage/achievements";
import { readDailyOnDevice, type DailyResultSave } from "../../storage/dailySave";
import { groupCompletion } from "../../core/academy/mastery";
import { LEARNING_GROUPS } from "../../core/academy/groups";
import { createDailyShareText, DAILY_COUNTRY_COUNT, DAILY_MAX_SCORE, formatDailyDate, getLocalDailyDate, type DailyRoundMark } from "../../core/dailyChallenge";
import { fetchDailyLeaderboard, fetchDailySummary, type DailyLeaderboardEntry, type DailySummary } from "../../core/auth";
import { overlandDailyNumber } from "../../core/overland/routes";
import { mysteryDailyNumber } from "../../core/mystery/round";
import { shareLink } from "../../core/shareLink";
import { shareResult } from "../shell/ResultsCard";
import { dailyThemeForDate } from "../../core/dailyThemes";
import { GAME_MODE_GROUPS, gameModeCatalogueEntry, isPromptGameModeId, type GameModeGroup, type GameModeId } from "../../core/gameModes";
import type { Screen } from "../../app/router";
import type { CountryIndex } from "../../core/countries";
import { shellIcon, type ShellIconName } from "../shell/icons";

/** The library opens practice runs. The daily column shares the current challenge and saved progress. */
export interface LandingScreenOptions {
  /** Navigation shell (docs/navigation.md). */
  readonly shell: ShellContext;
  readonly countryIndex: CountryIndex;
  readonly storage?: Storage;
  /** Clock override for tests. */
  readonly now?: () => Date;
}

const DAY_MS = 86_400_000;

/** "42/196" for a mode's saved practice run, or null when there is nothing to resume. */
export function modeResumeProgress(storage: Storage | undefined, mode: GameModeId): string | null {
  if (!storage || !isPromptGameModeId(mode)) return null;
  const save = readSoloSave(storage, [mode]);
  if (!save || !isSoloSaveResumable(save) || save.guessedCountryCodes.length === 0) return null;
  return `${save.guessedCountryCodes.length}/${save.poolCountryCodes.length}`;
}

/** The most recently played practice run: its mode and "Flags · 42/196", or null. */
function latestResume(storage?: Storage): { readonly mode: GameModeId; readonly label: string } | null {
  if (!storage) return null;
  const save = readLatestSoloSave(storage);
  const id = save?.categoryIds.length === 1 ? save.categoryIds[0] : undefined;
  if (!save || !id || !isPromptGameModeId(id)) return null;
  return { mode: id, label: `${gameModeCatalogueEntry(id).label} · ${save.guessedCountryCodes.length}/${save.poolCountryCodes.length}` };
}

export interface DailyStatus {
  readonly done: boolean;
  /** Rounds finished in today's unfinished daily (0 when not started). */
  readonly roundsPlayed: number;
  /** Consecutive days completed, counting today or (if today isn't done yet) up to yesterday. */
  readonly streak: number;
  /** Today's result as this device has it, once done. */
  readonly result: DailyResultSave | null;
}

function dayNumber(key: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / DAY_MS : null;
}

/**
 * Folds the account's daily summary into this device's status, so a daily finished on another
 * device (or before this browser's storage was cleared) still shows as done, with its streak.
 */
export function mergeAccountDaily(local: DailyStatus, summary: DailySummary | null, date: string): DailyStatus {
  if (!summary) return local;
  const today = summary.history.find((entry) => entry.date === date) ?? null;
  const result = local.result ?? (today ? { version: 2 as const, ...today, shareText: createDailyShareText(today.date, today.score, today.timeMs, today.marks) } : null);
  const done = local.done || today !== null;
  return { done, roundsPlayed: done ? 0 : local.roundsPlayed, streak: Math.max(local.streak, summary.streak), result };
}

/** Today's daily from local storage: done, in progress, and the running streak. */
export function readDailyStatus(storage: Storage | undefined, now = new Date()): DailyStatus {
  if (!storage) return { done: false, roundsPlayed: 0, streak: 0, result: null };
  const today = getLocalDailyDate(now);
  const days = new Set(getAchievementState(storage).dailyDates.map(dayNumber).filter((day): day is number => day !== null));
  const todayNumber = dayNumber(today);
  const onDevice = readDailyOnDevice(storage, today);
  const done = onDevice.result !== null || (todayNumber !== null && days.has(todayNumber));
  if (done && todayNumber !== null) days.add(todayNumber);
  let streak = 0;
  if (todayNumber !== null) for (let day = done ? todayNumber : todayNumber - 1; days.has(day); day -= 1) streak += 1;
  return { done, roundsPlayed: done ? 0 : onDevice.roundsPlayed, streak, result: onDevice.result };
}

const MARK_LABELS: Readonly<Record<DailyRoundMark, string>> = { correct: "correct", hint: "with a hint", miss: "missed" };

/** "9h 12m" until the next local midnight, when a new daily starts. */
export function untilNextDaily(now: Date): string {
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  const minutes = Math.max(1, Math.ceil((next.getTime() - now.getTime()) / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

/** A line icon from the shell set, at the prototype's 17px / 1.8 stroke. */
function Icon({ name, size = 17 }: { readonly name: ShellIconName; readonly size?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => { ref.current?.replaceChildren(shellIcon(name, size, 1.8)); }, [name, size]);
  return <span className="atlas-ico" aria-hidden="true" ref={ref} />;
}

const Arrow = () => <ArrowRight className="atlas-ico" size={17} strokeWidth={1.8} aria-hidden="true" />;

/** Today’s challenge: the theme, its region map, and the saved result once played. */
function LandingDaily({ shell, storage, now }: LandingScreenOptions) {
  const [clock, setClock] = useState(() => now?.() ?? new Date());
  const [shareNote, setShareNote] = useState<string | null>(null);
  useEffect(() => {
    // Keeps the countdown current, and rolls the card over at midnight on an open page.
    const timer = window.setInterval(() => setClock(now?.() ?? new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, [now]);
  const date = getLocalDailyDate(clock);
  const [signedIn, setSignedIn] = useState(() => shell.signedIn());
  const [account, setAccount] = useState<{ readonly date: string; readonly summary: DailySummary } | null>(null);
  useEffect(() => shell.onAuthChange?.(() => setSignedIn(shell.signedIn())), [shell]);
  useEffect(() => {
    if (!signedIn) { setAccount(null); return; }
    let live = true;
    void fetchDailySummary(date).then((summary) => { if (live && summary) setAccount({ date, summary }); });
    return () => { live = false; };
  }, [signedIn, date]);
  const theme = dailyThemeForDate(date);
  const daily = mergeAccountDaily(readDailyStatus(storage, clock), account?.date === date ? account.summary : null, date);
  const state = daily.done ? "done" : daily.roundsPlayed > 0 ? "in-progress" : "new";
  const result = daily.result;
  const open = () => shell.openSection("daily");
  const share = () => {
    if (!result) return;
    void shareResult({ text: `${result.shareText}\n${shareLink({ view: "daily-challenge" })}`, title: "Locato daily challenge" }).then((outcome) => {
      if (outcome === "shared") return;
      setShareNote(outcome === "copied" ? "Copied" : "Couldn't share");
      window.setTimeout(() => setShareNote(null), 1600);
    });
  };

  return <section className="today" data-testid="landing-daily" data-state={state} aria-labelledby="landing-daily-title">
    <div className="today-copy">
      <div className="no">Daily · <time dateTime={date}>{formatDailyDate(date)}</time></div>
      <h1 id="landing-daily-title">{theme.title}</h1>
      <p>{state === "done" ? "You’ve finished today’s challenge." : theme.description}</p>
      <div className="today-actions">
        {state === "done"
          ? <>
            <button type="button" className="atlas-btn blue" data-testid="button-daily-result" onClick={open}>See your result <Arrow /></button>
            {result ? <button type="button" className="atlas-btn line" data-testid="button-daily-share" onClick={share}>{shareNote ?? "Share"}</button> : null}
          </>
          : <button type="button" className="atlas-btn blue" data-testid="button-daily-play" onClick={open}>
            {state === "in-progress" ? `Continue · round ${daily.roundsPlayed + 1} of ${DAILY_COUNTRY_COUNT}` : "Play today's daily"} <Arrow />
          </button>}
        <button type="button" className="atlas-btn line" data-testid="button-daily-overland" onClick={() => shell.openDailyPuzzle?.("overland")}>Overland <span className="num">#{overlandDailyNumber(date)}</span></button>
        <button type="button" className="atlas-btn line" data-testid="button-daily-mystery" onClick={() => shell.openDailyPuzzle?.("mystery")}>Mystery <span className="num">#{mysteryDailyNumber(date)}</span></button>
      </div>
      <div className="meta">
        <div><span className="cap">Next in</span><b className="num">{untilNextDaily(clock)}</b></div>
        <div><span className="cap">Streak</span><b data-testid="daily-streak">{daily.streak} {daily.streak === 1 ? "day" : "days"}</b></div>
        {result
          ? <div><span className="cap">Score</span><b className="num">{result.score}<span className="of">/{DAILY_MAX_SCORE}</span></b></div>
          : <div><span className="cap">Rounds</span><b className="num">{DAILY_COUNTRY_COUNT}</b></div>}
      </div>
      {result && <ol className="landing-daily-grid" aria-label="Your rounds">
        {result.marks.map((mark, index) => <li key={index} className={`is-${mark}`} aria-label={`Round ${index + 1}: ${MARK_LABELS[mark]}`} />)}
      </ol>}
    </div>
    <figure className="region">
      <img src={`/assets/field-maps/${theme.id}.svg`} alt={`Map highlighting countries in ${theme.title}`} width="530" height="340" />
      <figcaption className="cap lbl">{theme.countryCodes.length} countries in today's region</figcaption>
    </figure>
  </section>;
}

type GameFilter = "all" | GameModeGroup["id"];

/** Modes whose daily puzzle is the main way to play them. */
const DAILY_MODES: ReadonlySet<GameModeId> = new Set(["overland", "mystery"]);

function LandingGames({ shell, storage }: LandingScreenOptions) {
  const [filter, setFilter] = useState<GameFilter>("all");
  const latest = latestResume(storage);
  const play = (id: GameModeId) => shell.openGame(id, "practice");
  const total = GAME_MODE_GROUPS.reduce((sum, group) => sum + group.modes.length, 0);
  const groups = GAME_MODE_GROUPS.filter((group) => filter === "all" || group.id === filter);

  return <section className="sec" id="games" aria-labelledby="landing-games-title">
    <div className="sec-h">
      <h2 id="landing-games-title">Games</h2>
      <span className="dim">{total}</span>
      {latest ? <button type="button" className="sec-resume" data-testid="button-resume-latest" onClick={() => play(latest.mode)} aria-label={`Resume ${latest.label}`}>Resume {latest.label}</button> : null}
      <div className="tabs" role="group" aria-label="Game groups">
        <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All</button>
        {GAME_MODE_GROUPS.map((group) => <button type="button" key={group.id} data-group={group.id} aria-pressed={filter === group.id} onClick={() => setFilter(group.id)}>{group.label}</button>)}
      </div>
    </div>
    {groups.map((group) => <div key={group.id} role="group" aria-label={`${group.label} games`}>
      <div className="grp cap">{group.label}</div>
      {group.modes.map((item) => {
        const saved = modeResumeProgress(storage, item.id);
        const daily = DAILY_MODES.has(item.id);
        return <button type="button" className="row" data-mode={item.id} key={item.id} data-testid={`picker-mode-${item.id}`} onClick={() => play(item.id)}>
          <span className="ic"><Icon name={item.icon as ShellIconName} /></span>
          <b>{item.label}</b>
          <span className="bl">{item.blurb}</span>
          <span className={`tag${daily ? "" : " r"}`}>{daily ? "Daily" : "Ranked"}</span>
          <span className="pb">{saved ? <>Saved <span className="num">{saved}</span></> : null}</span>
          <span className="go"><Arrow /></span>
        </button>;
      })}
    </div>)}
  </section>;
}

function formatTime(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Today's daily board: the top few, fetched once the page is up. */
function LandingBoard({ shell, now }: LandingScreenOptions) {
  const date = getLocalDailyDate(now?.() ?? new Date());
  const [entries, setEntries] = useState<readonly DailyLeaderboardEntry[] | null>(null);
  useEffect(() => {
    let live = true;
    void fetchDailyLeaderboard(date).then((rows) => { if (live) setEntries(rows ?? []); });
    return () => { live = false; };
  }, [date]);

  return <section aria-labelledby="landing-board-title">
    <div className="sec-h">
      <h2 id="landing-board-title">Today</h2>
      <span className="dim">Daily · top players</span>
      <button type="button" className="tabs dim" data-testid="button-all-boards" onClick={() => shell.openSection("leaderboards")}>All boards →</button>
    </div>
    <div className="lb">
      {entries === null ? null
        : entries.length === 0
          ? <p className="lb-empty dim">No scores yet today. Play the daily to open the board.</p>
          : entries.slice(0, 6).map((entry) => <div className="lb-r" key={entry.user.id}>
            <span className="r num">{entry.rank}</span>
            <span className="av" aria-hidden="true">{(entry.user.username[0] ?? "?").toUpperCase()}</span>
            <span className="lb-n">{entry.user.username}</span>
            <span className="num">{entry.result.score} <span className="dim">· {formatTime(entry.result.timeMs)}</span></span>
          </div>)}
    </div>
  </section>;
}

/** The three Academy units furthest along, or the first three for a new player. */
function learnRows(storage?: Storage): readonly { readonly title: string; readonly percent: number }[] {
  const progress = readAcademyProgress(storage);
  const rows = LEARNING_GROUPS.map((group) => ({ title: group.title, percent: groupCompletion(progress, group).percent, order: group.order }));
  const started = rows.filter((row) => row.percent > 0).sort((a, b) => b.percent - a.percent || a.order - b.order);
  return (started.length > 0 ? started : rows).slice(0, 3);
}

function LandingTogether({ shell, storage }: LandingScreenOptions) {
  const multiplayer = () => shell.openSection("multiplayer");
  return <section aria-labelledby="landing-together-title">
    <div className="sec-h"><h2 id="landing-together-title">Play together</h2></div>
    <div className="room">
      <div className="dim">Make a room, share the code, and race up to seven friends.</div>
      <div className="code" aria-hidden="true"><span>K</span><span>X</span><span>2</span><span>9</span></div>
      <div className="room-actions">
        <button type="button" className="atlas-btn" data-testid="card-multiplayer" onClick={multiplayer}>Create room</button>
        <button type="button" className="atlas-btn line" onClick={multiplayer}>Join</button>
      </div>
    </div>
    <button type="button" className="learn" data-testid="button-academy" onClick={() => shell.openSection("learn")} aria-label="Open the Academy">
      {learnRows(storage).map((row) => <span className="learn-r" key={row.title}>
        <span>{row.title}</span>
        <span className="meter"><i style={{ width: `${row.percent}%` }} /></span>
        <span className="num dim">{row.percent}%</span>
      </span>)}
    </button>
  </section>;
}

function LandingHome(options: LandingScreenOptions) {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id === "games") document.getElementById(id)?.scrollIntoView({ behavior: "instant", block: "start" });
  }, []);

  return (
    <div className="landing-root">
      <a className="landing-skip-link" href="#games">Skip to games</a>
      <SiteHeaderMount ctx={options.shell} section="play" />
      <main className="landing-scroll" id="landing-main">
        <div className="atlas-home">
          <LandingDaily {...options} />
          <LandingGames {...options} />
          <div className="duo">
            <LandingBoard {...options} />
            <LandingTogether {...options} />
          </div>
        </div>
      </main>
    </div>
  );
}

export function createLandingScreen(options: LandingScreenOptions): Screen {
  const element = document.createElement("section");
  element.className = "landing-screen-shell";
  element.dataset.shell = "site";
  element.dataset.section = "play";
  const root: Root = createRoot(element);
  root.render(<LandingHome {...options} />);
  return { element, destroy: () => root.unmount() };
}
