import { createRoot, type Root } from "react-dom/client";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { fetchDailyLeaderboard, fetchDailySummary, type DailyLeaderboardEntry, type DailySummary } from "../../core/auth";
import { suggestNextGroup, countryMastery, groupCompletion, masteredCount } from "../../core/academy/mastery";
import { groupForCountry, LEARNING_GROUPS } from "../../core/academy/groups";
import type { CountryIndex } from "../../core/countries";
import { createDailyShareText, DAILY_COUNTRY_COUNT, DAILY_MAX_SCORE, DAILY_POINTS_PER_ROUND, formatDailyDate, getLocalDailyDate, type DailyRoundMark } from "../../core/dailyChallenge";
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
import type { AcademyProgressStore } from "../../app/academyProgress";
import type { AcademyProgress, LearningGroup } from "../../core/academy/types";
import { MapPicture } from "../map/MapPicture";
import { showCountries } from "../components/mapHero";
import { earnedColour, MAP_COLOURS, MASTERY_COLOURS } from "../map/palette";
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
  readonly academyProgress?: AcademyProgressStore;
  readonly onOpenGroup?: (groupId: string) => void;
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

const MARK_LABELS: Readonly<Record<DailyRoundMark, string>> = { correct: "correct", hint: "partial credit", miss: "missed" };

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

