import type { AppState } from "../../generated/AppState";

/**
 * Texte à coller dans un signalement : versions et états seulement. Ni pseudo, ni
 * adresse de serveur, ni clé.
 */
export function diagnostic({ version, state, language, system }: { version: string; state?: AppState | null; language: string; system: string }): string {
  return [
    `HPL ${version}`,
    `patch ${state?.patch ?? state?.stats?.patch ?? "-"}`,
    `client ${state?.lcu ?? "-"} / ${typeof state?.phase === "string" ? state.phase : "-"}`,
    `stats ${state?.statsError ?? (state?.statsCached ? "cached" : "ok")}`,
    `language ${language}`,
    system,
  ].join("\n");
}
