import type { FinalResult, GeoGuessrRoundResult, PlayerId, PublicRoomState, PublicRoundState } from "../../core/multiplayer";
import type { LngLatPoint } from "../../core/maptap/distance";
import { el } from "../dom/createElement";
import { playerColor } from "../dom/palette";
import { shellIcon } from "../shell/icons";
import "../../styles/street.css";
import { createGeoGuessMap } from "./GeoGuessMap";
import { createLanes, createRoundClock, createSkipVote, formatPoints, roundLabel } from "./roomRound";

interface StreetViewPrompt {
  readonly asset?: string;
  readonly lat: number;
  readonly lng: number;
  readonly heading: number;
  readonly pitch: number;
  readonly fov: number;
}

export interface GeoGuessrMultiplayerReveal {
  readonly countryName: string;
  readonly targetLat: number;
  readonly targetLng: number;
  readonly results: readonly GeoGuessrRoundResult[];
}

export interface MultiplayerGeoGuessrGameViewState {
  readonly room: PublicRoomState;
  readonly localPlayerId: PlayerId | null;
  readonly round: PublicRoundState | null;
  readonly reveal: GeoGuessrMultiplayerReveal | null;
  readonly finalResults: readonly FinalResult[] | null;
  readonly feedback: string;
  readonly canSubmit: boolean;
}

export interface MultiplayerGeoGuessrGameViewOptions {
  readonly signal: AbortSignal;
  readonly onGuess: (lat: number, lng: number) => void;
  readonly onSkip: () => void;
}

export interface MultiplayerGeoGuessrGameView {
  readonly element: HTMLElement;
  readonly update: (state: MultiplayerGeoGuessrGameViewState) => void;
  readonly destroy: () => void;
}

function googleMapsEmbedApiKey(): string {
  const env = (import.meta as ImportMeta & { readonly env?: { readonly VITE_GOOGLE_MAPS_EMBED_API_KEY?: string } }).env;
  return env?.VITE_GOOGLE_MAPS_EMBED_API_KEY?.trim() ?? "";
}

function parsePrompt(value: string): StreetViewPrompt | null {
  try {
    const parsed = JSON.parse(value) as Partial<StreetViewPrompt>;
    if (typeof parsed.asset === "string" && /^\/api\/game-assets\/[a-f0-9]{48}$/.test(parsed.asset)) return parsed as StreetViewPrompt;
    if (![parsed.lat, parsed.lng, parsed.heading, parsed.pitch, parsed.fov].every((item) => typeof item === "number" && Number.isFinite(item))) return null;
    return parsed as StreetViewPrompt;
  } catch {
    return null;
  }
}

function streetViewUrl(apiKey: string, prompt: StreetViewPrompt): string {
  const params = new URLSearchParams({
    key: apiKey,
    location: `${prompt.lat},${prompt.lng}`,
    heading: String(prompt.heading),
    pitch: String(prompt.pitch),
    fov: String(prompt.fov),
    radius: "1000",
    source: "outdoor",
  });
  return `https://www.google.com/maps/embed/v1/streetview?${params.toString()}`;
}

function formatDistance(distanceKm: number | null): string {
  if (distanceKm === null) return "—";
  if (distanceKm < 1) return `${Math.max(1, Math.round(distanceKm * 1000)).toLocaleString()} m`;
  if (distanceKm < 10) return `${distanceKm.toFixed(1)} km`;
  return `${Math.round(distanceKm).toLocaleString()} km`;
}

