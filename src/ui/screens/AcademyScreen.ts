import type { Screen } from "../../app/router";
import type { ShellContext } from "../shell/types";
import type { AcademyProgressStore } from "../../app/academyProgress";
import {
  ACADEMY_COUNTRY_CODES,
  academyLevel,
  continentSummary,
  dueCount,
  findGroup,
  groupCompletion,
  groupForCountry,
  LEARNING_GROUPS,
  skipPlacement,
  studyStreak,
  resumeGroup,
  suggestNextGroup,
  toDayKey,
  type AcademyProgress,
} from "../../core/academy";
import type { Continent, CountryCode, CountryIndex } from "../../core/countries";
import type { WorldCountryFeature } from "../../core/map";
import { el } from "../dom/createElement";
import { shellIcon } from "../shell/icons";
import { createSiteHeader, markShellScreen, type SiteHeaderHandle } from "../shell";
import { createMasteryMap } from "../components/academy/MasteryMap";
import { groupCard, masteryDots } from "../components/academy/hubCards";
import { groupPanel } from "../components/academy/hubGroupPanel";
import "../../styles/academy.css";

export interface AcademyScreenOptions {
  /** Navigation shell (docs/navigation.md). */
  readonly shell?: ShellContext;
  readonly countryIndex: CountryIndex;
  readonly worldCountryFeatures: readonly WorldCountryFeature[];
  readonly progressStore: AcademyProgressStore;
  /** Group whose detail panel is open (mirrored in the URL). */
  readonly initialGroupId?: string;
  readonly onHome: () => void;
  readonly onBack: () => void;
  /** Group id, "review", or "lookalikes:<CODE>". */
  readonly onStartLesson: (lessonId: string) => void;
  readonly onStartPlacement: () => void;
  readonly onOpenCountry: (code: string) => void;
  /** The heading's "Atlas →" link (the index of every country). */
  readonly onOpenAtlas?: () => void;
  /** Called when the open group changes so the URL can follow (replaces, not pushes). */
  readonly onGroupChange: (groupId: string | null) => void;
  /** Clock override for tests. */
  readonly now?: () => number;
}

