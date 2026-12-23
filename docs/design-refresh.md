# The interface

How Locato looks and why. It replaced the "Atlas" theme in December 2026. The prototype it came from
is not in the repository; the code below is the reference.

## The idea

A geography game, so the map is the interface. Every page that has something to say about places says
it on the same flat, detailed world map, and everything else stays quiet around it: one typeface,
plain panels with a crisp outline, no decoration. The daily challenge is one click from the front page.

## The map

`src/ui/map/` draws every map in the app on a canvas, from `public/assets/world-atlas.json`
(built from the existing country shapes by `scripts/build-world-atlas.mjs`).

- `worldCanvas.ts` draws countries, pins, tags and lines, and moves the view (`fit`, `whole`). Seas have no
  names. Every zoom goes through one spring there, so big and small turns of the wheel move alike and the
  place under the pointer stays put (`tests/mapZoom.test.ts`). `worldMap.ts` adds dragging, zooming, picking and the zoom buttons.
- `renderWorldMap.ts`, `PinMap.ts`, `OverlandMap.ts` and the lesson maps are thin layers over it. They
  keep an invisible SVG of the countries for keyboard use, screen readers and tests.
- `components/mapHero.ts` is the card of words over a still map used on the front page, results and lessons.
- A map keeps clear of the card on top of it: mark the shared parent `data-map-stage` and the card
  `data-map-card`.
- Colours mean the same thing on every map (`map/palette.ts`): green is right, light green is partly
  right or started, coral is wrong, yellow is the country being asked about. Never pink, never black.
- Countries stay flat: no raised edges, shadows or 3D.

## Playing

- Clue games put the clue on the left and the answer on the right (`.play-layout`).
- Map games fill the screen with the map, with the question in a card at the bottom left
  (`.is-on-map`), the plain `crosshair` cursor and the zoom buttons at the bottom right.
- On a map game the bar holds the run and the card holds the question. The bar has the numbers
  (`createBarStats`), the clock and, under ⋯, everything that isn't an answer (Restart, Progress, 3D globe,
  Change categories). The card has the question, one line under it where feedback takes the note's place with
  Give up, Hint or Pass at its end, and the answer row along its bottom edge. The card grows upwards, so the
  answer row never moves. Don't repeat the question in the feedback.
- A guessed country is filled in, never named on the map. Names appear for the two ends of an Overland route,
  for MapTap's answer, and for missed countries once a run is over (`tests/mapGuessLabels.test.ts`).
- On phones both become clue or map above, answer below, and the page never scrolls sideways.
- The daily stops after every round to show the answer; that time isn't counted. Practice moves on by
  itself after a right answer and stops after a pass. Timed runs never stop.
- The next question is on screen in the same frame as the answer. Clues are loaded before they are asked
  (`PromptView.prepare`), don't fade in, and never wait for a pause or for the server: in a timed run the move
  is checked behind the next clue (`rankedSoloEngine.ts`).

## Type, space and colour

- Familjen Grotesk for everything, Archivo (wide, 800) for the logo only. Both come from Google Fonts;
  the logo font is cut down to its six letters.
- Sizes: 14 16 18 22 28 34 44. Space: 4 8 12 16 24 32 48 64 96. Corners: 8, or 5 inside a panel.
- Tokens are in `src/styles/tokens.css`, light and dark. The admin page keeps its own
  (`admin-tokens.css`).
- Every page has the same pale background, the games page too; its white flags have the panels' ink edge.
- Panels have a thin outline (`--edge-line`) when they sit on a map, and none on a plain page.
- Not used: uppercase labels, eyebrows, emoji as icons, gradients, blurs, badges, coloured side bars.
- Movement is short (`--fast`, `--mid`) and always with `--ease`; `prefers-reduced-motion` turns it off.

## Files

`src/styles/`: `tokens`, `base` and `map` load everywhere, `shell` with the header and game bars, and each
screen imports the rest it needs (`play`, `home`, `daily-result`, `street`, `academy`, …).
