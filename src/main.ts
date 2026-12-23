import { createApp } from "./app/createApp";
import { indexCountries, rawCountries, validateCountries } from "./core/countries";
import { initializeTheme } from "./ui/theme";
import { initAnalytics } from "./app/analytics";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/shell.css";
import "./styles/play.css";
import "./styles/auth.css";

const root = document.getElementById("app");

initializeTheme(window.localStorage);
// Before the app rewrites the URL, so UTM tags and ?ref= are still there to read.
initAnalytics();

if (!root) {
  throw new Error("Missing #app root element.");
}

const countryIndex = indexCountries(rawCountries);
const validation = validateCountries(countryIndex);

if (!validation.valid) {
  root.replaceChildren(document.createTextNode(validation.issues.map((issue) => issue.message).join("\n")));
} else {
  createApp({ root, countryIndex, storage: window.localStorage }).start();
}
