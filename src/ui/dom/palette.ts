/** One colour per player, for their pin, their plane and their line on the scoreboard. */
export const PLAYER_COLORS = ["#1f7a8c", "#e8643c", "#6a5fb4", "#d99a1c", "#3f9868", "#b3383f", "#27496d", "#8a6a3f"] as const;

export function playerColor(index: number): string {
  return PLAYER_COLORS[index % PLAYER_COLORS.length]!;
}
