import { createRoot, type Root } from "react-dom/client";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { fetchDailyLeaderboard, fetchDailySummary, type DailyLeaderboardEntry, type DailySummary } from "../../core/auth";
import { suggestNextGroup, countryMastery, groupCompletion, masteredCount } from "../../core/academy/mastery";
import { LEARNING_GROUPS } from "../../core/academy/groups";
import type { CountryIndex } from "../../core/countries";
import { createDailyShareText, DAILY_COUNTRY_COUNT, DAILY_MAX_SCORE, DAILY_POINTS_PER_ROUND, getLocalDailyDate, type DailyRoundMark } from "../../core/dailyChallenge";
import { dailyThemeForDate } from "../../core/dailyThemes";
import { GAME_MODE_GROUPS, gameModeCatalogueEntry, isPromptGameModeId, type GameModeCatalogueEntry, type GameModeId } from "../../core/gameModes";
import { mysteryDailyNumber } from "../../core/mystery/round";
import { createDailyOverlandRoute, overlandDailyNumber } from "../../core/overland/routes";
import { shareLink } from "../../core/shareLink";
import type { Screen } from "../../app/router";
import { readAcademyProgress } from "../../storage/academySave";
import { getAchievementState } from "../../storage/achievements";
import { readDailyOnDevice, type DailyResultSave } from "../../storage/dailySave";
import { isSoloSaveResumable, readLatestSoloSave, readSoloSave } from "../../storage/localSave";
import { createFlagShelf, type FlagShelf } from "../games/flagShelf";
import { GAME_SIGNS } from "../games/signs";
import type { WorldCanvas } from "../map/worldCanvas";
import { MapPicture } from "../map/MapPicture";
import { showCountries } from "../components/mapHero";
import { earnedColour, MAP_COLOURS } from "../map/palette";
import { shellIcon, type ShellIconName } from "../shell/icons";
import { shareResult } from "../shell/ResultsCard";
import { ShellElementMount, SiteHeaderMount } from "../shell/react";
import { createSiteFooter } from "../shell/SiteHeader";
import type { ShellContext, SiteSection } from "../shell/types";
import "../../styles/home.css";

/** The start page: today's ten questions first, then every game, friends, what you know and the day's best. */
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

/** The most recently played practice run: its mode and "Flags, 42 of 196", or null. */
function latestResume(storage?: Storage): { readonly mode: GameModeId; readonly label: string } | null {
  if (!storage) return null;
  const save = readLatestSoloSave(storage);
  const id = save?.categoryIds.length === 1 ? save.categoryIds[0] : undefined;
  if (!save || !id || !isPromptGameModeId(id)) return null;
  return { mode: id, label: `${gameModeCatalogueEntry(id).label}, ${save.guessedCountryCodes.length} of ${save.poolCountryCodes.length}` };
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


const formatTime = (ms: number): string => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};
const longDate = (date: Date): string => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" }).format(date);
const days = (count: number): string => `${count} ${count === 1 ? "day" : "days"}`;

function Icon({ name, size = 20 }: { readonly name: ShellIconName; readonly size?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => { ref.current?.replaceChildren(shellIcon(name, size, 2)); }, [name, size]);
  return <span className="home-icon" aria-hidden="true" ref={ref} />;
}

