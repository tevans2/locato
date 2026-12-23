/*
 * Multiplayer, before you're in a room: pick a game to open a room straight away, or join one
 * with a code. Friends online can be invited in one tap. Everything else (settings, who's in)
 * lives in the lobby once the room exists.
 */

import { RATING_START, type RoomKind } from "../../../core/multiplayer";
import { cleanJoinCode, MAX_PLAYER_NAME_LENGTH, readPlayerName, writePlayerName } from "../../../core/multiplayer/localPlayer";
import { fetchFriends, fetchMyRatings, fetchTopRatings, type FriendInfo, type PlayerRatingInfo, type RatingBoardEntry } from "../../../core/auth";
import { getLocalAvatar } from "../../../core/auth/avatars";
import { el } from "../../dom/createElement";
import { shellIcon, type ShellContext } from "../../shell";
import { ROOM_KIND_INFO } from "./roomModes";
import quiz from "./postcards/quiz.svg";
import mapTap from "./postcards/map-tap.svg";
import geoguessr from "./postcards/geoguessr.svg";
import flyover from "./postcards/flyover.svg";

const POSTCARDS: Record<RoomKind, string> = { quiz, "map-tap": mapTap, geoguessr, flyover };

export interface HomeUser {
  readonly displayName: string;
  readonly avatarEmoji: string | null;
}

export interface MultiplayerHomeOptions {
  readonly shell: ShellContext;
  readonly storage?: Storage;
  readonly signal: AbortSignal;
  readonly getUser: () => HomeUser | null;
  /** Open a room of this kind (optionally inviting a friend once it exists). The name is saved. */
  readonly onCreate: (kind: RoomKind, playerName: string, inviteUserId?: string) => void;
  readonly onJoin: (roomCode: string, playerName: string) => void;
  readonly onFriends?: () => void;
  /** Live presence changes; the listener refetches friends. Returns an unsubscribe. */
  readonly subscribeFriends?: (listener: () => void) => () => void;
}

export interface MultiplayerHomeState {
  readonly pending: "create" | "join" | "rejoin" | null;
}

export interface MultiplayerHome {
  readonly element: HTMLElement;
  readonly update: (state: MultiplayerHomeState) => void;
  /** Prefill the join box (an invite link for a guest who still needs a name). */
  readonly prepareJoin: (roomCode: string) => void;
  /** The signed-in player changed: swap the name field for "Playing as". */
  readonly refreshUser: () => void;
  readonly destroy: () => void;
}