function DailyScore({ result }: { readonly result: DailyResultSave }) {
  return <>
    <div className="hero-stats">
      <strong><span className="sr-only">Score </span>{result.score}<small>/{DAILY_MAX_SCORE}</small></strong>
      <span><Icon name="timer" size={18} /><span className="sr-only">Time </span>{formatTime(result.timeMs)}</span>
    </div>
    <ol className="landing-daily-grid" aria-label="Points by round">
      {result.marks.map((mark, index) => {
        const points = result.rounds?.[index]?.points;
        const detail = points === undefined ? MARK_LABELS[mark] : `${points} of ${DAILY_POINTS_PER_ROUND} points`;
        const label = `Round ${index + 1}: ${detail}`;
        return <li key={index} className={`is-${mark}`} aria-label={label} title={label}>
          {points ?? <Icon name={mark === "hint" ? "lightbulb" : mark === "correct" ? "check" : "x"} size={16} />}
        </li>;
      })}
    </ol>
  </>;
}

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

  return <section className="hero daily-card" data-map-stage="" data-testid="landing-daily" data-state={state} aria-labelledby="landing-daily-title">
    <MapPicture
      className="hero-map"
      label={`Map for today’s challenge, ${theme.title}`}
      deps={[theme.id, points]}
      onPick={(code) => shell.openCountry(code)}
      nameOf={nameOf}
      show={(map, first) => {
        map.set({
          dots: [...points.keys()],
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
      <p className="hero-when">
        <b><Icon name="calendar-days" size={17} />Daily challenge</b>
        <time dateTime={date}>{formatDailyDate(date, "short")}</time>
      </p>
      <h1 id="landing-daily-title">{theme.title}</h1>
      {state === "done"
        ? <>
          <p className={result ? "sr-only" : "lead"}>You’ve finished today’s challenge.</p>
          {result && <DailyScore result={result} />}
        </>
        : <p className="lead">{DAILY_COUNTRY_COUNT} questions on flags, capitals, outlines and maps. Up to {DAILY_POINTS_PER_ROUND} points each.</p>}
      <div className="hero-actions">
        {state === "done"
          ? <>
            <button type="button" className="shell-btn shell-btn-primary" data-testid="button-daily-result" onClick={open}>
              View results <Icon name="arrow-right" size={18} />
            </button>
            {result && <button type="button" className="shell-btn shell-btn-quiet" data-testid="button-daily-share" onClick={share}>
              <Icon name="share-2" size={16} /><span aria-live="polite">{shareNote ?? "Share"}</span>
            </button>}
          </>
          : <button type="button" className="shell-btn shell-btn-primary" data-testid="button-daily-play" onClick={() => (shell.playDaily ? shell.playDaily() : open())}>
            {state === "in-progress" ? `Continue · round ${daily.roundsPlayed + 1} of ${DAILY_COUNTRY_COUNT}` : "Play today’s challenge"}
            <Icon name="arrow-right" size={18} />
          </button>}
      </div>
      <p className="hero-foot note">
        {daily.streak > 0
          ? <b data-testid="daily-streak"><Icon name="trophy" size={16} />{daily.streak} {daily.streak === 1 ? "day" : "days"} running</b>
          : state === "new" && <span><Icon name="timer" size={16} />About 4 min</span>}
        <span>Next in {untilNextDaily(clock)}</span>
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
function learnRows(progress: AcademyProgress) {
  const rows = LEARNING_GROUPS.map((group) => ({ group, done: groupCompletion(progress, group) }));
  const started = rows.filter(({ done }) => done.percent > 0 && done.percent < 100).sort((a, b) => b.done.percent - a.done.percent || a.group.order - b.group.order);
  const next = suggestNextGroup(progress);
  const rest = rows.filter((row) => row.done.percent === 0).sort((a, b) => Number(b.group === next) - Number(a.group === next) || a.group.order - b.group.order);
  return [...started, ...rest, ...rows.filter((row) => row.done.percent === 100)].slice(0, 3);
}

function Known({ shell, storage, countryIndex, academyProgress, onOpenGroup }: LandingScreenOptions) {
  const [progress, setProgress] = useState(() => academyProgress?.get() ?? readAcademyProgress(storage));
  useEffect(() => {
    if (!academyProgress) return;
    setProgress(academyProgress.get());
    return academyProgress.subscribe(setProgress);
  }, [academyProgress]);
  const rows = useMemo(() => learnRows(progress), [progress]);
  const [preview, setPreview] = useState<LearningGroup | null>(null);
  const knowledge = useMemo(() => Object.fromEntries(countryIndex.countries.flatMap(({ code }): [string, string][] => {
    const colour = MASTERY_COLOURS[countryMastery(progress, code)];
    return colour ? [[code, colour]] : [];
  })), [progress, countryIndex]);
  const known = useMemo(() => masteredCount(progress), [progress]);
  const total = countryIndex.countries.length;
  const open = (group?: LearningGroup) => {
    if (group && onOpenGroup) onOpenGroup(group.id);
    else shell.openSection("learn");
  };
  return <section className="home-known" aria-labelledby="landing-known-title">
    <MapPicture
      className="home-known-map"
      label={`Learning map. ${known} of ${total} countries mastered. Select a country to open its region.`}
      deps={[rows, preview, knowledge]}
      onPick={(code) => open(groupForCountry(code))}
      nameOf={(code) => countryIndex.byCode.get(code)?.name ?? null}
      show={(map, first) => {
        const regions = preview ? [preview] : rows.map(({ group }) => group);
        map.set({
          single: true,
          dots: preview?.countryCodes ?? Object.keys(knowledge),
          pins: regions.flatMap((group) => {
            const countryCode = group.countryCodes[0]!;
            const at = map.labelPlace(countryCode);
            return at ? [{ at, countryCode }] : [];
          }),
          fills: Object.fromEntries((preview?.countryCodes ?? []).map((code) => [code, MAP_COLOURS.ask])),
          base: knowledge,
        });
        if (first) map.whole({ now: true });
      }}
    />
    <div className="home-lessons">
      <h2 id="landing-known-title">Learn by region</h2>
      <p>{known > 0 ? `${known} of ${total} countries mastered` : "Practise flags, capitals, outlines and locations."}</p>
      <ul>{rows.map(({ group, done }) => <li key={group.id}>
        <button type="button" className="learn-r" onClick={() => open(group)}
          onPointerEnter={() => setPreview(group)} onPointerLeave={() => setPreview(null)}
          onFocus={() => setPreview(group)} onBlur={() => setPreview(null)}>
          <span className="region-flags" aria-hidden="true">{group.countryCodes.slice(0, 3).map((code) =>
            <img key={code} alt="" src={countryIndex.byCode.get(code)?.flagSrc} loading="lazy" />
          )}</span>
          <span><b>{group.title}</b><small>{done.total} countries{done.started && ` · ${done.percent}% complete`}</small></span>
          <Icon name="chevron-down" size={18} />
        </button>
      </li>)}</ul>
      <button type="button" className="home-all-regions" data-testid="button-academy" onClick={() => open()}>
        All {LEARNING_GROUPS.length} regions <Icon name="arrow-right" size={18} />
      </button>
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
