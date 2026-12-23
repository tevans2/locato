import type { AuthUser } from "../../core/auth";
import { markShellScreen, type RunType, type ShellContext } from "../shell/types";
import { CONTINENTS, isInContinent, type Continent, type Country, type CountryId, type CountryIndex } from "../../core/countries";
import { getGameModeOption, type GameModeId, type WorldMapGameModeId } from "../../core/gameModes";
import { detectCountryGuess, submitCountryGuess, type WorldCountryFeature } from "../../core/map";
import { timerKeysForMode } from "../../core/timer/keys";
import { formatTimerCompletionSuffix, postTimedRun } from "../../core/timer/leaderboardSync";
import { finishAuditedRun, startAuditedRun } from "../../core/auth";
import { isAuditedMode, type RunOutcome } from "../../core/runAudit";
import { createRunRecorder, type RunRecorder } from "../../core/runAudit/recorder";
import { createPlayTimer, formatElapsedTime, formatStoredTime, type PlayTimer } from "../../core/timer/playTimer";
import { recordWorldAchievements, type Achievement } from "../../storage/achievements";
import type { Screen } from "../../app/router";
import type { AuthControls } from "../components/AuthPanel";
import { createGuessSubmit, createMapFold } from "../components/mapQuestion";
import { el } from "../dom/createElement";
import { nameInSentence } from "../components/roundAbout";
import { createAtlasView, setAtlasOpen, updateAtlasView } from "../dom/renderAtlas";
import { createFeedbackView, hideFeedback, showFeedback } from "../dom/renderFeedback";
import type { GlobeMapView } from "../dom/renderGlobeMap";
import { createNameAllMap } from "../dom/renderNameAllMap";
import { createPuzzleMapView, type PuzzleMapProgress } from "../dom/renderPuzzleMap";
import { createWorldMapView, setWorldMapMissingCountries, setWorldMapReviewCountries, setWorldMapTargetCountry, updateWorldMapView } from "../dom/renderWorldMap";
import { bindKeyboardAwareInput, dismissKeyboardIfTouchInput, shouldAutoFocusTextInput } from "../dom/mobileKeyboard";
import { createGameBar, type GameBarHandle } from "../shell/GameBar";
import { shellIcon } from "../shell/icons";
import { createRunResults, formatRunTime, formatTimeSpent, hideResultsIn, showResultsIn, type RunResultsHandle, type TimedPostOutcome } from "./gameResults";
import type { RankedSession } from "./RankedSession";
import type { RankedAction } from "../../core/ranked";
import { rankedGuessCountry } from "../../core/rankedPresentation";

export interface WorldMapRunResult {
  readonly playMode: WorldMapGameModeId;
  readonly timed: boolean;
  readonly completed: boolean;
  readonly durationMs: number;
  readonly countriesFound: number;
  readonly countriesTotal: number;
}

export interface CountryGuessingScreenOptions {
  readonly ranked?: RankedSession;
  /** Navigation shell (docs/navigation.md). */
  readonly shell?: ShellContext;
  readonly countryIndex: CountryIndex;
  readonly worldCountryFeatures: readonly WorldCountryFeature[];
  readonly storage: Storage;
  /** The mode is fixed for the screen's lifetime: switching goes through the GameBar picker (a new URL). */
  readonly initialMode: WorldMapGameModeId;
  /** From the route: "timed" shows the clock in the GameBar and posts to the leaderboard. */
  readonly run?: RunType;
  /** Puzzle continent (`&continent=` on timed puzzle links). A timed puzzle is locked to it. */
  readonly puzzleContinent?: string;
  /** Name all continent (`&continent=`): a timed run is locked to that continent's board; practice starts on it. */
  readonly nameAllContinent?: string;
  /** Legacy callbacks; the GameBar navigates through `shell` now. */
  readonly onGameModeChange?: (gameMode: GameModeId) => void;
  readonly onHome?: () => void;
  readonly onDailyChallenge?: () => void;
  // Called once per world-map run when it ends (completion, restart, mode change, or leaving).
  readonly onRecordGame?: (result: WorldMapRunResult) => void;
  readonly onLeaderboard?: () => void;
  readonly getAuthUser: () => AuthUser | null;
  readonly onViewStats?: () => void;
  readonly onViewFriends?: () => void;
  readonly authControls?: AuthControls;
}

type CountryGuessPlayMode = WorldMapGameModeId;
type MapSurface = "flat" | "globe";


