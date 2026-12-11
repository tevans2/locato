# Jetto

**Five flights. One destination.** A free daily geography game at [jetto.locato.quest](https://jetto.locato.quest): you get a starting city and a destination, and five flights. Each flight asks a geography question; name a country that fits and your plane flies to its capital, as long as it's within range. Your knowledge decides where you *can* go, and your planning decides whether you get there.

The key idea is that a correct answer is not necessarily a good one. "Name a country crossed by the equator" is satisfied by Kenya and by Gabon, but only one of them brings Tokyo within reach.

Jetto is a standalone game by the maker of [Locato](https://locato.quest). It lives in this repo as its own package, builds to a static site, deploys on its own, and shares **no code at runtime** with the game (see *Data*). Nothing in `jetto/` is part of the Locato build, Docker image or Fly deploys.

## Run it

```sh
cd jetto
npm install
npm run dev        # http://127.0.0.1:5180
npm test           # engine, solver, scoring, daily scheduling, every shipped puzzle
npm run build      # type-check + production build -> dist/
npm run preview    # serve dist/ locally
npm run e2e        # real-browser scenarios against the build (see Testing)
```

Open `/?seed=anything` for a reproducible Free Flight (`?seed=` resumes the same game on refresh).

## How the game works

| | |
| --- | --- |
| Flights | 5 per puzzle. Flights 1–4 each have a question; flight 5 is always the direct hop to the destination. |
| Range | 5,000 / 6,000 / 7,000 km per hop, per puzzle. Great-circle (haversine) distance. |
| Landing | The chosen country's capital. Arriving within 60 km of the destination city counts as arriving. |
| Direct flight | Whenever the destination is within range and a flight remains, fly straight there; no question. |
| Wrong answer | Explained and counted. It never costs a flight, but it **damages the engine**: an engine gauge under the answer box (and three lights under the header plane) loses a segment per wrong answer, the map flashes red with an "Engine damaged" banner, and the plane trails smoke, then flames. The third forces an *emergency landing* where the plane is, and the trip is lost (`MAX_STRIKES` in `rules.ts`, `state.grounded`). Without it, players could name countries until one fits. |
| Hold | Skip the current question and stay put. **Uses a flight**, needs a second tap, and is always available while a question is open, so a player is never stuck (no country fits within range, or they can't think of one). The confirm warns when holding would leave the destination out of reach. |
| Right country, out of range | Reported as a range problem, not a knowledge failure. Not counted as wrong, and no engine damage. |
| Win / lose | Reach the destination within the flights, or the plane ends short. A loss is lost once the last hop can't be made, or on the third wrong answer. |

**Scoring** is stats, not an opaque number, in this order: reached the destination → fewest flights → shortest distance → fewest wrong answers. A failed run ranks by how close it ended and can never outrank a win (`compareResults`). *Route efficiency* = direct great-circle distance start→destination ÷ distance flown (≤ 100%). *Grades* are relative to what the puzzle allows, using the solver's par: **Captain** = par flights (or fewer), **First Officer** = par+1, **Navigator** = par+2, **Cadet** = more. Time never counts.

**Modes.** *Daily Flight*: one shared puzzle per UTC day (rolls over at 00:00 UTC), one official attempt, resumable, streak-tracked. *Free Flight*: unlimited puzzles, generated and validated in the browser from a random seed, at a chosen level (Easy / Medium / Hard, encoded as an `e-`/`m-`/`h-` seed prefix). The next route is generated ahead of time in an idle moment, so "Another flight" is instant.

**Play aids.** Every capital is a dot; those within range glow amber (the Range toggle switches this off). A question bar on the map keeps the current and next question in view. Tap any country to get a "Fly here" card with its distance and range status, never whether the answer is right. A rejected answer is marked on the map (a cross, plus a dashed line if it was merely too far). *Hints* are free, counted (`state.hints`, `hint_used` event, shown on the result) and graded: level 1 names the region of a best next stop, level 2 adds its first letter; they are solved from the plane's current position (`solve(..., { from })`) and never name the country. When no country that fits is within range, or the destination can no longer be reached in time, the panel says so plainly (hold is then the way on, or the player flies on to finish as close as they can). *Par* is shown from the start (the "par N" chip by the flight dots), so the Captain target is clear before the first flight. Double-tap or pinch zooms around the point under your fingers; the +/− buttons are hidden on touch screens. On phones the autocomplete opens upwards, pinned to the viewport, with the best match nearest the input. Vibration (on by default where supported) and synthesised sound effects (off by default) are in Settings, reachable from the stats dialog on phones.

## Architecture

Static and client-side: the game has no backend. `src/engine/` is pure TypeScript with no DOM access; `src/ui/` is vanilla DOM + SVG. A small Cloudflare Worker (`worker/`) handles only `/api/*`: the analytics collector and the admin report (see *Analytics*).

```
src/engine/
  geo.ts          great-circle distance, bearing, arcs (date-line safe), longitude helpers
  projection.ts   Miller projection in degree units (tiles every 360, so the date line needs no special cases)
  constraints.ts  flight constraints as serialisable data: test(), describe(), short(), explain()
  countries.ts    dataset loader, answer matching and autocomplete (diacritics, aliases, codes)
  solver.ts       exact search over (country, flights used); par, route counts, openers, best route
  generator.ts    deterministic seed -> puzzle, only returns puzzles that pass the publishing bar
  game.ts         pure state machine: evaluate / commitCountry / commitDirect, serialisable GameState
  scoring.ts      summary, route efficiency, grades, result ordering
  daily.ts        UTC day rollover, daily numbering
  stats.ts        streaks and personal bests        share.ts  spoiler-free share text
  hints.ts        graded hints and "can I still win" (solved with holds)
  difficulty.ts   exact player-model outlook: chance to arrive / match par (puzzle difficulty)
  distances.ts    cached capital-to-capital distances for the solver and model
src/ui/
  app.ts          controller: rendering, autocomplete, dialogs, sharing, persistence
  map.ts          SVG map, range ring, flight animation, pan/zoom/pinch
  pass.ts         boarding-pass result image (Canvas), also the shared image
src/storage.ts    one versioned localStorage key; never throws (in-memory fallback)
src/analytics.ts  privacy-conscious event queue (see Analytics); event names in src/analyticsEvents.ts
src/admin/        /admin: the analytics dashboard for Locato admins (admin.html)
worker/
  index.ts        the Worker: POST /api/events, GET /api/admin/stats; everything else is a static file
  events.ts       validates event batches        stats.ts  the admin report (SQL)
  auth.ts         checks the admin token Locato signs        migrations/  D1 schema
src/data/         countries.json, map.json (generated), daily.json (generated)
```

**One rule implementation.** The same `test()` decides whether an answer is accepted in play and what the solver and generator consider valid, so a puzzle's promises and the game's behaviour cannot drift apart.

**State.** `GameState` is plain JSON (puzzle id, a fingerprint of the puzzle's data, position, flight history, wrong/out-of-range counts, timestamps). It is saved after every committed action and *before* the flight animation starts, so a refresh mid-flight can neither lose nor repeat a move. Saved state is only resumed if the puzzle id, state version **and** puzzle fingerprint match.

### Constraints

Prompts are data, not strings: `initial`, `capitalInitial`, `popOver`/`popUnder`, `continent`, `otherContinent`, `subregion`, `landlocked`, `noLandBorders`, `equator`, `sea`, `bordersCountry`, `bordersAtLeast`, `areaOver`/`areaUnder`, `smallerPop`/`largerPop` (relative to where you are), `drivesLeft`, `hemisphere` (by the capital), word play (`nameLength` four/five letters, `nameEnds` "stan"/"land"/"ia", `capitalSameInitial`), and two more relative ones: `chain` (word chain: starts with the last letter of the current country's name, the letter is spelled out in the prompt) and `bordersCurrent` (a neighbour of where you are). Kinds are drawn with weights (`WEIGHTS` in `generator.ts`): questions a curious non-expert can reason about come up most; statistic-heavy ones (areas, neighbour counts, population cut-offs) are occasional. Presentation is separate from the predicate. Add a new one in `constraints.ts` (type, `test`, `describe`, `short`, `explain`) and a maker in `generator.ts`.

### Puzzle generation and validation

`generatePuzzle(seed)` picks cities (7,500–17,500 km apart), a range, and four non-repeating constraints with sensible answer counts, then runs the **exact** solver. A puzzle ships only if it:

- is solvable, with **par of 3 or 4 flights** (so there is something to plan, and one flight of slack);
- has **≥ 5 first moves, ≥ 2 that can still win, and ≤ 80% of them winning** (so the opening is a real decision with real dead ends);
- has **≥ 6 distinct winning routes**;
- stays **solvable using only well-known (fame tier 1–2) countries**, so it never needs obscure trivia;
- can't be done in fewer flights by holding than without (holding is an escape hatch, not a strategy);
- passes the **player-model bar**: a modelled typical player (`difficulty.ts`) reaches the destination at least 40% of the time but matches par no more than 85% of the time.

**Difficulty** comes from that player model, computed exactly (a memoised recursion, not sampling): it knows the well-known countries, flies direct when it can, holds when nothing it knows fits, and otherwise picks a fitting in-range country weighted toward the destination (`exp(-distance / 1500 km)`), without planning ahead. `playerWin` ≥ 0.8 is *gentle* (1), ≥ 0.6 *medium* (2), else *tricky* (3). These are model estimates for tuning, not measurements of real players; calibrate against `game_won` / `game_completed` once analytics are live.

Population and area thresholds are restricted to round values that sit in a real gap in the data (re-checked at load with a 3% margin), because those figures are rounded estimates.

`npm run puzzles` writes the 120-day daily calendar to `src/data/daily.json` (first three days gentle, then by weekday: gentle Mon–Tue, medium Wed–Fri and Sun, tricky Sat; no repeated cities/constraint types in neighbouring days). `tests/solver.test.ts` re-validates **every shipped puzzle** against the current data and solver, and replays each solver's best route through the real game rules. Free Flight needs no shipped list: it runs the same generator in the browser (tens of milliseconds; a cached capital-to-capital distance matrix in `distances.ts` keeps the solver fast).

`bun scripts/solve-route.ts daily|seed <seed>` prints today's questions, a shortest route and a losing route. It's a QA tool and what the end-to-end tests drive.

## Data

Self-contained and generated: `npm run data` (Bun) builds `src/data/countries.json` and `src/data/map.json` from Locato's data in this repo, so the deployed app has no dependency on the game. A test (`tests/dataSync.test.ts`) fails when Locato's data has moved on and the vendored copy needs a rebuild.

| Field | Source | Licence / notes |
| --- | --- | --- |
| Names, aliases, capitals, coordinates, area, land borders, landlocked | `world-countries` (mledoze/countries) via Locato's `profiles.data.ts` | ODbL. Attribution: "Country data © mledoze/countries contributors". |
| Population (millions) | Locato's `worldsplit/population.ts`: UN World Population Prospects 2024 via Our World in Data | Rounded 2024 estimates; versioned with `DATASET_VERSION`. |
| Country outlines | Locato's `public/assets/world-map.json`, simplified (Douglas–Peucker, ~9k points) | Locato's existing map data. |
| Driving side | Locato's curated profiles | |
| Equator crossing, seas | Curated in `scripts/build-data.ts` | Equator list is cross-checked against the polygons at build time. Seas use conservative basin-country lists. |

**Policies.** 196 countries (the Locato set, including Palestine and Taiwan; no disputed-territory arbitration beyond that). Landing city = capital (`capitalLatLng`; one per country). Transcontinental countries count for each continent they're conventionally in (Turkey, Cyprus, Georgia, Armenia, Azerbaijan, Kazakhstan, Russia, Egypt). "No land borders" is literal: it includes Singapore, Bahrain and Cyprus, and excludes the UK and Ireland. Start and destination cities are separate from landing cities: you depart from Cape Town but a flight to South Africa lands in Pretoria.

If Locato's dataset is refreshed: `npm run data && npm run puzzles && npm test`, then bump `DATASET_VERSION` in `scripts/build-data.ts` (saved games with the old version stop resuming, by design).

## Design

Palette (CSS custom properties in `src/styles/jetto.css`): Midnight `#142D40`, Paper `#F9F3E8`, Sunset `#F6BB65`, Ocean `#75B9B0`, Alert `#D96B53`, plus Deep Ocean, Slate, Muted Blue, Land, Light Ocean, Dark Ink. Sunset is reserved for what the player should look at next (their plane, the active route, the primary action, "in range"). Small text on Paper uses darker twins of Ocean and Alert (AA contrast). Success and failure are never colour-only: ✓ / ✕ marks and words.

Type: Space Grotesk (display), DM Sans (interface), IBM Plex Mono (airport codes, distances; tabular numerals), all self-hosted via `@fontsource`.

The map is the centre of the page: a dark, simplified Miller-projection world that repeats across the date line. Routes are great-circle arcs, drawn with unwrapped longitudes so a Pacific crossing is one continuous line. The dashed range ring is a true geodesic circle.

Results are a boarding pass (`pass.ts`), which is also the shareable image. The default share hides intermediate countries; a checkbox reveals them.

## Analytics

`src/analytics.ts` queues events and sends them with `sendBeacon` to `VITE_JETTO_ANALYTICS_URL`, set at build time. Production builds point it at the site's own collector, `/api/events` (the deploy workflow; the repo variable `JETTO_ANALYTICS_URL` can override it). Dev and PR builds have no endpoint, so nothing leaves the browser. It is a no-op when the visitor opted out (Settings) or has Do Not Track on. `localStorage["jetto.debug"]="1"` logs events to the console.

**Collector.** `worker/index.ts` accepts batches from the site's own origin only, validates them (`worker/events.ts`: known event names, a well-formed visitor id, short primitive properties, at most 100 events) and stores them in the D1 database `jetto-analytics` (`worker/migrations/`). It stores no IP addresses. `game_completed` also carries par, grade, holds, hints, wrong answers and `grounded` (an emergency landing), for per-puzzle difficulty.

**Admin page.** `/admin` (`admin.html`, `src/admin/`) shows the report from `GET /api/admin/stats` (`worker/stats.ts`): visitors per day, the metrics below with their goals, each daily's real win rate next to the player model's estimate, Free Flight by level, sources, devices, next-day and day-7 return, and raw event counts. It is reached from Locato's admin dashboard (the **Jetto** link in the sidebar): Locato signs a token for the signed-in admin with `JETTO_ADMIN_SECRET`, valid 8 hours, and opens `/admin#token=…`. The fragment never reaches a server; the page keeps the token for that tab only. The Worker checks it with the same secret. The page itself holds no data and is `noindex`.

Events: `game_page_view`, `daily_game_started`, `practice_game_started`, `flight_attempted`, `flight_completed`, `invalid_answer_submitted`, `flight_out_of_range`, `game_completed`, `game_won`, `game_lost`, `result_shared`, `practice_replayed`, `daily_game_resumed`, `best_route_revealed`, `hint_used`, `map_country_picked`, `flight_held`, `locato_cross_promotion_clicked`. Properties are non-personal: mode, puzzle id, flight number, flights/km, won, durations, `device` (mobile/tablet/desktop), and attribution (`utm_source`, `utm_medium`, `utm_campaign`, `ref` captured from the landing URL and kept for the visit). The visitor id is a random UUID in localStorage; no IPs, accounts, cookies or answers are collected.

Campaign link: `https://jetto.locato.quest/?utm_source=instagram&utm_medium=creator&utm_campaign=launch`. Shared results carry `?ref=share`.

**Metric definitions** (per day or cohort; `visitor` = distinct visitor id):

| Metric | Formula | Target |
| --- | --- | --- |
| Visitor → game start | visitors with `daily_game_started` or `practice_game_started` ÷ visitors with `game_page_view` | > 70% |
| First-game completion | visitors' first started game that reaches `game_completed` ÷ visitors who started | > 65% |
| Win rate | `game_won` ÷ `game_completed` | informational |
| Median session duration | median of `session_s` on `game_completed` (plus last-event time for abandoners) | informational |
| Voluntary replay | visitors with `practice_game_started`/`practice_replayed` after a completed game ÷ visitors with a completed game | > 25% |
| Share rate | visitors with `result_shared` ÷ visitors with `game_completed` | > 8% |
| D1 / D7 retention | visitors active on day N after first visit ÷ visitors whose first visit was N days ago (only cohorts old enough) | D1 > 25% |
| Source performance | any of the above grouped by `utm_source` / `ref` | |

These targets are experimental, not benchmarks. Avoid optimising for raw page views.

## Testing

- `npm test` (Vitest, 96 tests): great-circle distance incl. date line and poles; longitude wrapping and unwrapped arcs; answer normalisation and autocomplete; every constraint (including word play, word chain and neighbour questions); holds (game rules, solver routes replayed through the game, hints that recommend holding); the player model and difficulty seeds; the solver (par, unsolvable rejection, dead-end openers, direct hop, last-flight rule, famous-only solve, best route replayed through the game rules); generator determinism and quality gates; every shipped daily re-validated; game rules (wrong vs out-of-range, win, loss, direct-only last flight, saved-state compatibility); scoring and ordering; UTC rollover and daily numbering; streaks; share text; Locato data drift; the analytics Worker (batch validation, admin tokens, the report's SQL run on an in-memory SQLite with the real migrations, route auth and origin checks).
- `npm run e2e` (Playwright-core + Chromium, 17 scenarios against `vite preview`): wins and losses through the real UI, wrong / out-of-range / unknown answers, keyboard two-step confirm, refresh-resume, daily vs Free Flight separation, replay after a finished game, spoiler-free share text and image download, reduced motion, map tap-to-fly, hints, holding (two-tap confirm, uses a flight), the Free Flight level picker, the phone autocomplete (best match unclipped and tappable above the input), and no horizontal overflow from 320 px to 412 px plus a keyboard-sized viewport. Needs Bun and a Chromium (`npx playwright-core install chromium-headless-shell`, or `CHROMIUM_PATH`).
- Also checked by hand in a headless browser: production CSP/headers (no violations), and Core Web Vitals under emulated slow 4G + 4× CPU: FCP 0.42 s, LCP 1.66 s, CLS 0.0001, tap-to-paint 31 ms. These are one lab run, not field data; re-measure on real devices.

## Deployment

Static assets on Cloudflare Workers (`wrangler.jsonc`), the same account and pattern as `promo.locato.quest`. Hosting cost is effectively zero.

**CI** (`.github/workflows/jetto-deploy.yml`): PRs touching `jetto/**` run secret scan, tests and build only (no deploy, no analytics endpoint, so previews can't pollute stats). Pushes to `main` also apply D1 migrations, deploy and health-check (the game, `/admin`, and `/api/admin/stats` refusing a request without a token). The game's Fly workflows ignore `jetto/**`.

**One-time setup (needs your Cloudflare access; nothing here was applied automatically):**

1. Create an API token with *Workers Scripts: Edit* and *Zone → DNS: Edit* (+ *Workers Routes: Edit*) scoped to the `locato.quest` zone and the account. Add it as the repo secret **`JETTO_CLOUDFLARE_DEPLOY_TOKEN`**. `CLOUDFLARE_ACCOUNT_ID` already exists for the promo deploy.
2. First deploy from `jetto/`: `CLOUDFLARE_API_TOKEN=… npm run deploy` (or run the workflow manually). Because `wrangler.jsonc` declares `jetto.locato.quest` as a custom domain, Cloudflare creates the DNS record and certificate itself.
3. If you'd rather do the domain by hand: Cloudflare dashboard → Workers & Pages → `jetto` → Settings → Domains & Routes → Add → Custom domain → `jetto.locato.quest`. That adds a proxied record for `jetto` in the `locato.quest` zone. (It is a Workers custom domain, so don't hand-create a CNAME to a `*.workers.dev` name.) No other Locato DNS records are touched.
4. Verify: `https://jetto.locato.quest/` loads over HTTPS, `/privacy.html`, `/robots.txt`, `/sitemap.xml`, `/og.png` return 200, and a hard refresh works.

**Analytics and /admin (one-time, before the first deploy that includes `worker/`):**

1. Add **D1 → Edit** (account) to the deploy token's permissions.
2. Create the database: `npx wrangler d1 create jetto-analytics` (done 2026-12-08; its id is in `wrangler.jsonc`). Answer *no* when Wrangler offers to add the binding itself: the Worker expects the binding `DB`, already configured.
3. Set one shared random secret on the Worker and on both of the game's Fly apps. It needn't be kept anywhere else: if it's lost, set a new one in all three.
   ```sh
   S=$(openssl rand -hex 32)
   printf %s "$S" | npx wrangler secret put JETTO_ADMIN_SECRET
   fly secrets set JETTO_ADMIN_SECRET="$S" -a locato-staging
   fly secrets set JETTO_ADMIN_SECRET="$S" -a locato
   unset S
   ```
   Optional on the game: `JETTO_URL` (default `https://jetto.locato.quest`).
4. Verify: Locato admin → **Jetto** opens `/admin` signed in; play a game on Jetto and see it under *All events*.

Headers and caching are in `public/_headers` (CSP with no third-party origins, `nosniff`, frame denial, immutable hashed assets, `index.html` revalidated). The CSP allows `connect-src 'self'` only: the analytics collector is on the same origin. Pointing `JETTO_ANALYTICS_URL` at another origin needs that origin added there.

## Advertising readiness

No ad scripts and no ad code. The layout keeps natural slots that don't touch the answer input: a desktop side rail (the map/panel split can take a narrow third column), a below-the-game slot on mobile (the `.below` section), and the results dialog. Reserve fixed-height containers before adding a provider to avoid layout shift, and never place anything between the question and the input. A search of the Locato repo found no ad code to reuse (the only mentions are in the strategy research doc), so a provider would be new work. The game works fully with scripts blocked. `public/_headers` CSP and `privacy.html` must be updated together with any provider.

## Deviations from the brief, and why

- **Wrong answers don't change the grade, but three end the trip.** They are counted and are the last tie-breaker (as specified), and only a deliberately confirmed wrong country counts (browsing autocomplete never does, and a name that isn't in the list is refused before it counts). The engine damage (three strikes) stops players naming countries until one fits; the share text shows ⚠️ wrong answers and 💥 for an emergency landing. The difficulty model's player never answers wrongly, so `playerWin` estimates are unchanged.
- **Streak counts completed dailies (won or lost).** A loss still keeps the streak; I think a streak that rewards showing up retains better than one that punishes a hard puzzle. Easy to flip in `stats.ts`.
- **The last flight is always the direct hop.** The brief allows a direct flight at any time; making flight 5 the guaranteed direct hop keeps the rule simple (4 questions, then go).
- **Free Flight puzzles are generated in the browser, not shipped.** Same generator and solver as the daily calendar, so every practice puzzle is validated; a rare unlucky seed falls through to the next derived seed.
- **No `packages/` split.** One app, one data build; no abstraction ahead of a second game.
- **Bundle includes the full 120-day calendar** (≈6 KB gzipped). A determined player could read future puzzles from the bundle; acceptable for a casual game, and the calendar can move behind a daily JSON fetch later.

## Known limitations and next steps

- **No link from Locato to Jetto yet** (that edits the game UI; held back for your go-ahead). Jetto links back to Locato in the result and stats dialogs and the page footer.
- **Daily puzzle quality is validated, not play-tested by humans.** The solver proves solvability, choice and accessibility, but not fun. Playtest a week of dailies before launch.
- **Populations are rounded estimates** and a few borderline constraints (transcontinental countries, "no land borders") will draw disagreement; messages show the figures so mistakes are visible.
- Public leaderboards are deliberately absent. Any future leaderboard must validate moves server-side (the engine is pure and can run there); client scores aren't trustworthy.
- Sound, onboarding-by-playing hints and a "recording mode" (hide chrome for 9:16 captures) are good follow-ups once the core loop is validated.

## Launch checklist

- [ ] Playtest at least a week of dailies (`bun scripts/solve-route.ts daily YYYY-MM-DD`) with 5–10 people; replace any that feel dull or unfair by regenerating with different pool seeds.
- [x] `LAUNCH_DATE` in `src/engine/daily.ts` is 2026-12-08, the day the site went live (Daily #1). Regenerate the calendar before day 120 (2027-04-06); it wraps.
- [ ] Cloudflare token and secret added; first deploy done; `jetto.locato.quest` resolves with HTTPS (see *Deployment*).
- [ ] Analytics: D1 database created (done) and its id in `wrangler.jsonc` (done), `JETTO_ADMIN_SECRET` set on the Worker and on Locato (see *Deployment*); open Locato admin → Jetto and see a test game arrive.
- [ ] `npm run social` regenerated `og.png` if branding changed; check the link preview in WhatsApp, Discord, X and Slack.
- [ ] Decide on a Locato homepage link to Jetto (the admin dashboard already links to Jetto's /admin).
- [ ] Re-run Core Web Vitals on a real mid-range phone over mobile data.
- [ ] Review the privacy page against the live analytics (it describes the on-site collector).
- [ ] Post-launch: watch the validation targets above for 7–14 days before adding features or ads.
