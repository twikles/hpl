import { useState } from "react";
import { useAccounts } from "../../account";
import { useBridge } from "../../bridge";
import { pct0 } from "../../format";
import type { PlayerProfile } from "../../generated/PlayerProfile";
import type { RankedEntry } from "../../generated/RankedEntry";
import { t } from "../../i18n";
import { profileErrorText, rankLabel } from "../../profile-format";

type Row = { id: string; profile: PlayerProfile } | { id: string; error: unknown };

const rank = (e: RankedEntry | null) => (e ? `${rankLabel(e.tier, e.division)} · ${e.lp} LP` : "\u2014");
const share = (wins: number, games: number) => (games > 0 ? pct0(wins / games) : "\u2014");

/** Mes comptes liés côte à côte : rang de chacun et total des dernières parties. */
export default function MyAccounts() {
  const bridge = useBridge();
  const linked = useAccounts()?.state?.accounts ?? [];
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  if (linked.length < 2) return null;

  const load = () => {
    setBusy(true);
    // Un profil à la fois : le serveur les met en cache, et le quota Riot est commun à tous.
    void (async () => {
      const next: Row[] = [];
      for (const a of linked) {
        const id = `${a.riotId.gameName}#${a.riotId.tagLine}`;
        try {
          next.push({ id, profile: await bridge.getProfile(a.riotId.gameName, a.riotId.tagLine) });
        } catch (error) {
          next.push({ id, error });
        }
      }
      setRows(next);
      setBusy(false);
    })();
  };
  const read = (rows ?? []).flatMap((r) => ("profile" in r ? [r.profile] : []));
  const games = read.reduce((n, p) => n + p.recent.games, 0);
  const wins = read.reduce((n, p) => n + p.recent.wins, 0);

  return (
    <section className="card accounts-sum" aria-label={t("accounts.all")}>
      <h2>{t("accounts.all")}</h2>
      <button type="button" className="seg" disabled={busy} aria-busy={busy || undefined} onClick={load}>
        {t("accounts.load")}
      </button>
      {rows && (
        <table>
          <thead>
            <tr>
              <th scope="col">{t("accounts.account")}</th>
              <th scope="col">{t("accounts.solo")}</th>
              <th scope="col">{t("accounts.flex")}</th>
              <th scope="col">{t("accounts.games")}</th>
              <th scope="col">{t("accounts.winRate")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <th scope="row">{r.id}</th>
                {"profile" in r ? (
                  <>
                    <td>{rank(r.profile.solo)}</td>
                    <td>{rank(r.profile.flex)}</td>
                    <td>{r.profile.recent.games}</td>
                    <td>{share(r.profile.recent.wins, r.profile.recent.games)}</td>
                  </>
                ) : (
                  <td colSpan={4} className="muted">
                    {profileErrorText(r.error)}
                  </td>
                )}
              </tr>
            ))}
            <tr className="total">
              <th scope="row">{t("accounts.total")}</th>
              <td />
              <td />
              <td>{games}</td>
              <td>{share(wins, games)}</td>
            </tr>
          </tbody>
        </table>
      )}
    </section>
  );
}
