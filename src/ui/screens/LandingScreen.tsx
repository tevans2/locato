import { createRoot, type Root } from "react-dom/client";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  Binoculars,
  CalendarDays,
  Compass,
  Crown,
  Eye,
  Flag,
  Globe,
  GraduationCap,
  Hash,
  MapPin,
  MousePointerClick,
  Orbit,
  Palette,
  Plane,
  Puzzle,
  Play,
  RotateCcw,
  Route,
  Shapes,
  Share2,
  Split,
  Users,
} from "lucide-react";
import type { ShellContext } from "../shell/types";
import { SiteHeaderMount } from "../shell/react";
import { isSoloSaveResumable, readLatestSoloSave, readSoloSave } from "../../storage/localSave";
import { readAcademyProgress } from "../../storage/academySave";
import { getAchievementState } from "../../storage/achievements";
import { readDailyOnDevice, type DailyResultSave } from "../../storage/dailySave";
import { academyLevel } from "../../core/academy/mastery";
import { createDailyShareText, DAILY_COUNTRY_COUNT, DAILY_FORMAT, DAILY_MAX_SCORE, getLocalDailyDate, type DailyRoundMark } from "../../core/dailyChallenge";
import { fetchDailySummary, type DailySummary } from "../../core/auth";
import { overlandDailyNumber } from "../../core/overland/routes";
import { mysteryDailyNumber } from "../../core/mystery/round";
import { shareLink } from "../../core/shareLink";
import { shareResult } from "../shell/ResultsCard";
import { dailyThemeForDate } from "../../core/dailyThemes";
import { GAME_MODE_GROUPS, gameModeCatalogueEntry, isPromptGameModeId, type GameModeGroup, type GameModeId } from "../../core/gameModes";
import type { Screen } from "../../app/router";
import type { CountryIndex } from "../../core/countries";
import { LandingGlobe } from "../components/landing/LandingGlobe";

/*
 * Play → the landing page (docs/navigation.md). It leads with today's daily challenge (the
 * thing new visitors arrive for), then the game library. Split modes start a PRACTICE run here: no clock,
 * nothing posted. Single-run modes (Worldsplit, Flyover, GeoGuessr, Street View country) have one
 * way to play, so they open the real thing. Timed runs live in Leaderboards, live games in Multiplayer; the daily in Daily. The shared SiteHeader carries
 * the navigation, so the page itself has no nav links of its own.
 */

export interface LandingScreenOptions {
  /** Navigation shell (docs/navigation.md). */
  readonly shell: ShellContext;
  readonly countryIndex: CountryIndex;
  readonly storage?: Storage;
  /** Clock override for tests. */
  readonly now?: () => Date;
}

type LucideIcon = typeof Flag;

const MODE_ICONS: Readonly<Record<GameModeId, LucideIcon>> = {
  flags: Flag,
  "flag-colors": Palette,
  shapes: Shapes,
  codes: Hash,
  capitals: Crown,
  "capital-recall": MapPin,
  "name-all": Globe,
  "click-country": MousePointerClick,
  "spot-country": Eye,
  puzzle: Puzzle,
  "map-tap": Orbit,
  worldsplit: Split,
  flyover: Plane,
  overland: Route,
  mystery: Compass,
  geoguessr: MapPin,
  "streetview-country": Binoculars,
};

const COUNTRY_COUNT = 196;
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