export function createCountryGuessingScreen(options: CountryGuessingScreenOptions): Screen {
  const controller = new AbortController();
  const guessedCountryIds = new Set<CountryId>();
  const { countryIndex } = options;
  const playMode: CountryGuessPlayMode = options.initialMode;
  const shell = options.shell;
  const timed = options.run === "timed";
  const runType: RunType = timed ? "timed" : "practice";
  let showMissingCountries = false;
  let targetCountryId: CountryId | null = null;
  let lastFocusedSpotTargetId: CountryId | null = null;
  let puzzleContinent: Continent = CONTINENTS.find((continent) => continent.toLowerCase() === options.puzzleContinent?.trim().toLowerCase()) ?? "Africa";
  let puzzlePlacedCount = 0;
  let puzzleTotalCount = countryIndex.countries.filter((country) => country.continent === puzzleContinent).length;
  // Name all countries can be narrowed to one continent (null = the whole world). A timed run keeps the board it opened on.
  let nameAllContinent: Continent | null = playMode === "name-all" ? CONTINENTS.find((continent) => continent.toLowerCase() === options.nameAllContinent?.trim().toLowerCase()) ?? null : null;
  let reviewCountryIds: readonly CountryId[] = [];
  let activeReviewCountryId: CountryId | null = null;
  let reviewTitle = "Missed countries";
  let runGivenUp = false;
  let mapSurface: MapSurface = "flat";
  // A run = from a fresh start until it ends (completion, restart, mode/continent change, or leaving).
  // Recorded at most once; reset to false whenever a new run begins.
  let currentRunRecorded = false;
  let puzzleAccuracyPercent: number | null = null;
  let puzzleChecked = false;
  // Practice results: when the run started (first move) and how many wrong clicks / names it took.
  let runStartedAt: number | null = null;
  let runWrongGuesses = 0;
  let lastResults: RunResultsHandle | null = null;
  // Run audit (src/core/runAudit): when each country was found and how it was typed, plus the
  // server's ticket for the run, so a posted time can be checked. Name all countries only.
  const audited = !options.ranked && isAuditedMode(playMode);
  /** What the player did on a new target before the server had checked the last one. */
  let waitingMove: (() => void) | null = null;
  let recorder: RunRecorder | null = null;
  let auditTicket: Promise<string | null> | null = null;
  let auditEnded = false;
  /** The countries this run asks for: one continent in a narrowed Name all run, otherwise the world. */
  function runCountries(): readonly Country[] {
    return nameAllContinent ? countryIndex.countries.filter((country) => isInContinent(country, nameAllContinent!)) : countryIndex.countries;
  }

  /** The leaderboard this run belongs to. */
  function boardVariant(): string {
    return playMode === "puzzle" ? puzzleContinent : nameAllContinent ?? "";
  }

  function freshRunMessage(): string {
    return nameAllContinent ? `Fresh ${nameAllContinent} run ready.` : "Fresh world map ready.";
  }

  function complete(): boolean {
    if (playMode === "puzzle") return puzzleTotalCount > 0 && puzzlePlacedCount >= puzzleTotalCount;
    return guessedCountryIds.size >= runCountries().length;
  }

  function roundEnded(): boolean {
    return runGivenUp || complete();
  }
  function recordCurrentRun(completed: boolean): void {
    if (options.ranked) return;
    // A finished timed run sends its timeline with the leaderboard post instead.
    if (!(timed && completed)) endAuditedRun(completed ? "complete" : "abandoned");
    const countriesFound = playMode === "puzzle" ? puzzlePlacedCount : guessedCountryIds.size;
    if (countriesFound === 0 || currentRunRecorded) return;
    currentRunRecorded = true;
    const countriesTotal = playMode === "puzzle" ? puzzleTotalCount : runCountries().length;
    // A finished continent isn't a finished world, so it records as progress only.
    options.onRecordGame?.({ playMode, timed, completed: completed && nameAllContinent === null, durationMs: timed ? Math.round(playTimer.currentElapsedMs()) : 0, countriesFound, countriesTotal });
  }

  function missedCountryIdsForCurrentRun(): readonly CountryId[] {
    if (playMode === "puzzle") return [];
    return runCountries()
      .filter((country) => !guessedCountryIds.has(country.id))
      .sort((left, right) => left.continent.localeCompare(right.continent) || left.name.localeCompare(right.name))
      .map((country) => country.id);
  }

  function captureReviewForCurrentRun(label = "previous run", force = false): void {
    if (playMode === "puzzle" || complete()) return;
    if (!force && guessedCountryIds.size === 0) return;
    reviewCountryIds = missedCountryIdsForCurrentRun();
    activeReviewCountryId = reviewCountryIds[0] ?? null;
    reviewTitle = `${reviewCountryIds.length} missed in ${label}`;
  }

  function chooseNextTargetCountryId(): CountryId | null {
    if (options.ranked) {
      if (playMode !== "click-country") return null;
      const name = options.ranked.asked?.text.replace(/^Click /, "").replace(/\.$/, "");
      return countryIndex.countries.find((c) => c.name === name && !guessedCountryIds.has(c.id))?.id ?? null;
    }
    const remainingCountries = countryIndex.countries.filter((country) => !guessedCountryIds.has(country.id));
    if (remainingCountries.length === 0) return null;
    return remainingCountries[Math.floor(Math.random() * remainingCountries.length)]!.id;
  }

  /** Wrong picks stay coloured in until the next country is asked for. */
  function clearWrongPicks(): void {
    for (const path of map.pathByCountryId.values()) path.classList.remove("is-wrong");
  }

  function setNextTargetCountry(): void {
    clearWrongPicks();
    targetCountryId = chooseNextTargetCountryId();
  }

  function focusSpotTargetIfNeeded(force = false): void {
    if (playMode !== "spot-country" || roundEnded() || targetCountryId === null) return;
    if (!force && lastFocusedSpotTargetId === targetCountryId) return;

    lastFocusedSpotTargetId = targetCountryId;
    targetMap?.focusCountry(targetCountryId, { quick: true });
  }

  function getTargetCountry(): Country | null {
    return targetCountryId === null ? null : countryIndex.byId[targetCountryId] ?? null;
  }

  let playTimer: PlayTimer;

  const achievementPanel = el("section", { className: "achievement-panel", attrs: { hidden: "true" } });

  function showAchievements(unlocked: readonly Achievement[]): void {
    if (unlocked.length === 0) return;
    achievementPanel.hidden = false;
    achievementPanel.replaceChildren(
      el("div", { className: "achievement-panel-title", children: [el("strong", { text: `Unlocked: ${unlocked.length} achievement${unlocked.length === 1 ? "" : "s"}` })] }),
      el("div", {
        className: "achievement-list",
        children: unlocked.map((achievement) =>
          el("article", {
            className: "achievement-chip",
            children: [el("strong", { text: achievement.title }), el("span", { text: achievement.description })],
          }),
        ),
      }),
    );
  }

  function recordWorldProgress(completed: boolean): void {
    showAchievements(recordWorldAchievements(options.storage, {
      playMode,
      completed: completed && nameAllContinent === null,
      countryIndex,
      guessedCountryIds,
    }));
  }

  function renderMapReviewState(): void {
    const activeSet = new Set(reviewCountryIds);
    const visibleMissingCountryIds =
      showMissingCountries && playMode !== "puzzle" && !roundEnded()
        ? new Set(runCountries().filter((country) => !guessedCountryIds.has(country.id)).map((country) => country.id))
        : new Set<CountryId>();

    setWorldMapMissingCountries(map, visibleMissingCountryIds);
    setWorldMapReviewCountries(map, activeSet, activeReviewCountryId);
    globe.update({
      guessedCountryIds,
      missedCountryIds: activeSet,
      targetCountryId: playMode === "spot-country" && !roundEnded() ? targetCountryId : null,
      clickableCountryIds: runGivenUp ? activeSet : playMode === "click-country" ? null : new Set<CountryId>(),
      showMissingCountryIds: visibleMissingCountryIds,
      ...(options.ranked && playMode === "spot-country" && !roundEnded() ? { targetPaths: options.ranked.asked?.paths ?? [] } : {}),
    });
  }

  function renderTimer(): void {
    if (!timed) return;
    clockValue.textContent = formatElapsedTime(options.ranked?.elapsedMs() ?? playTimer.currentElapsedMs());
    const best = playTimer.readBest();
    bestStat.hidden = best === null;
    bestTime.textContent = formatStoredTime(best);
  }

  async function finishTimerRun(finalTimeMs: number): Promise<TimedPostOutcome> {
    const isNewLocalBest = playTimer.writeCompletion(finalTimeMs);
    if (options.ranked) return { isNewLocalBest, ...await options.ranked.post() };
    let run: { readonly runId: string | null; readonly timeline: ReturnType<RunRecorder["timeline"]> } | undefined;
    if (audited && recorder && !auditEnded) {
      auditEnded = true;
      const timeline = recorder.timeline();
      run = { runId: auditTicket ? await auditTicket : null, timeline };
    }
    const posting = await postTimedRun({
      gameMode: playMode,
      variant: boardVariant(),
      timeMs: finalTimeMs,
      isLoggedIn: options.getAuthUser() !== null,
      ...(run ? { run } : {}),
    });
    return { isNewLocalBest, ...posting };
  }

  /** The question. The continent is beside it when it can be changed, so there it is only spoken. */
  function renderQuestion(): void {
    const target = getTargetCountry();
    if (playMode === "puzzle") panelHeading.textContent = timed ? `Put ${puzzleContinent} back together` : "Put it back together";
    else if (runGivenUp) panelHeading.textContent = "Round over";
    else if (complete()) panelHeading.textContent = "Every country found";
    else if (playMode === "name-all") panelHeading.replaceChildren(document.createTextNode("Name every country"), ...(nameAllContinent ? [el("span", { ...(timed ? {} : { className: "sr-only" }), text: ` in ${nameAllContinent}` })] : []));
    else panelHeading.textContent = playMode === "spot-country" ? "Which country is in yellow?" : `Find ${target ? nameInSentence(target) : "the country"}`;
  }

  /** The line under the question until there is a guess to talk about. */
  function noteText(): string {
    if (playMode === "puzzle") return "Drag each piece to its place.";
    if (roundEnded()) return "";
    if (timed && progressOfRun() === 0) return "The clock starts on your first guess.";
    if (playMode === "click-country") return "Click it on the map.";
    return "";
  }

  function render(): void {
    if (options.ranked && playMode === "click-country") targetCountryId = chooseNextTargetCountryId();
    updateWorldMapView(map, guessedCountryIds);
    const finished = roundEnded();
    const targetActive = (playMode === "click-country" || playMode === "spot-country") && !finished;
    setWorldMapTargetCountry(map, playMode === "spot-country" && targetCountryId !== null && targetActive ? targetCountryId : null);
    if (options.ranked && playMode === "spot-country") {
      const question = options.ranked.asked;
      targetMap?.showAnonymousTarget(question?.id ?? null, question?.paths ?? []);
    }
    updateAtlasView(atlas, countryIndex.countries, guessedCountryIds);
    const namingModeActive = playMode === "name-all";
    const spotCountryModeActive = playMode === "spot-country";
    const puzzleModeActive = playMode === "puzzle";
    const globeActive = !puzzleModeActive && mapSurface === "globe";
    map.element.hidden = puzzleModeActive || globeActive;
    globe.element.hidden = puzzleModeActive || !globeActive;
    puzzle.element.hidden = !puzzleModeActive;
    if (finished) fold.expand();
    renderQuestion();
    note.textContent = noteText();
    const typing = (namingModeActive || spotCountryModeActive) && !finished;
    form.hidden = !typing;
    input.disabled = !typing;
    submitButton.disabled = !typing;
    foundLabel.textContent = puzzleModeActive ? "Placed" : "Found";
    foundCount.textContent = String(puzzleModeActive ? puzzlePlacedCount : guessedCountryIds.size);
    remainingCount.textContent = String(puzzleModeActive ? Math.max(0, puzzleTotalCount - puzzlePlacedCount) : Math.max(0, runCountries().length - guessedCountryIds.size));
    if (scopeSelect) scopeSelect.hidden = namingModeActive && finished;
    if (missingButton) {
      missingButton.hidden = finished;
      missingButton.setAttribute("aria-pressed", String(showMissingCountries));
      missingLabel.textContent = missingAction();
    }
    // Nothing to give up on until something is found.
    giveUpButton.hidden = !namingModeActive || finished || guessedCountryIds.size === 0;
    checkPuzzleButton.hidden = !puzzleModeActive || !finished;
    checkPuzzleButton.textContent = puzzleAccuracyPercent === null ? "Check accuracy" : `Accuracy ${puzzleAccuracyPercent}%`;
    map.element.classList.toggle("is-click-country-mode", (playMode === "click-country" && !finished) || runGivenUp);
    globe.element.classList.toggle("is-click-country-mode", (playMode === "click-country" && !finished) || runGivenUp);
    showResultsButton.hidden = lastResults === null || element.dataset.phase === "results";
    renderTimer();
    renderMapReviewState();
    focusSpotTargetIfNeeded();
  }

  function resetGame(feedbackMessage: string, captureReview = true, serverReady = false): void {
    if (options.ranked && !serverReady) {
      void options.ranked.start().then(() => { if (!controller.signal.aborted) resetGame(feedbackMessage, captureReview, true); }).catch((error) => showFeedback(feedback, error.message, "bad"));
      return;
    }
    if (captureReview && !runGivenUp) captureReviewForCurrentRun();
    recordCurrentRun(false); // record the run being abandoned before clearing it
    resetAuditedRun();
    lastFocusedSpotTargetId = null;
    waitingMove = null;
    setAtlasOpen(atlas, false);
    guessedCountryIds.clear();
    runGivenUp = false;
    showMissingCountries = false;
    reviewCountryIds = [];
    activeReviewCountryId = null;
    map.showCountryLabel(null);
    globe.showCountryLabel(null);
    currentRunRecorded = false; // a fresh run starts
    input.value = "";
    clearWrongPicks();
    puzzleAccuracyPercent = null;
    puzzleChecked = false;
    runStartedAt = null;
    runWrongGuesses = 0;
    lastResults = null;
    hideResultsIn(element, resultsHost);
    targetCountryId = playMode === "click-country" || playMode === "spot-country" ? chooseNextTargetCountryId() : null;
    if (playMode === "puzzle") {
      puzzle.reset();
      const initialPuzzleState = puzzle.getState();
      puzzlePlacedCount = initialPuzzleState.placedCount;
      puzzleTotalCount = initialPuzzleState.totalCount;
    }
    playTimer.reset();
    render();
    if (feedbackMessage) showFeedback(feedback, feedbackMessage, "neutral");
    if ((playMode === "name-all" || playMode === "spot-country") && shouldAutoFocusTextInput()) input.focus();
  }

  /** Every country found: record it, post a timed run, and show the results card. */
  function finishWorldRun(): void {
    const localTimeMs = timed ? playTimer.stop() : 0;
    const finalTimeMs = timed ? options.ranked?.state.timeMs ?? localTimeMs : 0;
    recordCurrentRun(true);
    recordWorldProgress(true);
    if (timed) {
      const posting = finishTimerRun(finalTimeMs);
      void posting.then((result) => {
        showFeedback(feedback, `${nameAllContinent ?? "World"} complete. All ${runCountries().length} countries found in ${formatTimerCompletionSuffix(finalTimeMs, result, options.getAuthUser() !== null)}`, "good");
      });
      presentResults({ outcome: "complete", finalTimeMs, posting });
      return;
    }
    showFeedback(feedback, `${nameAllContinent ?? "World"} complete. All ${runCountries().length} countries found.`, "good");
    presentResults({ outcome: "complete" });
  }

  function noteRunStarted(): void {
    runStartedAt ??= Date.now();
  }

  /** A country found in an audited run: ask for the run's ticket on the first, then note it. */
  function noteAuditedFind(country: Country): void {
    if (!audited || !recorder || auditEnded || nameAllContinent) return;
    if (auditTicket === null && options.getAuthUser() !== null) auditTicket = startAuditedRun({ gameMode: playMode, timed });
    recorder.mark(country.code, timed ? playTimer.currentElapsedMs() : Date.now() - (runStartedAt ?? Date.now()));
  }

  /** The run ended without a leaderboard post: send its timeline for the audit trail. */
  function endAuditedRun(outcome: RunOutcome): void {
    if (!audited || !recorder || auditEnded) return;
    auditEnded = true;
    const ticket = auditTicket;
    const timeline = recorder.timeline();
    if (!ticket || timeline.entries.length === 0) return;
    void ticket.then((runId) => {
      if (runId) finishAuditedRun({ runId, outcome, timeline });
    });
  }

  function resetAuditedRun(): void {
    recorder?.reset();
    auditTicket = null;
    auditEnded = false;
  }

  function recordGuess(country: Country): void {
    playTimer.startIfNeeded();
    noteRunStarted();
    noteAuditedFind(country);
    guessedCountryIds.add(country.id);
    clearWrongPicks();
    recordWorldProgress(false);

    // The next one is asked straight away: the map is already turning green behind it.
    if (playMode === "spot-country") targetCountryId = null;
    if ((playMode === "click-country" || playMode === "spot-country") && !complete()) setNextTargetCountry();
    render();
    input.value = "";

    if (complete()) {
      if (options.ranked && options.ranked.state.status !== "complete") showFeedback(feedback, `${country.name} found.`, "good");
      if (!options.ranked || options.ranked.state.status === "complete") finishWorldRun();
      return;
    }

    showFeedback(feedback, `${country.name} found.`, "good");
  }

  function checkSpotCountryInput(showMiss = false): void {
    if (playMode !== "spot-country" || roundEnded()) return;
    if (options.ranked) { requestRankedAnswer(showMiss); return; }

    const targetCountry = getTargetCountry();
    if (!targetCountry) return;

    const country = guessedCountry(showMiss);
    if (country?.id === targetCountry.id) recordGuess(country);
    else showSpotMiss(country, showMiss);
  }

  function guessedCountry(manual: boolean): Country | null {
    return (manual ? submitCountryGuess : detectCountryGuess)(countryIndex, input.value, guessedCountryIds);
  }

  function showSpotMiss(country: Country | null, manual: boolean): void {
    if (country) showFeedback(feedback, `That's ${country.name}, not the highlighted country.`, "bad");
    else if (manual && input.value.trim()) showFeedback(feedback, "Not quite. Name the highlighted country.", "neutral");
    else return;
    runWrongGuesses += 1;
    if (manual && shouldAutoFocusTextInput()) input.select();
  }

  function requestRankedAnswer(manual: boolean): void {
    const ranked = options.ranked!;
    const value = input.value.trim();
    if (!value) return;
    const isSpot = playMode === "spot-country";
    if (isSpot && ranked.isLeaving) { waitingMove = () => requestRankedAnswer(manual); return; }
    const prediction = rankedGuessCountry(countryIndex, ranked.state.question, playMode, value, !manual, guessedCountryIds);
    if (!manual && !prediction) return;
    ranked.noteGuess(); playTimer.startIfNeeded();
    if (isSpot && !prediction) showSpotMiss(guessedCountry(true), true);
    void rankedMove({ type: "answer", answer: value, auto: !manual }, prediction);
  }

  /** Shows what a move did at once, then has the server check it. */
  async function rankedMove(action: Omit<RankedAction, "runId" | "questionId">, prediction: Country | null = null): Promise<void> {
    const ranked = options.ranked;
    if (!ranked || roundEnded()) return;
    const asksOneByOne = playMode !== "name-all";
    const { question, index: before } = ranked.state;
    if (prediction) {
      if (asksOneByOne) ranked.leaveQuestion();
      recordGuess(prediction);
    }
    const takeBack = (message: string): void => {
      if (prediction) {
        if (asksOneByOne) ranked.returnToQuestion();
        guessedCountryIds.delete(prediction.id);
        waitingMove = null;
      }
      render();
      showFeedback(feedback, message, "bad");
    };
    const confirm = (country: Country | null): void => {
      if (country && !guessedCountryIds.has(country.id)) recordGuess(country);
      else render();
      if (complete() && ranked.state.status === "complete" && lastResults === null) finishWorldRun();
    };
    try {
      const state = await ranked.move(action);
      if (controller.signal.aborted) return;
      const detail = state.result;
      if (detail && (!asksOneByOne || detail.questionId === question?.id) && detail.kind === "correct" && detail.countryCode) confirm(countryIndex.byCode.get(detail.countryCode) ?? null);
      else if (prediction) takeBack("Could not verify that country. Please enter it again.");
      // The other modes have already said what was wrong.
      else if (!asksOneByOne && !action.auto) { runWrongGuesses++; showFeedback(feedback, state.feedback ?? "Try again.", "bad"); if (shouldAutoFocusTextInput()) input.select(); }
    } catch (error) {
      if (controller.signal.aborted) return;
      // The move may have counted with only its reply lost, so ask before taking anything back.
      await ranked.catchUp();
      if (controller.signal.aborted) return;
      const counted = prediction && (asksOneByOne ? ranked.state.index > before : ranked.state.found?.includes(prediction.code));
      if (counted) confirm(prediction);
      else takeBack((error as Error).message);
    }
    if (waitingMove && !ranked.isLeaving) {
      const move = waitingMove;
      waitingMove = null;
      move();
    }
  }

  function checkInput(showMiss = false): void {
    if (playMode !== "name-all" || roundEnded()) return;

    const country = showMiss
      ? submitCountryGuess(countryIndex, input.value, guessedCountryIds)
      : detectCountryGuess(countryIndex, input.value, guessedCountryIds);
    if (country && nameAllContinent && !isInContinent(country, nameAllContinent)) {
      showFeedback(feedback, `${country.name} isn't in ${nameAllContinent}.`, showMiss ? "bad" : "neutral");
      if (showMiss && shouldAutoFocusTextInput()) input.select();
      return;
    }
    if (options.ranked) { requestRankedAnswer(showMiss); return; }
    if (country) {
      recordGuess(country);
      return;
    }

    if (showMiss && input.value.trim()) {
      showFeedback(feedback, "No new country detected yet.", "neutral");
      if (shouldAutoFocusTextInput()) input.select();
    }
  }

  function handleCountryClick(countryId: CountryId): void {
    if (runGivenUp) {
      const clickedCountry = countryIndex.byId[countryId];
      if (!clickedCountry || guessedCountryIds.has(countryId)) return;
      activeReviewCountryId = countryId;
      map.showCountryLabel(countryId);
      globe.showCountryLabel(countryId);
      render();
      return;
    }

    if (playMode !== "click-country" || roundEnded()) return;
    if (options.ranked?.isLeaving) { waitingMove = () => handleCountryClick(countryId); return; }

    const clickedCountry = countryIndex.byId[countryId];
    const targetCountry = getTargetCountry();
    if (!clickedCountry || !targetCountry) return;

    if (guessedCountryIds.has(countryId)) {
      showFeedback(feedback, `You’ve already found ${nameInSentence(clickedCountry)}.`, "neutral");
      return;
    }

    const isRight = countryId === targetCountry.id;
    if (options.ranked) { options.ranked.noteGuess(); playTimer.startIfNeeded(); }
    if (!isRight) {
      runWrongGuesses += 1;
      map.pathByCountryId.get(countryId)?.classList.add("is-wrong");
      showFeedback(feedback, `That’s ${nameInSentence(clickedCountry)}.`, "bad");
    }
    if (options.ranked) void rankedMove({ type: "place", countryCode: clickedCountry.code }, isRight ? clickedCountry : null);
    else if (isRight) recordGuess(clickedCountry);
  }

  /** Ending or wiping a run with countries already found asks first (docs/navigation.md: never lose progress silently). */
  async function confirmLosingProgress(title: string, message: string, confirmLabel: string): Promise<boolean> {
    if (!shell || roundEnded() || progressOfRun() === 0) return true;
    return shell.confirmLeave(message, { title, confirmLabel, cancelLabel: "Keep playing", tone: "danger" });
  }

  async function giveUpNameAllRun(): Promise<void> {
    if (playMode !== "name-all" || roundEnded()) return;
    if (!(await confirmLosingProgress("Give up this run?", "The round ends here and the countries you missed are shown on the map.", "Give up"))) return;
    if (roundEnded()) return;

    captureReviewForCurrentRun("the given-up run", true);
    endAuditedRun("given-up");
    recordCurrentRun(false);
    const finalTimeMs = timed ? playTimer.stop() : 0;
    runGivenUp = true;
    showMissingCountries = true;
    dismissKeyboardIfTouchInput(input);
    input.value = "";
    activeReviewCountryId = null;
    render();
    showFeedback(feedback, `Click any red country to see its name.`, "neutral");
    presentResults({ outcome: "given-up", finalTimeMs });
  }


  function handlePuzzleProgress(progress: PuzzleMapProgress): void {
    puzzlePlacedCount = progress.placedCount;
    puzzleTotalCount = progress.totalCount;
    puzzleAccuracyPercent = null;
    render();
  }

  async function handlePuzzleCheck(): Promise<void> {
    if (playMode !== "puzzle") return;

    const accuracy = puzzle.checkAccuracy();
    puzzlePlacedCount = accuracy.placedCount;
    puzzleTotalCount = accuracy.totalCount;

    if (!accuracy.complete) {
      render();
      showFeedback(feedback, `Place all ${accuracy.totalCount} countries before checking accuracy.`, "neutral");
      return;
    }

    if (options.ranked && !puzzleChecked) {
      checkPuzzleButton.disabled = true;
      try { await options.ranked.move({ type: "puzzle-check" }); }
      catch (error) { if (!controller.signal.aborted) showFeedback(feedback, (error as Error).message, "bad"); return; }
      finally { checkPuzzleButton.disabled = false; }
      if (controller.signal.aborted) return;
    }
    const alreadyChecked = puzzleChecked;
    puzzleChecked = true;
    puzzleAccuracyPercent = accuracy.accuracyPercent;
    if (!alreadyChecked) recordCurrentRun(true);
    if (!alreadyChecked) showAchievements(recordWorldAchievements(options.storage, { playMode, completed: true, puzzleContinent, puzzleAccuracyPercent: accuracy.accuracyPercent }));
    const baseMessage = `${puzzleContinent} accuracy: ${accuracy.accuracyPercent}%. ${accuracy.closeCount}/${accuracy.totalCount} countries are very close to the correct spot.`;

    const puzzleStats = { accuracyPercent: accuracy.accuracyPercent, closeCount: accuracy.closeCount, totalCount: accuracy.totalCount };
    if (timed && !alreadyChecked) {
      const localTimeMs = playTimer.stop();
      const finalTimeMs = options.ranked?.state.timeMs ?? localTimeMs;
      const posting = finishTimerRun(finalTimeMs);
      void posting.then((result) => {
        render();
        showFeedback(
          feedback,
          `${baseMessage} Time: ${formatTimerCompletionSuffix(finalTimeMs, result, options.getAuthUser() !== null)}`,
          accuracy.accuracyPercent >= 75 ? "good" : "neutral",
        );
      });
      presentResults({ outcome: "complete", finalTimeMs, posting, puzzle: puzzleStats });
      return;
    }

    render();
    showFeedback(feedback, baseMessage, accuracy.accuracyPercent >= 75 ? "good" : "neutral");
    if (!alreadyChecked) presentResults({ outcome: "complete", puzzle: puzzleStats });
    else if (lastResults) reopenResults();
  }

  interface PresentResultsInput {
    readonly outcome: "complete" | "given-up";
    readonly finalTimeMs?: number;
    readonly posting?: Promise<TimedPostOutcome>;
    readonly puzzle?: { readonly accuracyPercent: number; readonly closeCount: number; readonly totalCount: number };
  }

  /** The end-of-run card: completion, a checked puzzle, or a given-up name-all run. */
  function presentResults(input: PresentResultsInput): void {
    if (!shell) return;
    const givenUp = input.outcome === "given-up";
    const label = getGameModeOption(playMode).label;
    const found = playMode === "puzzle" ? puzzlePlacedCount : guessedCountryIds.size;
    const total = playMode === "puzzle" ? puzzleTotalCount : runCountries().length;
    const spentMs = runStartedAt === null ? 0 : Date.now() - runStartedAt;
    const attempts = found + runWrongGuesses;
    const accuracy = attempts > 0 ? `${Math.round((found / attempts) * 100)}%` : "—";
    const missed = givenUp ? reviewCountryIds.map((id) => countryIndex.byId[id]).filter((country): country is Country => Boolean(country)) : [];
    const time = formatRunTime(input.finalTimeMs ?? 0);
    const variant = boardVariant();
    const kind = playMode === "puzzle" ? `the ${puzzleContinent} puzzle` : nameAllContinent ? `${label} (${nameAllContinent})` : label;

    const stats = input.puzzle
      ? [
          { label: "Accuracy", value: `${input.puzzle.accuracyPercent}%` },
          { label: "Very close", value: `${input.puzzle.closeCount}/${input.puzzle.totalCount}` },
          ...(timed ? [{ label: "Your best", value: formatStoredTime(playTimer.readBest()) }] : [{ label: "Time spent", value: formatTimeSpent(spentMs) }]),
        ]
      : [
          { label: "Found", value: `${found}/${total}` },
          ...(playMode === "name-all" ? [] : [{ label: "Accuracy", value: accuracy }]),
          ...(timed && !givenUp ? [{ label: "Your best", value: formatStoredTime(playTimer.readBest()) }] : [{ label: timed ? "Time" : "Time spent", value: timed ? time : formatTimeSpent(spentMs) }]),
        ];

    lastResults = createRunResults(shell, {
      mode: playMode,
      run: runType,
      variant,
      title: givenUp ? (timed ? "Run ended" : "Round over") : timed ? time : input.puzzle ? `${input.puzzle.accuracyPercent}% accurate` : `${nameAllContinent ?? "World"} complete`,
      ...(givenUp
        ? { subtitle: `You named ${found} of ${total} countries.${timed ? " Given-up runs aren't posted." : ""}` }
        : !timed
          ? { subtitle: input.puzzle ? `Every ${puzzleContinent} country is on the board.` : `All ${total} countries${nameAllContinent ? ` in ${nameAllContinent}` : ""} found.` }
          : {}),
      stats,
      missed,
      ...(givenUp ? { missedTitle: `${missed.length} missed` } : {}),
      onPlayAgain: () => {
        hideResults();
        resetGame(timed ? `New timed run. The clock starts on your first ${options.ranked ? "guess" : "correct move"}.` : playMode === "puzzle" ? `Fresh ${puzzleContinent} puzzle ready.` : freshRunMessage(), false);
      },
      extraActions: givenUp ? [{ label: "Review on the map", icon: "globe", onClick: () => hideResults() }] : [],
      shareText: givenUp
        ? `I named ${found} of ${total} countries on Locato.`
        : timed
          ? `I finished ${kind} on Locato in ${time} (timed run).`
          : input.puzzle
            ? `I rebuilt ${kind} on Locato — ${input.puzzle.accuracyPercent}% accurate.`
            : `I found all ${total} countries${nameAllContinent ? ` in ${nameAllContinent}` : ""} in ${label} on Locato.`,
      tone: givenUp ? "neutral" : "celebrate",
      ...(input.posting && !givenUp ? { posting: input.posting } : {}),
    });
    showResultsIn(element, resultsHost, lastResults);
    if (!achievementPanel.hidden) resultsHost.append(achievementPanel);
    render();
  }

  function hideResults(): void {
    hideResultsIn(element, resultsHost);
    render();
  }

  function reopenResults(): void {
    if (lastResults) showResultsIn(element, resultsHost, lastResults);
    render();
  }

  const targetMap = playMode === "name-all" ? null : createWorldMapView(options.worldCountryFeatures, countryIndex, { onCountryClick: handleCountryClick });
  const map = targetMap ?? createNameAllMap(options.worldCountryFeatures, countryIndex, handleCountryClick);
  let globeView: GlobeMapView | null = null;
  const globeHost = el("div", { className: "world-globe-panel globe-host" });
  const globe: GlobeMapView = {
    element: globeHost,
    update: (state) => globeView?.update(state),
    showCountryLabel: (id) => globeView?.showCountryLabel(id),
    resetView: () => globeView?.resetView(),
    destroy: () => globeView?.destroy(),
  };
  const atlas = createAtlasView(countryIndex.countries);
  const feedback = createFeedbackView();
  const input = el("input", {
    attrs: { id: "guess-input", name: "guess", type: "text", autocomplete: "off", autocapitalize: "words", autocorrect: "off", spellcheck: "false", inputmode: "text", enterkeyhint: "done", placeholder: "Type a country" },
  });
  const submitButton = createGuessSubmit();
  // Timed runs: the live clock sits in the GameBar pill.
  const clockValue = el("span", { className: "game-run-clock-value", text: formatElapsedTime(0), attrs: { "aria-label": "Elapsed time" } });
  const resultsHost = el("div", { className: "game-results-host", attrs: { hidden: "" } });
  const showResultsButton = el("button", { className: "primary-action next-action game-show-results", text: "See results", attrs: { type: "button", hidden: "" } });
  const foundLabel = el("span", { className: "stat-label", text: "Found" });
  const foundCount = el("strong", { className: "stat-value", text: "0" });
  const remainingCount = el("strong", { className: "stat-value", text: String(countryIndex.countries.length) });
  const bestTime = el("strong", { className: "stat-value", text: "—" });
  const bestStat = el("div", { className: "stat-card", children: [el("span", { className: "stat-label", text: "Best" }), bestTime] });
  bestStat.hidden = true;
  const fold = createMapFold();
  const panelHeading = el("h1", { text: "Name every country" });
  const note = el("p", { className: "round-more card-note" });
  /** Which countries to play, beside the question. A timed run is locked to the continent its board is for. */
  const scopeSelect = timed || (playMode !== "puzzle" && playMode !== "name-all") ? null : el("select", {
    className: "scope-select",
    attrs: playMode === "puzzle"
      ? { id: "puzzle-continent", name: "puzzleContinent", "aria-label": "Puzzle continent" }
      : { id: "name-all-continent", name: "nameAllContinent", "aria-label": "Countries to name" },
    children: [
      ...(playMode === "puzzle" ? [] : [el("option", { text: "World", attrs: { value: "" } })]),
      ...CONTINENTS.map((continent) => el("option", { text: continent, attrs: { value: continent } })),
    ],
  });
  if (scopeSelect) scopeSelect.value = playMode === "puzzle" ? puzzleContinent : nameAllContinent ?? "";
  const statsPanel = el("div", {
    className: "stats-panel country-guess-stats country-guess-score",
    children: [
      el("div", { className: "stat-card", children: [foundLabel, foundCount] }),
      el("div", { className: "stat-card", children: [el("span", { className: "stat-label", text: "Remaining" }), remainingCount] }),
      bestStat,
    ],
  });
  const giveUpButton = el("button", { className: "ghost-action", text: "Give up", attrs: { type: "button" } });
  const checkPuzzleButton = el("button", { className: "primary-action next-action puzzle-check-button", text: "Check accuracy", attrs: { type: "button" } });
  playTimer = createPlayTimer({
    storage: options.storage,
    keys: timerKeysForMode(playMode, "countries", nameAllContinent ?? undefined),
    isComplete: roundEnded,
    onTick: renderTimer,
  });
  if (timed) playTimer.setMode("count-up");

  const puzzle = createPuzzleMapView(options.worldCountryFeatures, countryIndex, puzzleContinent, {
    signal: controller.signal,
    ...(options.ranked ? { onPlacement: (p: { code: string; dx: number; dy: number }) => { options.ranked!.noteGuess(); void options.ranked!.move({ type: "puzzle-piece", countryCode: p.code, dx: p.dx, dy: p.dy }).catch((error) => { if (!controller.signal.aborted) showFeedback(feedback, error.message, "bad"); }); } } : {}),
    onFirstPlacement: () => {
      playTimer.startIfNeeded();
      noteRunStarted();
    },
    onProgress: (progress) => {
      handlePuzzleProgress(progress);
      if (playMode === "puzzle" && progress.lastCountry) {
        showFeedback(feedback, progress.complete ? "All pieces are on the board. Press Check accuracy when you are ready." : `${progress.lastCountry.name} placed.`, "good");
      }
    },
  });
  const initialPuzzleState = puzzle.getState();
  puzzlePlacedCount = initialPuzzleState.placedCount;
  puzzleTotalCount = initialPuzzleState.totalCount;
  targetCountryId = playMode === "click-country" || playMode === "spot-country" ? chooseNextTargetCountryId() : null;

  const form = el("form", {
    className: "guess-form country-guess-form",
    children: [el("label", { text: "Your guess", attrs: { for: "guess-input" } }), el("div", { className: "input-row", children: [input, submitButton] })],
  });

  input.addEventListener(
    "input",
    () => {
      if (playMode === "name-all") checkInput();
      else if (playMode === "spot-country") checkSpotCountryInput();
    },
    { signal: controller.signal },
  );
  form.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      if (playMode === "name-all") checkInput(true);
      else if (playMode === "spot-country") checkSpotCountryInput(true);
    },
    { signal: controller.signal },
  );
  function missingAction(): string {
    return showMissingCountries ? "Hide missing countries" : "Show missing countries";
  }

  function toggleMissing(): void {
    dismissKeyboardIfTouchInput(input);
    showMissingCountries = !showMissingCountries;
    render();
  }

  const missingLabel = el("span");
  const missingButton = playMode === "name-all" ? el("button", {
    className: "missing-countries-toggle",
    attrs: { type: "button" },
    children: [shellIcon("eye", 17, 2), missingLabel],
    on: {
      // Keep typing after a mouse click without taking focus from keyboard users.
      mousedown: (event) => { if (document.activeElement === input) event.preventDefault(); },
      click: toggleMissing,
    },
  }) : null;

  let globeLoading = false;
  async function toggleGlobe(): Promise<void> {
    if (globeLoading) return;
    dismissKeyboardIfTouchInput(input);
    if (!globeView) {
      globeLoading = true;
      showFeedback(feedback, "Getting the globe ready…", "neutral");
      try {
        const { createGlobeMapView } = await import("../dom/renderGlobeMap");
        if (controller.signal.aborted) return;
        globeView = createGlobeMapView(options.worldCountryFeatures, countryIndex, { onCountryClick: handleCountryClick });
        globeHost.append(globeView.element);
        hideFeedback(feedback);
      } catch {
        if (!controller.signal.aborted) showFeedback(feedback, "The 3D globe is unavailable on this device. You can keep playing on the flat map.", "neutral");
        return;
      } finally {
        globeLoading = false;
      }
    }
    mapSurface = mapSurface === "flat" ? "globe" : "flat";
    map.showCountryLabel(null);
    globe.showCountryLabel(null);
    render();
  }

  async function restart(): Promise<void> {
    if (!(await confirmLosingProgress("Restart this run?", "You'll start again from zero, and the countries you've found so far are cleared.", "Restart"))) return;
    dismissKeyboardIfTouchInput(input);
    resetGame(
      timed
        ? `Timer reset. Start with your first ${options.ranked ? "guess" : "correct move"}.`
        : playMode === "click-country"
          ? "Fresh click challenge ready."
          : playMode === "spot-country"
            ? "Fresh spot challenge ready."
            : playMode === "puzzle"
              ? `Fresh ${puzzleContinent} puzzle ready.`
              : freshRunMessage(),
    );
  }

  giveUpButton.addEventListener("click", () => void giveUpNameAllRun(), { signal: controller.signal });
  checkPuzzleButton.addEventListener("click", handlePuzzleCheck, { signal: controller.signal });

  function changePuzzle(continent: Continent): void {
    recordCurrentRun(false); // abandoning the current continent's puzzle
    puzzleContinent = continent;
    puzzle.setContinent(puzzleContinent);
    handlePuzzleProgress(puzzle.getState());
    playTimer.reset();
    currentRunRecorded = false; // a fresh puzzle run starts
    render();
    puzzleAccuracyPercent = null;
    puzzleChecked = false;
    hideFeedback(feedback);
  }

  function changeCountriesToName(continent: Continent | null): void {
    recordCurrentRun(false); // abandoning the current scope's run before its total changes
    nameAllContinent = continent;
    resetGame("", false);
    hideFeedback(feedback);
  }

  scopeSelect?.addEventListener(
    "change",
    () => {
      const continent = CONTINENTS.find((item) => item === scopeSelect.value) ?? null;
      if (playMode === "puzzle") changePuzzle(continent ?? "Africa");
      else changeCountriesToName(continent);
    },
    { signal: controller.signal },
  );
  showResultsButton.addEventListener("click", reopenResults, { signal: controller.signal });
  atlas.closeButton.addEventListener("click", () => setAtlasOpen(atlas, false), { signal: controller.signal });
  atlas.overlay.addEventListener("click", () => setAtlasOpen(atlas, false), { signal: controller.signal });

  const progressOfRun = (): number => (playMode === "puzzle" ? puzzlePlacedCount : guessedCountryIds.size);
  const gameBar: GameBarHandle | null = shell
    ? createGameBar(shell, {
        gameMode: playMode,
        run: runType,
        stats: statsPanel,
        ...(timed ? { clock: clockValue } : {}),
        // A cold timed link backs out to its own board rather than the first board.
        onBack: () => shell.goBack(timed ? () => shell.openLeaderboards(playMode, boardVariant() || undefined) : "play"),
        backLabel: timed ? "Back to leaderboards" : "Back",
        onHowToPlay: () => showFeedback(feedback, getGameModeOption(playMode).description, "neutral"),
        extraMenuItems: [
          { label: timed ? "Restart run" : "Start a fresh run", icon: "rotate-ccw", onSelect: () => void restart() },
          { label: "Progress", icon: "check", onSelect: () => setAtlasOpen(atlas, true) },
          ...(playMode === "puzzle" ? [] : [
            { label: missingAction, icon: "eye" as const, hidden: roundEnded, onSelect: toggleMissing },
            { label: () => (mapSurface === "flat" ? "3D globe" : "Flat map"), icon: "globe" as const, onSelect: () => void toggleGlobe() },
          ]),
        ],
        leaveGuard: () => (timed && !roundEnded() && progressOfRun() > 0 ? "This timed run is still going — it won't be posted." : null),
        timedVariant: () => boardVariant() || undefined,
      })
    : null;


  const element = el("section", {
    className: `game-screen country-guess-screen is-on-map is-${runType}-run`,
    attrs: { "data-run": runType, "data-mode": playMode },
    children: [
      ...(gameBar ? [gameBar.element] : []),
      resultsHost,
      el("div", {
        className: "play-layout country-guess-layout",
        attrs: { "data-map-stage": "" },
        children: [
          el("div", {
            className: "flag-card",
            children: [map.element, globe.element, puzzle.element, ...(missingButton ? [missingButton] : [])],
          }),
          el("aside", {
            className: "answer-panel country-guess-panel",
            attrs: { "data-map-card": "" },
            children: [
              el("div", { className: "panel-top", children: [el("div", { className: "panel-title", children: [panelHeading, ...(scopeSelect ? [scopeSelect] : []), ...(playMode === "puzzle" ? [] : [fold.button])] })] }),
              el("div", {
                className: "panel-rest",
                children: [
                  note,
                  feedback.element,
                  ...(playMode === "name-all" ? [el("div", { className: "round-tools", children: [giveUpButton] })] : []),
                  ...(playMode === "puzzle" ? [puzzle.tray, checkPuzzleButton] : []),
                  showResultsButton,
                ],
              }),
              form,
            ],
          }),
        ],
      }),
      atlas.element,
    ],
  });

  if (audited) recorder = createRunRecorder({ root: element, signal: controller.signal });
  markShellScreen(element, "game");
  render();

  hideFeedback(feedback);
  bindKeyboardAwareInput(element, input, controller.signal);
  if ((playMode === "name-all" || playMode === "spot-country") && shouldAutoFocusTextInput()) queueMicrotask(() => input.focus());

  return {
    element,
    destroy: () => {
      recordCurrentRun(false); // leaving the screen ends the run; record progress so it isn't lost
      playTimer.destroy();
      map.destroy();
      globe.destroy();
      puzzle.destroy();
      gameBar?.destroy();
      controller.abort();
    },
  };
}
