import { type CountryId, type CountryIndex } from "../core/countries";
import { createGameEngine, createRandomSeed, type GameEngine, type GameState } from "../core/game";
import type { DailyStageProgress } from "../ui/screens/practiceRun";
import { createDailyChallenge, createDailyChallengeWithoutOverland, dailyRoundMark, getLocalDailyDate, scoreDailyOverlandRound, createLegacyDailyChallenge, createMixedThemeDailyChallenge, createDailyShareText, DAILY_COUNTRY_COUNT, DAILY_MAX_SCORE, DAILY_POINTS_PER_ROUND, scoreDailyMapTapRound, scoreDailyRound, type DailyRoundMark, type DailyRoundResult } from "../core/dailyChallenge";
import { dailyThemeForDate, type DailyTheme } from "../core/dailyThemes";
import { streetViewRoundForReplay, streetViewRoundId } from "../core/streetview";
import { DEFAULT_CATEGORY_IDS, resolveCategoryIds } from "../core/categories";
import { createPromptCountryIndex, DEFAULT_FLAG_POOL, isFlagPool, normalizeFlagPool, type FlagPool } from "../core/flagPools";
import { isFlyoverGameModeId, isMapTapGameModeId, isMysteryGameModeId, isOverlandGameModeId, isPromptGameModeId, isStreetViewGameModeId, isWorldMapGameModeId, isWorldSplitGameModeId, promptGameModeFromCategoryIds, type GameModeId, type WorldMapGameModeId } from "../core/gameModes";
import { clearSoloRun, createSoloSave, hydrateGameState, isSoloSaveResumable, persistSoloRun, readLatestSoloSave, readSoloSave } from "../storage/localSave";
import { adoptGuestDailies, clearDailyProgress, createDailyResultSave, readDailyProgress, readDailyResult, readDailySyncQueue, saveDailyProgress, saveDailyResult, writeDailySyncQueue, type DailyResultSave, type DailyStage } from "../storage/dailySave";
import { createWebSocketMultiplayerTransport, resolveDefaultWebSocketUrl, type MultiplayerTransport } from "../core/multiplayer";
import { loadWorldCountryFeatures, type WorldCountryFeature } from "../core/map";
import { fetchDailyChallengeResult, recordGame, requestDailyStartTicket, saveDailyChallengeResult, type DailyChallengeResult } from "../core/auth";
import { type WorldMapRunResult } from "../ui/screens/CountryGuessingScreen";
import { findMapTapLocation } from "../core/maptap/locations";
import { overlandRouteBetween } from "../core/overland";
import { createDailyResultScreen } from "../ui/screens/DailyResultScreen";
import { createDailyIntroScreen, createDailyPracticeCompleteScreen } from "../ui/screens/DailyIntroScreen";
import { createAuthControls } from "../ui/components/AuthPanel";
import { createSocialClient, resolveSocialUrl } from "../core/social/SocialClient";
import type { SocialServerMessage } from "../core/social/socialProtocol";
import { createGamesScreen, createLandingScreen } from "../ui/screens/LandingScreen";
import { el } from "../ui/dom/createElement";
import { buildRouteUrl, routeFromLocation, routeTitle, type AppRoute, type Screen } from "./router";
import { trackGameComplete, trackRoute, trackSignIn } from "./analytics";
import { createAcademyProgressStore } from "./academyProgress";
import { isLeaderboardMode } from "../core/gameModes";
import { confirmDialog as shellConfirmDialog } from "../ui/shell/confirmDialog";
import { createShellControls } from "../ui/shell/controls";
import { openGamePicker } from "../ui/shell/GamePicker";
import { SECTION_ROUTES } from "../ui/shell/SiteHeader";
import type { RunType, ShellContext } from "../ui/shell/types";

export interface AppOptions {
  readonly root: HTMLElement;
  readonly countryIndex: CountryIndex;
  readonly storage: Storage;
}

export interface App {
  readonly start: () => void;
  readonly navigate: (route: AppRoute) => void;
}

function createEngine(countryIndex: CountryIndex, categoryIds: readonly string[], initialState: GameState | null, poolCountryIds?: readonly CountryId[]): GameEngine {
  return createGameEngine({
    countryIndex,
    categoryIds,
    seed: initialState?.seed ?? createRandomSeed(),
    poolOrdering: "fame-ramp",
    ...(poolCountryIds ? { poolCountryIds } : {}),
    ...(initialState ? { initialState } : {}),
  });
}

/** A daily's theme countries, so hints skip what the theme already gives away. */
function themeHintScope(countryIndex: CountryIndex, theme: DailyTheme | undefined, countryCode?: string): { readonly hintScopeCountryIds?: readonly CountryId[] } {
  if (!theme || (countryCode !== undefined && !theme.countryCodes.includes(countryCode))) return {};
  return { hintScopeCountryIds: theme.countryCodes.flatMap((code) => countryIndex.byCode.get(code)?.id ?? []) };
}

function createDefaultOnlineTransport(): MultiplayerTransport {
  return createWebSocketMultiplayerTransport(resolveDefaultWebSocketUrl(window.location));
}

interface NavigateOptions {
  /** Push a browser history entry (default). Pass false when rendering an existing entry (popstate/start). */
  readonly push?: boolean;
  /** Replace the current history entry instead of pushing (e.g. flipping through atlas pages). */
  readonly replace?: boolean;
}

interface HistoryState {
  readonly route: AppRoute;
  readonly idx: number;
  /** The route this entry was pushed from, so "Back to X" buttons can pop instead of stacking. */
  readonly prev?: AppRoute;
}

