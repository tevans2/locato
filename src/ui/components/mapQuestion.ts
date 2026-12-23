import { el } from "../dom/createElement";
import { shouldAutoFocusTextInput } from "../dom/mobileKeyboard";
import { shellIcon } from "../shell/icons";

/** A compact submit arrow on maps. Mixed runs show the word again on non-map rounds. */
export function createGuessSubmit(action = "Guess", className = "guess-submit-action") {
  return el("button", {
    className: `primary-action ${className}`,
    attrs: { type: "submit", title: action, "aria-label": action },
    children: [el("span", { text: action }), shellIcon("arrow-right", 20, 2.25)],
  });
}

/** Keep the prompt in sight while the rest of the panel is tucked away. */
export function createMapFold() {
  const button = el("button", {
    className: "map-fold",
    attrs: { type: "button", "data-keeps-keyboard": "" },
    children: [shellIcon("chevron-down", 18, 2)],
  });
  function setExpanded(expanded: boolean) {
    button.setAttribute("aria-expanded", String(expanded));
    button.title = expanded ? "Minimise question" : "Show controls";
    button.setAttribute("aria-label", button.title);
  }
  setExpanded(true);
  button.addEventListener("click", () => {
    const opening = button.getAttribute("aria-expanded") === "false";
    setExpanded(opening);
    const input = button.closest("[data-map-card]")?.querySelector<HTMLInputElement>(".guess-form:not([hidden]) input");
    if (!opening) input?.blur();
    else if (input && shouldAutoFocusTextInput()) input.focus({ preventScroll: true });
  });
  return { button, expand: () => setExpanded(true) };
}