export function createMultiplayerHome(options: MultiplayerHomeOptions): MultiplayerHome {
  const { signal } = options;
  let pending: MultiplayerHomeState["pending"] = null;
  let creatingKind: RoomKind | null = null;

  // ---------- Who you are ----------

  const nameId = "mp-name";
  const nameInput = el("input", {
    className: "mp-input",
    attrs: { id: nameId, type: "text", autocomplete: "nickname", maxlength: String(MAX_PLAYER_NAME_LENGTH), placeholder: "Enter a nickname", enterkeyhint: "done", value: readPlayerName(options.storage) ?? "" },
  });
  const nameError = el("p", { className: "mp-field-error", attrs: { id: `${nameId}-error`, role: "alert", hidden: "" } });
  const nameField = el("div", {
    className: "mp-name-field",
    children: [
      el("label", { className: "mp-field-label", text: "Your name", attrs: { for: nameId } }),
      el("div", { className: "mp-name-input", children: [shellIcon("user-round", 18), nameInput] }),
      el("span", { className: "mp-field-hint", text: "Visible to everyone in the room." }),
      nameError,
    ],
  });
  const playingAs = el("p", { className: "mp-playing-as", attrs: { hidden: "" } });

  function renderUser(): void {
    const user = options.getUser();
    nameField.hidden = user !== null;
    playingAs.hidden = user === null;
    if (user) {
      playingAs.replaceChildren(
        el("span", { className: "mp-avatar is-emoji", text: user.avatarEmoji ?? getLocalAvatar(), attrs: { "aria-hidden": "true" } }),
        el("span", { children: [el("span", { className: "mp-muted", text: "Playing as " }), el("strong", { text: user.displayName })] }),
      );
    }
  }

  /** The name to play under, or null (and a nudge) when a guest hasn't picked one. */
  function claimName(): string | null {
    const user = options.getUser();
    if (user) return user.displayName;
    const value = nameInput.value.trim();
    if (!value) {
      nameError.textContent = "Enter a name to play.";
      nameError.hidden = false;
      nameInput.setAttribute("aria-invalid", "true");
      nameInput.setAttribute("aria-describedby", `${nameId}-error`);
      nameInput.focus();
      return null;
    }
    writePlayerName(options.storage, value);
    return value;
  }

  nameInput.addEventListener("input", () => {
    nameError.hidden = true;
    nameInput.removeAttribute("aria-invalid");
    nameInput.removeAttribute("aria-describedby");
  }, { signal });

  // ---------- Start a game: one tap opens a room ----------

  const kindButtons = ROOM_KIND_INFO.map((info) => {
    const status = el("span", { className: "mp-kind-status", attrs: { "aria-live": "polite" } });
    const button = el("button", {
      className: `mp-kind is-${info.kind}`,
      attrs: { type: "button", "data-kind": info.kind },
      children: [
        el("span", { className: "mp-kind-art", children: [el("img", { attrs: { src: POSTCARDS[info.kind], alt: "" } })] }),
        el("span", { className: "mp-kind-copy", children: [el("strong", { className: "mp-kind-label", text: info.label }), el("span", { className: "mp-kind-pitch", text: info.pitch }), status] }),
        el("span", { className: "mp-kind-go", children: [shellIcon("arrow-right", 20, 2)] }),
      ],
      on: {
        click: () => {
          if (pending) return;
          const name = claimName();
          if (!name) return;
          creatingKind = info.kind;
          options.onCreate(info.kind, name);
        },
      },
    });
    return { info, button, status };
  });

  const startCard = el("section", {
    className: "mp-start",
    attrs: { "aria-labelledby": "mp-start-title" },
    children: [
      el("h2", { className: "sr-only", text: "Create a room", attrs: { id: "mp-start-title" } }),
      el("div", { className: "mp-kinds", children: kindButtons.map((entry) => entry.button) }),
    ],
  });

  // ---------- Join with a code ----------

  const joinId = "mp-join-code";
  const joinInput = el("input", {
    className: "mp-input mp-join-input",
    attrs: { id: joinId, type: "text", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", maxlength: "64", placeholder: "Room code", enterkeyhint: "go", "aria-describedby": `${joinId}-hint` },
  });
  const joinHelp = "Enter the 5-character code or paste a link.";
  const joinHint = el("span", { className: "mp-field-hint", text: joinHelp, attrs: { id: `${joinId}-hint`, "aria-live": "polite" } });
  const joinButton = el("button", { className: "shell-btn mp-join-button", attrs: { type: "submit" }, children: [el("span", { text: "Join" })] });
  const joinTitle = el("h2", { className: "mp-card-title", text: "Join a room", attrs: { id: "mp-join-title" } });
  const joinForm = el("form", {
    className: "mp-join",
    attrs: { "aria-labelledby": "mp-join-title" },
    children: [
      joinTitle,
      el("label", { className: "sr-only", text: "Room code", attrs: { for: joinId } }),
      el("div", { className: "mp-join-row", children: [joinInput, joinButton] }),
      joinHint,
    ],
  });

  joinForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (pending) return;
    const code = cleanJoinCode(joinInput.value);
    if (code.length < 4) {
      joinHint.textContent = "Codes are five letters and numbers, like K7QMR.";
      joinHint.classList.add("is-error");
      joinInput.setAttribute("aria-invalid", "true");
      joinInput.focus();
      return;
    }
    joinInput.value = code;
    const name = claimName();
    if (!name) return;
    options.onJoin(code, name);
  }, { signal });
  joinInput.addEventListener("input", () => {
    joinHint.textContent = joinHelp;
    joinHint.classList.remove("is-error");
    joinInput.removeAttribute("aria-invalid");
  }, { signal });

  // ---------- Friends online ----------

  const onlineCount = el("span", { className: "mp-count", attrs: { hidden: "" } });
  const onlineBody = el("div", { className: "mp-online-body", attrs: { "aria-live": "polite" } });
  const onlineCard = el("section", {
    className: "mp-online",
    attrs: { "aria-labelledby": "mp-online-title" },
    children: [el("header", { className: "mp-card-head", children: [el("h2", { className: "mp-card-title", text: "Friends online", attrs: { id: "mp-online-title" } }), onlineCount] }), onlineBody],
  });
  let friends: readonly FriendInfo[] | null = null;
  let friendsError = false;
  let friendsRequest = 0;

  function renderFriends(): void {
    const user = options.getUser();
    const online = (friends ?? []).filter((friend) => friend.online);
    onlineCount.hidden = !user || online.length === 0;
    onlineCount.textContent = String(online.length);
    if (!user) {
      onlineBody.replaceChildren(
        el("p", { className: "mp-muted", children: [
          el("button", { className: "text-link mp-signin", text: "Sign in", attrs: { type: "button" }, on: { click: () => options.shell.openAccount() } }),
          document.createTextNode(" to invite friends directly."),
        ] }),
      );
      return;
    }
    if (friends === null) {
      onlineBody.replaceChildren(
        friendsError
          ? el("p", { className: "mp-muted", text: "Your friends didn’t load. You can still start a game and share the link." })
          : el("div", { className: "mp-skeleton", attrs: { "aria-hidden": "true" }, children: [el("span"), el("span")] }),
      );
      return;
    }
    if (online.length === 0) {
      const none = friends.length === 0;
      onlineBody.replaceChildren(
        el("p", { className: "mp-muted", text: none ? "Add friends to see when they’re online and invite them." : "Nobody’s online right now. Start a game and send them the link." }),
        ...(options.onFriends ? [el("button", { className: "text-link", text: none ? "Find friends" : "See your friends", attrs: { type: "button" }, on: { click: () => options.onFriends?.() } })] : []),
      );
      return;
    }
    onlineBody.replaceChildren(
      el("ul", {
        className: "mp-online-list",
        children: online.map((friend) =>
          el("li", {
            className: "mp-online-row",
            children: [
              el("span", { className: `mp-avatar is-online${friend.user.avatarEmoji ? " is-emoji" : ""}`, text: friend.user.avatarEmoji ?? friend.user.username.charAt(0).toUpperCase(), attrs: { "aria-hidden": "true" } }),
              el("span", { className: "mp-online-name", text: friend.user.username }),
              el("button", {
                className: "shell-btn shell-btn-quiet mp-invite",
                text: "Invite",
                attrs: { type: "button", "aria-label": `Start a quiz race and invite ${friend.user.username}` },
                on: {
                  click: () => {
                    if (pending) return;
                    const name = claimName();
                    if (!name) return;
                    creatingKind = "quiz";
                    options.onCreate("quiz", name, friend.user.id);
                  },
                },
              }),
            ],
          }),
        ),
      }),
      el("p", { className: "mp-muted mp-small", text: "Invites start a quiz race. You can switch games in the room." }),
    );
  }

  async function loadFriends(): Promise<void> {
    if (!options.getUser()) {
      friends = null;
      renderFriends();
      return;
    }
    const request = ++friendsRequest;
    const data = await fetchFriends();
    if (signal.aborted || request !== friendsRequest) return;
    friendsError = data === null;
    friends = data ? data.friends : friends;
    renderFriends();
  }

  // ---------- Ratings ----------

  let ratingKind: RoomKind = "quiz";
  let myRatings: readonly PlayerRatingInfo[] | null = null;
  const topCache = new Map<RoomKind, readonly RatingBoardEntry[] | null>();
  const ratingButtons = ROOM_KIND_INFO.map((info) => {
    const value = el("span", { className: "mp-rating-value" });
    const button = el("button", {
      className: "mp-rating-kind",
      attrs: { type: "button", role: "radio", "aria-checked": "false", "data-kind": info.kind },
      children: [shellIcon(info.icon, 16), el("span", { className: "mp-rating-label", text: info.label }), value],
      on: { click: () => { ratingKind = info.kind; renderRatings(); void loadTop(); } },
    });
    return { info, button, value };
  });
  const ratingsBody = el("div", { className: "mp-ratings-body", attrs: { "aria-live": "polite" } });
  const ratingPicker = el("div", { className: "mp-rating-kinds", attrs: { role: "radiogroup", "aria-label": "Game" }, children: ratingButtons.map((entry) => entry.button) });
  ratingPicker.addEventListener("keydown", (event) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const index = ratingButtons.findIndex((entry) => entry.info.kind === ratingKind);
    const next = ratingButtons[(index + step + ratingButtons.length) % ratingButtons.length]!;
    next.button.focus();
    next.button.click();
  }, { signal });
  const ratingsCard = el("section", {
    className: "mp-ratings",
    attrs: { "aria-labelledby": "mp-ratings-title" },
    children: [
      el("header", { className: "mp-card-head", children: [el("h2", { className: "mp-card-title", text: "Ratings", attrs: { id: "mp-ratings-title" } }), ratingPicker] }),
      ratingsBody,
      el("p", { className: "mp-muted mp-small", text: "Each game has its own rating. Matches count when at least two players sign in. Leaving early counts as finishing last." }),
    ],
  });

  function renderRatings(): void {
    const user = options.getUser();
    for (const entry of ratingButtons) {
      const active = entry.info.kind === ratingKind;
      entry.button.classList.toggle("is-active", active);
      entry.button.tabIndex = active ? 0 : -1;
      entry.button.setAttribute("aria-checked", String(active));
      const mine = myRatings?.find((rating) => rating.game === entry.info.kind);
      entry.value.textContent = user ? String(mine?.rating ?? RATING_START) : "";
      entry.value.title = user ? (mine ? `Your rating after ${mine.games} rated game${mine.games === 1 ? "" : "s"}` : "Your starting rating") : "";
    }
    const top = topCache.get(ratingKind);
    ratingsBody.replaceChildren(
      el("ol", {
        className: "mp-rating-top",
        children: top === undefined
          ? [el("li", { className: "mp-muted", text: "Loading…" })]
          : top === null
            ? [el("li", { className: "mp-muted", text: "The ratings didn’t load." })]
            : top.length === 0
              ? [el("li", { className: "mp-muted", text: "No ratings yet. Play signed-in friends to be first." })]
              : top.map((entry) => el("li", {
                  className: "mp-rating-row",
                  children: [
                    el("span", { className: "mp-rating-rank", text: String(entry.rank) }),
                    el("span", { className: `mp-avatar${entry.user.avatarEmoji ? " is-emoji" : ""}`, text: entry.user.avatarEmoji ?? entry.user.username.charAt(0).toUpperCase(), attrs: { "aria-hidden": "true" } }),
                    el("span", { className: "mp-rating-name", text: entry.user.username }),
                    el("strong", { className: "mp-rating-score", text: String(entry.rating) }),
                  ],
                })),
      }),
      ...(user ? [] : [el("button", { className: "text-link mp-signin", text: "Sign in to be rated", attrs: { type: "button" }, on: { click: () => options.shell.openAccount() } })]),
    );
  }

  async function loadTop(): Promise<void> {
    const kind = ratingKind;
    if (topCache.has(kind)) return;
    const entries = await fetchTopRatings(kind);
    if (signal.aborted) return;
    topCache.set(kind, entries);
    if (kind === ratingKind) renderRatings();
  }

  async function loadMyRatings(): Promise<void> {
    myRatings = options.getUser() ? await fetchMyRatings() : null;
    if (!signal.aborted) renderRatings();
  }

  const element = el("div", {
    className: "mp-home",
    children: [
      el("div", { className: "mp-access", children: [nameField, playingAs, joinForm] }),
      startCard,
      onlineCard,
      ratingsCard,
    ],
  });

  function update(state: MultiplayerHomeState): void {
    pending = state.pending;
    if (!pending) creatingKind = null;
    for (const entry of kindButtons) {
      const busy = pending === "create" && creatingKind === entry.info.kind;
      entry.button.disabled = pending !== null;
      entry.button.classList.toggle("is-busy", busy);
      entry.button.setAttribute("aria-busy", String(busy));
      entry.status.textContent = busy ? "Opening room…" : "";
    }
    joinButton.disabled = pending !== null;
    joinButton.firstElementChild!.textContent = pending === "join" ? "Joining…" : joinForm.classList.contains("is-invite") ? "Join room" : "Join";
  }

  renderUser();
  renderFriends();
  renderRatings();
  void loadFriends();
  void loadTop();
  void loadMyRatings();
  const unsubscribeFriends = options.subscribeFriends?.(() => void loadFriends());

  return {
    element,
    update,
    prepareJoin: (roomCode) => {
      // Enter submits an invitation straight from the pre-focused name field.
      joinInput.value = roomCode;
      joinTitle.textContent = "Your invitation";
      joinForm.classList.add("is-invite");
      joinForm.id = "mp-invite";
      nameInput.setAttribute("form", joinForm.id);
      nameInput.setAttribute("enterkeyhint", "go");
      joinButton.firstElementChild!.textContent = "Join room";
      if (!options.getUser() && !nameInput.value.trim()) {
        nameError.textContent = `Pick a name to join room ${roomCode}.`;
        nameError.hidden = false;
        requestAnimationFrame(() => nameInput.focus());
      }
    },
    refreshUser: () => {
      renderUser();
      void loadFriends();
      // Fresh standings too: a rated game may just have moved them.
      topCache.clear();
      void loadTop();
      void loadMyRatings();
    },
    destroy: () => unsubscribeFriends?.(),
  };
}
