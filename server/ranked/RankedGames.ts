import { randomBytes } from "node:crypto";
import { indexCountries, isInContinent, rawCountries, type Country, type CountryIndex } from "../../src/core/countries";
import { getCategory, matchesCountryName } from "../../src/core/categories";
import { rankedAnswerToken } from "../../src/core/rankedPresentation";
import { detectCountryGuess, submitCountryGuess } from "../../src/core/map/countryGuessing";
import { createPromptCountryIndex } from "../../src/core/flagPools";
import { createSeededRandom, shuffle } from "../../src/core/game";
import { createHint } from "../../src/core/game/GameEngine";
import { installHintFacts } from "../../src/core/game/hints";
import { HINT_FACTS } from "../../src/core/countries/hintFacts.data";
import { leaderboardConfig, streetViewCountryPoints } from "../../src/core/leaderboards";
import { buildFlyoverCountries, countryContainsPoint, type FlyoverCountry } from "../../src/core/flyover";
import { MAP_TAP_LOCATIONS } from "../../src/core/maptap/locations";
import { isValidLatLng, scoreMapTapGuess } from "../../src/core/maptap/distance";
import type { MapTapLocation } from "../../src/core/maptap/types";
import { createGeoGuessrQueue, scoreGeoGuessrGuess, type GeoGuessrLocation } from "../../src/core/geoguessr";
import { selectStreetViewRounds, streetViewCatalog, streetViewRoundId, type StreetViewCountryRound, type StreetViewFrame } from "../../src/core/streetview";
import { buildWorldSplitCountries, scoreWorldSplit, splitLineLength, WORLD_SPLIT_ROUNDS, type WorldSplitRound } from "../../src/core/worldsplit";
import { MYSTERY_MAX_GUESSES, createMysteryRound, createMysteryTargets, guessMystery, hintMystery, mysteryRoundPoints, revealMystery, type MysteryGuess, type MysteryGuessError, type MysteryRound } from "../../src/core/mystery";
import { OVERLAND_HINT_LABELS, OVERLAND_VERDICTS, createOverlandRound, createOverlandRoutes, guessOverland, hintOverland, overlandGraph, overlandRoundPoints, revealOverland, type OverlandGuess, type OverlandGuessError, type OverlandRound, type OverlandRoute } from "../../src/core/overland";
import { REVEAL_PENALTY_MS, type RankedAction, type RankedQuestion, type RankedState, type RankedMoveResult } from "../../src/core/ranked";
import type { GameModeId } from "../../src/core/gameModes";
import type { WorldCountryFeature } from "../../src/core/map";
import type { DailyChallengeResult, DailyRoundMark, GameResult } from "../auth/types";
import { AuthoritativeFlight, parsePlaneInput } from "./AuthoritativeFlight";
import { gameArtwork, FlagReveal, rankedWorld } from "./assets";
import { streetImage } from "./GameAssets";
import { createServerDailyChallenge, createDailyShareText, scoreDailyRound, type DailyRoundResult } from "../../src/core/dailyChallenge";

// Ranked prompt hints are worked out here, so the server needs the profile facts they draw on.
installHintFacts(HINT_FACTS);

const id = () => randomBytes(24).toString("hex");
const LIFETIME_MS = 2 * 60 * 60 * 1000;
const RECEIPT_LIFETIME_MS = 5 * 60 * 1000;
const MAX_RUNS = 2000;
const INDEX = indexCountries(rawCountries);
const MYSTERY_GUESS_ERRORS: Readonly<Record<MysteryGuessError, string>> = {
  finished: "This country is already found.",
  unknown: "That isn't a country in the game.",
  repeat: "You've already guessed that country.",
};
const OVERLAND_GUESS_ERRORS: Readonly<Record<OverlandGuessError, string>> = {
  finished: "This route is already finished.",
  unknown: "That country isn't on the border map.",
  endpoint: "That's one end of the route.",
  repeat: "You've already named that country.",
};

interface Challenge {
  readonly mode: string;
  readonly country?: Country;
  readonly mapCountry?: FlyoverCountry;
  readonly location?: MapTapLocation;
  readonly geo?: GeoGuessrLocation;
  readonly street?: StreetViewCountryRound;
  readonly split?: WorldSplitRound;
  readonly route?: OverlandRoute;
  /** Mystery country: the hidden country's code. Never in a view until its round is over. */
  readonly mystery?: string;
}
/** Quick-fire modes, where the next clue has to be on screen the moment the last one is answered. */
const QUICK_FIRE: ReadonlySet<string> = new Set(["flags", "flag-colors", "shapes", "codes", "capitals", "capital-recall", "click-country", "spot-country"]);