/** Continents in the order the trail first visits them. */
const TRAIL_CONTINENTS: readonly Continent[] = [...new Set(LEARNING_GROUPS.map((group) => group.continent))];

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function createAcademyScreen(options: AcademyScreenOptions): Screen {
  const { countryIndex, progressStore } = options;
  const now = options.now ?? Date.now;
  const totalCountries = ACADEMY_COUNTRY_CODES.length;

  let openGroupId: string | null = null;
  let pickedCode: CountryCode | null = null;
  let continentFilter: Continent | null = null;

  // ---------- Map ----------
  const map = createMasteryMap({
    features: options.worldCountryFeatures,
    countryIndex,
    onSelectCountry: (code) => selectCountry(code, map.element),
  });

  // ---------- Header ----------
  // Shared SiteHeader (Learn) + the page title with a small link to the Atlas.
  const siteHeader: SiteHeaderHandle | null = options.shell ? createSiteHeader(options.shell, { section: "learn" }) : null;
  const title = el("h1", { className: "academy-title" });

  // ---------- Continents and the country finder ----------
  // Choosing a continent moves the map there and shortens the list to it.
  const chips = el("div", { className: "academy-chips", attrs: { role: "group", "aria-label": "Zoom the map to a continent" } });
  function renderChips(progress: AcademyProgress): void {
    const tiles = ([null, ...TRAIL_CONTINENTS] as (Continent | null)[]).map((continent) => {
      const summaries = (continent ? [continent] : TRAIL_CONTINENTS).map((key) => continentSummary(progress, key));
      const cleared = summaries.reduce((sum, item) => sum + item.completedGroups, 0);
      const stops = summaries.reduce((sum, item) => sum + item.groupCount, 0);
      const countries = summaries.reduce((sum, item) => sum + item.total, 0);
      const weighted = summaries.reduce((sum, item) => sum + item.percent * item.total, 0);
      const percent = countries === 0 ? 0 : Math.round(weighted / countries);
      return el("button", {
        className: "academy-chip",
        attrs: {
          type: "button",
          "aria-pressed": String(continent === continentFilter),
          "aria-label": `${continent ?? "Whole world"}: ${cleared} of ${stops} stops cleared, ${percent}%`,
        },
        text: continent ?? "World",
        on: { click: () => setContinent(continent) },
      });
    });
    chips.replaceChildren(...tiles);
  }

  const datalistId = "academy-country-options";
  const namesToCodes = new Map<string, CountryCode>();
  const datalist = el("datalist", {
    attrs: { id: datalistId },
    children: ACADEMY_COUNTRY_CODES.map((code) => countryIndex.byCode.get(code))
      .filter((country) => country !== undefined)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((country) => {
        namesToCodes.set(country.name.toLowerCase(), country.code);
        return el("option", { attrs: { value: country.name } });
      }),
  });
  const searchInput = el("input", {
    className: "academy-search-input",
    attrs: { type: "search", list: datalistId, placeholder: "Look up a country", "aria-label": "Find a country on the map", autocomplete: "off", spellcheck: "false" },
  });
  function trySearch(): boolean {
    const code = namesToCodes.get(searchInput.value.trim().toLowerCase());
    if (!code) return false;
    searchInput.value = "";
    searchInput.blur();
    selectCountry(code, searchInput);
    return true;
  }
  searchInput.addEventListener("change", () => void trySearch());
  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && trySearch()) event.preventDefault();
  });
  const search = el("label", { className: "academy-search", children: [searchInput, datalist] });

  // ---------- Side column: where you are, then every group, or the one that's open ----------
  const summaryHost = el("div", { className: "academy-summary" });
  const trailHost = el("div", { className: "academy-trail-body" });
  const browse = el("div", {
    className: "academy-browse",
    children: [
      title,
      summaryHost,
      el("section", {
        className: "academy-trail",
        attrs: { "aria-labelledby": "academy-trail-title" },
        children: [
          el("div", {
            className: "academy-trail-head",
            children: [
              el("h2", { attrs: { id: "academy-trail-title" }, text: `${LEARNING_GROUPS.length} regions` }),
              ...(options.onOpenAtlas ? [el("button", { className: "text-link academy-atlas-link", attrs: { type: "button" }, text: "Every country, A to Z", on: { click: () => options.onOpenAtlas?.() } })] : []),
            ],
          }),
          search,
          chips,
          trailHost,
        ],
      }),
    ],
  });
  const panelHost = el("div", { className: "academy-panel-host" });
  const side = el("aside", { className: "academy-side", attrs: { "aria-label": "Your progress" }, children: [browse, panelHost] });
  const hero = el("main", { className: "academy-main", children: [el("div", { className: "academy-map-stage", children: [map.element] }), side] });

  const element = el("section", {
    className: "academy-screen",
    attrs: { id: "academy", "aria-label": "Learn" },
    children: [...(siteHeader ? [siteHeader.element] : []), hero],
  });
  if (siteHeader) markShellScreen(element, "site");

  // ---------- Rendering ----------
  function rankCard(progress: AcademyProgress): HTMLElement {
    const status = academyLevel(progress);
    const streak = studyStreak(progress.activity, toDayKey(now()));
    const toNext = status.next ? status.next.minMastered - status.mastered : 0;
    const percent = Math.round(status.progressToNext * 100);
    return el("section", {
      className: "academy-rank",
      attrs: { "aria-label": "Your rank" },
      children: [
        el("p", { className: "academy-rank-name", children: [el("strong", { className: "academy-rank-title", text: status.level.title }), el("span", { text: status.next ? `${plural(toNext, "more country", "more countries")} to ${status.next.title}` : "The top rank" })] }),
        el("div", {
          className: "academy-rank-bar",
          attrs: {
            role: "progressbar",
            "aria-label": status.next ? `Progress to ${status.next.title}` : "Top rank reached",
            "aria-valuemin": "0",
            "aria-valuemax": "100",
            "aria-valuenow": String(percent),
            style: `--v:${status.progressToNext.toFixed(3)}`,
          },
        }),
        ...(streak > 0 ? [el("p", { className: "academy-streak", text: `Learning ${plural(streak, "day")} running` })] : []),
      ],
    });
  }

  function reviewButton(progress: AcademyProgress): HTMLElement | null {
    const due = dueCount(progress, now());
    if (due <= 0) return null;
    return el("button", {
      className: "academy-review-button",
      attrs: { type: "button", "aria-label": `Review due: ${plural(due, "card")}` },
      children: [
        el("span", { className: "academy-review-text", children: [el("strong", { text: "Review due" }), el("span", { children: [el("span", { className: "academy-review-count", text: String(due) }), el("span", { text: ` ${due === 1 ? "card" : "cards"} to go over again` })] })] }),
        shellIcon("arrow-right", 20, 2),
      ],
      on: { click: () => options.onStartLesson("review") },
    });
  }

  function welcomeCard(): HTMLElement {
    return el("section", {
      className: "academy-welcome",
      attrs: { "aria-labelledby": "academy-welcome-title" },
      children: [
        el("h2", { attrs: { id: "academy-welcome-title" }, text: "Find your starting point" }),
        el("p", { text: "Twenty quick questions, and what you already know is filled in on the map." }),
        el("div", {
          className: "academy-welcome-actions",
          children: [
            el("button", {
              className: "primary-action academy-find-level",
              attrs: { type: "button" },
              text: "Find your level",
              on: { click: () => options.onStartPlacement() },
            }),
            el("button", {
              className: "secondary-action academy-from-scratch",
              attrs: { type: "button" },
              text: "Start from scratch",
              on: { click: startFromScratch },
            }),
          ],
        }),
      ],
    });
  }

  function continueCard(progress: AcademyProgress): HTMLElement {
    const resume = resumeGroup(progress);
    const next = resume ?? suggestNextGroup(progress);
    if (!next) {
      return el("section", {
        className: "academy-continue is-done",
        children: [
          el("h2", { text: "Every region cleared" }),
          el("p", { className: "academy-continue-blurb", text: "Keep up your reviews to turn familiar countries into mastered ones." }),
        ],
      });
    }
    return el("section", {
      className: "academy-continue",
      attrs: { "aria-labelledby": "academy-continue-title" },
      children: [
        el("p", { className: "academy-continue-when", text: resume ? "Carry on with" : "Up next" }),
        el("h2", { attrs: { id: "academy-continue-title" }, text: next.title }),
        masteryDots(next, progress),
        el("div", {
          className: "academy-continue-actions",
          children: [
            el("button", { className: "primary-action academy-continue-start", attrs: { type: "button" }, text: resume ? "Continue lesson" : "Start lesson", on: { click: () => options.onStartLesson(next.id) } }),
            el("button", {
              className: "secondary-action",
              attrs: { type: "button", "data-group-id": next.id },
              text: "See its countries",
              on: { click: (event) => openGroup(next.id, { returnFocus: event.currentTarget as HTMLElement }) },
            }),
          ],
        }),
      ],
    });
  }

  function renderSummary(progress: AcademyProgress): void {
    const firstRun = progress.placementCompletedAt === null;
    const review = reviewButton(progress);
    const { mastered } = academyLevel(progress);
    title.textContent = mastered === 0 ? `Learn all ${totalCountries} countries` : `You've mastered ${mastered} of ${totalCountries}`;
    summaryHost.replaceChildren(rankCard(progress), ...(review ? [review] : []), firstRun ? welcomeCard() : continueCard(progress));
    element.classList.toggle("is-first-run", firstRun);
  }

  function renderTrail(progress: AcademyProgress): void {
    const focusedGroup = document.activeElement instanceof HTMLElement && trailHost.contains(document.activeElement) ? document.activeElement.dataset.groupId : undefined;
    const nextId = suggestNextGroup(progress)?.id ?? null;
    trailHost.replaceChildren(
      ...TRAIL_CONTINENTS.filter((continent) => continentFilter === null || continent === continentFilter).map((continent) => {
        const summary = continentSummary(progress, continent);
        const groups = LEARNING_GROUPS.filter((group) => group.continent === continent);
        const headingId = `academy-leg-${continent.toLowerCase().replace(/\s+/g, "-")}`;
        return el("section", {
          className: "academy-leg",
          attrs: { "aria-labelledby": headingId },
          children: [
            el("header", {
              className: "academy-leg-head",
              children: [
                el("h3", { attrs: { id: headingId }, text: continent }),
                el("p", { text: `${summary.completedGroups} of ${summary.groupCount} cleared` }),
              ],
            }),
            el("ol", {
              className: "academy-leg-groups",
              children: groups.map((group) =>
                groupCard({
                  group,
                  progress,
                  summary: groupCompletion(progress, group),
                  isNext: group.id === nextId,
                  isOpen: group.id === openGroupId,
                  onOpen: (target) => openGroup(target.id, { returnFocus: trailHost.querySelector<HTMLElement>(`.academy-group-open[data-group-id="${target.id}"]`) }),
                }),
              ),
            }),
          ],
        });
      }),
    );
    if (focusedGroup) trailHost.querySelector<HTMLElement>(`.academy-group-open[data-group-id="${focusedGroup}"]`)?.focus({ preventScroll: true });
  }

  function renderPanel(progress: AcademyProgress): void {
    const group = openGroupId ? findGroup(openGroupId) : undefined;
    browse.hidden = !!group;
    element.classList.toggle("has-open-group", !!group);
    if (!group) {
      panelHost.replaceChildren();
      return;
    }
    const hadFocus = panelHost.contains(document.activeElement);
    panelHost.replaceChildren(
      groupPanel({
        group,
        progress,
        countryIndex,
        pickedCode,
        onClose: closeGroup,
        onStartLesson: options.onStartLesson,
        onOpenCountry: options.onOpenCountry,
        onHoverCountry: (code) => map.setHot(code),
      }),
    );
    if (hadFocus) panelHost.querySelector<HTMLElement>(".academy-panel-title")?.focus({ preventScroll: true });
  }

  function render(progress: AcademyProgress): void {
    map.update(progress);
    renderChips(progress);
    renderSummary(progress);
    renderTrail(progress);
    renderPanel(progress);
  }

  // ---------- Actions ----------
  let returnFocusTo: HTMLElement | null = null;

  /** Where the list was when a group was opened from it. */
  let listScroll = 0;

  function openGroup(groupId: string, openOptions: { readonly initial?: boolean; readonly fromMap?: boolean; readonly returnFocus?: HTMLElement | null } = {}): void {
    const group = findGroup(groupId);
    if (!group) return;
    const changed = openGroupId !== group.id;
    if (!openGroupId) listScroll = side.scrollTop;
    openGroupId = group.id;
    if (!openOptions.fromMap) pickedCode = null;
    if (openOptions.returnFocus !== undefined) returnFocusTo = openOptions.returnFocus;
    map.setPicked(pickedCode);
    map.showGroup(group, { focus: true, animate: !openOptions.initial && !prefersReducedMotion() });
    const progress = progressStore.get();
    renderPanel(progress);
    renderTrail(progress);
    if (changed && !openOptions.initial) options.onGroupChange(group.id);
    if (openOptions.initial) {
      // Deep link: wait until the screen is mounted, then make sure the map is visible.
      window.requestAnimationFrame(revealMap);
      return;
    }
    const panelTitle = panelHost.querySelector<HTMLElement>(".academy-panel-title");
    side.scrollTop = 0;
    panelTitle?.focus({ preventScroll: true });
    if (pickedCode) panelHost.querySelector<HTMLElement>(`[data-country="${pickedCode}"]`)?.scrollIntoView?.({ block: "nearest" });
    revealMap();
  }

  /** On a phone the map is at the top of the page: go back up to it when a group opens from the list. */
  function revealMap(): void {
    if (element.scrollTop > 0) element.scrollTo?.({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }

  function closeGroup(): void {
    if (!openGroupId) return;
    const closedId = openGroupId;
    openGroupId = null;
    pickedCode = null;
    map.setPicked(null);
    map.setHot(null);
    map.showGroup(null);
    map.focusContinent(continentFilter, { animate: !prefersReducedMotion() });
    const progress = progressStore.get();
    renderPanel(progress);
    renderTrail(progress);
    side.scrollTop = listScroll;
    options.onGroupChange(null);
    const target = returnFocusTo?.isConnected ? returnFocusTo : trailHost.querySelector<HTMLElement>(`.academy-group-open[data-group-id="${closedId}"]`);
    returnFocusTo = null;
    // Don't yank the page to the trail when the group was opened from the map.
    target?.focus({ preventScroll: true });
  }

  function selectCountry(code: CountryCode, returnFocus: HTMLElement): void {
    const group = groupForCountry(code);
    if (!group) return;
    pickedCode = code.toUpperCase();
    openGroup(group.id, { fromMap: true, returnFocus });
  }

  function setContinent(continent: Continent | null): void {
    continentFilter = continent;
    chips.querySelectorAll("button").forEach((button, index) => button.setAttribute("aria-pressed", String(index === (continent ? TRAIL_CONTINENTS.indexOf(continent) + 1 : 0))));
    if (openGroupId) {
      const group = findGroup(openGroupId);
      if (group && continent && group.continent !== continent) closeGroup();
    }
    map.focusContinent(continent, { animate: !prefersReducedMotion() });
    renderTrail(progressStore.get());
  }

  function startFromScratch(): void {
    progressStore.update((progress) => skipPlacement(progress, now()));
    options.onStartLesson(suggestNextGroup(progressStore.get())?.id ?? LEARNING_GROUPS[0]!.id);
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === "Escape" && openGroupId && !(event.target instanceof HTMLInputElement)) {
      event.preventDefault();
      closeGroup();
    }
  }
  element.addEventListener("keydown", onKeyDown);

  // ---------- Boot ----------
  render(progressStore.get());
  const unsubscribe = progressStore.subscribe((progress) => render(progress));

  if (options.initialGroupId) {
    if (findGroup(options.initialGroupId)) openGroup(options.initialGroupId, { initial: true });
    else options.onGroupChange(null);
  }

  return {
    element,
    destroy: () => {
      unsubscribe();
      element.removeEventListener("keydown", onKeyDown);
      map.destroy();
      siteHeader?.destroy();
    },
  };
}