export function createMultiplayerGeoGuessrGameView(options: MultiplayerGeoGuessrGameViewOptions): MultiplayerGeoGuessrGameView {
  const apiKey = googleMapsEmbedApiKey();
  let pendingGuess: LngLatPoint | null = null;
  let hasGuessed = false;
  let renderedRoundKey: string | null = null;
  let renderedRevealKey: string | null = null;

  const streetViewFrame = el("iframe", {
    className: "geo-panorama",
    attrs: { title: "Street View of the place to find", loading: "eager", referrerpolicy: "no-referrer-when-downgrade", allowfullscreen: "true" },
  });
  const streetImage = el("img", { className: "geo-panorama", attrs: { alt: "Street View of the place to find" } }) as HTMLImageElement;
  let asset = "";
  let turn = 0;
  const look = el("div", { className: "mp-look" });
  for (const [text, delta] of [["Look left", 270], ["Look right", 90]] as const) {
    const control = el("button", { className: "shell-btn shell-btn-quiet", text, attrs: { type: "button" } });
    control.addEventListener("click", () => { turn = (turn + delta) % 360; streetImage.src = `${asset}?turn=${turn}`; }, { signal: options.signal });
    look.append(control);
  }
  streetImage.hidden = true; look.hidden = true;
  const missingKey = el("div", { className: "mp-no-street", children: [el("strong", { text: "Street View isn’t set up here" }), el("p", { text: "This room’s pictures can’t be shown." })] });
  const roundLine = el("p", { className: "round-line" });
  const title = el("h1", { text: "Where is this?" });
  const statusText = el("p", { className: "geoguessr-mp-status", attrs: { role: "status" } });
  const submitButton = el("button", { className: "primary-action geoguessr-submit", text: "Place a pin first", attrs: { type: "button" } });
  const skip = createSkipVote(options.onSkip);
  const resultList = el("ul", { className: "result-list" });
  const scoreList = el("ol", { className: "score-list", attrs: { "aria-label": "Scores" } });
  const clock = createRoundClock();

  const map = createGeoGuessMap({
    signal: options.signal,
    onGuessChange: (point) => {
      if (hasGuessed) return;
      pendingGuess = point;
      submitButton.textContent = "Make this my guess";
      submitButton.disabled = false;
    },
  });
  const mapPanel = el("div", { className: "mp-geo-map", children: [map.element] });
  const element = el("div", {
    className: "mp-round is-geo",
    children: [
      clock.element,
      el("div", {
        className: "play-layout",
        children: [
          el("div", { className: "mp-street", children: [streetViewFrame, streetImage, look, missingKey] }),
          el("section", { className: "mp-geo-panel", children: [el("div", { children: [roundLine, title, statusText] }), resultList, mapPanel, el("div", { className: "mp-geo-actions", children: [submitButton, skip.element] })] }),
        ],
      }),
      scoreList,
    ],
  });

  submitButton.addEventListener("click", () => {
    if (!pendingGuess || hasGuessed) return;
    hasGuessed = true;
    submitButton.disabled = true;
    map.setAcceptingGuesses(false);
    options.onGuess(pendingGuess.lat, pendingGuess.lng);
  }, { signal: options.signal });

  function playerColors(room: PublicRoomState): Map<PlayerId, string> {
    return new Map(room.players.map((player, index) => [player.id, playerColor(index)]));
  }

  function renderRoundResults(room: PublicRoomState, reveal: GeoGuessrMultiplayerReveal, localPlayerId: PlayerId | null): void {
    const colors = playerColors(room);
    resultList.replaceChildren(...reveal.results.map((result) => {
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
    }));
  }

  return {
    element,
    update(state) {
      const { room, localPlayerId, round, reveal, finalResults, feedback, canSubmit } = state;
      const visibleRound = round ?? room.round;
      const roundKey = visibleRound ? `${room.roomCode}:${visibleRound.roundNumber}:${visibleRound.startedAt}` : null;
      const revealKey = reveal ? `${room.roomCode}:${visibleRound?.roundNumber ?? 0}:${reveal.targetLat}:${reveal.targetLng}` : null;

      if (roundKey !== renderedRoundKey) {
        renderedRoundKey = roundKey;
        renderedRevealKey = null;
        pendingGuess = null;
        hasGuessed = false;
        submitButton.textContent = "Place a pin first";
        resultList.replaceChildren();
        element.classList.remove("is-revealed");
        map.reset();
        const prompt = visibleRound?.prompt.kind === "geoguessr-streetview" ? parsePrompt(visibleRound.prompt.value) : null;
        streetImage.hidden = true; look.hidden = true;
        if (prompt?.asset) {
          asset = prompt.asset; turn = 0;
          streetViewFrame.hidden = true; missingKey.hidden = true;
          streetImage.hidden = false; look.hidden = false; streetImage.src = asset;
        } else if (apiKey && prompt) {
          streetViewFrame.hidden = false;
          missingKey.hidden = true;
          streetViewFrame.src = streetViewUrl(apiKey, prompt);
        } else {
          streetViewFrame.hidden = true;
          missingKey.hidden = Boolean(apiKey);
        }
      }

      submitButton.disabled = !canSubmit || hasGuessed || pendingGuess === null;
      map.setAcceptingGuesses(canSubmit && !hasGuessed && !reveal);
      const best = reveal?.results[0];
      const won = Boolean(best?.guess && best.playerId === localPlayerId);
      roundLine.replaceChildren(
        ...(won ? [shellIcon("check", 18, 2.5)] : []),
        document.createTextNode(!reveal ? roundLabel(room, visibleRound?.roundNumber) : best?.guess ? `${won ? "You were" : `${best.name} was`} closest` : "Nobody placed a pin"),
      );
      roundLine.classList.toggle("is-won", won);
      title.textContent = reveal ? reveal.countryName : finalResults ? "Game over" : "Where is this?";
      statusText.textContent = reveal ? "" : hasGuessed ? "Your pin is in. Waiting for the others." : canSubmit ? "Look around, then put your pin on the map." : feedback;
      statusText.hidden = statusText.textContent === "";
      submitButton.hidden = !canSubmit || hasGuessed || reveal !== null;
      skip.update(room, localPlayerId, canSubmit && reveal === null);

      if (reveal && revealKey !== renderedRevealKey) {
        renderedRevealKey = revealKey;
        const colors = playerColors(room);
        map.reveal(
          { lat: reveal.targetLat, lng: reveal.targetLng },
          reveal.results.filter((result) => result.guess !== null).map((result) => ({ ...result.guess!, label: result.name, color: colors.get(result.playerId) ?? "#888" })),
        );
        element.classList.add("is-revealed");
        renderRoundResults(room, reveal, localPlayerId);
        requestAnimationFrame(map.resize);
      }

      if (finalResults) {
        resultList.replaceChildren(...finalResults.map((result) => el("li", { className: "round-result", text: `${result.rank}. ${result.name}, ${formatPoints(result.score)}` })));
      }
      scoreList.replaceChildren(...createLanes(room, localPlayerId, playerColors(room)));
      clock.follow(room);
    },
    destroy: clock.stop,
  };
}