interface Run {
  readonly id: string;
  readonly userId: string;
  readonly mode: GameModeId | "daily";
  readonly variant: string;
  readonly createdAt: number;
  startedAt: number | null;
  readonly queue: Challenge[];
  questionId: string;
  /** The id the challenge after this one will have, so its clue can be fetched early. */
  nextQuestionId: string;
  questionAt: number;
  index: number;
  score: number;
  wrong: number;
  wrongTotal: number;
  revision: number;
  finishedAt: number | null;
  busy: boolean;
  feedback?: string;
  flight?: AuthoritativeFlight;
  reveal?: FlagReveal;
  privateFrames?: readonly StreetViewFrame[];
  readonly found: Set<string>;
  readonly marks: DailyRoundMark[];
  readonly rounds: DailyRoundResult[];
  hints: number;
  /** Timed runs: reveal penalties, added on top of the real elapsed time. */
  penaltyMs: number;
  result?: RankedMoveResult;
  readonly placements: Map<string, { dx: number; dy: number }>;
  /** Overland: the current route's guesses and hints. */
  overland?: OverlandRound;
  /** Mystery country: the current country's guesses and hints. */
  mystery?: MysteryRound;
}
export interface VerifiedResult { readonly mode: string; readonly variant: string; readonly value: number; }
export interface RankedGamesOptions {
  readonly clock?: () => number;
  readonly countries?: CountryIndex;
  readonly world?: readonly WorldCountryFeature[];
  readonly streetRounds?: (userId: string) => Promise<readonly StreetViewCountryRound[]>;
  /** Resolve on the server so the client cannot replace the scoring origin with a snapped coordinate. */
  readonly resolvePanorama?: (frame: StreetViewFrame) => Promise<{ readonly panoId: string; readonly lat: number; readonly lng: number }>;
  readonly challengeSecret?: string;
}

export class RankedGames {
  private readonly runs = new Map<string, Run>();
  private readonly rates = new Map<string, number[]>();
  private readonly starting = new Set<string>();
  private readonly clock: () => number;
  private readonly countries: CountryIndex;
  private worldCache: readonly WorldCountryFeature[] | null = null;
  private mapCache: readonly FlyoverCountry[] | null = null;
  private readonly dailySecret: string;
  constructor(private readonly options: RankedGamesOptions = {}) {
    this.clock = options.clock ?? Date.now;
    this.countries = options.countries ?? INDEX;
    this.dailySecret = options.challengeSecret ?? id();
  }
  private get world() { return this.worldCache ??= this.options.world ?? rankedWorld(); }
  private get map() { return this.mapCache ??= buildFlyoverCountries(this.world); }

  hasDaily(userId: string, date: string): boolean {
    return [...this.runs.values()].some((run) => run.userId === userId && run.mode === "daily" && run.variant === date && this.find(userId, run.id) !== null);
  }

  async start(userId: string, input: { gameMode?: unknown; variant?: unknown }): Promise<RankedState | { error: string }> {
    if (this.starting.has(userId)) return { error: "Your game is still starting." };
    this.starting.add(userId);
    try { return await this.startGame(userId, input); }
    finally { this.starting.delete(userId); }
  }

