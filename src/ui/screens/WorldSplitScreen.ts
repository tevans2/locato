import type { ShellContext } from "../shell/types";
import {
  DEFAULT_WORLD_SPLIT_LINE,
  WORLD_SPLIT_MAX_ROUND_SCORE,
  WORLD_SPLIT_ROUNDS,
  buildWorldSplitCountries,
  extendSplitLineToMap,
  formatPopulationMillions,
  isCountryInWorldSplitRound,
  rotateSplitLine,
  scoreWorldSplit,
  shiftSplitLine,
  splitLineLength,
  worldSplitSideForPoint,
  type SplitLine,
  type WorldSplitResult,
} from "../../core/worldsplit";
import {
  MAP_VIEWBOX_HEIGHT,
  MAP_VIEWBOX_WIDTH,
  projectWorldMapPosition,
  type ProjectedPoint,
  type WorldCountryFeature,
  type WorldMapPolygon,
  type WorldMapPosition,
} from "../../core/map";
import type { GameModeId } from "../../core/gameModes";
import { WORLD_SPLIT_ATTEMPT_ROUNDS } from "../../core/leaderboards";
import type { Screen } from "../../app/router";
import { el } from "../dom/createElement";
import { createResultsStage, createRunList, formatNumber, insertIntoResults, shareSquare, shellOrFallback } from "./practiceRun";
import { createBestBar, createRankedResults, readSingleBest, submitRankedAttempt, type PostRankedAttempt } from "./rankedAttempt";
import type { RankedSession } from "./RankedSession";
import { shareLink } from "../../core/shareLink";
import { shellIcon } from "../shell/icons";
import "../../styles/worldsplit.css";

const SVG_NS = "http://www.w3.org/2000/svg";
const MIN_DRAW_LENGTH = 24;

export interface WorldSplitScreenOptions {
  /** Navigation shell (docs/navigation.md). */
  readonly shell?: ShellContext;
  readonly worldCountryFeatures: readonly WorldCountryFeature[];
  readonly storage: Storage;
  readonly onGameModeChange: (mode: GameModeId) => void;
  readonly onHome: () => void;
  readonly onDailyChallenge?: () => void;
  readonly ranked?: RankedSession;
}

export interface WorldSplitScreenServices {
  /** Posts a ranked attempt's total (defaults to the leaderboard API). */
  readonly postAttempt?: PostRankedAttempt;
}

function createSvgElement<K extends keyof SVGElementTagNameMap>(tagName: K): SVGElementTagNameMap[K] {
  return document.createElementNS(SVG_NS, tagName);
}

function formatPoint(point: WorldMapPosition): string {
  const [x, y] = projectWorldMapPosition(point);
  return `${x.toFixed(3)} ${y.toFixed(3)}`;
}

function polygonToPath(polygon: WorldMapPolygon): string {
  return polygon
    .map((ring) => ring.map((point, index) => `${index === 0 ? "M" : "L"} ${formatPoint(point)}`).join(" ") + " Z")
    .join(" ");
}

function geometryToPath(feature: WorldCountryFeature): string {
  if (feature.geometry.type === "Polygon") return polygonToPath(feature.geometry.coordinates);
  return feature.geometry.coordinates.map(polygonToPath).join(" ");
}

function pointerToMap(svg: SVGSVGElement, clientX: number, clientY: number): ProjectedPoint {
  // The map keeps its shape inside the screen, so points go by its own scale, not the element's size.
  const matrix = svg.getScreenCTM?.();
  const rect = svg.getBoundingClientRect();
  const x = matrix?.a ? (clientX - matrix.e) / matrix.a : ((clientX - rect.left) / (rect.width || 1)) * MAP_VIEWBOX_WIDTH;
  const y = matrix?.d ? (clientY - matrix.f) / matrix.d : ((clientY - rect.top) / (rect.height || 1)) * MAP_VIEWBOX_HEIGHT;
  return [Math.min(MAP_VIEWBOX_WIDTH, Math.max(0, x)), Math.min(MAP_VIEWBOX_HEIGHT, Math.max(0, y))];
}

function feedbackForScore(score: number): string {
  if (score === WORLD_SPLIT_MAX_ROUND_SCORE) return "Perfect split";
  if (score >= 96) return "Almost perfectly balanced";
  if (score >= 85) return "Excellent geographic instinct";
  if (score >= 65) return "Nicely judged";
  if (score >= 40) return "Not far off";
  return "The population is more uneven than the map looks";
}

