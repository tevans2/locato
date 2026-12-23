import type { PlayerId, PublicRoomState } from "../../core/multiplayer";
import { getPlayerEmoji } from "../../core/auth/avatars";
import { el } from "../dom/createElement";

/** What every live game has in common: the clock along the top, the players along the bottom, the skip vote. */

export interface RoundClock {
  readonly element: HTMLElement;
  /** Follow the room's current phase. The server decides when it ends; this only shows it. */
  readonly follow: (room: PublicRoomState) => void;
  readonly stop: () => void;
}

/** A line that drains between server messages. `onSecond` hears the last three seconds of live play. */
export function createRoundClock(onSecond?: () => void): RoundClock {
  const fill = el("div", { className: "multiplayer-timer-fill" });
  const element = el("div", { className: "multiplayer-timer", attrs: { role: "presentation", hidden: "" }, children: [fill] });
  let from: number | null = null;
  let to: number | null = null;
  let resting = false;
  let handle: number | null = null;
  let heard: number | null = null;

  function draw(): void {
    if (from === null || to === null || to <= from) {
      element.hidden = true;
      return;
    }
    element.hidden = false;
    const left = to - Date.now();
    // Clamped, so a clock that disagrees with the server's can't run past either end.
    const fraction = Math.max(0, Math.min(1, left / (to - from)));
    fill.style.transform = `scaleX(${fraction})`;
    const second = Math.ceil(left / 1000);
    const closing = !resting && fraction > 0 && second >= 1 && second <= 3;
    element.classList.toggle("is-closing", closing);
    if (closing && second !== heard) {
      heard = second;
      onSecond?.();
    }
  }
  function loop(): void {
    draw();
    handle = requestAnimationFrame(loop);
  }
  function stop(): void {
    if (handle !== null) cancelAnimationFrame(handle);
    handle = null;
    element.hidden = true;
  }

  return {
    element,
    follow(room) {
      if (from !== room.phaseStartedAt) heard = null;
      from = room.phaseStartedAt;
      to = room.phaseEndsAt;
      resting = room.status === "round-result";
      element.classList.toggle("is-intermission", resting);
      if ((room.status === "playing" || resting) && to !== null) {
        draw();
        if (handle === null) handle = requestAnimationFrame(loop);
      } else stop();
    },
    stop,
  };
}

export const formatPoints = (value: number): string => new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);

/** Everyone's score, best first, each with a bar against the leader's. */
export function createLanes(room: PublicRoomState, localPlayerId: PlayerId | null, colours?: ReadonlyMap<PlayerId, string>): readonly HTMLElement[] {
  const players = [...room.players].sort((a, b) => b.score - a.score || b.correctAnswers - a.correctAnswers || a.name.localeCompare(b.name));
  const most = Math.max(1, players[0]?.score ?? 0);
  return players.map((player) => {
    const isYou = player.id === localPlayerId;
    const lane = el("li", {
      className: `score-row${isYou ? " is-local" : ""}${player.connected ? "" : " is-offline"}`,
      attrs: { "data-player-id": player.id },
      children: [
        el("span", { className: "score-emoji", text: getPlayerEmoji(player, isYou), attrs: { "aria-hidden": "true" } }),
        el("span", { className: "score-name", text: `${isYou ? "You" : player.name}${player.connected ? "" : ", offline"}` }),
        el("strong", { className: "score-value", text: formatPoints(player.score) }),
        el("i", { attrs: { "aria-hidden": "true" } }),
      ],
    });
    lane.style.setProperty("--v", String(Math.max(0, player.score) / most));
    const colour = colours?.get(player.id);
    if (colour) lane.style.setProperty("--lane", colour);
    return lane;
  });
}

/** A round is skipped once enough players ask for it. */
export function createSkipVote(onSkip: () => void): { readonly element: HTMLButtonElement; readonly update: (room: PublicRoomState, localPlayerId: PlayerId | null, open: boolean) => void } {
  const element = el("button", { className: "ghost-action multiplayer-skip-btn", text: "Skip", attrs: { type: "button" } });
  element.addEventListener("click", onSkip);
  return {
    element,
    update(room, localPlayerId, open) {
      const needed = Math.max(0, room.skipRequired);
      const votes = Math.min(room.skipVotes.length, needed);
      const voted = localPlayerId !== null && room.skipVotes.includes(localPlayerId);
      element.hidden = !open || needed === 0;
      element.disabled = !open || voted;
      element.textContent = needed > 1 && votes ? `${voted ? "Voted" : "Skip"} · ${votes}/${needed}` : "Skip";
      element.setAttribute("aria-label", `${voted ? "Voted to skip" : "Skip round"}, ${votes} of ${needed} votes`);
    },
  };
}

/** "Round 3 of 10". */
export function roundLabel(room: PublicRoomState, roundNumber: number | undefined): string {
  return roundNumber === undefined ? "Waiting for the next round" : `Round ${roundNumber} of ${room.settings.roundLimit}`;
}
