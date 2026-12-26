/** Sous ce nombre de parties ou cette part, l'échantillon ne dit rien : pas de colonne. */
export const THIN = 10;
const RARE = 0.02;

export function enough<R extends { games: number }>(rows: readonly R[], of: number): R[] {
  return rows.filter((r) => r.games >= THIN && r.games >= of * RARE);
}