/** The page's lead: today's daily, to play, continue or share. */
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

  return <section className="landing-daily" data-testid="landing-daily" data-state={state} aria-labelledby="landing-daily-title">
    <div className="play-mast">
      <span>Play</span><time dateTime={date}>{clock.toLocaleDateString("en-GB", { weekday: "long", month: "long", day: "numeric" })}</time>
    </div>
    <div className="landing-daily-lead">
      <div className="landing-daily-main">
        <div className="landing-daily-kicker">
          <CalendarDays size={16} aria-hidden="true" />
          <h1>{state === "done" ? "Today's challenge, done." : "Today's geography challenge"}</h1>
        </div>
        <h2 id="landing-daily-title">{theme.title}</h2>
        <p className="landing-daily-theme">{state === "done" ? "A new challenge starts at midnight. Compare today’s result with friends." : theme.description}</p>
        <p className="landing-daily-meta"><span>{DAILY_COUNTRY_COUNT} rounds</span><span>{DAILY_MAX_SCORE} points</span></p>
        <div className="landing-daily-actions">
          {state === "done"
            ? <>
              <button type="button" className="lp-btn lp-btn-primary" data-testid="button-daily-result" onClick={open}>See your result</button>
              {result ? <button type="button" className="lp-btn" data-testid="button-daily-share" onClick={share}><Share2 size={16} /> {shareNote ?? "Share"}</button> : null}
            </>
            : <button type="button" className="lp-btn lp-btn-primary" data-testid="button-daily-play" onClick={open}>
              <Play size={15} fill="currentColor" aria-hidden="true" /> {state === "in-progress" ? `Continue · round ${daily.roundsPlayed + 1} of ${DAILY_COUNTRY_COUNT}` : "Play today's challenge"}
            </button>}
          {daily.streak > 0 ? <span className="landing-daily-streak" data-testid="daily-streak">{daily.streak}-day streak</span>
            : !signedIn && state === "new" ? <span className="landing-guest-note">Free, no sign-up</span> : null}
        </div>
      </div>
      <figure className="daily-map-plate">
        <img src={`/assets/field-maps/${theme.id}.svg`} alt={`Map highlighting countries in ${theme.title}`} width="530" height="340" />
        <figcaption><i aria-hidden="true" />Featured countries</figcaption>
      </figure>
    </div>
    {result && <div className="landing-daily-score">
        <p><strong>{result.score}</strong><span>/{DAILY_MAX_SCORE}</span></p>
        <ol className="landing-daily-grid" aria-label="Your rounds">
          {result.marks.map((mark, index) => <li key={index} className={`is-${mark}`} aria-label={`Round ${index + 1}: ${MARK_LABELS[mark]}`} />)}
        </ol>
        <p className="landing-daily-next">Next challenge in {untilNextDaily(clock)}</p>
      </div>}
    {!result && <details className="daily-order"><summary>Round order <ChevronDown size={14} aria-hidden="true" /></summary><ol className="landing-daily-format" aria-label="Today's rounds">
      {DAILY_FORMAT.map((stage) => {
        const first = Number(stage.rounds.split("–")[0]);
        return <li key={stage.label} data-done={first <= daily.roundsPlayed ? "true" : undefined}>
          <small>{stage.rounds.includes("–") ? "Rounds" : "Round"} {stage.rounds}</small><span>{stage.label}</span>
        </li>;
      })}
    </ol></details>}
    <div className="landing-daily-more">
      <button type="button" data-testid="button-daily-overland" onClick={() => shell.openDailyPuzzle?.("overland")}>
        <Route className="mini-mark" aria-hidden="true" /><span><small>Daily route · #{overlandDailyNumber(date)}</small><strong>Overland</strong><span>Connect two countries by land.</span></span><ArrowRight size={19} aria-hidden="true" />
      </button>
      <button type="button" data-testid="button-daily-mystery" onClick={() => shell.openDailyPuzzle?.("mystery")}>
        <Compass className="mini-mark" aria-hidden="true" /><span><small>Daily clues · #{mysteryDailyNumber(date)}</small><strong>Mystery country</strong><span>Use your guesses to find the country.</span></span><ArrowRight size={19} aria-hidden="true" />
      </button>
    </div>
  </section>;
}

const CLUE_SAMPLES: Partial<Record<GameModeId, { image: string } | { text: string }>> = {
  flags: { image: "/assets/flags/jp.svg" },
  "flag-colors": { image: "/assets/flags/fr.svg" },
  shapes: { image: "/assets/country-shapes/it.svg" },
  codes: { text: "NZ" },
  capitals: { text: "Lima" },
  "capital-recall": { text: "Peru" },
};

function ModeSample({ mode }: { mode: GameModeId }) {
  const sample = CLUE_SAMPLES[mode];
  if (sample && "image" in sample) return <img src={sample.image} alt="" />;
  if (sample && "text" in sample) return <b>{sample.text}</b>;
  const Icon = MODE_ICONS[mode];
  return <Icon size={32} strokeWidth={1.6} />;
}