  private async startGame(userId: string, input: { gameMode?: unknown; variant?: unknown }): Promise<RankedState | { error: string }> {
    this.sweep();
    const mode = typeof input.gameMode === "string" ? input.gameMode : "";
    const variant = typeof input.variant === "string" ? input.variant : "";
    const config = leaderboardConfig(mode);
    if (mode !== "daily" && (!config || !config.variants.includes(variant))) return { error: "Invalid ranked game or variant." };
    if (mode === "daily") {
      const date = Date.parse(`${variant}T12:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(variant) || !Number.isFinite(date) || new Date(date).toISOString().slice(0, 10) !== variant || Math.abs(date - this.clock()) > 36 * 60 * 60 * 1000) return { error: "Invalid daily challenge date." };
    }
    if (this.runs.size >= MAX_RUNS) return { error: "Games are busy. Try again shortly." };
    if (mode === "daily") {
      const existing = [...this.runs.values()].find((run) => run.userId === userId && run.mode === mode && run.variant === variant);
      if (existing) return this.view(existing);
    }
    for (const [key, run] of this.runs) if (run.userId === userId && run.mode !== "daily" && run.finishedAt === null) this.runs.delete(key);
    const seed = mode === "daily" ? `${this.dailySecret}:${variant}` : id(); // Never sent to the browser.
    const rng = createSeededRandom(seed);
    const queue: Challenge[] = [];
    const pool = mode === "flags" ? createPromptCountryIndex(this.countries, [mode], variant === "" ? "countries" : variant as "territories" | "both") : this.countries;
    if (config?.metric === "time") {
      const category = getCategory(mode);
      // Puzzle and continent Name all boards play one continent; the rest play the whole pool.
      const countries = shuffle(pool.countries.filter((c) => category ? category.eligible(c) : !variant || (mode === "name-all" ? isInContinent(c, variant) : c.continent === variant)), rng);
      for (const country of countries) {
        const mapCountry = this.map.find((c) => c.code === country.code);
        queue.push({ mode, country, ...(mapCountry ? { mapCountry } : {}) });
      }
    } else if (mode === "map-tap") {
      queue.push(...shuffle(MAP_TAP_LOCATIONS, rng).slice(0, 10).map((location) => ({ mode, location })));
    } else if (mode === "worldsplit") {
      queue.push(...WORLD_SPLIT_ROUNDS.map((split) => ({ mode, split })));
    } else if (mode === "mystery") {
      queue.push(...createMysteryTargets(seed).map((mystery) => ({ mode, mystery })));
    } else if (mode === "overland") {
      queue.push(...createOverlandRoutes(seed).map((route) => ({ mode, route })));
    } else if (mode === "geoguessr" || mode === "streetview-country") {
      const rounds = this.options.streetRounds ? await this.options.streetRounds(userId) : selectStreetViewRounds(streetViewCatalog, 5, { random: rng });
      if (mode === "geoguessr") queue.push(...createGeoGuessrQueue(seed, 5, rounds).map((geo) => ({ mode, geo })));
      else queue.push(...shuffle(rounds, rng).slice(0, 5).map((street) => ({ mode, street })));
    } else if (mode === "daily") {
      const daily = createServerDailyChallenge(this.countries, variant, seed, this.dailySecret);
      for (const slot of daily.promptSlots!) {
        const country = this.countries.byId[slot.countryId]!;
        queue.push({ mode: slot.categoryId === "pick-country" ? "click-country" : slot.categoryId, country, mapCountry: this.map.find((c) => c.code === country.code)! });
      }
      queue.push({ mode: "map-tap", location: MAP_TAP_LOCATIONS.find((l) => l.id === daily.mapTapTargetId)! });
      if (!daily.streetViewRound) return { error: "Street View is unavailable. Please try again later." };
      queue.push({ mode: "streetview-country", street: daily.streetViewRound });
    } else if (mode !== "flyover") return { error: "Invalid ranked game." };
    if (mode !== "flyover" && queue.length === 0) return { error: "No challenges are available." };
    if (mode === "daily") {
      // Check Street View before reserving the one daily attempt, so configuration/coverage
      // failures cannot strand someone after eight otherwise successful rounds.
      if (!this.options.resolvePanorama) return { error: "Street View is unavailable. Please try again later." };
      try { await Promise.all(queue.flatMap((q) => q.street?.frames ?? []).map(this.options.resolvePanorama)); }
      catch { return { error: "Street View is unavailable. Please try again later." }; }
    }
    const now = this.clock();
    const run: Run = { id: id(), userId, mode: mode as Run["mode"], variant, createdAt: now, startedAt: config?.metric === "time" ? null : now, queue, questionId: id(), nextQuestionId: id(), questionAt: now, index: 0, score: 0, wrong: 0, wrongTotal: 0, revision: 0, finishedAt: null, busy: false, found: new Set(), marks: [], rounds: [], hints: 0, penaltyMs: 0, placements: new Map() };
    if (mode === "flyover") run.flight = new AuthoritativeFlight(this.map, rng, now, now + 90_000);
    this.runs.set(run.id, run);
    try { await this.prepare(run); } catch { this.runs.delete(run.id); return { error: "Street View is unavailable. Please try again later." }; }
    return this.view(run);
  }

  async action(userId: string, raw: Record<string, unknown>): Promise<RankedState | { error: string }> {
    const run = this.find(userId, raw.runId);
    if (!run) return { error: "This game expired. Start a new game." };
    if (run.busy) return { error: "Your previous move is still being checked." };
    const now = this.clock();
    const recent = (this.rates.get(userId) ?? []).filter((t) => now - t < 1000);
    if (recent.length >= 25) return { error: "Too many moves. Try again shortly." };
    this.rates.set(userId, [...recent, now]);
    if (run.finishedAt !== null) return this.view(run);
    if (run.flight) {
      const before = run.flight.index;
      if (raw.type === "input") {
        const input = parsePlaneInput(raw.input);
        if (!input) return { error: "Invalid flight controls." };
        run.flight.steer(input, now);
      } else if (raw.type === "skip") {
        run.flight.advance(now);
        if (before !== run.flight.index) { run.questionId = id(); run.questionAt = now; }
        if (raw.questionId !== run.questionId) return { error: "That target is no longer active." };
        run.flight.skip(now);
      } else if (raw.type === "poll") run.flight.advance(now);
      else return { error: "Only steering controls are accepted during flight." };
      if (before !== run.flight.index) { run.questionId = id(); run.questionAt = now; }
      run.index = run.flight.index;
      run.score = run.flight.score;
      if (now >= run.flight.endsAt || !run.flight.target) run.finishedAt = Math.min(now, run.flight.endsAt);
      return this.view(run);
    }
    if (raw.type === "poll") return this.view(run);
    if (raw.questionId !== run.questionId) return { error: "That challenge is no longer active." };
    run.busy = true;
    try {
      const result = await this.check(run, raw as unknown as RankedAction);
      if (result.error) return { error: result.error };
      if (run.startedAt === null && ((raw.type === "answer" && typeof raw.answer === "string" && raw.answer.trim() && (raw.auto !== true || result.advance)) || raw.type === "place" || raw.type === "puzzle-piece")) run.startedAt = now;
      if (result.advance) {
        if (run.mode === "daily") {
          const current = run.queue[run.index]!;
          run.rounds.push({ categoryId: current.mode === "click-country" ? "pick-country" : current.mode, points: result.points, hintsUsed: 0, wrongGuesses: run.wrong, missed: result.points === 0,
            ...(current.location ? { targetId: current.location.id }
              : current.street ? { countryCode: current.street.countryCode, targetId: streetViewRoundId(current.street) }
              : { countryCode: current.country!.code }) });
        }
        run.score += result.points;
        run.marks.push(result.points > 0 ? "correct" : "miss");
        run.index += 1;
        run.wrong = 0;
        run.hints = 0;
        delete run.privateFrames;
        delete run.reveal;
        this.moveOn(run);
        if (run.index >= run.queue.length) run.finishedAt = this.clock();
        else {
          try { await this.prepare(run); }
          catch { this.runs.delete(run.id); return { error: "Street View is unavailable. This run was cancelled; please start again later." }; }
        }
      }
      run.questionAt = this.clock();
      return this.view(run);
    } catch { return { error: "This move could not be checked. Please try again." }; }
    finally { run.busy = false; }
  }

  private async check(run: Run, action: RankedAction): Promise<{ advance: boolean; points: number; error?: string }> {
    const current = run.queue[run.index]!;
    const no = (error: string) => ({ advance: false, points: 0, error });
    const daily = run.mode === "daily";
    const correct = (points = 1) => ({ advance: true, points: daily ? scoreDailyRound(0, false, run.wrong) : points });
    const detail = (kind: RankedMoveResult["kind"], value: Partial<RankedMoveResult> = {}) => {
      run.result = { questionId: run.questionId, kind, ...value };
    };
    if (!daily && leaderboardConfig(run.mode)?.metric === "time" && getCategory(current.mode) && current.country) {
      if (action.type === "hint") {
        if (run.hints >= 3) return no("No hints left. Use Reveal answer to continue.");
        // A timed run queues every country the mode can ask, so the queue is the hint scope.
        const hint = createHint(current.country, run.hints++, current.mode, { scope: run.queue.flatMap((entry) => entry.country ?? []) });
        detail("hint", { hint }); run.feedback = `${hint.title}: ${hint.message}`;
        return { advance: false, points: 0 };
      }
      if (action.type === "skip") {
        detail("skipped", { countryCode: current.country.code });
        run.feedback = `Skipped — that was ${current.mode === "capital-recall" ? current.country.capital : current.country.name}. It can return later.`;
        run.queue.splice(run.index, 1); run.queue.push(current);
        run.hints = 0; run.wrong = 0; this.moveOn(run);
        delete run.reveal; await this.prepare(run);
        return { advance: false, points: 0 };
      }
      if (action.type === "reveal") {
        if (run.hints < 3) return no("Use the available hints before revealing the answer.");
        detail("revealed", { countryCode: current.country.code }); run.found.add(current.country.code);
        run.penaltyMs += REVEAL_PENALTY_MS;
        run.feedback = `Answer: ${current.mode === "capital-recall" ? current.country.capital : current.country.name}. +${REVEAL_PENALTY_MS / 1000}s`;
        return { advance: true, points: 0 };
      }
    }
    if (current.mystery) {
      const round = run.mystery!;
      if (action.type === "hint") {
        const hinted = hintMystery(round);
        if ("error" in hinted) return no(hinted.error === "no-hints" ? "No hints left for this country." : MYSTERY_GUESS_ERRORS.finished);
        run.mystery = hinted.round;
        run.hints = hinted.round.hintsUsed;
        detail("hint", { mystery: { hint: hinted.hint, status: "playing", points: 0 } });
        run.feedback = hinted.hint.text;
        return { advance: false, points: 0 };
      }
      let next: MysteryRound;
      let guess: MysteryGuess | undefined;
      if (action.type === "reveal") next = revealMystery(round);
      else {
        if (action.type !== "answer" || typeof action.countryCode !== "string") return no("Name a country to guess.");
        const guessed = guessMystery(round, action.countryCode);
        if ("error" in guessed) return no(MYSTERY_GUESS_ERRORS[guessed.error]);
        ({ round: next, guess } = guessed);
        if (!guess.clues.correct) { run.wrong += 1; run.wrongTotal += 1; }
      }
      run.mystery = next;
      const points = mysteryRoundPoints(next);
      const over = next.status !== "playing";
      detail(guess ? (guess.clues.correct ? "correct" : "wrong") : "revealed", { mystery: { ...(guess ? { guess } : {}), status: next.status, points, ...(over ? { target: next.target } : {}) } });
      run.feedback = next.status === "solved" ? `Found it · +${points} points` : over ? "No points for this country." : `${guess!.clues.distanceKm.toLocaleString("en-US")} km away.`;
      return over ? { advance: true, points } : { advance: false, points: 0 };
    }
    if (current.route) {
      const graph = overlandGraph();
      const round = run.overland!;
      if (action.type === "hint") {
        const hinted = hintOverland(graph, round);
        if ("error" in hinted) return no(hinted.error === "no-hints" ? "No hints left on this route." : OVERLAND_GUESS_ERRORS.finished);
        run.overland = hinted.round;
        run.hints = hinted.round.hintsUsed;
        detail("hint", { overland: { hint: hinted.hint, status: hinted.round.status, points: 0 } });
        run.feedback = `Hint: ${OVERLAND_HINT_LABELS[hinted.hint.level - 1]!.toLowerCase()}.`;
        return { advance: false, points: 0 };
      }
      let next: OverlandRound;
      let guess: OverlandGuess | undefined;
      if (action.type === "reveal") next = revealOverland(round);
      else {
        if (action.type !== "answer" || typeof action.countryCode !== "string") return no("Name a country to add to your route.");
        const guessed = guessOverland(graph, round, action.countryCode);
        if ("error" in guessed) return no(OVERLAND_GUESS_ERRORS[guessed.error]);
        ({ round: next, guess } = guessed);
        if (guess.verdict !== "route") { run.wrong += 1; run.wrongTotal += 1; }
      }
      run.overland = next;
      const points = overlandRoundPoints(next);
      detail(guess ? (guess.verdict === "route" ? "correct" : "wrong") : "revealed", { overland: { ...(guess ? { guess } : {}), status: next.status, points } });
      run.feedback = next.status === "solved" ? `Route found · +${points} points` : next.status === "playing" ? OVERLAND_VERDICTS[guess!.verdict].label : "No points for this route.";
      return next.status === "playing" ? { advance: false, points: 0 } : { advance: true, points };
    }
    if (current.mode === "puzzle" && action.type === "puzzle-piece") {
      if (typeof action.countryCode !== "string" || !run.queue.some((q) => q.country?.code === action.countryCode) || !Number.isFinite(action.dx) || !Number.isFinite(action.dy) || Math.abs(action.dx!) > 2000 || Math.abs(action.dy!) > 2000) return no("Invalid puzzle placement.");
      run.placements.set(action.countryCode, { dx: action.dx!, dy: action.dy! });
      detail("placement"); return { advance: false, points: 0 };
    }
    if (current.mode === "puzzle" && action.type === "puzzle-check") {
      if (run.queue.some((q) => !run.placements.has(q.country!.code))) return no("Place every country before checking accuracy.");
      if ([...run.placements.values()].some((p) => Math.hypot(p.dx, p.dy) > 6)) return no("Some pieces are outside the correct position. Adjust them before posting a timed run.");
      for (const q of run.queue) run.found.add(q.country!.code);
      run.score = run.queue.length; run.index = run.queue.length; run.finishedAt = this.clock(); detail("correct");
      run.feedback = "Every country is correctly placed.";
      return { advance: false, points: 0 };
    }
    if (current.mode === "map-tap" || current.mode === "geoguessr") {
      const guess = { lat: action.lat!, lng: action.lng! };
      if (action.type !== "pin" || !isValidLatLng(guess)) return no("Invalid map pin.");
      const mapTap = current.location ? { ...scoreMapTapGuess(guess, current.location), target: current.location, guess, maxScore: 5000 } : undefined;
      const geo = current.geo ? scoreGeoGuessrGuess(guess, current.geo) : undefined;
      const points = mapTap?.score ?? geo!.score;
      detail("pin", mapTap ? { mapTap } : { geo: geo! });
      run.feedback = `${points.toLocaleString()} / 5,000 points`;
      return { advance: true, points: daily ? Math.round(points / 500) : points };
    }
    if (current.mode === "worldsplit") {
      const line = action.line;
      if (action.type !== "line" || !line || line.length !== 2 || !line.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && p[0] >= 0 && p[0] <= 1000 && p[1] >= 0 && p[1] <= 500) || splitLineLength(line) < 2) return no("Invalid split line.");
      const result = scoreWorldSplit(buildWorldSplitCountries(this.world), current.split!, line);
      detail("line", { split: result });
      run.feedback = `${result.sideAPercent.toFixed(1)}% / ${result.sideBPercent.toFixed(1)}% · ${result.score} points`;
      return correct(result.score);
    }
    if (current.mode === "puzzle" || current.mode === "click-country") {
      const selected = current.mode === "click-country" && typeof action.countryCode === "string";
      if (action.type !== "place" || (!selected && (!Number.isFinite(action.x) || !Number.isFinite(action.y) || action.x! < 0 || action.x! > 1000 || action.y! < 0 || action.y! > 500))) return no("Invalid map position.");
      const country = current.mapCountry!;
      const hit = current.mode === "puzzle" ? Math.hypot(country.centre[0] - action.x!, country.centre[1] - action.y!) <= 6
        : selected ? action.countryCode === current.country!.code : countryContainsPoint(country, action.x!, action.y!) || (country.area < 3 && Math.hypot(country.centre[0] - action.x!, country.centre[1] - action.y!) <= 3);
      if (!hit) { detail("wrong"); run.wrong += 1; run.wrongTotal += 1; run.feedback = "Try another position."; return { advance: false, points: 0 }; }
      detail("correct", { countryCode: current.country!.code });
      run.found.add(current.country!.code);
      run.feedback = `Correct · ${current.country!.name}`;
      return correct();
    }
    if (action.type === "skip" && current.mode === "streetview-country") { detail("revealed", { countryCode: current.street!.countryCode }); run.feedback = "Country skipped."; return { advance: true, points: 0 }; }
    if (action.type !== "answer" || typeof action.answer !== "string" || action.answer.length > 200) return no("Invalid answer.");
    if (current.mode === "name-all") {
      const foundIds = new Set([...run.found].map((code) => this.countries.byCode.get(code)!.id));
      const match = (action.auto ? detectCountryGuess : submitCountryGuess)(this.countries, action.answer, foundIds);
      if (!match) { run.feedback = "Not a new country. Try again."; return { advance: false, points: 0 }; }
      if (run.variant && !isInContinent(match, run.variant)) { run.feedback = `${match.name} isn't in ${run.variant}.`; return { advance: false, points: 0 }; }
      run.found.add(match.code);
      detail("correct", { countryCode: match.code });
      run.feedback = `Correct · ${match.name}`;
      return correct();
    }
    const country = current.street ? this.countries.byCode.get(current.street.countryCode)! : current.country!;
    const category = getCategory(current.mode);
    const accepted = category ? category.accepts(country, action.answer, action.auto === true) : matchesCountryName(country, action.answer, action.auto === true, true);
    if (accepted) {
      detail("correct", { countryCode: country.code });
      run.found.add(country.code);
      run.feedback = `Correct · ${country.name}`;
      return correct(current.street ? streetViewCountryPoints(run.wrong + 1) : 1);
    }
    if (action.auto === true) return { advance: false, points: 0 };
    detail("wrong");
    run.wrong += 1;
    run.wrongTotal += 1;
    run.feedback = "Try again.";
    if (current.mode === "flag-colors") {
      const guess = this.countries.countries.find((c) => matchesCountryName(c, action.answer!, false, true));
      if (guess) { await run.reveal!.guess(guess.flagSrc); run.revision += 1; }
    }
    if (current.street && run.wrong >= 3) { detail("revealed", { countryCode: country.code }); run.feedback = `Answer: ${country.name}`; return { advance: true, points: 0 }; }
    return { advance: false, points: 0 };
  }

  private async prepare(run: Run): Promise<void> {
    const current = run.queue[run.index];
    if (!current) return;
    if (current.mode === "flag-colors") run.reveal = new FlagReveal(current.country!.flagSrc);
    if (current.route) run.overland = createOverlandRound(current.route);
    if (current.mystery) run.mystery = createMysteryRound(current.mystery);
    const frames = current.street?.frames ?? (current.geo ? [current.geo] : null);
    if (frames) {
      if (!this.options.resolvePanorama) throw new Error("Server Street View metadata key required.");
      const resolved = await Promise.all(frames.map(async (frame) => ({ ...frame, ...await this.options.resolvePanorama!(frame) })));
      run.privateFrames = resolved;
      if (current.geo) Object.assign(current.geo, { lat: resolved[0]!.lat, lng: resolved[0]!.lng });
    }
    run.questionAt = this.clock();
  }

  private moveOn(run: Run): void {
    run.questionId = run.nextQuestionId;
    run.nextQuestionId = id();
  }

  /** The one challenge after the current one. Nothing further ahead ever leaves the server. */
  private upNext(run: Run): Challenge | undefined {
    return run.finishedAt === null && QUICK_FIRE.has(run.mode) ? run.queue[run.index + 1] : undefined;
  }

  private ask(run: Run, current: Challenge, questionId: string): RankedQuestion {
    let question: RankedQuestion;
    const asset = `/api/ranked/${run.id}/asset/${questionId}`;
    const country = current.country;
    const common = { id: questionId, text: "Name this country." };
    if (current.location) question = { ...common, kind: "pin", text: `Pin ${current.location.name}.`, mapTap: { id: questionId, name: current.location.name, category: current.location.category, difficulty: current.location.difficulty } };
    else if (current.geo || current.street) question = { ...common, kind: current.geo ? "pin" : "street", text: current.geo ? "Look around the street, then pin the starting location." : "Name this country.", frames: (run.privateFrames ?? []).map((_, index) => ({ asset: `${asset}?frame=${index}` })) };
    else if (current.split) question = { ...common, kind: "split", text: current.split.prompt };
    else if (current.mystery) question = { ...common, kind: "mystery", text: "Find the mystery country.", mystery: { guessesAllowed: MYSTERY_MAX_GUESSES } };
    else if (current.route) {
      const name = (code: string) => INDEX.byCode.get(code)?.name ?? code;
      question = { ...common, kind: "route", text: `Link ${name(current.route.start)} and ${name(current.route.end)} by land.`, route: current.route };
    }
    else if (current.mode === "name-all") question = { ...common, kind: "name-all", text: "Name every country." };
    else if (current.mode === "click-country") question = { ...common, kind: "click", text: `Click ${country!.name}.` };
    else if (current.mode === "spot-country") question = { ...common, kind: "spot", paths: current.mapCountry!.polygons.flatMap((p) => p) };
    else if (current.mode === "puzzle") {
      const c = current.mapCountry!;
      question = { ...common, kind: "puzzle", text: `Place ${country!.name}.`, paths: c.polygons.flatMap((p) => p.map((r) => r.map(([x, y]) => [x - c.centre[0], y - c.centre[1]] as const))) };
    } else {
      const prompt = getCategory(current.mode)!.prompt(country!);
      question = prompt.kind === "text" ? { ...common, kind: "text", text: prompt.value } : { ...common, kind: current.mode === "flag-colors" ? "flag-colors" : "image", asset: `${asset}?v=${run.revision}`, ...(prompt.presentation === "shape" ? { presentation: "shape" as const } : {}) };
    }
    return question;
  }

  private view(run: Run): RankedState {
    const current = run.queue[run.index];
    const upNext = this.upNext(run);
    let question: RankedQuestion | null = null;
    if (run.finishedAt === null) {
      if (run.flight) question = run.flight.target ? { id: run.questionId, kind: "flight", text: run.flight.target.name } : null;
      else if (current) question = this.ask(run, current, run.questionId);
      if (run.mode !== "daily" && question) {
        if (current?.country && (getCategory(current.mode) || current.mode === "spot-country")) question = { ...question, answerToken: rankedAnswerToken(run.questionId, current.country.code) };
        else if (current?.street) question = { ...question, answerToken: rankedAnswerToken(run.questionId, current.street.countryCode) };
      }
    }
    return { runId: run.id, mode: run.mode, variant: run.variant, status: run.finishedAt === null ? "playing" : "complete", startedAt: run.startedAt, serverNow: this.clock(), endsAt: run.flight?.endsAt ?? null,
      index: run.index, total: run.flight ? this.map.filter((c) => c.targetable).length : run.queue.length, score: run.score,
      timeMs: run.finishedAt === null ? null : this.elapsed(run), ...(run.penaltyMs ? { penaltyMs: run.penaltyMs } : {}), question,
      ...(upNext ? { next: this.ask(run, upNext, run.nextQuestionId) } : {}),
      ...(run.flight ? { plane: run.flight.plane, reaches: run.flight.reaches } : {}), found: [...(run.flight?.visited ?? run.found)], hints: run.hints, wrongAnswers: run.wrongTotal, ...(run.result ? { result: run.result } : {}), ...(run.feedback ? { feedback: run.feedback } : {}) };
  }

  consume(userId: string, runId: unknown, mode: string, variant: string, claimed: unknown): VerifiedResult | null {
    const run = this.find(userId, runId);
    if (!run || run.finishedAt === null || run.mode !== mode || run.variant !== variant) return null;
    const value = leaderboardConfig(mode)?.metric === "time" ? this.elapsed(run) : run.score;
    if (claimed !== value) return null;
    return { mode, variant, value };
  }

  consumeDaily(userId: string, runId: unknown): DailyChallengeResult | null {
    const run = this.find(userId, runId);
    if (!run || run.mode !== "daily" || run.finishedAt === null) return null;
    const timeMs = this.elapsed(run);
    return { date: run.variant, seed: `verified-daily:${run.variant}`, completedAt: run.finishedAt, score: run.score, timeMs, hintsUsed: 0, marks: run.marks, rounds: run.rounds, challengeVersion: 2, shareText: createDailyShareText(run.variant, run.score, timeMs, run.marks) };
  }

  completedRecord(userId: string, runId: unknown): GameResult | null {
    const run = this.find(userId, runId);
    if (!run || run.finishedAt === null || run.mode === "daily") return null;
    const mapMode = ["name-all", "click-country", "spot-country", "puzzle"].includes(run.mode);
    // Overland and Mystery country count the rounds won; the other modes the countries found.
    const correctAnswers = run.flight?.score ?? (run.mode === "overland" || run.mode === "mystery" ? run.marks.filter((mark) => mark === "correct").length : run.found.size);
    return { mode: mapMode ? "world-map" : "solo", categoryIds: [run.mode], score: run.score, correctAnswers, wrongAnswers: run.wrongTotal, bestStreak: 0,
      ...(mapMode ? { durationMs: this.elapsed(run), completed: true, countriesFound: run.found.size, countriesTotal: run.queue.length, playMode: run.mode } : {}) };
  }

  async asset(userId: string, runId: string, questionId: string, url: URL): Promise<Response> {
    const run = this.find(userId, runId);
    if (!run || run.finishedAt !== null) return new Response("Not found", { status: 404 });
    const isNext = questionId === run.nextQuestionId;
    const current = isNext ? this.upNext(run) : questionId === run.questionId ? run.queue[run.index] : undefined;
    if (!current) return new Response("Not found", { status: 404 });
    if (run.privateFrames) {
      const index = Number(url.searchParams.get("frame") ?? 0);
      if (!Number.isInteger(index) || !run.privateFrames[index]) return new Response("Not found", { status: 404 });
      return streetImage(run.privateFrames[index]!, url);
    }
    if (!current.country) return new Response("Not found", { status: 404 });
    // One question's picture never changes under its address, so a clue fetched early is still there when it is asked.
    const headers = { "cache-control": "private, max-age=600", "x-content-type-options": "nosniff" };
    const reveal = isNext && current.mode === "flag-colors" ? new FlagReveal(current.country.flagSrc) : run.reveal;
    if (reveal) return new Response(reveal.png(), { headers: { ...headers, "content-type": "image/png" } });
    const prompt = getCategory(current.mode)?.prompt(current.country);
    if (prompt?.kind !== "image") return new Response("Not found", { status: 404 });
    return new Response(gameArtwork(prompt.value), { headers: { ...headers, "content-type": "image/png" } });
  }

  private find(userId: string, runId: unknown): Run | null {
    const run = typeof runId === "string" ? this.runs.get(runId) : null;
    const now = this.clock();
    if (!run || run.userId !== userId || now - run.createdAt > LIFETIME_MS || (run.finishedAt !== null && now - run.finishedAt > RECEIPT_LIFETIME_MS)) return null;
    return run;
  }
  private sweep(): void {
    const now = this.clock();
    for (const [key, run] of this.runs) if (now - run.createdAt > LIFETIME_MS || (run.finishedAt !== null && now - run.finishedAt > RECEIPT_LIFETIME_MS)) this.runs.delete(key);
    for (const [userId, times] of this.rates) if (times.at(-1)! < now - 1000) this.rates.delete(userId);
  }
  private elapsed(run: Run): number { return Math.max(1, Math.round((run.finishedAt ?? this.clock()) - (run.startedAt ?? run.finishedAt ?? this.clock()) + run.penaltyMs)); }
}
