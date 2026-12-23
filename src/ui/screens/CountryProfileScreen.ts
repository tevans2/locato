import type { Screen } from "../../app/router";
import type { ShellContext } from "../shell/types";
import type { AcademyProgressStore } from "../../app/academyProgress";
import type { CountryIndex } from "../../core/countries";
import type { WorldCountryFeature } from "../../core/map";
import {
  ACADEMY_SKILLS,
  countryMastery,
  getCard,
  groupForCountry,
  lookalikesFor,
  type AcademyProgress,
  type AcademySkill,
  type LookalikeSet,
  type MasteryLevel,
} from "../../core/academy";
import {
  allCountryProfiles,
  formatArea,
  formatPopulation,
  formatRank,
  getCountryProfile,
  neighboursOf,
  PROFILE_COUNTRY_COUNT,
  type CountryProfile,
} from "../../core/countries/profiles";
import { appLink, el } from "../dom/createElement";
import { createSiteHeader, markShellScreen, type SiteHeaderHandle } from "../shell";
import { shellIcon } from "../shell/icons";
import { createProfileSearch, type ProfileSearch } from "../components/academy/profileSearch";
import { createFeatureSilhouette, createProfileLocator, type ProfileLocator } from "../components/academy/profileLocator";
import {
  areaComparison,
  distinctNativeNames,
  otherCapitals,
  populationDensity,
  standfirst,
  unStatus,
} from "../components/academy/profileFacts";
import { countryPageTitle } from "../../core/pageTitles";
import "../../styles/country-profile.css";

export interface CountryProfileScreenOptions {
  /** Navigation shell (docs/navigation.md). */
  readonly shell?: ShellContext;
  readonly countryIndex: CountryIndex;
  readonly worldCountryFeatures: readonly WorldCountryFeature[];
  readonly progressStore: AcademyProgressStore;
  /** ISO alpha-2, upper case. May be unknown — render a friendly not-found state. */
  readonly code: string;
  readonly onBack: () => void;
  readonly onHome: () => void;
  /** Open another country's profile (neighbours, lookalikes). */
  readonly onOpenCountry: (code: string) => void;
  /** Flip to the previous/next country in the atlas; replaces the page rather than stacking history. Defaults to onOpenCountry. */
  readonly onFlipCountry?: (code: string) => void;
  readonly onStartLesson: (lessonId: string) => void;
  readonly onOpenAcademy: (groupId?: string) => void;
  /** The breadcrumb's "Atlas" (the country index). */
  readonly onOpenAtlas?: () => void;
}

const SKILL_LABELS: Readonly<Record<AcademySkill, string>> = {
  flag: "Flag",
  shape: "Outline",
  capital: "Capital",
  map: "On the map",
};

const LOOKALIKE_KIND: Readonly<Record<AcademySkill, string>> = {
  flag: "Similar flags",
  shape: "Similar outlines",
  capital: "Confusable capitals",
  map: "Easily swapped on the map",
};

const MASTERY_LABELS: Readonly<Record<MasteryLevel, string>> = {
  new: "Not started",
  learning: "Learning",
  familiar: "Familiar",
  mastered: "Mastered",
};

const MAX_BOX = 5;

// Outline assets that don't read well (date-line artefacts, hairline atoll rings); these are
// drawn from the map geometry instead.
const POOR_SHAPE_ASSETS = new Set(["KI", "MV", "TV", "MH", "FM", "PW", "TO"]);

function button(className: string, children: readonly Node[], onClick: () => void, attrs: Record<string, string> = {}): HTMLButtonElement {
  return el("button", { className, attrs: { type: "button", ...attrs }, children, on: { click: () => onClick() } });
}

function text(value: string): Text {
  return document.createTextNode(value);
}

function absoluteAsset(src: string): string {
  try {
    return new URL(src, document.baseURI).href;
  } catch {
    return src;
  }
}

