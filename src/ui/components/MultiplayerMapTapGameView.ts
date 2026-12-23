import type { FinalResult, MapTapRoundResult, PlayerId, PublicRoomState, PublicRoundState } from "../../core/multiplayer";
import { fetchWikipediaSummary } from "../../core/maptap/wikipedia";
import { createMapFold } from "./mapQuestion";
import { el } from "../dom/createElement";
import { createPinMap } from "./PinMap";
import { createMapTapInfoOverlay } from "./MapTapInfoOverlay";
import { playerColor } from "../dom/palette";
import { shellIcon } from "../shell/icons";
import { createLanes, createRoundClock, createSkipVote, formatPoints, roundLabel } from "./roomRound";

export interface MapTapMultiplayerReveal {
  readonly targetName: string;
  readonly targetLat: number;
  readonly targetLng: number;
  readonly wikiSlug: string;
  readonly results: readonly MapTapRoundResult[];
}

export interface MultiplayerMapTapGameViewState {
  readonly room: PublicRoomState;
  readonly localPlayerId: PlayerId | null;
  readonly round: PublicRoundState | null;
  readonly reveal: MapTapMultiplayerReveal | null;
  readonly finalResults: readonly FinalResult[] | null;
  readonly feedback: string;
  readonly canSubmit: boolean;
}

export interface MultiplayerMapTapGameViewOptions {
  readonly signal: AbortSignal;
  readonly onGuess: (lat: number, lng: number) => void;
  readonly onSkip: () => void;
}

export interface MultiplayerMapTapGameView {
  readonly element: HTMLElement;
  readonly update: (state: MultiplayerMapTapGameViewState) => void;
  readonly destroy: () => void;
}

