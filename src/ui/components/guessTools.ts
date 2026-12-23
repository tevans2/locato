import { el } from "../dom/createElement";
import { shellIcon } from "../shell/icons";
import type { CountryGuessInput } from "./countryGuessInput";

/** Overland and Mystery share the guess counter, history disclosure and hint controls. */
export function createGuessTools(mode: "overland" | "mystery", input: CountryGuessInput) {
  const guessList = el("ol", {
    className: `guess-trail ${mode}-guesses`,
    attrs: { id: `${mode}-history`, "aria-label": mode === "mystery" ? "Your guesses, newest first" : "Your guesses" },
  });
  const count = el("span", { className: `${mode}-meter-label` });
  const pips = el("span", { className: `guess-pips ${mode}-meter-pips`, attrs: { "aria-hidden": "true" } });
  const history = el("button", {
    className: "guess-meter",
    attrs: { type: "button", "aria-controls": guessList.id, "data-keeps-keyboard": "" },
    children: [pips, count, shellIcon("chevron-down", 14, 2)],
  });
  const hintButton = el("button", {
    className: `hint-row ${mode}-hint`,
    attrs: { type: "button", "data-keeps-keyboard": "" },
  });
  const giveUpButton = el("button", {
    className: `${mode}-give-up`,
    attrs: { type: "button", title: "Give up", "aria-label": "Give up", "data-keeps-keyboard": "" },
    children: [shellIcon("flag", 16, 2)],
  });
  const actions = el("div", { className: "guess-actions", children: [hintButton, giveUpButton] });
  input.input.after(history);
  // On touchscreens these controls keep the keyboard open, so the input won't blur.
  actions.addEventListener("click", input.closeSuggestions);

  function showHistory(open: boolean) {
    history.setAttribute("aria-expanded", String(open));
    guessList.classList.toggle("is-expanded", open);
    // Mystery always shows the newest guess with its distance and direction.
    guessList.hidden = !open && mode === "overland";
  }
  history.addEventListener("click", () => {
    input.closeSuggestions();
    showHistory(history.getAttribute("aria-expanded") !== "true");
  });
  input.input.addEventListener("input", () => showHistory(false));

  function setGuesses(rows: HTMLElement[], marks: HTMLElement[]) {
    const used = rows.length;
    const label = `${used} of ${marks.length}`;
    if (guessList.childElementCount !== used || !used) showHistory(false);
    guessList.replaceChildren(...rows);
    guessList.scrollTop = 0;
    count.textContent = label;
    pips.replaceChildren(...marks);
    history.disabled = used === 0 || (mode === "mystery" && used === 1);
    history.title = `${label} guesses`;
    history.setAttribute("aria-label", history.disabled ? history.title : `Guess history, ${history.title}`);
  }

  function setHint(used: number, limit: number, description: string, cost: number | null, disabled: boolean) {
    const available = used < limit;
    const detail = ` ${used + 1} of ${limit}: ${description}`;
    hintButton.title = available ? `Hint${detail}` : "No hints left";
    hintButton.replaceChildren(
      shellIcon("lightbulb", 17, 2),
      el("span", { className: "sr-only", text: available ? "Hint" : "No hints left" }),
      ...(available ? [el("span", { className: "sr-only", text: detail })] : []),
      ...(available && cost !== null ? [el("span", { className: `${mode}-hint-cost`, text: `−${cost}` })] : []),
    );
    hintButton.disabled = disabled || !available;
  }

  return { actions, guessList, hintButton, giveUpButton, setGuesses, setHint };
}
