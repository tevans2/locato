import type { FinalResult, PlayerId, PublicRoomState, PublicRoundState, RoundResult } from "../../core/multiplayer";
import { isCorrectAnswer, type Country, type CountryIndex } from "../../core/countries";
import type { WorldCountryFeature } from "../../core/map";
import { createGuessSubmit, createMapFold } from "../components/mapQuestion";
import { el } from "../dom/createElement";
import { createClue } from "../dom/renderPrompt";
import { createWorldMapView, setWorldMapTargetCountry } from "../dom/renderWorldMap";
import { createFlagColorRevealView } from "../dom/renderFlagColorReveal";
import { playTick } from "../dom/sfx";
import { createLanes, createRoundClock, createSkipVote, formatPoints, roundLabel } from "../components/roomRound";
import { shellIcon } from "../shell/icons";
import { bindKeyboardAwareInput, reopenKeyboard } from "../dom/mobileKeyboard";

export interface MultiplayerGameViewState {
  readonly room: PublicRoomState;
  readonly localPlayerId: PlayerId | null;
  readonly round: PublicRoundState | null;
  readonly roundResult: { readonly answer: string; readonly results: readonly RoundResult[] } | null;
  readonly finalResults: readonly FinalResult[] | null;
  readonly feedback: string;
  readonly canSubmit: boolean;
}

export interface MultiplayerGameView {
  readonly element: HTMLElement;
  readonly answerInput: HTMLInputElement;
  readonly submitButton: HTMLButtonElement;
  readonly update: (state: MultiplayerGameViewState) => void;
  readonly destroy: () => void;
}

export interface MultiplayerGameViewOptions {
  readonly countryIndex: CountryIndex;
  readonly worldCountryFeatures: readonly WorldCountryFeature[];
  readonly onSubmit: (answer: string) => void;
  readonly onSkip: () => void;
}

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}

/** Who took the round: "Ana got it in 4.2 s, 128 points" (or that nobody did). */
function whoTookIt(results: readonly RoundResult[], localPlayerId: PlayerId | null): string {
  const winner = results.find((result) => result.correct);
  if (!winner) return "Nobody got it";
  return `${winner.playerId === localPlayerId ? "You" : winner.name} got it${winner.elapsedMs !== null ? ` in ${formatSeconds(winner.elapsedMs)}` : ""}, ${winner.points} points`;
}

/** What everyone else had said by the end. */
function createResultRows(results: readonly RoundResult[], localPlayerId: PlayerId | null): readonly HTMLElement[] {
  return results.map((result) =>
    el("li", {
      className: "round-result",
      children: [
        el("span", { className: "round-result-name", text: result.playerId === localPlayerId ? "You" : result.name }),
        el("span", { className: "round-result-guess", text: result.guess ? `said ${result.guess}` : "didn’t guess" }),
      ],
    }),
  );
}

/** What each kind of clue asks. */
function questionFor(prompt: PublicRoundState["prompt"]): string {
  switch (prompt.kind) {
    case "map-click":
      return `Find ${prompt.value}`;
    case "flag-colors":
      return "Whose flag is hiding?";
    case "text":
      return /^[A-Z]{2,3}$/.test(prompt.value) ? "Which country has this code?" : "Whose capital is this?";
    case "image":
      return "presentation" in prompt && prompt.presentation === "shape" || prompt.value.includes("country-shapes/") ? "Which country is this?" : "Whose flag is this?";
    default:
      return "Which country is this?";
  }
}

function createFinalRows(results: readonly FinalResult[]): readonly HTMLElement[] {
  return results.map((result) =>
    el("li", {
      className: "round-result",
      text: `${result.rank}. ${result.name}, ${formatPoints(result.score)}`,
    }),
  );
}

function countryForGuess(index: CountryIndex, answer: string): Country | null {
  for (const country of index.countries) {
    if (isCorrectAnswer(index, country.id, answer)) return country;
  }
  return null;
}

