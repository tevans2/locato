import "./styles/fonts.css";
import "./styles/jetto.css";
import { startAnalytics } from "./analytics";
import { App } from "./ui/app";

const root = document.getElementById("app");
if (root) {
  new App(root).start();
  startAnalytics();
}