function formatDistance(km: number | null): string {
  if (km === null) return "—";
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${Math.round(km).toLocaleString()} km`;
}

function formatCategory(category: string): string {
  if (category === "poi") return "natural wonder";
  if (category === "mountain-range") return "mountain range";
  if (category === "ocean") return "ocean or sea";
  return category;
}

function parsePromptValue(value: string): { name: string; category: string; difficulty: string } | null {
  try {
    return JSON.parse(value) as { name: string; category: string; difficulty: string };
  } catch {
    return null;
  }
}

export function createMultiplayerMapTapGameView(options: MultiplayerMapTapGameViewOptions): MultiplayerMapTapGameView {
  let hasGuessed = false;
  let renderedRevealKey: string | null = null;
  let renderedRoundKey: string | null = null;
  let wikiAbortController: AbortController | null = null;

  const roundLine = el("p", { className: "round-line" });
  const fold = createMapFold();
  const promptTarget = el("h1", { className: "maptap-target", text: "Get ready" });
  const promptMeta = el("p", { className: "round-more maptap-prompt-meta" });
  const statusText = el("p", { className: "maptap-status", attrs: { role: "status" } });
  const clock = createRoundClock();
  const resultList = el("ul", { className: "result-list" });
  const scoreList = el("ol", { className: "score-list", attrs: { "aria-label": "Scores" } });
  const skip = createSkipVote(options.onSkip);
  const infoOverlay = createMapTapInfoOverlay();

  const map = createPinMap({
    signal: options.signal,
    onGuess: (point) => {
      if (!hasGuessed) {
        hasGuessed = true;
        map.setAcceptingGuesses(false);
        options.onGuess(point.lat, point.lng);
      }
    },
  });

  function createResultRows(results: readonly MapTapRoundResult[], localPlayerId: PlayerId | null, colors: ReadonlyMap<PlayerId, string>): readonly HTMLElement[] {
    return results.map((result) => {
      const row = el("li", {
        className: "round-result has-dot",
        children: [
          el("span", { className: "round-result-name", text: result.playerId === localPlayerId ? "You" : result.name }),
          el("span", { className: "round-result-guess", text: result.guess ? formatDistance(result.distanceKm) : "no pin" }),
          el("strong", { className: "round-result-points", text: formatPoints(result.score) }),
        ],
      });
      row.style.setProperty("--lane", colors.get(result.playerId) ?? "#5b7078");
      return row;
    });
  }

  const element = el("div", {
    className: "mp-round is-on-map multiplayer-maptap-layout",
    children: [
      clock.element,
      el("div", {
        className: "play-layout maptap-layout",
        attrs: { "data-map-stage": "" },
        children: [
          el("div", { className: "flag-card", children: [map.element] }),
          el("aside", {
            className: "map-card",
            attrs: { "data-map-card": "" },
            children: [
              el("div", { className: "panel-title", children: [promptTarget, fold.button] }),
              el("div", { className: "card-note mp-target-detail", children: [roundLine, promptMeta] }),
              el("div", { className: "round-tools", children: [skip.element] }),
              statusText, resultList, infoOverlay.element,
            ],
          }),
        ],
      }),
      scoreList,
    ],
  });

  return {
    element,
    update(state) {
      const { room, localPlayerId, round, reveal, finalResults, feedback, canSubmit } = state;
      const playerColors = new Map(room.players.map((player, index) => [player.id, playerColor(index)]));
      const visibleRound = round ?? room.round;
      const roundKey = visibleRound ? `${room.roomCode}:${visibleRound.roundNumber}:${visibleRound.startedAt}` : null;
      const revealKey = reveal ? `${room.roomCode}:${reveal.targetName}:${reveal.targetLat}` : null;

      // New round — reset state
      fold.button.hidden = !visibleRound || Boolean(reveal || finalResults);
      if (roundKey !== renderedRoundKey || fold.button.hidden) fold.expand();
      if (roundKey !== renderedRoundKey) {
        renderedRoundKey = roundKey;
        hasGuessed = false;
        renderedRevealKey = null;
        map.reset();
        map.setAcceptingGuesses(canSubmit);
        infoOverlay.hide();
        wikiAbortController?.abort();
        wikiAbortController = null;
        resultList.replaceChildren();
      }

      map.setAcceptingGuesses(canSubmit && !hasGuessed && !reveal);

      if (visibleRound) {
        const parsed = parsePromptValue(visibleRound.prompt.value);
        const name = parsed?.name ?? visibleRound.prompt.value;
        promptTarget.textContent = reveal ? reveal.targetName : `Find ${name}`;
        promptMeta.textContent = parsed ? `${formatCategory(parsed.category).replace(/^./, (letter) => letter.toUpperCase())}, ${parsed.difficulty}` : "";
      } else {
        promptTarget.textContent = finalResults ? "Game over" : "Get ready";
        promptMeta.textContent = "";
      }

      promptMeta.hidden = reveal !== null;
      const best = reveal?.results[0];
      const won = Boolean(best?.guess && best.playerId === localPlayerId);
      roundLine.replaceChildren(
        ...(won ? [shellIcon("check", 18, 2.5)] : []),
        document.createTextNode(!reveal ? roundLabel(room, visibleRound?.roundNumber) : best?.guess ? `${won ? "You were" : `${best.name} was`} closest` : "Nobody placed a pin"),
      );
      roundLine.classList.toggle("is-won", won);
      statusText.textContent = reveal ? "" : hasGuessed ? "Your pin is in. Waiting for the others." : canSubmit ? "Click where you think it is. One pin each." : feedback;
      statusText.hidden = statusText.textContent === "";
      resultList.hidden = !reveal && !finalResults;
      skip.update(room, localPlayerId, canSubmit && reveal === null);

      // Reveal — show markers + overlay once
      if (revealKey && revealKey !== renderedRevealKey) {
        renderedRevealKey = revealKey;
        const target = { lat: reveal!.targetLat, lng: reveal!.targetLng, name: reveal!.targetName };
        const guesses = reveal!.results
          .filter((r) => r.guess !== null)
          .map((r) => ({
            lat: r.guess!.lat,
            lng: r.guess!.lng,
            label: r.name,
            color: playerColors.get(r.playerId) ?? "#888",
          }));
        map.revealMultiplayer(target, guesses);

        wikiAbortController?.abort();
        wikiAbortController = new AbortController();
        void fetchWikipediaSummary(reveal!.wikiSlug, wikiAbortController.signal).then((summary) => {
          if (wikiAbortController?.signal.aborted) return;
          infoOverlay.show(reveal!.targetName, summary);
        });

        resultList.replaceChildren(...createResultRows(reveal!.results, localPlayerId, playerColors));
      }

      if (finalResults) {
        resultList.replaceChildren(
          ...finalResults.map((r) =>
            el("li", { className: "round-result", text: `${r.rank}. ${r.name}, ${formatPoints(r.score)}` }),
          ),
        );
      }

      scoreList.replaceChildren(...createLanes(room, localPlayerId, playerColors));
      clock.follow(room);
    },
    destroy() {
      clock.stop();
      map.destroy();
      wikiAbortController?.abort();
    },
  };
}