function shapeSilhouette(profile: CountryProfile, className = "cp-shape"): HTMLElement {
  const url = absoluteAsset(profile.shapeSrc).replace(/"/g, "%22");
  return el("div", {
    className,
    attrs: {
      role: "img",
      "aria-label": `Outline of ${profile.name}`,
      style: `-webkit-mask-image: url("${url}"); mask-image: url("${url}");`,
    },
  });
}

function flagImage(profile: CountryProfile, className: string, alt = `Flag of ${profile.name}`): HTMLImageElement {
  return el("img", { className, attrs: { src: profile.flagSrc, alt, decoding: "async" } });
}

interface FactSpec {
  readonly label: string;
  readonly value: string | Node;
  readonly detail?: readonly (string | null | undefined)[];
  readonly wide?: boolean;
  readonly key: string;
}

function factCell(spec: FactSpec): HTMLElement {
  const details = (spec.detail ?? []).filter((line): line is string => Boolean(line));
  return el("div", {
    className: `cp-fact${spec.wide ? " is-wide" : ""}`,
    attrs: { "data-fact": spec.key },
    children: [
      el("dt", { className: "cp-fact-label", text: spec.label }),
      el("dd", {
        className: "cp-fact-body",
        children: [
          el("span", { className: "cp-fact-value", children: [typeof spec.value === "string" ? text(spec.value) : spec.value] }),
          ...details.map((line) => el("span", { className: "cp-fact-detail", text: line })),
        ],
      }),
    ],
  });
}

function sortedProfiles(): readonly CountryProfile[] {
  return [...allCountryProfiles()].sort((a, b) => a.name.localeCompare(b.name, "en"));
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

export function createCountryProfileScreen(options: CountryProfileScreenOptions): Screen {
  const profile = getCountryProfile(options.code);
  const ordered = sortedProfiles();
  const cleanups: (() => void)[] = [];

  const featureByCode = new Map(options.worldCountryFeatures.map((f) => [f.code.toUpperCase(), f]));
  function silhouette(p: CountryProfile, className = "cp-shape"): Element {
    const feature = POOR_SHAPE_ASSETS.has(p.code) ? featureByCode.get(p.code) : undefined;
    const drawn = feature ? createFeatureSilhouette(feature, p.capitalLatLng ?? p.latlng, `Outline of ${p.name}`) : null;
    if (drawn) {
      drawn.classList.add(className);
      return drawn;
    }
    return shapeSilhouette(p, className);
  }

  const searches: ProfileSearch[] = [];
  function searchPicker(placeholder?: string): HTMLElement {
    const search = createProfileSearch({
      profiles: ordered,
      countryIndex: options.countryIndex,
      onSelect: (code) => options.onOpenCountry(code),
      ...(placeholder ? { placeholder } : {}),
    });
    searches.push(search);
    return search.element;
  }

  const index = profile ? ordered.findIndex((p) => p.code === profile.code) : -1;
  const prev = index >= 0 ? ordered[(index - 1 + ordered.length) % ordered.length]! : null;
  const next = index >= 0 ? ordered[(index + 1) % ordered.length]! : null;
  const flip = (code: string): void => (options.onFlipCountry ?? options.onOpenCountry)(code);

  // Site header (Learn) + breadcrumb "Learn › Atlas › <Country>".
  const siteHeader: SiteHeaderHandle | null = options.shell ? createSiteHeader(options.shell, { section: "learn" }) : null;
  const crumbs = el("nav", {
    className: "cp-crumbs",
    attrs: { "aria-label": "Breadcrumb" },
    children: [
      button("cp-crumb", [text("Learn")], () => (options.shell ? options.shell.openSection("learn") : options.onOpenAcademy())),
      button("cp-crumb", [text("All countries")], () => (options.onOpenAtlas ?? options.onBack)()),
      el("span", { className: "cp-crumb is-current", text: profile?.name ?? "Not found", attrs: { "aria-current": "page" } }),
    ],
  });

  const atlasBar = el("div", {
    className: "cp-atlasbar",
    children: [
      crumbs,
      searchPicker(),
      ...(prev && next
        ? [
            el("div", {
              className: "cp-stepper",
              attrs: { role: "group", "aria-label": "Browse alphabetically" },
              children: [
                button("cp-step cp-step-prev", [shellIcon("arrow-left", 20, 2)], () => flip(prev.code), { "aria-label": `Previous country: ${prev.name}`, title: `${prev.name} (←)` }),
                el("span", { className: "cp-step-count", text: `${index + 1} of ${ordered.length}`, attrs: { "aria-hidden": "true" } }),
                button("cp-step cp-step-next", [shellIcon("arrow-right", 20, 2)], () => flip(next.code), { "aria-label": `Next country: ${next.name}`, title: `${next.name} (→)` }),
              ],
            }),
          ]
        : []),
    ],
  });

  const page = el("main", { className: "cp-page" });
  const element = el("section", {
    className: `country-profile-screen${profile ? "" : " is-not-found"}`,
    attrs: {
      id: "country-profile", "aria-label": profile ? `${profile.name} country profile` : "Country not found" },
    children: [...(siteHeader ? [siteHeader.element] : []), atlasBar, page],
  });
  if (siteHeader) markShellScreen(element, "site");

  let locator: ProfileLocator | null = null;

  if (!profile) {
    document.title = "Country not found · Locato";
    renderNotFound();
  } else {
    document.title = countryPageTitle(profile.name);
    element.dataset.country = profile.code;
    renderProfile(profile);

    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || isTypingTarget(event.target)) return;
      if (!element.isConnected) return;
      if (event.key === "ArrowLeft" && prev) { event.preventDefault(); flip(prev.code); }
      if (event.key === "ArrowRight" && next) { event.preventDefault(); flip(next.code); }
    };
    document.addEventListener("keydown", onKey);
    cleanups.push(() => document.removeEventListener("keydown", onKey));
  }

  function renderNotFound(): void {
    const code = options.code.trim().toUpperCase();
    const suggestions = ["JP", "BR", "ZA", "IS", "NP", "NZ"].map((c) => getCountryProfile(c)).filter((p): p is CountryProfile => p !== null);
    page.append(
      el("div", {
        className: "cp-notfound",
        children: [
          el("h1", { className: "cp-notfound-title", text: "That page isn’t in our atlas." }),
          el("p", { className: "cp-notfound-copy", text: `Search any of the ${PROFILE_COUNTRY_COUNT} countries by name, nickname or capital, or start with one of these.` }),
          searchPicker("Try “Japan”, “Holland” or “Nairobi”…"),
          el("ul", {
            className: "cp-suggestions",
            attrs: { "aria-label": "Suggested countries" },
            children: suggestions.map((p) => el("li", { children: [countryChip(p)] })),
          }),
          el("div", {
            className: "cp-notfound-actions",
            children: [
              button("primary-action", [text("Any country")], () => {
                const pick = ordered[Math.floor(Math.random() * ordered.length)];
                if (pick) options.onOpenCountry(pick.code);
              }),
              button("secondary-action", [text("Go to Learn")], () => options.onOpenAcademy()),
            ],
          }),
        ],
      }),
    );
  }

  function countryChip(p: CountryProfile, extraClass = ""): HTMLAnchorElement {
    return appLink(`?country=${p.code.toLowerCase()}`, () => options.onOpenCountry(p.code), {
      className: `cp-chip${extraClass}`,
      attrs: { "aria-label": `Open ${p.name}`, "data-code": p.code },
      children: [flagImage(p, "cp-chip-flag", ""), el("span", { className: "cp-chip-name", text: p.name })],
    });
  }

  function renderProfile(p: CountryProfile): void {
    const group = groupForCountry(p.code);
    const neighbours = neighboursOf(p.code);
    const population = formatPopulation(p.populationMillions);

    // ---- Hero -----------------------------------------------------------------------------
    const natives = distinctNativeNames(p);
    const masteryPanel = el("div", { className: "cp-mastery", attrs: { "aria-live": "polite" } });
    const renderMastery = (progress: AcademyProgress) => masteryPanel.replaceChildren(...masteryContent(p, progress, group?.id));
    renderMastery(options.progressStore.get());
    cleanups.push(options.progressStore.subscribe(renderMastery));

    const names = [...(p.officialName && p.officialName !== p.name ? [p.officialName] : []), ...natives.map((n) => n.name)];
    const hero = el("header", {
      className: "cp-hero",
      children: [
        el("div", { className: "cp-flag-stage", children: [flagImage(p, "cp-flag")] }),
        el("div", {
          className: "cp-hero-copy",
          children: [
            el("p", { className: "cp-kicker", text: p.subregion && p.subregion !== p.continent ? p.subregion : p.continent }),
            el("h1", { className: "cp-name", text: p.name }),
            ...(names.length ? [el("p", { className: "cp-official", text: names.join(", ") })] : []),
            el("p", { className: "cp-standfirst", text: standfirst(p, population) }),
            masteryPanel,
          ],
        }),
      ],
    });

    // ---- Where in the world ---------------------------------------------------------------
    locator = createProfileLocator({
      profile: p,
      neighbourCodes: neighbours.map((n) => n.code),
      features: options.worldCountryFeatures,
      countryIndex: options.countryIndex,
      onOpenCountry: options.onOpenCountry,
    });

    const neighbourBlock = el("section", {
      className: "cp-neighbours",
      children: [
        el("h2", { text: neighbours.length ? "Next door" : "No land borders" }),
        neighbours.length
          ? el("ul", { className: "cp-chip-row", children: neighbours.map((n) => el("li", { children: [countryChip(n, " cp-neighbour-chip")] })) })
          : el("p", { text: `${p.name} is surrounded by water.` }),
      ],
    });
    const where = el("section", { className: "cp-where", attrs: { "aria-label": `${p.name} on the map` }, children: [locator.element] });

    // ---- At a glance ----------------------------------------------------------------------
    const extraCapitals = otherCapitals(p);
    const currencyLines = p.currencies.map((c) => `${c.code}${c.symbol ? ` (${c.symbol})` : ""}`);
    const un = unStatus(p);
    const facts: FactSpec[] = [
      {
        key: "capital",
        label: extraCapitals.length ? "Capitals" : "Capital",
        value: p.capital,
        detail: extraCapitals.length ? [`Also ${extraCapitals.join(" and ")}`] : [],
      },
      {
        key: "population",
        label: "Population",
        value: population,
        detail: [p.populationRank ? formatRank(p.populationRank, "most populous") : null, populationDensity(p)],
      },
      {
        key: "area",
        label: "Area",
        value: formatArea(p.areaKm2),
        detail: [formatRank(p.areaRank, "largest"), areaComparison(p.areaKm2, p.code)],
      },
      {
        key: "languages",
        label: p.languages.length === 1 ? "Language" : "Languages",
        value: p.languages.join(", "),
        wide: p.languages.length > 4,
      },
      {
        key: "currency",
        label: p.currencies.length > 1 ? "Currencies" : "Currency",
        value: p.currencies.map((c) => c.name).join(" and ") || "—",
        detail: [currencyLines.join(", ")],
      },
      { key: "demonym", label: "People are called", value: p.demonym || "—" },
      { key: "calling", label: "Calling code", value: p.callingCode ?? "—" },
      { key: "tld", label: "Web domain", value: p.tld[0] ?? "—", detail: p.tld.length > 1 ? [`Also ${p.tld.slice(1).join(", ")}`] : [] },
      { key: "driving", label: "Drives on the", value: p.drivingSide === "left" ? "Left" : "Right" },
      {
        key: "coast",
        label: "Coastline",
        value: p.landlocked ? "Landlocked" : "Coastal",
        detail: [p.landlocked ? "No access to the open sea" : p.borders.length === 0 ? "Surrounded by water" : "Has a sea coast"],
      },
      ...(p.highestPoint
        ? [{ key: "highest", label: "Highest point", value: p.highestPoint.name, detail: [`${p.highestPoint.metres.toLocaleString("en-US")} m above sea level`] }]
        : []),
      { key: "un", label: "United Nations", value: un.value, detail: [un.detail] },
    ];

    const glance = el("section", { className: "cp-glance", attrs: { "aria-label": "Facts" }, children: [el("dl", { className: "cp-facts", children: facts.map(factCell) })] });

    // ---- How to remember it ---------------------------------------------------------------
    const remember = el("div", {
      className: "cp-more",
      children: [
        el("section", { className: "cp-memory-card is-shape", children: [el("h2", { text: "Its shape" }), silhouette(p, "cp-memory-shape"), el("p", { className: "cp-memory-text", text: p.hook })] }),
        el("section", { className: "cp-memory-card is-flag", children: [el("h2", { text: "The flag" }), el("p", { className: "cp-memory-text", text: p.flagNote })] }),
        neighbourBlock,
        el("section", { className: "cp-funfacts", children: [el("h2", { text: "Worth knowing" }), el("ul", { className: "cp-funfact-list", children: p.funFacts.map((fact) => el("li", { text: fact })) })] }),
        el("section", { className: "cp-landmarks", children: [el("h2", { text: "Famous places" }), el("ul", { className: "cp-landmark-list", children: p.landmarks.map((landmark) => el("li", { text: landmark })) })] }),
      ],
    });

    // ---- Lookalikes -----------------------------------------------------------------------
    const sets = lookalikesFor(p.code);
    const lookalikes = sets.length
      ? el("section", {
          className: "cp-lookalikes",
          attrs: { "aria-labelledby": "cp-lookalikes-title" },
          children: [
            el("h2", { text: "Easy to mix up with", attrs: { id: "cp-lookalikes-title" } }),
            el("div", { className: "cp-lookalike-list", children: sets.map((set) => lookalikeCard(p, set)) }),
            button("secondary-action cp-drill", [text("Practise telling them apart")], () => options.onStartLesson(`lookalikes:${p.code}`), { "aria-label": `Practise telling ${p.name} from its lookalikes` }),
          ],
        })
      : null;

    // ---- Learn it -------------------------------------------------------------------------
    const learn = group
      ? el("section", {
          className: "cp-learn",
          attrs: { "aria-labelledby": "cp-learn-title" },
          children: [
            el("div", {
              className: "cp-learn-copy",
              children: [
                el("h2", { className: "cp-learn-title", text: group.title, attrs: { id: "cp-learn-title" } }),
                el("p", { className: "cp-learn-blurb", text: `${p.name} is learned with ${group.countryCodes.length - 1} others.` }),
                el("ul", {
                  className: "cp-learn-flags",
                  attrs: { "aria-label": `Countries in ${group.title}` },
                  children: group.countryCodes
                    .map((code) => getCountryProfile(code))
                    .filter((g): g is CountryProfile => g !== null)
                    .map((g) =>
                      el("li", {
                        children: [
                          g.code === p.code
                            ? el("span", { className: "cp-learn-flag is-current", attrs: { title: `${g.name} (this country)` }, children: [flagImage(g, "", `${g.name} (this country)`)] })
                            : button("cp-learn-flag", [flagImage(g, "", "")], () => options.onOpenCountry(g.code), { "aria-label": `Open ${g.name}`, title: g.name }),
                        ],
                      }),
                    ),
                }),
              ],
            }),
            el("div", {
              className: "cp-learn-actions",
              children: [
                button("primary-action", [text("Start this lesson")], () => options.onStartLesson(group.id), { "data-action": "practise" }),
                button("secondary-action", [text("See the region")], () => options.onOpenAcademy(group.id), { "data-action": "open-group" }),
              ],
            }),
          ],
        })
      : null;

    // ---- Browse ---------------------------------------------------------------------------
    const browse = prev && next
      ? el("nav", {
          className: "cp-browse",
          attrs: { "aria-label": "Previous and next country" },
          children: [
            button("cp-browse-link is-prev", [shellIcon("arrow-left", 20, 2), text(prev.name)], () => flip(prev.code), { "data-code": prev.code, "aria-label": `Previous: ${prev.name}` }),
            button("cp-browse-link is-next", [text(next.name), shellIcon("arrow-right", 20, 2)], () => flip(next.code), { "data-code": next.code, "aria-label": `Next: ${next.name}` }),
          ],
        })
      : null;

    page.append(...[hero, glance, where, remember, lookalikes, learn, browse].filter((node): node is HTMLElement => node !== null));
  }

  function masteryContent(p: CountryProfile, progress: AcademyProgress, groupId: string | undefined): Node[] {
    const level = countryMastery(progress, p.code);
    const boxes = ACADEMY_SKILLS.map((skill) => ({ skill, box: getCard(progress, p.code, skill).box }));
    masteryPanelLevel(level);
    if (level === "new") {
      return [
        ...(groupId ? [button("primary-action", [text("Learn it now")], () => options.onStartLesson(groupId), { "data-action": "learn-now" })] : []),
        el("p", { className: "cp-mastery-empty", text: `You haven’t studied ${p.name} yet.` }),
      ];
    }
    return [
      el("div", {
        className: "cp-mastery-head",
        children: [el("span", { className: "cp-mastery-label", text: "You know this country: " }), el("span", { className: `cp-level is-${level}`, text: MASTERY_LABELS[level] })],
      }),
      el("ul", {
        className: "cp-skill-list",
        children: boxes.map(({ skill, box }) =>
          el("li", {
            className: "cp-skill",
            attrs: { "aria-label": `${SKILL_LABELS[skill]}: ${box} of ${MAX_BOX}` },
            children: [
              el("span", { className: "cp-skill-name", text: SKILL_LABELS[skill], attrs: { "aria-hidden": "true" } }),
              el("i", { attrs: { "aria-hidden": "true", style: `--v:${box / MAX_BOX}` } }),
            ],
          }),
        ),
      }),
    ];
  }

  function masteryPanelLevel(level: MasteryLevel): void {
    element.dataset.mastery = level;
  }

  function lookalikeCard(p: CountryProfile, set: LookalikeSet): HTMLElement {
    const members = [p.code, ...set.codes.filter((code) => code !== p.code)]
      .map((code) => getCountryProfile(code))
      .filter((m): m is CountryProfile => m !== null);
    const visual = (m: CountryProfile): HTMLElement => {
      if (set.skill === "flag") return el("div", { className: "cp-look-visual is-flag", children: [flagImage(m, "cp-look-flag", "")] });
      if (set.skill === "capital") return el("div", { className: "cp-look-visual is-capital", children: [el("span", { className: "cp-look-capital", text: m.capital })] });
      return el("div", { className: "cp-look-visual is-shape", children: [silhouette(m, "cp-look-shape")] });
    };
    return el("article", {
      className: `cp-look-card skill-${set.skill}`,
      attrs: { "data-skill": set.skill },
      children: [
        el("p", { className: "cp-look-kind", text: LOOKALIKE_KIND[set.skill] }),
        el("ul", {
          className: `cp-look-row count-${members.length}`,
          children: members.map((m) =>
            el("li", {
              children: [
                m.code === p.code
                  ? el("div", {
                      className: "cp-look-item is-self",
                      children: [visual(m), el("span", { className: "cp-look-name", children: [text(m.name), el("span", { className: "cp-look-this", text: "This one" })] })],
                    })
                  : button("cp-look-item", [visual(m), el("span", { className: "cp-look-name", text: m.name })], () => options.onOpenCountry(m.code), {
                      "aria-label": `Open ${m.name}`,
                      "data-code": m.code,
                    }),
              ],
            }),
          ),
        }),
        el("p", { className: "cp-look-tip", text: set.tip }),
      ],
    });
  }

  return {
    element,
    destroy: () => {
      for (const cleanup of cleanups.splice(0)) cleanup();
      for (const search of searches) search.destroy();
      locator?.destroy();
      siteHeader?.destroy();
    },
  };
}

