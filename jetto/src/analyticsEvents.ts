/**
 * Every analytics event Jetto sends. Shared by the game (src/analytics.ts) and the collector Worker
 * (worker/events.ts), which refuses names that aren't listed here, so the two can't drift apart.
 */
export const EVENT_NAMES = [
  "game_page_view",
  "daily_game_started",
  "practice_game_started",
  "flight_attempted",
  "flight_completed",
  "invalid_answer_submitted",
  "flight_out_of_range",
  "game_completed",
  "game_won",
  "game_lost",
  "result_shared",
  "practice_replayed",
  "daily_game_resumed",
  "best_route_revealed",
  "hint_used",
  "map_country_picked",
  "flight_held",
  "locato_cross_promotion_clicked",
] as const;

export type EventName = (typeof EVENT_NAMES)[number];