export function createMultiplayerGameView(options: MultiplayerGameViewOptions): MultiplayerGameView {
  const clock = createRoundClock(playTick);
  const flagSlot = el("div", { className: "flag-slot multiplayer-flag-slot" });
  const roundLine = el("p", { className: "round-line" });
  const fold = createMapFold();
  const roundTitle = el("h1", { text: "Get ready" });
  const feedback = el("p", { className: "feedback multiplayer-feedback", attrs: { role: "status" } });
  const resultList = el("ul", { className: "result-list" });
  const scoreList = el("ol", { className: "score-list", attrs: { "aria-label": "Scores" } });
  const answerInput = el("input", {
    attrs: { type: "text", autocomplete: "off", autocapitalize: "words", spellcheck: "false", placeholder: "Type the country name" },
  });
  const submitButton = createGuessSubmit();
  const skip = createSkipVote(options.onSkip);
  const answerForm = el("form", {
    className: "guess-form multiplayer-answer-form",
    children: [el("label", { text: "Your answer" }), el("div", { className: "input-row", children: [answerInput, submitButton] })],
  });
  let allowMapClickSubmit = false;
  const mapView = createWorldMapView(options.worldCountryFeatures, options.countryIndex, {
    onCountryClick: (countryId) => {
      if (!allowMapClickSubmit) return;
      const country = options.countryIndex.byId[countryId];
      if (!country || answerInput.disabled) return;
      options.onSubmit(country.code);
    },
  });
  mapView.element.classList.add("multiplayer-map-panel");
  const flagColorReveal = createFlagColorRevealView();
  let activeFlagColorRoundKey: string | null = null;
  let activeFlagColorPromptSrc: string | null = null;
  let resetMapHighlightRoundKey: string | null = null;

  function showMap(): void {
    if (flagSlot.firstElementChild !== mapView.element) flagSlot.replaceChildren(mapView.element);
  }

  let shownClue = "";
  /** A clue is drawn once a round: the room sends a new snapshot for every guess anyone makes. */
  function showClue(key: string, prompt: { readonly kind: string; readonly value: string; readonly presentation?: "shape" | "flag-colors" }): void {
    const next = `${key}:${prompt.value}`;
    if (next === shownClue && flagSlot.firstElementChild?.classList.contains("mp-clue")) return;
    shownClue = next;
    const clue = createClue({ kind: prompt.kind === "text" ? "text" : "image", value: prompt.value, ...(prompt.presentation ? { presentation: prompt.presentation } : {}) });
    clue.classList.add("mp-clue");
    flagSlot.replaceChildren(clue);
  }

  let renderedRoundKey: string | null = null;
  let focusedRoundKey: string | null = null;
  answerForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const answer = answerInput.value.trim();
    // Read-only between rounds (see update): the box keeps focus, but there's nothing to answer.
    if (!answer || answerInput.readOnly) return;
    if (activeFlagColorPromptSrc) {
      const guessedCountry = countryForGuess(options.countryIndex, answer);
      if (guessedCountry) flagColorReveal.addGuess(guessedCountry.flagSrc);
    }
    options.onSubmit(answer);
    answerInput.value = "";
  });

  const element = el("div", {
    className: "mp-round",
    children: [
      clock.element,
      el("div", {
        className: "play-layout",
        attrs: { "data-map-stage": "" },
        children: [
          el("section", { className: "flag-card", attrs: { "aria-label": "Clue" }, children: [flagSlot] }),
          el("section", {
            className: "answer-panel",
            attrs: { "data-map-card": "" },
            children: [
              el("div", { className: "panel-top", children: [roundLine, el("div", { className: "panel-title", children: [roundTitle, fold.button] })] }),
              answerForm,
              el("div", { className: "panel-rest", children: [feedback, resultList, el("div", { className: "round-tools", children: [skip.element] })] }),
            ],
          }),
        ],
      }),
      scoreList,
    ],
  });

  // Phones: keep the prompt and the answer box in view with the keyboard up, and let one tap on
  // Submit answer (mobileKeyboard.ts).
  const keyboard = new AbortController();
  bindKeyboardAwareInput(element, answerInput, keyboard.signal);

  return {
    element,
    answerInput,
    submitButton,
    update: (state) => {
      const visibleRound = state.round ?? state.room.round;
      const roundKey = visibleRound ? `${state.room.roomCode}:${visibleRound.roundNumber}:${visibleRound.startedAt}:${visibleRound.prompt.kind}:${visibleRound.prompt.value}` : null;
      const isMapClickRound = visibleRound?.prompt.kind === "map-click";
      const isMapHighlightRound = visibleRound?.prompt.kind === "map-highlight";
      const isFlagColorRound = visibleRound?.prompt.kind === "flag-colors";
      const isNewRound = roundKey !== null && roundKey !== renderedRoundKey;
      if (isNewRound || state.roundResult || !visibleRound) fold.expand();
      if (isNewRound) {
        answerInput.value = "";
      }
      renderedRoundKey = roundKey;
      allowMapClickSubmit = isMapClickRound && state.canSubmit;

      const intermission = state.room.status === "round-result";
      const over = state.room.status === "complete";
      const revealed = state.roundResult;
      const taken = revealed?.results.some((result) => result.correct && result.playerId === state.localPlayerId) ?? false;
      element.classList.toggle("is-on-map", isMapClickRound || isMapHighlightRound);
      element.classList.toggle("is-round-over", intermission);
      roundLine.replaceChildren(...(taken ? [shellIcon("check", 18, 2.5)] : []), document.createTextNode(revealed ? whoTookIt(revealed.results, state.localPlayerId) : roundLabel(state.room, visibleRound?.roundNumber)));
      roundLine.classList.toggle("is-won", taken);
      roundTitle.textContent = over ? "Game over" : revealed ? revealed.answer : visibleRound ? questionFor(visibleRound.prompt) : "Get ready";
      feedback.textContent = state.feedback;
      skip.update(state.room, state.localPlayerId, state.canSubmit);
      // Between rounds the box goes read-only rather than disabled: disabling blurs it, which drops
      // a phone keyboard every round (and iOS won't reopen it from the next round's focus()).
      answerInput.disabled = state.room.status === "complete";
      answerInput.readOnly = !state.canSubmit;
      answerInput.setAttribute("aria-disabled", String(!state.canSubmit));
      answerInput.placeholder = state.canSubmit ? "Type the country name" : over ? "Game over" : "Next one coming up";
      submitButton.disabled = !state.canSubmit;
      answerForm.hidden = isMapClickRound;
      mapView.element.classList.toggle("is-disabled", !state.canSubmit);
      mapView.element.classList.toggle("is-click-country-mode", allowMapClickSubmit);
      // Focus the first time a round becomes submittable, not on round identity alone: the
      // ROUND_STARTED/GAME_STARTED frame arrives while status is still round-result/lobby
      // (canSubmit false), and the playing snapshot follows separately. Keying focus off
      // canSubmit handles that split, and once-per-round avoids stealing the caret mid-type.
      // A phone keyboard went down during the break (the box was read-only) while the box stayed
      // selected: reopenKeyboard brings it back where the browser allows it.
      if (state.canSubmit && !isMapClickRound && roundKey !== null && roundKey !== focusedRoundKey) {
        reopenKeyboard(answerInput);
        focusedRoundKey = roundKey;
      }

      if (visibleRound) {
        if (!isFlagColorRound) {
          activeFlagColorRoundKey = null;
          activeFlagColorPromptSrc = null;
        }
        if (!isMapHighlightRound) {
          mapView.showAnonymousTarget(null);
          resetMapHighlightRoundKey = null;
        }
        if (visibleRound.prompt.kind === "image") {
          setWorldMapTargetCountry(mapView, null);
          showClue(`${roundKey}`, visibleRound.prompt);
        } else if (visibleRound.prompt.kind === "map-click") {
          setWorldMapTargetCountry(mapView, null);
          showMap();
        } else if (visibleRound.prompt.kind === "map-highlight") {
          setWorldMapTargetCountry(mapView, null);
          if (intermission) {
            mapView.showAnonymousTarget(null);
            if (roundKey !== null && resetMapHighlightRoundKey !== roundKey) {
              resetMapHighlightRoundKey = roundKey;
              mapView.resetView();
            }
          } else if (visibleRound.prompt.value.startsWith("{")) {
            try {
              const { paths } = JSON.parse(visibleRound.prompt.value) as { paths: [number, number][][] };
              mapView.showAnonymousTarget(roundKey, paths);
            } catch { /* An unavailable clue does not reveal an answer. */ }
          } else {
            // Compatibility with existing practice fixtures / servers.
            const countryId = options.countryIndex.byCode.get(visibleRound.prompt.value.toUpperCase())?.id ?? null;
            setWorldMapTargetCountry(mapView, countryId);
            if (countryId !== null) mapView.focusCountry(countryId);
          }
          showMap();
        } else if (visibleRound.prompt.kind === "flag-colors") {
          setWorldMapTargetCountry(mapView, null);
          if (intermission && !visibleRound.prompt.value.startsWith("/api/game-assets/")) {
            // The round is over and the server has dropped its masked art, leaving the real flag path:
            // show the whole flag rather than an unrevealed local canvas.
            activeFlagColorRoundKey = null;
            activeFlagColorPromptSrc = null;
            showClue(`${roundKey}`, visibleRound.prompt);
          } else if (visibleRound.prompt.value.startsWith("/api/game-assets/")) {
            showClue(`${roundKey}`, visibleRound.prompt);
          } else {
            if (activeFlagColorRoundKey !== roundKey || activeFlagColorPromptSrc !== visibleRound.prompt.value) {
              activeFlagColorRoundKey = roundKey;
              activeFlagColorPromptSrc = visibleRound.prompt.value;
              flagColorReveal.reset(visibleRound.prompt.value);
            }
            if (flagSlot.firstElementChild !== flagColorReveal.element) {
              flagSlot.replaceChildren(flagColorReveal.element);
            }
          }
        } else {
          setWorldMapTargetCountry(mapView, null);
          showClue(`${roundKey}`, visibleRound.prompt);
        }
      } else {
        setWorldMapTargetCountry(mapView, null);
        activeFlagColorRoundKey = null;
        activeFlagColorPromptSrc = null;
        flagSlot.replaceChildren();
      }

      clock.follow(state.room);

      if (state.finalResults) resultList.replaceChildren(...createFinalRows(state.finalResults));
      else if (state.roundResult) {
        resultList.replaceChildren(
          // The line above says who took it; these are everyone else's last guess.
          ...createResultRows(state.roundResult.results.filter((result) => !result.correct), state.localPlayerId),
        );
      } else resultList.replaceChildren();
      resultList.hidden = resultList.childElementCount === 0;
      feedback.hidden = state.roundResult !== null && !state.finalResults;

      scoreList.replaceChildren(...createLanes(state.room, state.localPlayerId));
      const bumpWinner = state.roundResult?.results.find((result) => result.correct);
      if (bumpWinner) scoreList.querySelector(`[data-player-id="${bumpWinner.playerId}"]`)?.classList.add("score-bump");
    },
    destroy: () => {
      mapView.destroy();
      clock.stop();
      keyboard.abort();
    },
  };
}
