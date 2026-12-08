# Jetto

A standalone daily geography flight game (jetto.locato.quest). Its own package: run everything from this folder (`cd jetto`).
Full guide: `README.md`. The game (Locato) never depends on it, and it is excluded from the game's Docker image and Fly deploys.

## Rules
- **Static game, no game backend.** Client-side only; localStorage for progress. The only server code is `worker/` (Cloudflare Worker on `/api/*`): the analytics collector (D1) and the `/admin` report for Locato admins. Don't add accounts, game servers or paid APIs without being asked. D1 migrations run in the deploy workflow, never by hand.
- **Self-contained.** It must build and deploy without the rest of the repo. Locato's data is *vendored* into `src/data/` by `npm run data`; don't import from `../src` at runtime (only the data build script and `tests/dataSync.test.ts` do).
- **This repo is public.** Never commit tokens or `.env` files. Deploy secrets live in GitHub secrets.
- **No made-up numbers** in copy, docs or analytics. Performance figures in the README are lab measurements, labelled as such.
- Locato is untouched except `.dockerignore`, the Fly workflows' path filters, one README line and the admin dashboard's **Jetto** link (`server/admin/jettoLink.ts`, `POST /api/admin/jetto-link`, the sidebar button; `tests/jettoLink.test.ts` checks its token against `worker/auth.ts`). Don't edit the game's UI or server for Jetto without being asked.

## Structure
- `src/engine/` is pure TypeScript (no DOM). One `test()` per constraint is used for play, the solver and the generator, so they can't disagree.
- A puzzle only ships if the exact solver validates it (`generator.ts` quality gates). `tests/solver.test.ts` re-validates every shipped daily.
- `src/ui/` is vanilla DOM + SVG + Canvas. State is plain JSON and saved before the flight animation starts.
- Analytics event names live in `src/analyticsEvents.ts`, shared by the game and the collector (which refuses unknown names). `/admin` is `admin.html` + `src/admin/`.

## Commands
- `npm test` · `npm run build` · `npm run e2e` (real browser; needs Bun + Chromium) · `npm run dev`
- `npm run data` (rebuild vendored data) · `npm run puzzles` (rebuild the 120-day daily calendar) · `npm run social` (og.png and icons)
- `bun scripts/solve-route.ts daily|seed <seed>` prints a shortest and a losing route for QA.
- After changing constraints, the generator or data: `npm run puzzles && npm test` (dailies are validated against the current engine).
