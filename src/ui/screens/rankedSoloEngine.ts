import type { Country, CountryIndex } from "../../core/countries";
import type { GameCommand, GameEngine, GameEvent, GameState } from "../../core/game";
import { getCategory, type PromptContent } from "../../core/categories";
import type { RankedQuestion } from "../../core/ranked";
import { rankedGuessCountry } from "../../core/rankedPresentation";
import type { RankedSession } from "./RankedSession";

/**
 * Local presentation uses practice matchers. The server alone validates and posts the run.
 *
 * A run never waits for the server between clues: an answer or a pass shows the next clue at once,
 * and the move is checked behind it. The new clue can be answered once that check is back. Whatever
 * the player does before then is kept and played at that moment, so nothing they type is lost.
 */
export function createRankedSoloEngine(index: CountryIndex, session: RankedSession) {
  const byId = [...index.byId];
  const countryIndex: CountryIndex = { ...index, byId };
  const placeholderId = byId.length;
  const pool = index.countries.filter((c) => getCategory(session.mode)?.eligible(c) ?? true);
  let streak = 0, bestStreak = 0, displayScore = 0, correct = 0, skipped = new Set<number>();
  let result: GameState["lastResult"] = null;
  let listener: ((events: readonly GameEvent[], problem?: string) => void) | null = null;
  let starting = false, hinting = false, generation = 0;
  /** What the moves being checked have already changed on screen. */
  let pending: { found: number | null; revealed: boolean; wrong: number } = { found: null, revealed: false, wrong: 0 };
  /** The latest thing the player did on a clue the server hasn't moved on to yet. */
  let waiting: GameCommand | null = null;
  /** The clue on screen, which stays until there is another one to show. */
  let shown: RankedQuestion | null = null;
  const placeholder: Country = { ...pool[0]!, id: placeholderId, name: "Mystery country", code: "", aliases: [], acceptedAnswers: [], normalizedName: "", capital: "", capitalAliases: [], flagSrc: "" };
  byId[placeholderId] = placeholder;
  function onScreen(): RankedQuestion | null {
    if (!session.state.question) return null;
    return shown = session.asked ?? shown ?? session.state.question;
  }
  function currentId(): number | null {
    const question = onScreen();
    if (!question) return null;
    if (session.mode === "capital-recall") return pool.find((c) => c.name === question.text)?.id ?? placeholderId;
    return placeholderId;
  }
  function state(): GameState {
    const server = session.state;
    const found = new Set((server.found ?? []).map((code) => index.byCode.get(code)?.id).filter((id): id is number => id !== undefined));
    if (pending.found !== null) found.add(pending.found);
    const wrong = (server.wrongAnswers ?? 0) + pending.wrong;
    return { status: server.status === "complete" ? "complete" : "playing", categoryIds: [session.mode], seed: "server-owned", currentCountryId: currentId(), currentCategoryId: session.mode,
      roundNumber: server.index + 1 + (pending.found !== null || pending.revealed ? 1 : 0), guessedCountryIds: found, skippedCountryIds: skipped, attempts: correct + wrong, correctAnswers: correct, wrongAnswers: wrong,
      streak, bestStreak, score: displayScore, hintLevel: session.isLeaving ? 0 : server.hints ?? 0, startedAt: server.startedAt, endedAt: server.status === "complete" ? (server.startedAt ?? server.serverNow) + server.timeMs! : null,
      lastResult: result, queue: { remainingCountryIds: [] }, poolCountryIds: pool.map((c) => c.id) };
  }
  function award(countryId: number): GameEvent {
    const points = 100 + Math.min(streak, 10) * 10;
    displayScore += points; streak++; correct++; bestStreak = Math.max(streak, bestStreak);
    result = { type: "correct", countryId, message: "Correct." };
    return { type: "GUESS_CORRECT", countryId, nextCountryId: currentId(), points };
  }
  function miss(message = "Try again."): GameEvent {
    streak = 0; result = { type: "wrong", countryId: placeholderId, message };
    return { type: "GUESS_WRONG", countryId: placeholderId };
  }
  type Counters = { streak: number; bestStreak: number; displayScore: number; correct: number };
  async function send(command: GameCommand, prediction: Country | null, counters: Counters): Promise<void> {
    const version = generation;
    const before = session.state;
    const isGuess = command.type === "SUBMIT_GUESS";
    const isMiss = isGuess && !prediction;
    const isHint = command.type === "REQUEST_HINT";
    const isStale = (): boolean => version !== generation || session.signal.aborted;
    const settle = (): void => {
      if (isMiss) pending.wrong -= 1;
      else if (isHint) hinting = false;
      else pending = { ...pending, found: null, revealed: false };
    };
    const events: GameEvent[] = [];
    let problem: string | undefined;
    try {
      const next = await session.move(isGuess ? { type: "answer", answer: command.value, auto: command.auto === true }
        : { type: isHint ? "hint" : command.type === "REVEAL_ANSWER" ? "reveal" : "skip" });
      if (isStale()) return;
      const detail = next.result;
      if (!detail || detail.questionId !== before.question?.id) throw new Error("Could not verify that move. Please try again.");
      if (prediction && !(detail.kind === "correct" && next.index > before.index)) throw new Error("That answer could not be verified. Please enter it again.");
      settle();
      const countryId = detail.countryCode ? index.byCode.get(detail.countryCode)?.id ?? placeholderId : placeholderId;
      if (detail.kind === "correct") {
        if (!prediction) events.push(award(countryId));
        else result = { type: "correct", countryId, message: next.feedback ?? "Correct." };
      } else if (isHint && detail.hint) {
        // An answer given while the hint was on its way makes it old news.
        if (!session.isLeaving) { result = { type: "hint", countryId, message: next.feedback! }; events.push({ type: "HINT_REVEALED", countryId, hint: detail.hint }); }
      } else if (command.type === "SKIP_ROUND" && detail.kind === "skipped") {
        skipped.add(countryId); result = { type: "skipped", countryId, message: next.feedback! }; events.push({ type: "ROUND_SKIPPED", previousCountryId: countryId, nextCountryId: currentId() });
      } else if (command.type === "REVEAL_ANSWER" && detail.kind === "revealed") {
        result = { type: "revealed", countryId, message: next.feedback! }; events.push({ type: "ANSWER_REVEALED", countryId, nextCountryId: currentId() });
      }
      if (next.status === "complete") events.push({ type: "GAME_COMPLETED" });
    } catch (error) {
      if (isStale()) return;
      // The move may have counted with only its reply lost, so ask before taking anything back.
      await session.catchUp();
      if (isStale()) return;
      settle();
      if (prediction && session.state.index > before.index) {
        if (session.state.status === "complete") events.push({ type: "GAME_COMPLETED" });
      } else {
        problem = (error as Error).message;
        if (!isMiss && !isHint) {
          session.returnToQuestion();
          waiting = null;
          ({ streak, bestStreak, displayScore, correct } = counters);
        }
        result = { type: "wrong", countryId: placeholderId, message: problem };
      }
    }
    listener?.(events, problem);
    if (waiting && !session.isLeaving) {
      const command = waiting;
      waiting = null;
      const more = engine.dispatch(command);
      if (more.length > 0) listener?.(more);
    }
  }
  const engine: GameEngine = { getState: state, dispatch(command) {
    if (command.type === "TICK" || command.type === "START_GAME") return [];
    if (command.type === "RESET_GAME") {
      generation++; starting = true; hinting = false; waiting = null; pending = { found: null, revealed: false, wrong: 0 };
      void session.start().then(() => {
        if (session.signal.aborted) return;
        streak = 0; bestStreak = 0; displayScore = 0; correct = 0; skipped = new Set(); result = null; shown = null; starting = false;
        listener?.([{ type: "GAME_RESET" }]);
      }).catch((error) => { starting = false; listener?.([], error.message); });
      return [];
    }
    if (starting || session.signal.aborted || state().status !== "playing") return [];
    if (command.type === "SUBMIT_GUESS" && !command.value.trim()) return [];
    if (session.isLeaving) { waiting = command; return []; }
    const counters = { streak, bestStreak, displayScore, correct };
    const events: GameEvent[] = [];
    let prediction: Country | null = null;
    if (command.type === "SUBMIT_GUESS") {
      prediction = rankedGuessCountry(index, session.state.question, session.mode, command.value, command.auto === true);
      if (command.auto && !prediction) return [];
      session.noteGuess();
      if (prediction) { pending.found = prediction.id; session.leaveQuestion(); events.push(award(prediction.id)); }
      else { pending.wrong += 1; events.push(miss()); }
    } else if (command.type === "REQUEST_HINT") {
      if (hinting) return [];
      hinting = true;
    } else {
      streak = 0; pending.revealed = command.type === "REVEAL_ANSWER"; session.leaveQuestion();
    }
    void send(command, prediction, counters);
    return events;
  } };
  const clue = (q: RankedQuestion): PromptContent => ({ kind: q.kind === "image" || q.kind === "flag-colors" ? "image" : "text", value: q.asset ?? q.text,
    ...(q.presentation === "shape" || session.mode === "shapes" ? { presentation: "shape" as const } : session.mode === "flag-colors" ? { presentation: "flag-colors" as const } : {}) });
  return { engine, countryIndex, subscribe(callback: (events: readonly GameEvent[], problem?: string) => void) { listener = callback; return () => { generation++; listener = null; }; },
    prompt(): PromptContent | null { const question = onScreen(); return question ? clue(question) : null; },
    /** The clue after this one, to load while this one is being answered. */
    upcoming(): readonly PromptContent[] { const { next } = session.state; return next ? [clue(next)] : []; } };
}