export function createWorldSplitScreen(options: WorldSplitScreenOptions, services: WorldSplitScreenServices = {}): Screen {
  const controller = new AbortController();
  // The rounds are fixed and the same for everyone, so every run is the board's standard run.
  const rounds = WORLD_SPLIT_ROUNDS.slice(0, WORLD_SPLIT_ATTEMPT_ROUNDS);
  const shell = shellOrFallback(options.shell, options.onHome);
  const countries = buildWorldSplitCountries(options.worldCountryFeatures);
  const countryByCode = new Map(countries.map((country) => [country.code, country]));
  const pathByCode = new Map<string, SVGPathElement>();
  const scores: number[] = [];
  let roundIndex = 0;
  let line: SplitLine | null = null;
  let submittedResult: WorldSplitResult | null = null;
  let activePointerId: number | null = null;
  let dragStart: ProjectedPoint | null = null;
  let finished = false;

  const svg = createSvgElement("svg");
  svg.classList.add("worldsplit-map");
  svg.setAttribute("viewBox", `0 0 ${MAP_VIEWBOX_WIDTH} ${MAP_VIEWBOX_HEIGHT}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "World map. Draw a straight line across the map to split the selected population.");
  svg.setAttribute("tabindex", "0");

  const countriesGroup = createSvgElement("g");
  countriesGroup.classList.add("worldsplit-countries");
  for (const feature of options.worldCountryFeatures) {
    const path = createSvgElement("path");
    path.classList.add("worldsplit-country");
    path.setAttribute("d", geometryToPath(feature));
    path.dataset.code = feature.code;
    const title = createSvgElement("title");
    title.textContent = feature.name;
    path.append(title);
    pathByCode.set(feature.code, path);
    countriesGroup.append(path);
  }
  svg.append(countriesGroup);

  const splitStroke = createSvgElement("line");
  splitStroke.classList.add("worldsplit-line");
  const startHandle = createSvgElement("circle");
  startHandle.classList.add("worldsplit-line-handle");
  startHandle.setAttribute("r", "7");
  const endHandle = createSvgElement("circle");
  endHandle.classList.add("worldsplit-line-handle");
  endHandle.setAttribute("r", "7");
  svg.append(splitStroke, startHandle, endHandle);

  const mapHint = el("div", {
    className: "worldsplit-map-hint",
    children: [el("strong", { text: "Draw a line across the map" }), el("span", { text: `${window.matchMedia?.("(pointer: coarse)").matches ? "Drag a finger" : "Click and drag"}. It carries on past both ends.` })],
  });
  const mapShell = el("div", { className: "worldsplit-map-shell", children: [svg, mapHint] });

  const roundTitle = el("h1");
  const roundDetail = el("p", { className: "round-more worldsplit-round-detail" });
  const progressLabel = el("span", { className: "worldsplit-progress-label" });
  const scoreLabel = el("strong", { className: "worldsplit-running-score", text: "0 pts" });
  const statusText = el("p", { className: "worldsplit-status", attrs: { role: "status" } });

  const sideAValue = el("strong", { className: "worldsplit-side-value", text: "?" });
  const sideBValue = el("strong", { className: "worldsplit-side-value", text: "?" });
  const sideAPopulation = el("span", { className: "worldsplit-side-population", text: "" });
  const sideBPopulation = el("span", { className: "worldsplit-side-population", text: "" });
  const sideCards = el("div", {
    className: "worldsplit-side-cards",
    children: [
      el("div", {
        className: "worldsplit-side-card is-a",
        children: [el("span", { className: "worldsplit-side-name", text: "Side A" }), sideAValue, sideAPopulation],
      }),
      el("div", {
        className: "worldsplit-side-card is-b",
        children: [el("span", { className: "worldsplit-side-name", text: "Side B" }), sideBValue, sideBPopulation],
      }),
    ],
  });

  const rotateLeftButton = el("button", { className: "secondary-action worldsplit-adjust-button", text: "↺", attrs: { type: "button", "aria-label": "Rotate line five degrees anticlockwise" } });
  const rotateRightButton = el("button", { className: "secondary-action worldsplit-adjust-button", text: "↻", attrs: { type: "button", "aria-label": "Rotate line five degrees clockwise" } });
  const shiftBackButton = el("button", { className: "secondary-action worldsplit-adjust-button", text: "←", attrs: { type: "button", "aria-label": "Shift line toward side B" } });
  const shiftForwardButton = el("button", { className: "secondary-action worldsplit-adjust-button", text: "→", attrs: { type: "button", "aria-label": "Shift line toward side A" } });
  const resetLineButton = el("button", { className: "ghost-action worldsplit-reset-line", text: "Clear line", attrs: { type: "button" } });
  const adjustControls = el("div", {
    className: "worldsplit-adjustments",
    children: [
      // Labelled rows: the arrows alone didn't say what they adjust.
      el("div", { className: "worldsplit-adjust-row", children: [el("span", { className: "worldsplit-adjust-label", text: "Rotate" }), rotateLeftButton, rotateRightButton] }),
      el("div", { className: "worldsplit-adjust-row", children: [el("span", { className: "worldsplit-adjust-label", text: "Slide" }), shiftBackButton, shiftForwardButton] }),
      resetLineButton,
    ],
  });

  const lockButton = el("button", { className: "primary-action worldsplit-primary", text: "Lock split", attrs: { type: "button" } });
  lockButton.disabled = true;
  const nextButton = el("button", { className: "primary-action next-action worldsplit-primary", attrs: { type: "button" } });
  nextButton.hidden = true;

  const resultCallout = el("div", { className: "worldsplit-result-callout" });
  resultCallout.hidden = true;

  const panel = el("aside", {
    className: "worldsplit-panel",
    children: [
      el("div", {
        className: "worldsplit-question",
        children: [el("p", { className: "round-line worldsplit-progress", children: [progressLabel, scoreLabel] }), roundTitle, roundDetail],
      }),
      el("div", { className: "worldsplit-line-tools", children: [adjustControls, sideCards] }),
      el("div", { className: "worldsplit-panel-actions", children: [statusText, resultCallout, lockButton, nextButton] }),
    ],
  });

  function currentRound() {
    return rounds[roundIndex]!;
  }

  function totalScore(): number {
    return scores.reduce((sum, score) => sum + score, 0);
  }

  function updateProgress(): void {
    progressLabel.textContent = finished ? "Run complete" : `Round ${roundIndex + 1} of ${rounds.length}`;
    scoreLabel.textContent = `${totalScore()} pts`;
  }

  function setCountryClasses(): void {
    const round = currentRound();
    for (const [code, path] of pathByCode) {
      const country = countryByCode.get(code);
      const active = country ? isCountryInWorldSplitRound(country, round) : false;
      path.classList.toggle("is-outside", !active);
      path.classList.remove("is-side-a", "is-side-b");
      if (!active || !country || !line) continue;
      path.classList.add(worldSplitSideForPoint(country.point, line) === "a" ? "is-side-a" : "is-side-b");
    }
  }

  function renderLine(): void {
    const hasLine = line !== null && splitLineLength(line) >= MIN_DRAW_LENGTH;
    splitStroke.classList.toggle("is-hidden", !hasLine);
    startHandle.classList.toggle("is-hidden", !hasLine);
    endHandle.classList.toggle("is-hidden", !hasLine);
    lockButton.disabled = !hasLine || submittedResult !== null || finished;
    resetLineButton.disabled = !hasLine || submittedResult !== null || finished;
    mapHint.classList.toggle("is-hidden", hasLine || submittedResult !== null || finished);

    if (hasLine && line) {
      const [extendedStart, extendedEnd] = extendSplitLineToMap(line);
      for (const lineElement of [splitStroke]) {
        lineElement.setAttribute("x1", extendedStart[0].toFixed(3));
        lineElement.setAttribute("y1", extendedStart[1].toFixed(3));
        lineElement.setAttribute("x2", extendedEnd[0].toFixed(3));
        lineElement.setAttribute("y2", extendedEnd[1].toFixed(3));
      }
      startHandle.setAttribute("cx", line[0][0].toFixed(3));
      startHandle.setAttribute("cy", line[0][1].toFixed(3));
      endHandle.setAttribute("cx", line[1][0].toFixed(3));
      endHandle.setAttribute("cy", line[1][1].toFixed(3));
      if (!submittedResult) statusText.textContent = "Move it until both sides feel equal.";
    } else if (!submittedResult && !finished) {
      statusText.textContent = "";
    }

    setCountryClasses();
  }

  function setAdjustmentDisabled(disabled: boolean): void {
    rotateLeftButton.disabled = disabled;
    rotateRightButton.disabled = disabled;
    shiftBackButton.disabled = disabled;
    shiftForwardButton.disabled = disabled;
  }

  function renderRound(): void {
    const round = currentRound();
    finished = false;
    line = null;
    submittedResult = null;
    roundTitle.textContent = round.prompt;
    roundDetail.textContent = round.detail;
    sideAValue.textContent = "?";
    sideBValue.textContent = "?";
    sideAPopulation.textContent = "";
    sideBPopulation.textContent = "";
    resultCallout.hidden = true;
    resultCallout.replaceChildren();
    adjustControls.hidden = false;
    sideCards.hidden = true;
    lockButton.hidden = false;
    nextButton.hidden = true;
    setAdjustmentDisabled(false);
    svg.classList.remove("is-locked");
    updateProgress();
    renderLine();
  }

  let submitting = false;
  async function submitRound(): Promise<void> {
    if (!line || splitLineLength(line) < MIN_DRAW_LENGTH || submittedResult || finished || submitting) return;
    if (options.ranked) {
      submitting = true;
      lockButton.disabled = true;
      try { submittedResult = (await options.ranked.move({ type: "line", line })).result!.split!; }
      catch (error) { if (!controller.signal.aborted) statusText.textContent = (error as Error).message; return; }
      finally { submitting = false; lockButton.disabled = false; }
      if (controller.signal.aborted) return;
    } else submittedResult = scoreWorldSplit(countries, currentRound(), line);
    scores.push(submittedResult.score);
    sideAValue.textContent = `${submittedResult.sideAPercent.toFixed(1)}%`;
    sideBValue.textContent = `${submittedResult.sideBPercent.toFixed(1)}%`;
    sideAPopulation.textContent = `≈ ${formatPopulationMillions(submittedResult.sideAPopulationMillions)} people`;
    sideBPopulation.textContent = `≈ ${formatPopulationMillions(submittedResult.sideBPopulationMillions)} people`;
    statusText.textContent = feedbackForScore(submittedResult.score);
    adjustControls.hidden = true;
    sideCards.hidden = false;
    resultCallout.hidden = false;
    resultCallout.replaceChildren(
      el("strong", { text: `+${submittedResult.score} points` }),
      el("span", { text: `${submittedResult.errorPercentagePoints.toFixed(1)} points off a perfect half.` }),
    );
    lockButton.hidden = true;
    nextButton.hidden = false;
    nextButton.replaceChildren(el("span", { text: roundIndex === rounds.length - 1 ? "See final score" : "Next round" }), shellIcon("arrow-right", 20, 2));
    setAdjustmentDisabled(true);
    resetLineButton.disabled = true;
    svg.classList.add("is-locked");
    updateProgress();
    renderLine();
  }

  function finishGame(): void {
    finished = true;
    const score = totalScore();
    const maximum = rounds.length * WORLD_SPLIT_MAX_ROUND_SCORE;
    const bestIndex = scores.reduce((top, roundScore, index) => (roundScore > (scores[top] ?? -1) ? index : top), 0);
    const bestRound = rounds[bestIndex];
    const ratio = score / maximum;
    updateProgress();
    const shareText = `Locato Worldsplit ${score}/${maximum}\n${scores.map((roundScore) => shareSquare(roundScore / WORLD_SPLIT_MAX_ROUND_SCORE)).join("")}\n${shareLink({ game: "worldsplit" })}`;
    const runList = createRunList("Your splits", scores.map((roundScore, index) => ({
      label: rounds[index]!.label,
      detail: rounds[index]!.prompt,
      value: `${roundScore} pts`,
      tone: roundScore >= 85 ? "good" : roundScore >= 50 ? "ok" : "miss",
    })));

    // Every finished run counts: it posts, and the board keeps your best.
    const previousBest = readSingleBest(options.storage, "worldsplit");
    const posting = submitRankedAttempt({ shell, mode: "worldsplit", total: score, storage: options.storage, ...(options.ranked ? { post: options.ranked.post } : services.postAttempt ? { post: services.postAttempt } : {}) });
    bar.refreshBest();
    const isNewBest = score > previousBest;
    const card = createRankedResults(shell, {
      mode: "worldsplit",
      title: isNewBest && previousBest > 0 ? "A new best split!" : ratio >= 0.9 ? "You read the world at a glance" : ratio >= 0.7 ? "Strong population instinct" : "Run complete",
      total: score,
      stats: [
        { label: "Total score", value: formatNumber(score), note: `of ${formatNumber(maximum)}` },
        ...(bestRound ? [{ label: "Best round", value: formatNumber(scores[bestIndex] ?? 0), note: bestRound.label }] : []),
        { label: "Your best", value: formatNumber(Math.max(previousBest, score)), note: isNewBest ? "New best" : "On this device" },
      ],
      shareTitle: "Locato Worldsplit",
      shareText,
      onTryAgain: playAgain,
      posting,
      tone: ratio >= 0.6 ? "celebrate" : "neutral",
    });
    insertIntoResults(card, runList);
    resultsStage.show(card);
  }

  function nextRound(): void {
    if (!submittedResult) return;
    if (roundIndex >= rounds.length - 1) {
      finishGame();
      return;
    }
    roundIndex += 1;
    renderRound();
  }

  async function playAgain(): Promise<void> {
    if (options.ranked) {
      try { await options.ranked.start(); } catch (error) { statusText.textContent = (error as Error).message; return; }
      if (controller.signal.aborted) return;
    }
    scores.splice(0, scores.length);
    roundIndex = 0;
    resultsStage.hide();
    renderRound();
  }

  function ensureLine(): SplitLine {
    if (!line || splitLineLength(line) < MIN_DRAW_LENGTH) line = DEFAULT_WORLD_SPLIT_LINE;
    return line;
  }

  function applyLineAdjustment(adjust: (activeLine: SplitLine) => SplitLine): void {
    if (submittedResult || finished) return;
    line = adjust(ensureLine());
    renderLine();
  }

  function stopDrawing(event: PointerEvent): void {
    if (event.pointerId !== activePointerId) return;
    if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
    activePointerId = null;
    dragStart = null;
    if (line && splitLineLength(line) < MIN_DRAW_LENGTH) line = null;
    renderLine();
  }

  svg.addEventListener("pointerdown", (event) => {
    if (submittedResult || finished || event.button !== 0) return;
    const start = pointerToMap(svg, event.clientX, event.clientY);
    activePointerId = event.pointerId;
    dragStart = start;
    line = [start, start];
    svg.setPointerCapture(event.pointerId);
    svg.classList.add("is-drawing");
    renderLine();
  }, { signal: controller.signal });

  svg.addEventListener("pointermove", (event) => {
    if (event.pointerId !== activePointerId || !dragStart || submittedResult || finished) return;
    line = [dragStart, pointerToMap(svg, event.clientX, event.clientY)];
    renderLine();
  }, { signal: controller.signal });

  svg.addEventListener("pointerup", (event) => {
    svg.classList.remove("is-drawing");
    stopDrawing(event);
  }, { signal: controller.signal });
  svg.addEventListener("pointercancel", (event) => {
    svg.classList.remove("is-drawing");
    stopDrawing(event);
  }, { signal: controller.signal });

  rotateLeftButton.addEventListener("click", () => applyLineAdjustment((activeLine) => rotateSplitLine(activeLine, -5)), { signal: controller.signal });
  rotateRightButton.addEventListener("click", () => applyLineAdjustment((activeLine) => rotateSplitLine(activeLine, 5)), { signal: controller.signal });
  shiftBackButton.addEventListener("click", () => applyLineAdjustment((activeLine) => shiftSplitLine(activeLine, -15)), { signal: controller.signal });
  shiftForwardButton.addEventListener("click", () => applyLineAdjustment((activeLine) => shiftSplitLine(activeLine, 15)), { signal: controller.signal });
  resetLineButton.addEventListener("click", () => {
    if (submittedResult || finished) return;
    line = null;
    renderLine();
  }, { signal: controller.signal });
  lockButton.addEventListener("click", submitRound, { signal: controller.signal });
  nextButton.addEventListener("click", nextRound, { signal: controller.signal });
  const layout = el("main", { className: "worldsplit-layout", children: [mapShell, panel] });
  const resultsStage = createResultsStage(layout);
  const element = el("section", { className: "game-screen worldsplit-screen" });
  const bar = createBestBar(element, shell, {
    gameMode: "worldsplit",
    storage: options.storage,
    extraMenuItems: [{ label: "Restart run", icon: "rotate-ccw", onSelect: playAgain }],
  });
  element.append(bar.element, layout, resultsStage.element);

  renderRound();

  return {
    element,
    destroy: () => {
      controller.abort();
      bar.destroy();
    },
  };
}
