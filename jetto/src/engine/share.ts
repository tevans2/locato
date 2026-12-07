import type { Summary } from "./scoring";
import type { Puzzle } from "./types";

export const SITE_URL = "https://jetto.locato.quest";

export function flightDots(used: number, max: number): string {
  const dots: string[] = [];
  for (let i = 0; i < max; i++) dots.push(i < used ? "●" : "○");
  return dots.join(" ");
}

/**
 * Spoiler-free result: never mentions the countries visited, so the daily can be shared anywhere.
 * `dailyNumber` is null for Free Flight.
 */
export function shareText(puzzle: Puzzle, summary: Summary, dailyNumber: number | null): string {
  const title = dailyNumber === null ? "Jetto Free Flight ✈️" : `Jetto Daily #${String(dailyNumber).padStart(3, "0")} ✈️`;
  const lines = [title, "", `${puzzle.start.code} → ${puzzle.destination.code}`];
  if (summary.won) {
    lines.push("Destination reached!");
    lines.push(`Flights: ${flightDots(summary.flights, summary.maxFlights)}`);
    if (summary.efficiency !== null) lines.push(`Route efficiency: ${Math.round(summary.efficiency * 100)}%`);
    lines.push("", "Can you find a better route?");
  } else {
    lines.push(`Fell ${summary.remainingKm.toLocaleString("en-US")} km short`);
    lines.push(`Flights: ${flightDots(summary.flights, summary.maxFlights)}`);
    lines.push("", "Think you can get there?");
  }
  lines.push(`${SITE_URL}${dailyNumber === null ? "" : "/?ref=share"}`);
  return lines.join("\n");
}
