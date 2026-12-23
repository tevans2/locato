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
  PLACEMENT_LENGTH,
  skipPlacement,
  studyStreak,
  resumeGroup,
  suggestNextGroup,
  toDayKey,
  type AcademyProgress,
} from "../../core/academy";
import type { Continent, CountryCode, CountryIndex } from "../../core/countries";
import { allCountryProfiles } from "../../core/countries/profiles";
import type { WorldCountryFeature } from "../../core/map";
import { el } from "../dom/createElement";
import { shellIcon } from "../shell/icons";
import { createSiteHeader, markShellScreen, type SiteHeaderHandle } from "../shell";
import { createMasteryMap } from "../components/academy/MasteryMap";
import { groupCard, regionFlags } from "../components/academy/hubCards";
import { groupPanel } from "../components/academy/hubGroupPanel";
import { createProfileSearch } from "../components/academy/profileSearch";
import "../../styles/country-search.css";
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
  /** The map toolbar's link to the index of every country. */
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

  // Keep the finder available while a group is open, so a second lookup can jump straight there.
  const search = createProfileSearch({
    profiles: allCountryProfiles(),
    countryIndex,
    placeholder: "Country or capital",
    label: "Find a country on the map",
    onSelect: (code) => selectCountry(code, search.input),
    maxResults: 5,
  });
  search.element.classList.add("academy-search");
  search.input.classList.add("academy-search-input");
  search.element.prepend(shellIcon("map-pin", 18, 2));
  const toolbar = el("div", {
    className: "academy-map-toolbar",
    children: [
      search.element,
      ...(options.onOpenAtlas ? [el("button", {
        className: "academy-atlas-link",
        attrs: { type: "button", "aria-label": "Country atlas" },
        children: [shellIcon("book-open", 18), document.createTextNode("Atlas")],
        on: { click: options.onOpenAtlas },
      })] : []),
    ],
  });

  const siteHeader: SiteHeaderHandle | null = options.shell ? createSiteHeader(options.shell, { section: "learn" }) : null;

  // Choosing a continent moves the map there and shortens the list to it.
  const filterLabel = el("span", { text: "All continents" });
  const filterButton = el("summary", { children: [shellIcon("globe", 16), filterLabel, shellIcon("chevron-down", 16, 2)] });
  const chips = el("div", { className: "academy-chips", attrs: { role: "group", "aria-label": "Zoom the map to a continent" } });
  const filter = el("details", { className: "academy-filter", children: [filterButton, chips] });
  const regionCount = el("h2", { attrs: { id: "academy-trail-title" } });
  filter.addEventListener("toggle", () => {
    if (filter.open) chips.scrollIntoView?.({ block: "nearest" });
  });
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
          "aria-label": `${continent ?? "All continents"}: ${cleared} of ${stops} regions cleared, ${percent}%`,
        },
        children: [
          document.createTextNode(continent ?? "All continents"),
          el("small", { text: `${cleared} / ${stops}` }),
          shellIcon("check", 16, 2.4),
        ],
        on: { click: () => setContinent(continent) },
      });
    });
    chips.replaceChildren(...tiles);
  }

  // ---------- Side column: where you are, then every group, or the one that's open ----------
  const summaryHost = el("div", { className: "academy-summary" });
  const trailHost = el("div", { className: "academy-trail-body" });
  const browse = el("div", {
    className: "academy-browse",
    children: [
      summaryHost,
      el("section", {
        className: "academy-trail",
        attrs: { "aria-labelledby": "academy-trail-title" },
        children: [
          el("div", {
            className: "academy-trail-head",
            children: [regionCount, filter],
          }),
          trailHost,
        ],
      }),
    ],
  });
  const panelHost = el("div", { className: "academy-panel-host" });
  const side = el("aside", { className: "academy-side", attrs: { "aria-label": "Your progress" }, children: [browse, panelHost] });
  const hero = el("main", { className: "academy-main", children: [el("div", { className: "academy-map-stage", children: [map.element, toolbar] }), side] });

  const element = el("section", {
    className: "academy-screen",
    attrs: { id: "academy", "aria-label": "Learn" },
    children: [...(siteHeader ? [siteHeader.element] : []), hero],
  });
  if (siteHeader) markShellScreen(element, "site");
  function dismissFilter(event: Event): void {
    if (filter.open && event.target instanceof Node && !filter.contains(event.target)) filter.open = false;
  }
  element.addEventListener("pointerdown", dismissFilter);
  element.addEventListener("focusin", dismissFilter);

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
        el("h1", { className: "academy-title", text: "Learn the world" }),
        el("p", {
          className: "academy-mastery",
          children: [el("strong", { text: `${status.mastered} of ${totalCountries}` }), document.createTextNode(" countries mastered")],
        }),
        el("div", {
          className: "academy-rank-name",
          children: [
            el("strong", { className: "academy-rank-title", children: [shellIcon("compass", 18, 2), document.createTextNode(status.level.title)] }),
            el("span", { text: status.next ? `${plural(toNext, "more country", "more countries")} to ${status.next.title}` : "Top rank reached" }),
          ],
        }),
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
        ...(streak > 0 ? [el("p", { className: "academy-streak", children: [shellIcon("calendar-days", 16), document.createTextNode(`Learning ${plural(streak, "day")} running`)] })] : []),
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
        shellIcon("rotate-ccw", 18, 2),
        el("strong", { children: [document.createTextNode("Review "), el("span", { className: "academy-review-count", text: String(due) }), document.createTextNode(due === 1 ? " card" : " cards")] }),
        shellIcon("arrow-right", 20, 2),
      ],
      on: { click: () => options.onStartLesson("review") },
    });
  }

  function welcomeCard(): HTMLElement {
    const passport = el("span", {
      className: "academy-passport",
      attrs: { "aria-hidden": "true" },
      children: [
        el("span", { className: "academy-ticket", children: [shellIcon("plane", 14, 2)] }),
        el("span", { className: "academy-cover", children: [shellIcon("globe", 26, 1.4)] }),
      ],
    });
    return el("section", {
      className: "academy-welcome",
      attrs: { "aria-labelledby": "academy-welcome-title" },
      children: [
        passport,
        el("h2", { attrs: { id: "academy-welcome-title" }, text: "Find your level" }),
        el("p", { text: `Answer ${PLACEMENT_LENGTH} questions to fill in the places you already know.` }),
        el("div", {
          className: "academy-welcome-actions",
          children: [
            el("button", {
              className: "primary-action academy-find-level",
              attrs: { type: "button" },
              children: [document.createTextNode("Take the quiz"), shellIcon("arrow-right", 17, 2)],
              on: { click: () => options.onStartPlacement() },
            }),
            el("button", {
              className: "ghost-action academy-from-scratch",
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
        regionFlags(next, countryIndex),
        el("p", { className: "academy-continue-when", text: resume ? "Continue learning" : "Up next" }),
        el("h2", { attrs: { id: "academy-continue-title" }, text: next.title }),
        el("div", {
          className: "academy-continue-actions",
          children: [
            el("button", { className: "primary-action academy-continue-start", attrs: { type: "button" }, children: [document.createTextNode(resume ? "Resume lesson" : "Start lesson"), shellIcon("arrow-right", 17, 2)], on: { click: () => options.onStartLesson(next.id) } }),
            el("button", {
              className: "ghost-action",
              attrs: { type: "button", "data-group-id": next.id },
              text: "View countries",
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
    summaryHost.replaceChildren(rankCard(progress), ...(review ? [review] : []), firstRun ? welcomeCard() : continueCard(progress));
    element.classList.toggle("is-first-run", firstRun);
  }

  function renderTrail(progress: AcademyProgress): void {
    const focusedGroup = document.activeElement instanceof HTMLElement && trailHost.contains(document.activeElement) ? document.activeElement.dataset.groupId : undefined;
    const nextId = suggestNextGroup(progress)?.id ?? null;
    regionCount.textContent = plural(LEARNING_GROUPS.filter((group) => !continentFilter || group.continent === continentFilter).length, "region");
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
                  countryIndex,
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

  /** The sidebar scrolls on desktop, the whole page on a phone. */
  let listScroll = 0;
  let pageScroll = 0;

  function openGroup(groupId: string, openOptions: { readonly initial?: boolean; readonly fromMap?: boolean; readonly returnFocus?: HTMLElement | null } = {}): void {
    const group = findGroup(groupId);
    if (!group) return;
    const changed = openGroupId !== group.id;
    if (!openGroupId) {
      listScroll = side.scrollTop;
      pageScroll = element.scrollTop;
    }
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
    element.scrollTop = pageScroll;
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
    filterLabel.textContent = continent ?? "All continents";
    filter.open = false;
    filterButton.focus({ preventScroll: true });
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
    if (event.key === "Escape" && filter.open) {
      event.preventDefault();
      filter.open = false;
      filterButton.focus();
      return;
    }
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
      search.destroy();
      element.removeEventListener("pointerdown", dismissFilter);
      element.removeEventListener("focusin", dismissFilter);
      element.removeEventListener("keydown", onKeyDown);
      map.destroy();
      siteHeader?.destroy();
    },
  };
}