export function createApp(options: AppOptions): App {
  let activeScreen: Screen | null = null;
  let navigationRun = 0;

  // Tracks the in-flight solo session so it can be recorded when it ends (completion, reset,
  // category change, or navigating away) — not only on full 196-country completion.
  let lastSoloState: GameState | null = null;

  // Persistent social channel (presence + friend/invite events) for the signed-in user.
  const social = createSocialClient(resolveSocialUrl(window.location));
  const academyProgress = createAcademyProgressStore(options.storage);
  // Screens that show a guest view listen for the signed-in player changing (shell.onAuthChange).
  // `undefined` until the start-up session check resolves, so that first answer always notifies.
  const authListeners = new Set<() => void>();
  let authUserId: string | null | undefined;
  let markAuthResolved: () => void = () => undefined;
  /** Resolves once the start-up session check has answered (signed in or guest). */
  const authResolved = new Promise<void>((resolve) => { markAuthResolved = resolve; });
  const authControls = createAuthControls({
    onAuthChange: (state) => {
      if (state.user) social.connect();
      else social.disconnect();
      if (state.user) void academyProgress.syncWithAccount();
      else academyProgress.detachAccount();
      if (state.user) void syncGuestDailies(state.user.id);
      markAuthResolved();
      const userId = state.user?.id ?? null;
      if (userId === authUserId) return;
      // A sign-in on this page (not the start-up session check): tell analytics now.
      if (userId !== null && authUserId !== undefined) trackSignIn();
      authUserId = userId;
      for (const listener of [...authListeners]) listener();
    },
    onViewStats: () => navigate({ type: "stats" }),
  });
  /** The start page's "Play today's ten" skips the page about the daily. */
  let dailyStartsNow = false;
  // Navigation shell (docs/navigation.md): one context handed to every screen as `shell`.
  // The account trigger lives in `shell.controls`, which SiteHeader places on its right (GameBar
  // and FocusBar screens reach sound, theme and account through their own menus instead).
  const shellControls = createShellControls({ storage: options.storage, account: authControls.trigger });
  const shell: ShellContext = {
    openSection: (section) => navigate(SECTION_ROUTES[section]),
    goHome: () => navigate({ type: "landing" }),
    goBack: (fallback = "play") => {
      if ((historyState()?.idx ?? 0) > 0) window.history.back();
      else if (typeof fallback === "function") fallback();
      else navigate(SECTION_ROUTES[fallback]);
    },
    openGame: (mode, run = "practice", variant) => openGame(mode, run, variant),
    playDaily: () => { dailyStartsNow = true; navigate({ type: "daily-challenge" }); },
    openDailyPuzzle: (game) => navigate({ type: game, daily: true }),
    openGamePicker: (picker) => {
      openGamePicker({
        ...(picker?.current ? { current: picker.current } : {}),
        ...(picker?.run ? { currentRun: picker.run } : {}),
        onPick: (mode, run) => openGame(mode, run),
      });
    },
    joinRoom: (code) => navigate({ type: "multiplayer", joinCode: code }),
    openCountry: (code) => navigate({ type: "country-profile", code: code.toUpperCase() }),
    openLeaderboards: (mode, variant) => navigate({ type: "leaderboards", ...(mode ? { mode } : {}), ...(variant ? { variant } : {}) }),
    openAccount: () => authControls.openPanel(),
    controls: shellControls.element,
    confirmLeave: (message, confirmOptions) => shellConfirmDialog(message, confirmOptions),
    signedIn: () => Boolean(authControls.getUser()),
    onAuthChange: (listener) => {
      authListeners.add(listener);
      return () => void authListeners.delete(listener);
    },
    storage: options.storage,
  };

  /**
   * "timed" opens a ranked attempt (`&run=timed`) for every mode with a board: a timed run on time
   * boards, a fixed-length ranked attempt on score boards. Practice opens the mode's practice run.
   */
  function openGame(mode: GameModeId, run: RunType, variant?: string): void {
    if (run === "timed" && isLeaderboardMode(mode)) {
      if (isPromptGameModeId(mode)) {
        const flagPool = mode === "flags" && isFlagPool(variant) ? { flagPool: variant } : {};
        navigate({ type: "solo-game", categoryIds: [mode], run: "timed", ...flagPool });
      } else if (isWorldMapGameModeId(mode)) {
        navigate({ type: "country-guessing", mode, run: "timed", ...((mode === "puzzle" || mode === "name-all") && variant ? { continent: variant } : {}) });
      } else if (mode === "map-tap") {
        navigate({ type: mode, run: "timed" });
      } else {
        // Single-run modes (Worldsplit, Flyover, Overland, Mystery country, GeoGuessr, Street View country) have one way to play.
        handleGameModeChange(mode);
      }
      return;
    }
    handleGameModeChange(mode);
  }

  // Every navigation is mirrored into the browser history (the state carries the
  // route), so the browser back/forward buttons move through the app, and in-app
  // "Back" buttons can simply pop the real history.
  function historyState(): HistoryState | null {
    const state = window.history.state as Partial<HistoryState> | null;
    return state && typeof state === "object" && state.route ? (state as HistoryState) : null;
  }

  /** The history entry on screen, so a guarded Back can put it back while it asks. */
  let shownEntry: { readonly state: unknown; readonly url: string } | null = null;
  function rememberEntry(): void {
    shownEntry = { state: window.history.state, url: window.location.href };
  }

  function pushRoute(route: AppRoute): void {
    const current = historyState();
    // Re-selecting the current screen shouldn't stack duplicate history entries.
    if (current && JSON.stringify(current.route) === JSON.stringify(route)) return;
    window.history.pushState({ route, idx: (current?.idx ?? 0) + 1, ...(current ? { prev: current.route } : {}) } satisfies HistoryState, "", buildRouteUrl(route, window.location));
    rememberEntry();
  }

  function replaceRoute(route: AppRoute): void {
    const current = historyState();
    window.history.replaceState({ route, idx: current?.idx ?? 0, ...(current?.prev ? { prev: current.prev } : {}) } satisfies HistoryState, "", buildRouteUrl(route, window.location));
    rememberEntry();
  }

  /** Return to a screen of this type: pop history when we came straight from it, else push it. */
  function returnTo(route: AppRoute): void {
    const current = historyState();
    if (current && current.idx > 0 && current.prev?.type === route.type) window.history.back();
    else navigate(route);
  }

  function goBack(): void {
    // If this is the first in-app entry (e.g. the tab opened on this screen),
    // going back would leave the site — fall back to home instead.
    if ((historyState()?.idx ?? 0) > 0) window.history.back();
    else navigate({ type: "landing" });
  }

  // Seeds currently being recorded — prevents concurrent double-fire (e.g. a seed-change flush
  // racing a navigate flush) within this page load.
  const recordingSeeds = new Set<string>();

  // Record a finished solo session. Idempotent per seed. The persistent dedup key is written
  // ONLY after a successful record, so a failed attempt (guest / offline / 401) can still record
  // later once the player signs in — instead of being permanently marked "recorded".
  async function recordSoloSession(state: GameState | null): Promise<void> {
    if (!state || state.correctAnswers + state.wrongAnswers === 0) return;
    const key = `locato.recorded:${state.seed}`;
    if (options.storage.getItem(key) || recordingSeeds.has(state.seed)) return;
    recordingSeeds.add(state.seed);
    try {
      const stats = await recordGame({ mode: "solo", categoryIds: state.categoryIds, correctAnswers: state.correctAnswers, wrongAnswers: state.wrongAnswers, score: state.score, bestStreak: state.bestStreak });
      if (stats) {
        options.storage.setItem(key, "1");
        authControls.refreshStats(stats);
      }
    } finally {
      recordingSeeds.delete(state.seed);
    }
  }

  // Record a finished world-map run. Each run is emitted once by the screen, so no dedup needed.
  async function recordWorldMapGame(r: WorldMapRunResult): Promise<void> {
    const stats = await recordGame({
      mode: "world-map",
      categoryIds: [`world-map:${r.playMode}`],
      correctAnswers: 0,
      wrongAnswers: 0,
      score: 0,
      bestStreak: 0,
      durationMs: r.completed && r.timed ? r.durationMs : 0,
      completed: r.completed,
      countriesFound: r.countriesFound,
      countriesTotal: r.countriesTotal,
      playMode: r.playMode,
    });
    if (stats) authControls.refreshStats(stats);
  }

  // Focus only follows navigations the player made (a cold load's loading → screen swap isn't one).
  let playerHasInteracted = false;
  const markInteracted = (): void => { playerHasInteracted = true; };
  window.addEventListener("pointerdown", markInteracted, { capture: true, once: true });
  window.addEventListener("keydown", markInteracted, { capture: true, once: true });

  function mount(screen: Screen): void {
    activeScreen?.destroy();
    activeScreen = screen;
    options.root.replaceChildren(screen.element, authControls.panel);
    options.root.scrollTop = 0;
    if (playerHasInteracted) focusNewScreen(screen);
  }

  /**
   * After an in-app navigation, focus would otherwise fall back to <body> with the old screen
   * gone: move it to the new screen's heading so keyboard and screen-reader users start there.
   * Screens that focus something themselves (a game's answer field) keep that.
   */
  function focusNewScreen(screen: Screen): void {
    requestAnimationFrame(() => {
      if (activeScreen !== screen) return;
      const active = document.activeElement;
      if (active && active !== document.body && screen.element.contains(active)) return;
      const target = screen.element.querySelector<HTMLElement>("h1") ?? screen.element;
      if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    });
  }

  // The You tab the next Stats screen opens on (Friends → "Achievements" lands there).
  let pendingStatsTab: "stats" | "achievements" = "stats";

  // The daily screen currently mounted while a daily is in progress (null otherwise), so the header
  // "Daily challenge" link doesn't restart a daily you're already playing.
  let activeDailyScreen: Screen | null = null;

  function mountDaily(screen: Screen): void {
    mount(screen);
    activeDailyScreen = screen;
  }

  /** Screens with unsaved state (a multiplayer room, a lesson) set data-leave-confirm to the question to ask. */
  function confirmLeaveActiveScreen(): Promise<boolean> {
    const message = activeScreen?.element.dataset.leaveConfirm;
    return message ? shellConfirmDialog(message, { confirmLabel: "Leave", cancelLabel: "Stay" }) : Promise.resolve(true);
  }

  function showNotice(message: string): void {
    const toast = el("div", { className: "game-invite-toast app-notice-toast", attrs: { role: "status" }, children: [el("span", { className: "invite-toast-text", text: message })] });
    options.root.append(toast);
    setTimeout(() => toast.remove(), 5000);
  }

  function dailyAccountResultToLocal(result: DailyChallengeResult): DailyResultSave {
    return { version: 2, ...result, shareText: createDailyShareText(result.date, result.score, result.timeMs, result.marks) };
  }

  function dailyLocalResultToAccount(result: DailyResultSave): DailyChallengeResult & { readonly startTicket?: string } {
    const { version: _version, guestEntry: _guestEntry, ...payload } = result;
    return payload;
  }

  /** Move dailies played as a guest to the account that just signed in and upload them (retried next sign-in if offline). */
  const dailySyncs = new Set<string>();
  async function syncGuestDailies(userId: string): Promise<void> {
    if (dailySyncs.has(userId)) return;
    dailySyncs.add(userId);
    try { await uploadDailies(userId); } finally { dailySyncs.delete(userId); }
  }

  async function uploadDailies(userId: string): Promise<void> {
    const pending = adoptGuestDailies(options.storage, userId);
    for (const date of pending) {
      const local = readDailyResult(options.storage, date, userId);
      const synced = local ? await saveDailyChallengeResult(dailyLocalResultToAccount(local)) : null;
      if (local && !synced) continue;
      // The account keeps its first result for a day, so adopt whatever it now holds.
      if (synced && authControls.getUser()?.id === userId) saveDailyResult(options.storage, dailyAccountResultToLocal(synced), userId);
      writeDailySyncQueue(options.storage, userId, readDailySyncQueue(options.storage, userId).filter((queued) => queued !== date));
    }
  }

  function mountDailyResult(result: DailyResultSave): void {
    mount(
      createDailyResultScreen({ shell, result, storage: options.storage, countryIndex: options.countryIndex, currentUserId: authControls.getUser()?.id ?? null,
        onPractice: () => navigate({ type: "daily-practice", date: result.date }) }),
    );
  }

  // Every mode keeps its own practice save and opening a mode always resumes it; a fresh run is an
  // explicit Restart. `_continueSaved` (the old `resume=1` flag) is still parsed but no longer needed.
  // A timed run (`&run=timed`, from Compete) always starts fresh and is never saved, so it can't
  // overwrite or clear the mode's practice run (see persistSoloRun).
  async function startSolo(categoryIds: readonly string[] | undefined, _continueSaved = false, requestedFlagPool?: FlagPool, requestedRun: RunType = "practice"): Promise<void> {
    const verifiedMode = categoryIds?.length === 1 && isPromptGameModeId(categoryIds[0]!) ? categoryIds[0]! : null;
    if (requestedRun === "timed" && verifiedMode && await startVerified(verifiedMode, verifiedMode === "flags" && requestedFlagPool !== "countries" ? requestedFlagPool ?? "" : "")) return;
    const run = navigationRun;
    mount(createLoadingScreen("Preparing your game…"));
    const { createSoloGameScreen } = await import("../ui/screens/SoloGameScreen");
    if (run !== navigationRun) return;
    // No mode given (landing "Resume game"): the most recently played mode.
    const latest = categoryIds ? null : readLatestSoloSave(options.storage);
    const resolved = resolveCategoryIds(categoryIds ?? latest?.categoryIds ?? DEFAULT_CATEGORY_IDS);
    const soloRun: RunType = requestedRun === "timed" && resolved.length === 1 && isLeaderboardMode(resolved[0]!) ? "timed" : "practice";
    const requestedPool = requestedFlagPool === undefined ? undefined : normalizeFlagPool(requestedFlagPool);
    const lookupPool = resolved.includes("flags") ? requestedPool ?? (latest ? normalizeFlagPool(latest.flagPool) : undefined) : undefined;
    const candidate = soloRun === "timed" ? null : readSoloSave(options.storage, resolved, lookupPool);
    const save = candidate && isSoloSaveResumable(candidate) ? candidate : null;
    const activeCategories = save ? save.categoryIds : resolved;
    const activeFlagPool = activeCategories.includes("flags") ? normalizeFlagPool(requestedPool ?? candidate?.flagPool) : DEFAULT_FLAG_POOL;
    const promptCountryIndex = createPromptCountryIndex(options.countryIndex, activeCategories, activeFlagPool);
    const initialState = save ? hydrateGameState(promptCountryIndex, save) : null;
    if (initialState) {
      const current = historyState();
      const resumedRoute: AppRoute = { type: "solo-game", categoryIds: activeCategories, continueSaved: true, ...(activeCategories.includes("flags") ? { flagPool: activeFlagPool } : {}) };
      window.history.replaceState({ route: resumedRoute, idx: current?.idx ?? 0, ...(current?.prev ? { prev: current.prev } : {}) } satisfies HistoryState, "", buildRouteUrl(resumedRoute, window.location));
    }
    let worldCountryFeatures: readonly WorldCountryFeature[] | undefined;

    if (activeCategories.includes("capital-recall")) {
      const loading = createLoadingScreen("Loading capital map...");
      mount(loading);

      try {
        worldCountryFeatures = await loadWorldCountryFeatures();
      } catch (error) {
        if (run !== navigationRun) return;
        showLoadError(error);
        return;
      }

      if (run !== navigationRun) return;
    }

    const engine = createEngine(promptCountryIndex, activeCategories, initialState);

    mount(
      createSoloGameScreen({ shell,
        countryIndex: promptCountryIndex,
        onOpenCountry: (code) => navigate({ type: "country-profile", code }),
        engine,
        selectedGameMode: promptGameModeFromCategoryIds(activeCategories),
        run: soloRun,
        flagPool: activeFlagPool,
        onFlagPoolChange: (nextFlagPool) => {
          // Each flag set keeps its own run; switching resumes the other set's save.
          void recordSoloSession(lastSoloState);
          lastSoloState = null;
          navigate({ type: "solo-game", categoryIds: activeCategories, continueSaved: false, flagPool: nextFlagPool });
        },
        onGameModeChange: (gameMode) => handleGameModeChange(gameMode),
        onHome: () => navigate({ type: "landing" }),
        onReset: () => {
          // Record the finished run before starting a fresh one.
          void recordSoloSession(lastSoloState);
          lastSoloState = null;
          clearSoloRun(options.storage, activeCategories, soloRun, activeFlagPool);
        },
        onStateChange: (state) => {
          persistSoloRun(options.storage, promptCountryIndex, state, soloRun, Date.now(), activeFlagPool);
          // A new seed means the previous session ended (reset / new game) — record it.
          if (lastSoloState && lastSoloState.seed !== state.seed) void recordSoloSession(lastSoloState);
          lastSoloState = state;
          // Also record the moment a run is fully completed.
          if (state.status === "complete") void recordSoloSession(state);
        },
        onDailyChallenge: () => navigate({ type: "daily-challenge" }),
        onViewStats: () => navigate({ type: "stats" }),
        onViewFriends: () => navigate({ type: "friends" }),
        onLeaderboard: () =>
          navigate({
            type: "leaderboards",
            mode: promptGameModeFromCategoryIds(activeCategories),
            ...(activeCategories.length === 1 && activeCategories[0] === "flags" && activeFlagPool !== "countries" ? { variant: activeFlagPool } : {}),
          }),
        getAuthUser: () => authControls.getUser(),
        authControls,
        storage: options.storage,
        ...(worldCountryFeatures ? { worldCountryFeatures } : {}),
      }),
    );
  }

  async function startDailyChallenge(play = false): Promise<void> {
    const run = navigationRun;
    mount(createLoadingScreen("Preparing the daily challenge…"));
    // The daily's result and per-round save are keyed by account, so wait for the session check
    // (a cold ?view=daily-challenge link runs before it has answered).
    const [{ createSoloGameScreen }, { createStreetViewCountryScreen }] = await Promise.all([import("../ui/screens/SoloGameScreen"), import("../ui/screens/StreetViewCountryScreen"), authResolved]);
    if (run !== navigationRun) return;
    let challenge = createDailyChallenge(options.countryIndex);
    const activeUser = authControls.getUser();
    const activeUserId = activeUser?.id ?? null;
    const localResult = readDailyResult(options.storage, challenge.date, activeUserId);

    if (activeUserId) {
      mount(createLoadingScreen("Loading Daily Challenge..."));
      const accountResult = await fetchDailyChallengeResult(challenge.date);
      if (run !== navigationRun || authControls.getUser()?.id !== activeUserId) return;

      if (accountResult) {
        const result = dailyAccountResultToLocal(accountResult);
        saveDailyResult(options.storage, result, activeUserId);
        mountDailyResult(result);
        return;
      }

      if (localResult) {
        mountDailyResult(localResult);
        void saveDailyChallengeResult(dailyLocalResultToAccount(localResult)).then((synced) => {
          if (!synced || run !== navigationRun || authControls.getUser()?.id !== activeUserId) return;
          const result = dailyAccountResultToLocal(synced);
          saveDailyResult(options.storage, result, activeUserId);
          mountDailyResult(result);
        });
        return;
      }
    } else if (localResult) {
      mountDailyResult(localResult);
      return;
    }

    // Resume today's daily where the player left off (a stale day's progress is discarded on read).
    const progressUserId = activeUserId;
    const saved = readDailyProgress(options.storage, challenge.date, challenge.seed, progressUserId);
    if (saved && saved.challengeVersion !== 2) challenge = createLegacyDailyChallenge(options.countryIndex, challenge.date);
    else if (saved && saved.themeScoped !== true) challenge = createMixedThemeDailyChallenge(options.countryIndex, challenge.date);
    else if (saved && saved.overlandRound !== true) challenge = createDailyChallengeWithoutOverland(options.countryIndex, challenge.date);
    else if (saved && challenge.streetViewRotation && saved.streetViewRotation !== true) challenge = createDailyChallenge(options.countryIndex, challenge.date, { legacyStreetView: true });
    if (!play && saved?.marks.length !== DAILY_COUNTRY_COUNT) {
      mount(createDailyIntroScreen({ shell, challenge, roundsPlayed: saved?.roundIndex ?? 0,
        onStart: () => runNavigation(startDailyChallenge(true)) }));
      return;
    }

    mount(createLoadingScreen("Loading Daily Challenge..."));
    let worldCountryFeatures: readonly WorldCountryFeature[];
    try {
      worldCountryFeatures = await loadWorldCountryFeatures();
    } catch (error) {
      if (run !== navigationRun) return;
      showLoadError(error);
      return;
    }
    if (run !== navigationRun) return;

    // Elapsed time counts play only: resuming continues the clock from the saved total.
    let dailyStartedAt = Date.now() - (saved?.elapsedMs ?? 0);
    const hydratedPromptState = saved?.stage === "prompt" && saved.engine ? hydrateGameState(options.countryIndex, saved.engine) : null;
    const restoredPromptState = hydratedPromptState ? { ...hydratedPromptState, hintLevel: Math.min(3, saved?.roundHintsUsed ?? 0) } : null;
    // A prompt stage saved as complete (it should have handed off) resumes at the next stage.
    const promptAlreadyDone = saved?.stage === "prompt" && restoredPromptState?.status === "complete";
    const afterPrompt: DailyStage = challenge.overlandRoute ? "overland" : "map-tap";
    const resumeStage: DailyStage = promptAlreadyDone ? afterPrompt : saved?.stage ?? "prompt";
    // Prompt-stage totals live in the prompt screen until it completes; later stages add to these.
    const carryTotals = saved !== null && (saved.stage !== "prompt" || promptAlreadyDone);
    let dailyScore = carryTotals ? saved.score : 0;
    let dailyHintsUsed = carryTotals ? saved.hintsUsed : 0;
    const dailyMarks: DailyRoundMark[] = carryTotals ? [...saved.marks] : [];
    const dailyRounds: DailyRoundResult[] = carryTotals ? [...(saved.rounds ?? [])] : [];
    let dailyFinishedAt: number | null = dailyMarks.length === DAILY_COUNTRY_COUNT ? Date.now() : null;
    // The server's note of when this attempt began, kept with the progress and sent with the result.
    let startTicket = saved?.startTicket ?? null;
    if (!startTicket) {
      void requestDailyStartTicket(challenge.date).then((ticket) => {
        if (!ticket || startTicket) return;
        startTicket = ticket;
        // Write it into a progress save made before it arrived, so a refresh keeps it.
        const current = readDailyProgress(options.storage, challenge.date, challenge.seed, progressUserId);
        if (current && !current.startTicket) saveDailyProgress(options.storage, { ...current, startTicket: ticket }, progressUserId);
      });
    }

    function persistDaily(
      stage: DailyStage,
      prompt?: { readonly score: number; readonly hintsUsed: number; readonly marks: readonly DailyRoundMark[]; readonly rounds?: readonly DailyRoundResult[]; readonly engine: GameState; readonly roundHintsUsed: number; readonly roundWrongGuesses: number },
    ): void {
      const marks = prompt?.marks ?? dailyMarks;
      const now = Date.now();
      saveDailyProgress(options.storage, {
        version: 1,
        date: challenge.date,
        seed: challenge.seed,
        stage,
        roundIndex: marks.length,
        score: Math.max(0, Math.min(DAILY_MAX_SCORE, prompt?.score ?? dailyScore)),
        marks: [...marks],
        hintsUsed: prompt?.hintsUsed ?? dailyHintsUsed,
        elapsedMs: Math.max(0, now - dailyStartedAt),
        engine: prompt ? createSoloSave(options.countryIndex, prompt.engine, now) : null,
        roundHintsUsed: prompt?.roundHintsUsed ?? 0,
        roundWrongGuesses: prompt?.roundWrongGuesses ?? 0,
        updatedAt: now,
        ...(challenge.challengeVersion === 2 ? { challengeVersion: 2, rounds: [...(prompt?.rounds ?? dailyRounds)] } : {}),
        ...(challenge.themeScoped ? { themeScoped: true } : {}),
        ...(challenge.overlandRoute ? { overlandRound: true } : {}),
        ...(challenge.streetViewRotation ? { streetViewRotation: true } : {}),
        ...(startTicket ? { startTicket } : {}),
      }, progressUserId);
    }

    // Leaving the daily keeps its per-round save; say so rather than asking.
    function leaveDaily(go: () => void): void {
      go();
      showNotice("Your daily progress is saved — resume any time today.");
    }

    function normalizedDailyMarks(): readonly DailyRoundMark[] {
      const marks = dailyMarks.slice(0, DAILY_COUNTRY_COUNT);
      while (marks.length < DAILY_COUNTRY_COUNT) marks.push("miss");
      return marks;
    }

    function addDailyMark(mark: DailyRoundMark): void {
      if (dailyMarks.length < DAILY_COUNTRY_COUNT) dailyMarks.push(mark);
    }

    function finishDailyChallenge(): void {
      const result = createDailyResultSave({
        date: challenge.date,
        seed: challenge.seed,
        score: Math.max(0, Math.min(DAILY_MAX_SCORE, dailyScore)),
        timeMs: Math.max(0, (dailyFinishedAt ?? Date.now()) - dailyStartedAt),
        hintsUsed: dailyHintsUsed,
        marks: normalizedDailyMarks(),
        ...(challenge.challengeVersion === 2 && dailyRounds.length === DAILY_COUNTRY_COUNT ? { challengeVersion: 2, rounds: [...dailyRounds] } : {}),
        ...(startTicket ? { startTicket } : {}),
      });
      const completionUserId = authControls.getUser()?.id ?? null;
      saveDailyResult(options.storage, result, completionUserId);
      clearDailyProgress(options.storage, progressUserId);
      trackGameComplete({ game: "daily", mode: "daily" });
      activeDailyScreen = null;
      mountDailyResult(result);
      if (completionUserId) {
        const completionRun = navigationRun;
        void saveDailyChallengeResult(dailyLocalResultToAccount(result)).then((synced) => {
          if (!synced || completionRun !== navigationRun || authControls.getUser()?.id !== completionUserId) return;
          const accountResult = dailyAccountResultToLocal(synced);
          saveDailyResult(options.storage, accountResult, completionUserId);
          mountDailyResult(accountResult);
        });
      }
    }

    // Stage screens share these: leaving says the daily is saved; the header daily link is a no-op.
    const dailyStageNav = {
      onGameModeChange: (gameMode: GameModeId) => leaveDaily(() => handleGameModeChange(gameMode)),
      onHome: () => leaveDaily(() => navigate({ type: "landing" })),
      onDailyChallenge: () => undefined,
    };

    function stageProgress(): DailyStageProgress {
      const points = dailyMarks.map((mark, index) => dailyRounds[index]?.points ?? (mark === "correct" ? DAILY_POINTS_PER_ROUND : 0));
      return { round: Math.min(DAILY_COUNTRY_COUNT, dailyMarks.length + 1), total: DAILY_COUNTRY_COUNT, points };
    }

    /** Looking over a finished map round is free: the clock waits until the next one. */
    let answeredAt: number | null = null;
    function resumeDailyClock(): void {
      if (answeredAt !== null) dailyStartedAt += Date.now() - answeredAt;
      answeredAt = null;
    }

    function startDailyStreetViewRound(): void {
      resumeDailyClock();
      persistDaily("street-view");
      const round = challenge.streetViewRound;
      if (!round || !options.countryIndex.byCode.has(round.countryCode)) {
        addDailyMark("miss");
        dailyRounds.push({ categoryId: "streetview-country", countryCode: challenge.streetViewCountryCode, points: 0, hintsUsed: 0, wrongGuesses: 0, missed: true });
        finishDailyChallenge();
        return;
      }
      const targetId = challenge.streetViewRotation ? streetViewRoundId(round) : null;
      let recorded = false;
      function recordResult({ missed, wrongGuesses }: { readonly missed: boolean; readonly wrongGuesses: number }): void {
        if (recorded) return;
        recorded = true;
        dailyScore += scoreDailyRound(0, missed, wrongGuesses);
        dailyRounds.push({ categoryId: "streetview-country", countryCode: challenge.streetViewCountryCode, ...(targetId ? { targetId } : {}), points: scoreDailyRound(0, missed, wrongGuesses), hintsUsed: 0, wrongGuesses, missed });
        addDailyMark(missed ? "miss" : wrongGuesses > 0 ? "hint" : "correct");
        dailyFinishedAt = Date.now();
        persistDaily("street-view");
      }

      mountDaily(
        createStreetViewCountryScreen({ shell,
          countryIndex: options.countryIndex,
          ...dailyStageNav,
          dailyChallenge: {
            date: challenge.date,
            title: challenge.theme?.title ?? "Daily challenge",
            round,
            progress: stageProgress(),
            onResult: recordResult,
            onComplete: (result) => {
              recordResult(result);
              finishDailyChallenge();
            },
          },
        }),
      );
    }

    async function startDailyOverlandRound(): Promise<void> {
      const route = challenge.overlandRoute;
      if (!route) {
        await startDailyMapTapRound();
        return;
      }
      persistDaily("overland");
      const { createOverlandScreen } = await import("../ui/screens/OverlandScreen");
      if (run !== navigationRun) return;
      let recorded = false;
      function recordResult(round: import("../core/overland").OverlandRound): void {
        if (recorded) return;
        recorded = true;
        const result = scoreDailyOverlandRound(round);
        dailyScore += result.points;
        dailyHintsUsed += result.hintsUsed;
        dailyRounds.push(result);
        addDailyMark(dailyRoundMark(result));
        answeredAt = Date.now();
        // Save the scored round (and move on) before the answer shows, so refreshing can't replay it.
        persistDaily("map-tap");
      }

      mountDaily(
        createOverlandScreen({ shell,
          worldCountryFeatures,
          countryIndex: options.countryIndex,
          storage: options.storage,
          ...dailyStageNav,
          dailyChallenge: {
            date: challenge.date,
            title: challenge.theme?.title ?? "Daily challenge",
            route,
            progress: stageProgress(),
            onResult: recordResult,
            onComplete: (round) => {
              recordResult(round);
              runNavigation(startDailyMapTapRound());
            },
          },
        }),
      );
    }

    async function startDailyMapTapRound(): Promise<void> {
      resumeDailyClock();
      persistDaily("map-tap");
      const location = findMapTapLocation(challenge.mapTapTargetId);
      if (!location) {
        addDailyMark("miss");
        dailyRounds.push({ categoryId: "map-tap", targetId: challenge.mapTapTargetId, points: 0, hintsUsed: 0, wrongGuesses: 0, missed: true });
        startDailyStreetViewRound();
        return;
      }

      const { createMapTapScreen } = await import("../ui/screens/MapTapScreen");
      if (run !== navigationRun) return;
      let recorded = false;
      function recordResult(mapTapResult: import("../core/maptap").MapTapGuessResult): void {
        if (recorded) return;
        recorded = true;
        const points = scoreDailyMapTapRound(mapTapResult.score, mapTapResult.maxScore);
        dailyScore += points;
        dailyRounds.push({ categoryId: "map-tap", targetId: challenge.mapTapTargetId, points, hintsUsed: 0, wrongGuesses: 0, missed: false, distanceKm: mapTapResult.distanceKm });
        addDailyMark(points >= DAILY_POINTS_PER_ROUND ? "correct" : points > 0 ? "hint" : "miss");
        answeredAt = Date.now();
        persistDaily("street-view");
      }

      mountDaily(
        createMapTapScreen({ shell,
          ...dailyStageNav,
          dailyChallenge: {
            date: challenge.date,
            title: challenge.theme?.title ?? "Daily challenge",
            target: location,
            progress: stageProgress(),
            onResult: recordResult,
            onComplete: (mapTapResult) => {
              recordResult(mapTapResult);
              startDailyStreetViewRound();
            },
          },
        }),
      );
    }

    if (dailyMarks.length === DAILY_COUNTRY_COUNT) {
      finishDailyChallenge();
      return;
    }
    if (resumeStage === "overland") {
      await startDailyOverlandRound();
      return;
    }
    if (resumeStage === "map-tap") {
      await startDailyMapTapRound();
      return;
    }
    if (resumeStage === "street-view") {
      startDailyStreetViewRound();
      return;
    }

    const engine = createGameEngine({
      countryIndex: options.countryIndex,
      categoryIds: challenge.categoryIds,
      seed: challenge.seed,
      poolCountryIds: challenge.countryIds,
      ...(challenge.themeScoped ? themeHintScope(options.countryIndex, challenge.theme) : {}),
      poolOrdering: challenge.promptSlots ? "fixed" : "fame-ramp",
      ...(challenge.promptSlots ? { promptSlots: challenge.promptSlots } : {}),
      now: dailyStartedAt,
      ...(restoredPromptState ? { initialState: restoredPromptState } : {}),
    });
    const restoredPrompt = saved?.stage === "prompt" && restoredPromptState
      ? { score: saved.score, hintsUsed: saved.hintsUsed, marks: saved.marks, rounds: saved.rounds ?? [], roundHintsUsed: saved.roundHintsUsed, roundWrongGuesses: saved.roundWrongGuesses }
      : undefined;
    const promptProgress = restoredPrompt ?? { score: 0, hintsUsed: 0, marks: [], roundHintsUsed: 0, roundWrongGuesses: 0 };
    persistDaily("prompt", { ...promptProgress, engine: engine.getState() });

    mountDaily(
      createSoloGameScreen({ shell,
        countryIndex: options.countryIndex,
        engine,
        selectedGameMode: "flags",
        storage: options.storage,
        worldCountryFeatures,
        onGameModeChange: dailyStageNav.onGameModeChange,
        onHome: dailyStageNav.onHome,
        onReset: () => undefined,
        onStateChange: () => undefined,
        onDailyChallenge: () => undefined,
        // "Back to modes": the game list. The daily is saved and resumes on return.
        onExitDailyChallenge: () => leaveDaily(() => navigate({ type: "landing" })),
        onLeaderboard: () => leaveDaily(() => navigate({ type: "leaderboards", mode: "flags" })),
        getAuthUser: () => authControls.getUser(),
        authControls,
        dailyChallenge: {
          date: challenge.date,
          title: challenge.theme?.title ?? "Daily challenge",
          ...(challenge.promptSlots ? { promptSlots: challenge.promptSlots } : {}),
          ...(restoredPrompt ? { initialProgress: restoredPrompt } : {}),
          ...(challenge.theme ? { focusCodes: challenge.theme.countryCodes } : {}),
          // Reading about a finished round is free.
          onPaused: (ms) => { dailyStartedAt += ms; },
          onProgress: (progress) => persistDaily("prompt", { ...progress, engine: engine.getState() }),
          onComplete: (dailyResult) => {
            dailyScore += dailyResult.score;
            dailyHintsUsed += dailyResult.hintsUsed;
            dailyRounds.push(...dailyResult.rounds);
            for (const mark of dailyResult.marks) addDailyMark(mark);
            runNavigation(startDailyOverlandRound());
          },
        },
      }),
    );
  }

  async function startDailyPractice(date: string): Promise<void> {
    const run = navigationRun;
    mount(createLoadingScreen("Preparing your daily practice…"));
    await authResolved;
    if (run !== navigationRun) return;
    const userId = authControls.getUser()?.id ?? null;
    let result = readDailyResult(options.storage, date, userId);
    if (!result && userId) {
      const accountResult = await fetchDailyChallengeResult(date);
      if (accountResult) result = dailyAccountResultToLocal(accountResult);
    }
    if (run !== navigationRun || (authControls.getUser()?.id ?? null) !== userId) return;
    if (!result?.rounds) { navigate({ type: "daily-challenge" }); return; }
    const overlandRouteOf = (targetId: string | undefined) => {
      const [start, end] = (targetId ?? "").split("-");
      return start && end ? overlandRouteBetween(start, end) : null;
    };
    const rounds = result.rounds.filter((round) => round.points < DAILY_POINTS_PER_ROUND &&
      (round.categoryId === "map-tap" ? Boolean(findMapTapLocation(round.targetId ?? "")) : round.categoryId === "overland" ? Boolean(overlandRouteOf(round.targetId)) : options.countryIndex.byCode.has(round.countryCode ?? "")));
    const originalResult = result;
    const backToResult = () => {
      if (run !== navigationRun) return;
      replaceRoute({ type: "daily-challenge" });
      mountDailyResult(originalResult);
    };
    if (!rounds.length) { backToResult(); return; }
    const [features, { createSoloGameScreen }, { createMapTapScreen }, { createStreetViewCountryScreen }, { createOverlandScreen }] = await Promise.all([
      loadWorldCountryFeatures(), import("../ui/screens/SoloGameScreen"), import("../ui/screens/MapTapScreen"), import("../ui/screens/StreetViewCountryScreen"), import("../ui/screens/OverlandScreen"),
    ]);
    if (run !== navigationRun || (authControls.getUser()?.id ?? null) !== userId) return;
    let position = 0;
    const reviewShell: ShellContext = { ...shell, goHome: backToResult, goBack: backToResult,
      openSection: (section) => section === "daily" ? backToResult() : shell.openSection(section) };
    function advance(): void {
      if (run !== navigationRun) return;
      if ((authControls.getUser()?.id ?? null) !== userId) { navigate({ type: "daily-challenge" }); return; }
      const round = rounds[position];
      if (!round) { mount(createDailyPracticeCompleteScreen(reviewShell, rounds.length, backToResult)); return; }
      const onComplete = () => { position += 1; advance(); };
      const title = "Daily practice";
      const nav = { shell: reviewShell, onHome: backToResult, onGameModeChange: handleGameModeChange, onDailyChallenge: backToResult };
      if (round.categoryId === "map-tap") {
        const target = findMapTapLocation(round.targetId!);
        if (!target) { onComplete(); return; }
        mount(createMapTapScreen({ ...nav, dailyChallenge: { date, title, practice: true, target,
          progress: { round: position + 1, total: rounds.length }, onComplete } }));
      } else if (round.categoryId === "overland") {
        const route = overlandRouteOf(round.targetId);
        if (!route) { onComplete(); return; }
        mount(createOverlandScreen({ ...nav, worldCountryFeatures: features, countryIndex: options.countryIndex, storage: options.storage,
          dailyChallenge: { date, title, practice: true, route, progress: { round: position + 1, total: rounds.length }, onComplete } }));
      } else if (round.categoryId === "streetview-country") {
        const streetRound = streetViewRoundForReplay(round.countryCode!, round.targetId);
        if (!streetRound) { onComplete(); return; }
        mount(createStreetViewCountryScreen({ ...nav, countryIndex: options.countryIndex,
          dailyChallenge: { date, title, practice: true, round: streetRound, progress: { round: position + 1, total: rounds.length }, onComplete } }));
      } else {
        const country = options.countryIndex.byCode.get(round.countryCode!)!;
        const promptSlots = [{ countryId: country.id, categoryId: round.categoryId }];
        const engine = createGameEngine({ countryIndex: options.countryIndex, categoryIds: [round.categoryId], seed: `daily-review:${date}:${position}`, promptSlots, poolOrdering: "fixed",
          ...themeHintScope(options.countryIndex, dailyThemeForDate(date), country.code) });
        mount(createSoloGameScreen({ ...nav, countryIndex: options.countryIndex, engine, selectedGameMode: "flags", storage: options.storage,
          worldCountryFeatures: features, onReset: () => undefined, onStateChange: () => undefined, onExitDailyChallenge: backToResult,
          getAuthUser: () => authControls.getUser(), dailyChallenge: { date, title, practice: true, promptSlots, totalRounds: rounds.length, roundOffset: position, onComplete } }));
      }
    }
    advance();
  }

  // Switching games never discards a saved run: each mode resumes its own practice save.
  function handleGameModeChange(gameMode: GameModeId): void {
    navigationRun += 1;

    if (isPromptGameModeId(gameMode)) {
      navigate({ type: "solo-game", categoryIds: [gameMode] });
      return;
    }

    if (isWorldMapGameModeId(gameMode)) {
      navigate({ type: "country-guessing", mode: gameMode });
      return;
    }

    if (isStreetViewGameModeId(gameMode)) {
      navigate({ type: gameMode === "geoguessr" ? "geoguessr" : "streetview-country" });
      return;
    }

    if (isMapTapGameModeId(gameMode)) {
      navigate({ type: "map-tap" });
      return;
    }

    if (isWorldSplitGameModeId(gameMode)) {
      navigate({ type: "worldsplit" });
      return;
    }

    if (isFlyoverGameModeId(gameMode)) {
      navigate({ type: "flyover" });
      return;
    }

    if (isOverlandGameModeId(gameMode)) {
      navigate({ type: "overland" });
      return;
    }

    if (isMysteryGameModeId(gameMode)) {
      navigate({ type: "mystery" });
    }
  }

  function createLoadingScreen(message: string): Screen {
    const element = document.createElement("section");
    element.className = "game-screen loading-screen";
    element.append(
      el("span", { className: "loading-mark", attrs: { "aria-hidden": "true" } }),
      el("h1", { text: "Loading…" }),
      el("p", { text: message, attrs: { role: "status" } }),
      el("button", { className: "ghost-action", text: "Back to home", attrs: { type: "button" }, on: { click: () => navigate({ type: "landing" }) } }),
    );

    return {
      element,
      destroy: () => undefined,
    };
  }

  function showLoadError(error: unknown): void {
    const route = historyState()?.route ?? { type: "landing" };
    console.error("Unable to open game screen", error);
    const screen = createLoadingScreen("Please check your connection and try again.");
    screen.element.classList.add("is-error");
    screen.element.querySelector("h1")!.textContent = "Couldn’t load this page.";
    screen.element.querySelector("p")!.setAttribute("role", "alert");
    screen.element.append(el("button", { className: "primary-action", text: "Try again", attrs: { type: "button" }, on: { click: () => navigate(route, { push: false }) } }));
    mount(screen);
  }

  function runNavigation(task: Promise<unknown>): void {
    const run = navigationRun;
    void task.catch((error: unknown) => { if (run === navigationRun) showLoadError(error); });
  }

  async function startVerified(mode: GameModeId, variant = ""): Promise<boolean> {
    const run = navigationRun;
    await authResolved;
    if (run !== navigationRun) return true;
    if (!shell.signedIn()) return false;
    mount(createLoadingScreen("Preparing your game…"));
    const world = await loadWorldCountryFeatures();
    if (run !== navigationRun) return true;
    const screen = await (await import("../ui/screens/RankedGameScreen")).createRankedGameScreen({ mode, ...(variant ? { variant } : {}), shell, world, countryIndex: options.countryIndex, storage: options.storage, getAuthUser: () => authControls.getUser(),
      onOverlandToday: () => navigate({ type: "overland", daily: true }), onMysteryToday: () => navigate({ type: "mystery", daily: true }) });
    if (run === navigationRun) mount(screen);
    else screen.destroy();
    return true;
  }

  async function startCountryGuessing(initialMode: WorldMapGameModeId = "name-all", runType: RunType = "practice", continent?: string): Promise<void> {
    if (runType === "timed" && await startVerified(initialMode, continent ?? "")) return;
    const run = navigationRun;
    const loading = createLoadingScreen("Loading world map...");
    mount(loading);

    try {
      const [worldCountryFeatures, { createCountryGuessingScreen }] = await Promise.all([loadWorldCountryFeatures(), import("../ui/screens/CountryGuessingScreen")]);

      if (run !== navigationRun) {
        return;
      }

      mount(
        createCountryGuessingScreen({ shell,
          countryIndex: options.countryIndex,
          worldCountryFeatures,
          storage: options.storage,
          initialMode,
          run: runType,
          ...(continent ? (initialMode === "name-all" ? { nameAllContinent: continent } : { puzzleContinent: continent }) : {}),
          onGameModeChange: (gameMode) => handleGameModeChange(gameMode),
          onHome: () => navigate({ type: "landing" }),
          onDailyChallenge: () => navigate({ type: "daily-challenge" }),
          onRecordGame: (r) => void recordWorldMapGame(r),
          onViewStats: () => navigate({ type: "stats" }),
          onViewFriends: () => navigate({ type: "friends" }),
          authControls,
          onLeaderboard: () => navigate({ type: "leaderboards", mode: initialMode }),
          getAuthUser: () => authControls.getUser(),
        }),
      );
    } catch (error) {
      if (run !== navigationRun) {
        return;
      }

      showLoadError(error);
    }
  }

  async function startStreetViewCountry(): Promise<void> {
    if (await startVerified("streetview-country")) return;
    const run = navigationRun;
    mount(createLoadingScreen("Finding a street to explore…"));
    const { createStreetViewCountryScreen } = await import("../ui/screens/StreetViewCountryScreen");
    if (run !== navigationRun) return;
    mount(
      createStreetViewCountryScreen({ shell,
        countryIndex: options.countryIndex,
        storage: options.storage,
        onGameModeChange: (gameMode) => handleGameModeChange(gameMode),
        onHome: () => navigate({ type: "landing" }),
        onDailyChallenge: () => navigate({ type: "daily-challenge" }),
      }),
    );
  }

  async function startGeoGuessr(): Promise<void> {
    if (await startVerified("geoguessr")) return;
    const run = navigationRun;
    mount(createLoadingScreen("Preparing your first location..."));

    const { createGeoGuessrScreen } = await import("../ui/screens/GeoGuessrScreen");
    if (run !== navigationRun) return;

    mount(
      createGeoGuessrScreen({ shell,
        countryIndex: options.countryIndex,
        storage: options.storage,
        onGameModeChange: (gameMode) => handleGameModeChange(gameMode),
        onHome: () => navigate({ type: "landing" }),
        onDailyChallenge: () => navigate({ type: "daily-challenge" }),
      }),
    );
  }

  async function startMapTap(runType: RunType = "practice"): Promise<void> {
    if (runType === "timed" && await startVerified("map-tap")) return;
    const run = navigationRun;
    mount(createLoadingScreen("Loading MapTap..."));

    const { createMapTapScreen } = await import("../ui/screens/MapTapScreen");
    if (run !== navigationRun) return;

    mount(
      createMapTapScreen({ shell,
        run: runType,
        onGameModeChange: (gameMode) => handleGameModeChange(gameMode),
        onHome: () => navigate({ type: "landing" }),
        onDailyChallenge: () => navigate({ type: "daily-challenge" }),
        storage: options.storage,
      }),
    );
  }

  async function startWorldSplit(): Promise<void> {
    if (await startVerified("worldsplit")) return;
    const run = navigationRun;
    const loading = createLoadingScreen("Loading Worldsplit...");
    mount(loading);

    try {
      const [worldCountryFeatures, screenModule] = await Promise.all([
        loadWorldCountryFeatures(),
        import("../ui/screens/WorldSplitScreen"),
      ]);
      if (run !== navigationRun) return;

      mount(
        screenModule.createWorldSplitScreen({ shell,
          worldCountryFeatures,
          storage: options.storage,
          onGameModeChange: (gameMode) => handleGameModeChange(gameMode),
          onHome: () => navigate({ type: "landing" }),
          onDailyChallenge: () => navigate({ type: "daily-challenge" }),
        }),
      );
    } catch (error) {
      if (run !== navigationRun) return;
      showLoadError(error);
    }
  }

  async function startFlyover(): Promise<void> {
    const run = navigationRun;
    const loading = createLoadingScreen("Fuelling the plane...");
    mount(loading);

    try {
      const [worldCountryFeatures, screenModule] = await Promise.all([
        loadWorldCountryFeatures(),
        import("../ui/screens/FlyoverScreen"),
      ]);
      if (run !== navigationRun) return;

      mount(
        screenModule.createFlyoverScreen({ shell,
          worldCountryFeatures,
          storage: options.storage,
          onHome: () => navigate({ type: "landing" }),
        }),
      );
    } catch (error) {
      if (run !== navigationRun) return;
      showLoadError(error);
    }
  }

  async function startOverland(daily = false): Promise<void> {
    // Today's route is the same for everyone and kept on this device, so it never needs the server.
    if (!daily && await startVerified("overland")) return;
    const run = navigationRun;
    mount(createLoadingScreen("Unfolding the map..."));

    try {
      const [worldCountryFeatures, screenModule] = await Promise.all([
        loadWorldCountryFeatures(),
        import("../ui/screens/OverlandScreen"),
      ]);
      if (run !== navigationRun) return;

      mount(
        screenModule.createOverlandScreen({ shell,
          worldCountryFeatures,
          countryIndex: options.countryIndex,
          storage: options.storage,
          onGameModeChange: (gameMode) => handleGameModeChange(gameMode),
          onHome: () => navigate({ type: "landing" }),
          onDailyChallenge: () => navigate({ type: "daily-challenge" }),
          onTodaysRoute: () => navigate({ type: "overland", daily: true }),
          onPlayRun: () => navigate({ type: "overland" }),
          ...(daily ? { today: { date: getLocalDailyDate() } } : {}),
        }),
      );
    } catch (error) {
      if (run !== navigationRun) return;
      showLoadError(error);
    }
  }

  async function startMystery(daily = false): Promise<void> {
    // Today's mystery is the same for everyone and kept on this device, so it never needs the server.
    if (!daily && await startVerified("mystery")) return;
    const run = navigationRun;
    mount(createLoadingScreen("Hiding a country..."));

    try {
      const [worldCountryFeatures, screenModule] = await Promise.all([
        loadWorldCountryFeatures(),
        import("../ui/screens/MysteryScreen"),
      ]);
      if (run !== navigationRun) return;

      mount(
        screenModule.createMysteryScreen({ shell,
          worldCountryFeatures,
          countryIndex: options.countryIndex,
          storage: options.storage,
          onGameModeChange: (gameMode) => handleGameModeChange(gameMode),
          onHome: () => navigate({ type: "landing" }),
          onDailyChallenge: () => navigate({ type: "daily-challenge" }),
          onToday: () => navigate({ type: "mystery", daily: true }),
          onPlayRun: () => navigate({ type: "mystery" }),
          ...(daily ? { today: { date: getLocalDailyDate() } } : {}),
        }),
      );
    } catch (error) {
      if (run !== navigationRun) return;
      showLoadError(error);
    }
  }

  async function startMultiplayer(joinCode?: string, quickCreate?: { readonly inviteUserId?: string }): Promise<void> {
    const run = navigationRun;
    mount(createLoadingScreen("Loading multiplayer..."));

    let worldCountryFeatures: readonly WorldCountryFeature[];
    try {
      // Wait (briefly) for the session check too, so a signed-in player opening an invite link
      // joins under their account rather than being asked for a name.
      [worldCountryFeatures] = await Promise.all([loadWorldCountryFeatures(), Promise.race([authResolved, new Promise((resolve) => setTimeout(resolve, 1500))])]);
    } catch (error) {
      if (run !== navigationRun) return;
      showLoadError(error);
      return;
    }
    if (run !== navigationRun) return;

    const { createMultiplayerScreen } = await import("../ui/screens/multiplayer/MultiplayerScreen");
    if (run !== navigationRun) return;
    mount(
      createMultiplayerScreen({
        shell,
        // In a room the URL is its invite link, so a refresh or a copied address lands back in it.
        // Only while this page is still on screen, so leaving a room on the way out can't rewrite the next page's URL.
        onRoomCodeChange: (roomCode) => {
          if (run === navigationRun) replaceRoute(roomCode ? { type: "multiplayer", joinCode: roomCode } : { type: "multiplayer" });
        },
        countryIndex: options.countryIndex,
        worldCountryFeatures,
        createOnlineTransport: createDefaultOnlineTransport,
        authControls,
        storage: options.storage,
        ...(joinCode ? { initialJoinCode: joinCode } : {}),
        ...(quickCreate ? { autoCreate: quickCreate.inviteUserId ? { inviteUserId: quickCreate.inviteUserId } : {} } : {}),
        onFriends: () => navigate({ type: "friends" }),
        subscribeFriends: (listener) => social.subscribe((message: SocialServerMessage) => {
          if (message.type !== "GAME_INVITE" && message.type !== "FRIEND_REQUEST") listener();
        }),
      }),
    );
  }

  // Academy screens (hub, lesson, placement, country profile) all need the world map and are
  // lazy-loaded, so they share one loader.
  async function startAcademyScreen(route: Extract<AppRoute, { type: "academy" | "academy-lesson" | "academy-placement" | "country-profile" }>): Promise<void> {
    const run = navigationRun;
    mount(createLoadingScreen(route.type === "country-profile" ? "Opening the atlas…" : "Opening the Academy…"));
    const worldCountryFeatures = await loadWorldCountryFeatures();
    if (run !== navigationRun) return;
    const shared = { shell, countryIndex: options.countryIndex, worldCountryFeatures, progressStore: academyProgress };
    const openAcademy = (groupId?: string) => navigate({ type: "academy", ...(groupId ? { groupId } : {}) });
    // Leaving a lesson or placement pops back to the hub entry it was opened from (so browser Back
    // doesn't re-enter the finished lesson); the hub restores its own open group from that entry.
    const exitToAcademy = (groupId?: string) => returnTo({ type: "academy", ...(groupId ? { groupId } : {}) });
    const startLesson = (lessonId: string) => navigate({ type: "academy-lesson", lessonId });
    const openCountry = (code: string) => navigate({ type: "country-profile", code: code.toUpperCase() });

    if (route.type === "academy") {
      const { createAcademyScreen } = await import("../ui/screens/AcademyScreen");
      if (run !== navigationRun) return;
      mount(createAcademyScreen({
        ...shared,
        ...(route.groupId ? { initialGroupId: route.groupId } : {}),
        onHome: () => navigate({ type: "landing" }),
        onBack: () => goBack(),
        onStartLesson: startLesson,
        onStartPlacement: () => navigate({ type: "academy-placement" }),
        onOpenCountry: openCountry,
        onOpenAtlas: () => navigate({ type: "atlas" }),
        onGroupChange: (groupId) => {
          const next: AppRoute = { type: "academy", ...(groupId ? { groupId } : {}) };
          const current = historyState();
          window.history.replaceState({ route: next, idx: current?.idx ?? 0, ...(current?.prev ? { prev: current.prev } : {}) } satisfies HistoryState, "", buildRouteUrl(next, window.location));
        },
      }));
      return;
    }
    if (route.type === "academy-lesson") {
      const { createLessonScreen } = await import("../ui/screens/LessonScreen");
      if (run !== navigationRun) return;
      mount(createLessonScreen({ ...shared, lessonId: route.lessonId, onExit: exitToAcademy, onStartLesson: startLesson, onOpenCountry: openCountry }));
      return;
    }
    if (route.type === "academy-placement") {
      const { createPlacementScreen } = await import("../ui/screens/PlacementScreen");
      if (run !== navigationRun) return;
      mount(createPlacementScreen({ ...shared, onDone: exitToAcademy, onStartLesson: startLesson }));
      return;
    }
    const { createCountryProfileScreen } = await import("../ui/screens/CountryProfileScreen");
    if (run !== navigationRun) return;
    mount(createCountryProfileScreen({
      ...shared,
      code: route.code,
      onBack: () => goBack(),
      onHome: () => navigate({ type: "landing" }),
      onOpenCountry: openCountry,
      onFlipCountry: (code) => navigate({ type: "country-profile", code: code.toUpperCase() }, { replace: true }),
      onStartLesson: startLesson,
      onOpenAcademy: openAcademy,
      onOpenAtlas: () => returnTo({ type: "atlas" }),
    }));
  }

  /** Learn → Atlas: the index of every country (lazy: it carries the profile data). */
  async function startAtlas(): Promise<void> {
    const run = navigationRun;
    mount(createLoadingScreen("Opening the atlas…"));
    const { createAtlasScreen } = await import("../ui/screens/AtlasScreen");
    if (run !== navigationRun) return;
    mount(createAtlasScreen({ shell, countryIndex: options.countryIndex, progressStore: academyProgress, onOpenAcademy: () => navigate({ type: "academy" }) }));
  }

  /** Leaderboards. Picking a board replaces the URL, it doesn't push. */
  async function startLeaderboards(mode?: GameModeId, variant?: string): Promise<void> {
    const run = navigationRun;
    const { createLeaderboardsScreen } = await import("../ui/screens/LeaderboardsScreen");
    if (run !== navigationRun) return;
    mount(
      createLeaderboardsScreen({
        shell,
        storage: options.storage,
        ...(mode ? { mode } : {}),
        ...(variant ? { variant } : {}),
        onSelect: (nextMode, nextVariant) => replaceRoute({ type: "leaderboards", mode: nextMode, ...(nextVariant ? { variant: nextVariant } : {}) }),
      }),
    );
  }

  function navigate(route: AppRoute, navigateOptions?: NavigateOptions): void {
    // Already playing the daily: re-selecting it resumes in place rather than restarting it.
    if (route.type === "daily-challenge" && navigateOptions?.push !== false && activeDailyScreen !== null && activeScreen === activeDailyScreen) return;
    navigationRun += 1;
    trackRoute(route);
    document.title = routeTitle(route);
    if (navigateOptions?.replace) replaceRoute(route);
    else if (navigateOptions?.push !== false) pushRoute(route);
    if (route.type === "landing") {
      mount(createLandingScreen({
        shell, storage: options.storage, countryIndex: options.countryIndex, academyProgress,
        onOpenGroup: (groupId) => navigate({ type: "academy", groupId }),
      }));
      return;
    }
    if (route.type === "games") {
      mount(createGamesScreen({ shell, storage: options.storage, countryIndex: options.countryIndex }));
      return;
    }
    if (route.type === "solo-game") {
      runNavigation(startSolo(route.categoryIds, route.continueSaved ?? false, route.flagPool, route.run === "timed" ? "timed" : "practice"));
      return;
    }
    const leavingSolo = recordSoloSession(lastSoloState);
    lastSoloState = null;
    if (route.type === "leaderboards") {
      runNavigation(startLeaderboards(route.mode, route.variant));
      return;
    }
    // `flag-gallery` is the legacy name for the Atlas (`?view=flags`).
    if (route.type === "atlas" || route.type === "flag-gallery") {
      runNavigation(startAtlas());
      return;
    }
    if (route.type === "daily-challenge") {
      runNavigation(startDailyChallenge(dailyStartsNow));
      dailyStartsNow = false;
      return;
    }
    if (route.type === "daily-practice") {
      runNavigation(startDailyPractice(route.date));
      return;
    }

    if (route.type === "country-guessing") {
      runNavigation(startCountryGuessing(route.mode ?? "name-all", route.run === "timed" ? "timed" : "practice", route.continent));
      return;
    }
    if (route.type === "streetview-country") {
      runNavigation(startStreetViewCountry());
      return;
    }
    if (route.type === "geoguessr") {
      runNavigation(startGeoGuessr());
      return;
    }
    if (route.type === "map-tap") {
      runNavigation(startMapTap(route.run === "timed" ? "timed" : "practice"));
      return;
    }
    if (route.type === "worldsplit") {
      runNavigation(startWorldSplit());
      return;
    }
    if (route.type === "flyover") {
      runNavigation(startFlyover());
      return;
    }
    if (route.type === "overland") {
      runNavigation(startOverland(route.daily === true));
      return;
    }
    if (route.type === "mystery") {
      runNavigation(startMystery(route.daily === true));
      return;
    }
    if (route.type === "multiplayer") {
      // A quick-create link makes one room; afterwards the entry is the plain lobby, so Back/Forward
      // or a refresh (after leaving the room) never opens a second one.
      if (route.create) replaceRoute({ type: "multiplayer" });
      runNavigation(startMultiplayer(route.joinCode, route.create ? (route.invite ? { inviteUserId: route.invite } : {}) : undefined));
      return;
    }
    if (route.type === "stats") {
      // Await the record so the just-finished run appears in the freshly fetched stats.
      const run = navigationRun;
      mount(createLoadingScreen("Gathering your discoveries…"));
      runNavigation(Promise.all([leavingSolo, import("../ui/screens/StatsScreen")]).then(([, { createStatsScreen }]) => {
        if (run !== navigationRun) return;
        const initialTab = pendingStatsTab;
        pendingStatsTab = "stats";
        mount(createStatsScreen({ shell, storage: options.storage, initialTab, onFriends: () => navigate({ type: "friends" }) }));
      }));
      return;
    }

    if (route.type === "friends") {
      runNavigation(startFriends(route.username));
      return;
    }

    if (route.type === "academy" || route.type === "academy-lesson" || route.type === "academy-placement" || route.type === "country-profile") {
      runNavigation(startAcademyScreen(route));
    }
  }

  async function startFriends(username?: string): Promise<void> {
    const run = navigationRun;
    const { createFriendsScreen } = await import("../ui/screens/FriendsScreen");
    if (run !== navigationRun) return;
    mount(createFriendsScreen({ shell,
      onOpenTab: (tab) => {
        pendingStatsTab = tab;
        navigate({ type: "stats" });
      },
      ...(username ? { initialUsername: username } : {}),
      getCurrentUsername: () => authControls.getUser()?.displayName ?? null,
      onInviteToGame: (friend) => navigate({ type: "multiplayer", create: true, invite: friend.id }),
      appOrigin: window.location.origin,
      subscribe: (listener) => social.subscribe((message: SocialServerMessage) => {
        if (message.type !== "GAME_INVITE") listener();
      }),
    }));
  }

  // Surface incoming game invites as a dismissible toast anywhere in the app.
  function showGameInvite(fromUsername: string, roomCode: string): void {
    const join = el("button", { className: "primary-action", text: "Join", attrs: { type: "button" } });
    const dismiss = el("button", { className: "ghost-action", text: "Dismiss", attrs: { type: "button" } });
    const toast = el("div", {
      className: "game-invite-toast",
      children: [el("span", { className: "invite-toast-text", text: `${fromUsername} invited you to a game` }), join, dismiss],
    });
    const close = () => { clearTimeout(timer); toast.remove(); };
    const timer = setTimeout(close, 30000);
    join.addEventListener("click", () => {
      close();
      // Joining leaves any room you're in (or a lesson in progress); ask first.
      void confirmLeaveActiveScreen().then((leave) => { if (leave) navigate({ type: "multiplayer", joinCode: roomCode }); });
    });
    dismiss.addEventListener("click", close);
    options.root.append(toast);
  }

  social.subscribe((message) => {
    if (message.type === "GAME_INVITE") showGameInvite(message.from.username, message.roomCode);
  });

  return {
    start: () => {
      const initialRoute = routeFromLocation(window.location) ?? { type: "landing" };
      const initialHash = initialRoute.type === "landing" && ["#games", "#landing-title"].includes(window.location.hash) ? window.location.hash : "";
      window.history.replaceState({ route: initialRoute, idx: 0 } satisfies HistoryState, "", `${buildRouteUrl(initialRoute, window.location)}${initialHash}`);
      rememberEntry();
      // Back/Forward out of a screen that would lose something (a multiplayer room, a lesson)
      // asks first. The browser has already moved, so the page's entry goes back while it asks.
      let leaveConfirmed = false;
      window.addEventListener("popstate", (event) => {
        const state = event.state as Partial<HistoryState> | null;
        // Native in-page anchors keep the landing page mounted and preserve scrolling.
        if (!state?.route && !window.location.search && activeScreen?.element.classList.contains("landing-screen-shell")) return;
        const message = activeScreen?.element.dataset.leaveConfirm;
        if (message && !leaveConfirmed && shownEntry) {
          window.history.pushState(shownEntry.state, "", shownEntry.url);
          void shellConfirmDialog(message, { confirmLabel: "Leave", cancelLabel: "Stay" }).then((leave) => {
            if (!leave) return;
            leaveConfirmed = true;
            window.history.back();
          });
          return;
        }
        leaveConfirmed = false;
        navigate(state?.route ?? routeFromLocation(window.location) ?? { type: "landing" }, { push: false });
        rememberEntry();
      });
      navigate(initialRoute, { push: false });
    },
    navigate,
  };
}
