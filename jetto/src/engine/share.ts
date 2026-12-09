import type { Summary } from "./scoring";
import type { Puzzle } from "./types";

export const SITE_URL = "https://jetto.locato.quest";

export function flightDots(used: number, max: number): string {
  const dots: string[] = [];
  for (let i = 0; i < max; i++) dots.push(i < used ? "●" : "○");
  return dots.join(" ");
}

/**
 * One emoji per flight: ✈️ a hop, 🔁 a hold, 🛬 the arrival, 💥 the emergency landing (in place of the
 * flight it never took), ⬜ a flight left unused. It shows how the trip went without saying where it went.
 */
export function flightEmoji(summary: Summary): string {
  const hops = summary.flights - summary.holds - (summary.won ? 1 : 0);
  const crash = summary.grounded && summary.flights < summary.maxFlights ? 1 : 0;
  return [
    ...Array<string>(Math.max(0, hops)).fill("✈️"),
    ...Array<string>(summary.holds).fill("🔁"),
    ...(summary.won ? ["🛬"] : []),
    ...(crash ? ["💥"] : []),
    ...Array<string>(Math.max(0, summary.maxFlights - summary.flights - crash)).fill("⬜"),
  ].join("");
}

/**
 * Spoiler-free result: never mentions the countries visited, so the daily can be shared anywhere.
 * `dailyNumber` is null for Free Flight.
 */
export function shareText(puzzle: Puzzle, summary: Summary, dailyNumber: number | null): string {
  const title = dailyNumber === null ? "Jetto Free Flight ✈️" : `Jetto Daily #${String(dailyNumber).padStart(3, "0")} ✈️`;
  const lines = [title, `${puzzle.start.code} → ${puzzle.destination.code}`, flightEmoji(summary)];
  if (summary.won) {
    const flights = `${summary.flights} ${summary.flights === 1 ? "flight" : "flights"}`;
    lines.push(summary.grade ? `${summary.grade} · ${flights}, par ${summary.parFlights}` : `Arrived in ${flights}`);
    if (summary.efficiency !== null) lines.push(`Route efficiency ${Math.round(summary.efficiency * 100)}%`);
    if (summary.invalidAttempts) lines.push(`⚠️ ${summary.invalidAttempts} wrong ${summary.invalidAttempts === 1 ? "answer" : "answers"}`);
    lines.push("", summary.flights <= summary.parFlights ? "Can you match it?" : "Can you beat it?");
  } else {
    if (summary.grounded) lines.push("Engine failure: emergency landing");
    lines.push(`Fell ${summary.remainingKm.toLocaleString("en-US")} km short`);
    lines.push("", "Think you can get there?");
  }
  lines.push(`${SITE_URL}${dailyNumber === null ? "" : "/?ref=share"}`);
  return lines.join("\n");
}
