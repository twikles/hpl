import type { Catalog } from "../../generated/Catalog";
import type { MetPlayer } from "../../generated/MetPlayer";
import { plural, t } from "../../i18n";
import { useBridge } from "../../bridge";
import type { OpenMatch } from "./match-data";
import { champOf, ChampFace } from "./parts";
import { useOnDemand } from "./useOnDemand";

/** Un détail refermé plus vite que ça ne demande rien. */
const DELAY_MS = 500;

/**
 * « Déjà croisés » : ceux de cette partie présents dans d'autres parties gardées
 * du joueur. Après la partie seulement, jamais sur une partie en cours.
 */
export default function MetPlayers({ open, catalog }: { open: OpenMatch; catalog: Catalog | null }) {
  const bridge = useBridge();
  const { match, puuid } = open;
  // Sans nom : joueur masqué ou bot, jamais recoupé.
  const others = match.participants.filter((p) => p.puuid !== puuid && p.gameName && p.puuid !== "BOT");
  const met = useOnDemand(others.length > 0, () => bridge.getMetPlayers(puuid, others.map((p) => p.puuid)), DELAY_MS);
  const me = match.participants.find((p) => p.puuid === puuid);
  if (!me || !met.data) return null;

  // Le serveur compte aussi la partie affichée (sauf une partie annulée) : retirée.
  const elsewhere = (found: MetPlayer) => {
    const p = others.find((x) => x.puuid === found.puuid);
    if (!p) return null;
    // Sa plus récente partie commune est antérieure : celle-ci n'est pas comptée.
    const own = match.remake || found.lastAt < match.gameCreation ? 0 : 1;
    const same = p.teamId === me.teamId ? own : 0;
    const won = me.win ? 1 : 0;
    const games = found.games - own;
    const together = found.together - same;
    const wins = found.wins - own * won;
    // Des comptes impossibles : mieux vaut se taire.
    return games > 0 && together >= 0 && wins >= 0 ? { p, games, together, wins } : null;
  };
  const rows = met.data.players.flatMap((found) => elsewhere(found) ?? []).sort((a, b) => b.games - a.games);
  if (rows.length === 0) return null;

  return (
    <section className="gd-card gd-met" aria-label={t("met.title")}>
      <h2>{t("met.title")}</h2>
      <ul>
        {rows.map(({ p, games, together, wins }) => (
          <li key={p.puuid}>
            <span aria-hidden="true">
              <ChampFace p={p} catalog={catalog} size={24} />
            </span>
            <strong>{p.gameName}</strong>
            <span className="sr-only">{champOf(p, catalog)}</span>
            <span className="muted">
              {[t(plural(games) ? "met.games" : "met.game", { n: games }), t("met.together", { n: together }), t(plural(wins) ? "met.wins" : "met.win", { n: wins })].join(" · ")}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