function LandingGamePicker({ shell, storage }: LandingScreenOptions) {
  const [group, setGroup] = useState<GameModeGroup>(GAME_MODE_GROUPS[0]!);
  const allModes = GAME_MODE_GROUPS.flatMap((item) => item.modes);
  const latest = latestResume(storage);
  const play = (id: GameModeId) => shell.openGame(id, "practice");

  return <section className="landing-hero game-picker" id="games" aria-labelledby="landing-title">
    <header className="mode-picker-heading">
      <h2 id="landing-title">Game library</h2>
      <span>{allModes.length} games</span>
      {latest ? <div className="mode-picker-shortcuts">
        <button type="button" data-testid="button-resume-latest" onClick={() => play(latest.mode)} aria-label={`Resume ${latest.label}`}><RotateCcw size={15} /> Resume {latest.label}</button>
      </div> : null}
      <div className="mode-picker-tabs" role="group" aria-label="Game groups">
        {GAME_MODE_GROUPS.map((item) => <button type="button" key={item.id} aria-pressed={group.id === item.id} onClick={() => setGroup(item)}>
          {item.label}<span>{item.modes.length}</span>
        </button>)}
      </div>
    </header>
    <div className="mode-picker-options" data-group={group.id} role="group" aria-label={`${group.label} games`}>
      {group.modes.map((item) => {
        const saved = modeResumeProgress(storage, item.id);
        return <button type="button" className="mode-picker-option" data-mode={item.id} key={item.id} data-testid={`picker-mode-${item.id}`} onClick={() => play(item.id)}>
          <span className="mode-picker-icon" aria-hidden="true"><ModeSample mode={item.id} /></span>
          <span className="mode-picker-copy">
            <strong>{item.label}</strong><span>{item.blurb}</span>
            {saved && <small className="mode-picker-saved">Saved · {saved}</small>}
          </span><ArrowRight className="mode-go" size={17} aria-hidden="true" />
        </button>;
      })}
    </div>
  </section>;
}

function LandingMoreWays({ shell }: LandingScreenOptions) {
  return <section className="landing-more" aria-label="More ways to play">
    <button type="button" className="landing-more-card is-compete" data-testid="card-multiplayer" onClick={() => shell.openSection("multiplayer")}>
      <span className="landing-more-icon" aria-hidden="true"><Users size={22} strokeWidth={1.6} /></span>
      <span className="landing-more-copy"><strong>Play with friends</strong><span>Open a room, share the link, and race up to 7 friends in real time.</span></span>
    </button>
  </section>;
}

function LandingAcademyBanner({ shell, storage }: LandingScreenOptions) {
  const progress = readAcademyProgress(storage);
  const started = progress.placementCompletedAt !== null || Object.keys(progress.cards).length > 0;
  const rank = academyLevel(progress);
  return <section className="landing-academy" aria-labelledby="landing-academy-title">
    <span className="landing-academy-icon" aria-hidden="true"><GraduationCap size={24} strokeWidth={1.5} /></span>
    <div className="landing-academy-copy">
      <h2 id="landing-academy-title">{started ? `Academy · ${rank.level.title}` : "Geography Academy"}</h2>
      <p>{started ? `${rank.mastered} of ${COUNTRY_COUNT} countries mastered. Pick up where you left off.` : "Take a two-minute placement quiz, then learn the world one region at a time, at your own pace."}</p>
    </div>
    <button type="button" className="lp-btn lp-btn-primary landing-academy-cta" data-testid="button-academy" onClick={() => shell.openSection("learn")}>{started ? "Continue in the Academy" : "Find your level"}</button>
  </section>;
}

function LandingHome(options: LandingScreenOptions) {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id === "games" || id === "landing-title") document.getElementById(id)?.scrollIntoView({ behavior: "instant", block: "start" });
  }, []);

  return (
    <div className="landing-root">
      <a className="landing-skip-link" href="#games">Skip to games</a>
      <SiteHeaderMount ctx={options.shell} section="play" />
      <main className="landing-scroll" id="landing-main">
        <div className="landing-spread">
          <LandingDaily {...options} />
          <LandingGamePicker {...options} />
          <div className="landing-discover">
            <aside className="mode-atlas-preview" id="mode-preview" aria-label="Explore the world">
              <LandingGlobe countryIndex={options.countryIndex} onOpenCountry={options.shell.openCountry} />
            </aside>
            <div className="landing-paths">
              <LandingMoreWays {...options} />
              <LandingAcademyBanner {...options} />
            </div>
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