/** Today's date and theme, and where this player has got to with it. */
function useToday({ shell, storage, now }: LandingScreenOptions) {
  const [clock, setClock] = useState(() => now?.() ?? new Date());
  useEffect(() => {
    // Keeps the countdown current, and rolls the page over at midnight.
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
  const daily = mergeAccountDaily(readDailyStatus(storage, clock), account?.date === date ? account.summary : null, date);
  return { clock, date, daily, theme: dailyThemeForDate(date) };
}
type Today = ReturnType<typeof useToday>;

/** The day's ten, on a card over the part of the world they are about. Once played, the answers are on the map. */
function Hero({ options, today }: { readonly options: LandingScreenOptions; readonly today: Today }) {
  const { shell, countryIndex } = options;
  const { clock, date, daily, theme } = today;
  const { result } = daily;
  const [shareNote, setShareNote] = useState<string | null>(null);
  const state = daily.done ? "done" : daily.roundsPlayed > 0 ? "in-progress" : "new";
  const open = () => shell.openSection("daily");
  const share = () => {
    if (!result) return;
    void shareResult({ text: `${result.shareText}\n${shareLink({ view: "daily-challenge" })}`, title: "Locato daily challenge" }).then((outcome) => {
      if (outcome === "shared") return;
      setShareNote(outcome === "copied" ? "Copied" : "Couldn’t share");
      window.setTimeout(() => setShareNote(null), 1600);
    });
  };
  const points = useMemo(() => new Map((result?.rounds ?? []).flatMap((round) => (round.countryCode ? [[round.countryCode, round.points] as const] : []))), [result]);
  const nameOf = (code: string): string | null => {
    const name = countryIndex.byCode.get(code)?.name;
    const won = points.get(code);
    return name && won !== undefined ? `${name}, ${won} ${won === 1 ? "point" : "points"}` : name ?? null;
  };

  return <section className="hero" data-map-stage="" data-testid="landing-daily" data-state={state} aria-labelledby="landing-daily-title">
    <MapPicture
      className="hero-map"
      label={`Map for today’s challenge, ${theme.title}`}
      deps={[theme.id, points]}
      onPick={(code) => shell.openCountry(code)}
      nameOf={nameOf}
      show={(map, first) => {
        map.set({
          seas: true,
          fills: Object.fromEntries([...points].map(([code, won]) => [code, earnedColour(won, DAILY_POINTS_PER_ROUND)])),
          names: [...points.keys()].flatMap((code) => {
            const at = map.labelPlace(code);
            const name = countryIndex.byCode.get(code)?.name;
            return at && name ? [{ text: name, at }] : [];
          }),
        });
        showCountries(map, theme.countryCodes, first);
      }}
    />
    <div className="hero-words" data-map-card="">
      <p className="hero-when"><time dateTime={date}>{longDate(clock)}</time></p>
      <h1 id="landing-daily-title">{theme.title}</h1>
      {state === "done"
        ? <p className="lead">You’ve finished today’s challenge.{result ? <> You scored <b className="nowrap">{result.score}/{DAILY_MAX_SCORE}</b> in {formatTime(result.timeMs)}.</> : null}</p>
        : <p className="lead">A new geography quiz every day. Ten questions on flags, capitals, outlines and maps, ten points each.</p>}
      {result ? <ol className="marks landing-daily-grid" aria-label="Your rounds">
        {result.marks.map((mark, index) => <li key={index} className={`is-${mark}`} aria-label={`Round ${index + 1}: ${MARK_LABELS[mark]}`} />)}
      </ol> : null}
      <div className="hero-actions">
        {state === "done"
          ? <>
            <button type="button" className="shell-btn shell-btn-primary btn-big" data-testid="button-daily-result" onClick={open}>See how you did</button>
            {result ? <button type="button" className="shell-btn shell-btn-quiet btn-big" data-testid="button-daily-share" onClick={share}>{shareNote ?? "Share"}</button> : null}
          </>
          : <>
            <button type="button" className="shell-btn shell-btn-primary btn-big" data-testid="button-daily-play" onClick={() => (shell.playDaily ? shell.playDaily() : open())}>
              {state === "in-progress" ? `Continue · round ${daily.roundsPlayed + 1} of ${DAILY_COUNTRY_COUNT}` : "Play today’s ten"}
            </button>
            {state === "new" ? <span className="note">About four minutes</span> : null}
          </>}
      </div>
      <p className="hero-foot note">
        {daily.streak > 0 ? <><b data-testid="daily-streak">{days(daily.streak)} running</b>. </> : null}
        Next in {untilNextDaily(clock)}.
      </p>
    </div>
  </section>;
}

function AlsoToday({ options, today }: { readonly options: LandingScreenOptions; readonly today: Today }) {
  const { shell, countryIndex } = options;
  const route = useMemo(() => createDailyOverlandRoute(today.date), [today.date]);
  const name = (code: string): string => countryIndex.byCode.get(code)?.name ?? code;
  return <nav className="strip" aria-label="Also new today">
    <button type="button" data-testid="button-daily-overland" onClick={() => shell.openDailyPuzzle?.("overland")}><b>Overland {overlandDailyNumber(today.date)}</b><span>{name(route.start)} to {name(route.end)}, by land</span><Icon name="arrow-right" /></button>
    <button type="button" data-testid="button-daily-mystery" onClick={() => shell.openDailyPuzzle?.("mystery")}><b>Mystery country {mysteryDailyNumber(today.date)}</b><span>Each guess tells you how far off</span><Icon name="arrow-right" /></button>
    <button type="button" onClick={() => shell.openSection("multiplayer")}><b>Race your friends</b><span>First to ten wins, two to eight players</span><Icon name="arrow-right" /></button>
  </nav>;
}

const byId = (ids: readonly GameModeId[]): readonly GameModeCatalogueEntry[] => ids.map(gameModeCatalogueEntry);
const SHELVES: readonly { readonly id: string; readonly name: string; readonly line: string; readonly games: readonly GameModeCatalogueEntry[] }[] = [
  { id: "clues", name: "Clues", line: "One clue, one country", games: GAME_MODE_GROUPS[0]!.modes },
  { id: "map", name: "Map", line: "Find your way around", games: byId(["name-all", "click-country", "spot-country", "map-tap", "overland", "mystery"]) },
  { id: "explore", name: "Explore", line: "Puzzles, a flight and Street View", games: byId(["puzzle", "worldsplit", "flyover", "geoguessr", "streetview-country"]) },
];

/** A link with a flag on a pole. Pointing at it lets the flag fly. */
function Pole({ game, saved, shelf, onPlay }: { readonly game: GameModeCatalogueEntry; readonly saved: string | null; readonly shelf: FlagShelf | null; readonly onPlay: () => void }) {
  const cloth = useRef<HTMLSpanElement>(null);
  const flag = useRef<{ readonly lift: (up: boolean) => void } | null>(null);
  useEffect(() => { if (shelf && cloth.current) flag.current = shelf.add(cloth.current, GAME_SIGNS[game.id]); }, [shelf, game.id]);
  const lift = (up: boolean) => () => flag.current?.lift(up);
  return <button type="button" className="pole" data-mode={game.id} data-testid={`picker-mode-${game.id}`} onClick={onPlay} onPointerEnter={lift(true)} onPointerLeave={lift(false)} onFocus={lift(true)} onBlur={lift(false)}>
    <span className="pole-body" aria-hidden="true"><i className="pole-stick" /><span className="pole-flag" ref={cloth} /></span>
    <b>{game.label}</b>
    <span className="pole-line">{game.blurb}</span>
    {saved ? <span className="pole-saved">{saved} done</span> : null}
  </button>;
}

/** Every game, each a flag that says what it asks. */
function Shelves({ shell, storage, as: Title = "h2" }: LandingScreenOptions & { readonly as?: "h1" | "h2" }) {
  const latest = latestResume(storage);
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [shelf, setShelf] = useState<FlagShelf | null>(null);
  useEffect(() => {
    if (!host.current || !canvas.current) return;
    const made = createFlagShelf(host.current, canvas.current);
    setShelf(made);
    return () => made.destroy();
  }, []);
  const play = (id: GameModeId) => shell.openGame(id, "practice");
  return <section className="shelf" id="games" aria-labelledby="landing-games-title">
    <header className="shelf-head">
      <Title id="landing-games-title">All {SHELVES.reduce((sum, group) => sum + group.games.length, 0)} games</Title>
      {latest
        ? <button type="button" className="shelf-resume" data-testid="button-resume-latest" onClick={() => play(latest.mode)}>Carry on with {latest.label}</button>
        : <p>Play any of them for as long as you like.</p>}
    </header>
    <div className="flags" ref={host}>
      <canvas className="flags-canvas" aria-hidden="true" ref={canvas} />
      {SHELVES.map((group) => <section key={group.id} className="shelf-group" aria-labelledby={`shelf-${group.id}`}>
        <h3 id={`shelf-${group.id}`}>{group.name}<small>{group.line}</small></h3>
        <ul>{group.games.map((game) => <li key={game.id}><Pole game={game} saved={modeResumeProgress(storage, game.id)} shelf={shelf} onPlay={() => play(game.id)} /></li>)}</ul>
      </section>)}
    </div>
  </section>;
}

const LANES = [["You", 8], ["Ana", 7], ["Ben", 5], ["Cleo", 4]] as const;

function Friends({ shell }: LandingScreenOptions) {
  const [code, setCode] = useState("");
  const join = (event: FormEvent) => {
    event.preventDefault();
    const room = code.trim();
    if (room && shell.joinRoom) shell.joinRoom(room);
    else shell.openSection("multiplayer");
  };
  return <section className="home-split" aria-labelledby="landing-together-title">
    <div className="plate-pad" aria-hidden="true"><ol className="lanes">{LANES.map(([name, points], index) => <li key={name} data-me={index === 0 || undefined}><b>{name}</b><i style={{ "--v": points / 10 } as Record<string, number>} /><strong>{points}</strong></li>)}</ol></div>
    <div className="home-words">
      <h2 id="landing-together-title">Race your friends</h2>
      <p>Everyone gets the same clue at the same moment. Answer first, move up a place, and the first to ten wins.</p>
      <form className="answer-row" onSubmit={join}>
        <label className="sr-only" htmlFor="home-room-code">Room code</label>
        <input id="home-room-code" type="text" placeholder="Room code" maxLength={12} autoComplete="off" autoCapitalize="characters" value={code} onChange={(event) => setCode(event.target.value)} />
        <button type="submit" className="shell-btn shell-btn-primary">Join</button>
      </form>
      <p className="home-or">or <button type="button" className="text-link" data-testid="card-multiplayer" onClick={() => shell.openSection("multiplayer")}>start a room</button></p>
    </div>
  </section>;
}

/** The next groups to learn: those already started, furthest along first, then the suggested one. */
function learnRows(storage?: Storage) {
  const progress = readAcademyProgress(storage);
  const rows = LEARNING_GROUPS.map((group) => ({ group, done: groupCompletion(progress, group) }));
  const started = rows.filter(({ done }) => done.percent > 0 && done.percent < 100).sort((a, b) => b.done.percent - a.done.percent || a.group.order - b.group.order);
  const next = suggestNextGroup(progress);
  const rest = rows.filter((row) => row.done.percent === 0).sort((a, b) => Number(b.group === next) - Number(a.group === next) || a.group.order - b.group.order);
  return [...started, ...rest, ...rows].slice(0, 3);
}

function Known({ shell, storage, countryIndex }: LandingScreenOptions) {
  const progress = useMemo(() => readAcademyProgress(storage), [storage]);
  const rows = useMemo(() => learnRows(storage), [storage]);
  const known = masteredCount(progress);
  const total = countryIndex.countries.length;
  return <section className="home-known" aria-labelledby="landing-known-title">
    <MapPicture
      className="home-known-map"
      label={`World map with the ${known} countries you know filled in`}
      deps={[progress]}
      show={(map) => {
        map.set({ single: true, dots: false, base: Object.fromEntries(countryIndex.countries.flatMap(({ code }): [string, string][] => {
          const level = countryMastery(progress, code);
          return level === "new" ? [] : [[code, level === "mastered" ? MAP_COLOURS.right : MAP_COLOURS.part]];
        })) });
        map.whole({ now: true });
      }}
    />
    <div className="home-words">
      <h2 id="landing-known-title">You know {known} of {total} countries</h2>
      <p>Learn a country’s flag, capital, outline and place, and it fills in on your map.</p>
      <ul className="next">{rows.map(({ group, done }) => <li key={group.id}>
        <button type="button" className="learn-r" onClick={() => shell.openSection("learn")}><b>{group.title}</b><small>{done.percent}%</small><Icon name="arrow-right" /></button>
      </li>)}</ul>
      <button type="button" className="shell-btn shell-btn-quiet" data-testid="button-academy" onClick={() => shell.openSection("learn")}>Open your map</button>
    </div>
  </section>;
}

/** The five best of one day. */
function useBest(date: string): readonly DailyLeaderboardEntry[] | null {
  const [entries, setEntries] = useState<readonly DailyLeaderboardEntry[] | null>(null);
  useEffect(() => {
    let live = true;
    setEntries(null);
    void fetchDailyLeaderboard(date).then((rows) => { if (live) setEntries((rows ?? []).slice(0, 5)); });
    return () => { live = false; };
  }, [date]);
  return entries;
}
function BestOf({ entries, empty }: { readonly entries: readonly DailyLeaderboardEntry[] | null; readonly empty: string }) {
  if (entries?.length === 0) return <p className="note">{empty}</p>;
  return <ol className="table" aria-busy={entries === null}>
    {(entries ?? Array.from({ length: 5 }, () => null)).map((entry, index) => <li key={entry?.user.id ?? index}>
      <span>{entry?.rank ?? ""}</span><b>{entry?.user.username ?? ""}</b><span>{entry ? formatTime(entry.result.timeMs) : ""}</span><strong>{entry?.result.score ?? ""}</strong>
    </li>)}
  </ol>;
}
function Best({ shell, today }: { readonly shell: ShellContext; readonly today: Today }) {
  const yesterday = useMemo(() => {
    const day = new Date(today.clock);
    day.setDate(day.getDate() - 1);
    return getLocalDailyDate(day);
  }, [today.date]);
  return <section className="home-best"><div className="home-best-in">
    <div>
      <h2 id="landing-board-title">Today’s best so far</h2>
      <BestOf entries={useBest(today.date)} empty="No scores yet today. Yours could be the first." />
      <button type="button" className="text-link" data-testid="button-all-boards" onClick={() => shell.openSection("leaderboards")}>All rankings</button>
    </div>
    <div>
      <h2>Yesterday, {dailyThemeForDate(yesterday).title.replace(/^(Across|Around|Along|From|The) /, (word) => word.toLowerCase())}</h2>
      <BestOf entries={useBest(yesterday)} empty="Nobody posted a score yesterday." />
    </div>
  </div></section>;
}

function Page({ options, section, children }: { readonly options: LandingScreenOptions; readonly section: SiteSection; readonly children: React.ReactNode }) {
  const footer = useCallback(() => ({ element: createSiteFooter(options.shell) }), [options.shell]);
  return <div className="landing-root">
    <SiteHeaderMount ctx={options.shell} section={section} />
    {children}
    <ShellElementMount create={footer} />
  </div>;
}

function LandingHome(options: LandingScreenOptions) {
  const today = useToday(options);
  useEffect(() => {
    if (window.location.hash === "#games") document.getElementById("games")?.scrollIntoView({ behavior: "instant", block: "start" });
  }, []);
  return <Page options={options} section="daily">
    <main id="landing-main">
      <Hero options={options} today={today} />
      <AlsoToday options={options} today={today} />
      <Shelves {...options} />
      <Friends {...options} />
      <Known {...options} />
      <Best shell={options.shell} today={today} />
    </main>
  </Page>;
}

function mountPage(section: SiteSection, className: string, page: React.ReactNode): Screen {
  const element = document.createElement("section");
  element.className = className;
  element.dataset.shell = "site";
  element.dataset.section = section;
  const root: Root = createRoot(element);
  root.render(page);
  return { element, destroy: () => root.unmount() };
}

export function createLandingScreen(options: LandingScreenOptions): Screen {
  return mountPage("daily", "landing-screen-shell", <LandingHome {...options} />);
}

/** Every game on one page (`?view=games`). */
export function createGamesScreen(options: LandingScreenOptions): Screen {
  return mountPage("play", "games-screen-shell", <Page options={options} section="play"><main><Shelves {...options} as="h1" /></main></Page>);
}
