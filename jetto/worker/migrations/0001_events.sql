-- Jetto analytics (worker/events.ts writes, worker/stats.ts reads). Applied by the deploy workflow with
-- `wrangler d1 migrations apply jetto-analytics --remote`, never by hand.

-- One row per event the game sends. `day` is the collector's UTC date; the commonly queried properties are
-- copied into columns, the rest stay in `props` (JSON, read with json_extract).
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at INTEGER NOT NULL,
  day TEXT NOT NULL,
  client_ts INTEGER,
  visitor TEXT NOT NULL,
  name TEXT NOT NULL,
  mode TEXT,
  puzzle TEXT,
  device TEXT,
  source TEXT,
  props TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX events_day_name ON events (day, name);
CREATE INDEX events_visitor_day ON events (visitor, day);
CREATE INDEX events_puzzle ON events (puzzle, name);

-- First sighting of each visitor id, written once (INSERT OR IGNORE): new visitors and retention cohorts.
CREATE TABLE visitors (
  visitor TEXT PRIMARY KEY,
  first_day TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  source TEXT,
  device TEXT
);
CREATE INDEX visitors_first_day ON visitors (first_day);
