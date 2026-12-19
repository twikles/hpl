import { useEffect, useState } from "react";
import type { Bridge } from "../../bridge";
import type { Catalog } from "../../generated/Catalog";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { LpPoint } from "../../generated/LpPoint";
import type { LinkedAccount } from "../../generated/LinkedAccount";
import type { PlayerProfile } from "../../generated/PlayerProfile";
import type { RiotId } from "../../generated/RiotId";
import { t } from "../../i18n";
import { championName, kdaRatio, ladder, profileErrorText, queueName, rankLabel } from "../../profile-format";
import { readRankCache, writeRankCache } from "../../account";
import { useAccounts } from "../../account";
import Skel from "../Skeleton";

interface Data {
  profile: PlayerProfile;
  matches: MatchSummary[];
  lp: LpPoint[];
}

type Load = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: Data };

/** Profil, dernières parties et LP du compte actif (le serveur met en cache). */
function useMe(bridge: Bridge, riotId: RiotId, nonce: number): Load {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const key = `${riotId.gameName}#${riotId.tagLine}`;
  useEffect(() => {
    let alive = true;
    setLoad({ status: "loading" });
    (async () => {
      const profile = await bridge.getProfile(riotId.gameName, riotId.tagLine);
      // L'historique et les LP sont facultatifs : la carte reste utile sans eux.
      const [history, lp] = await Promise.all([
        bridge.getHistory(profile.puuid, 0, null).catch(() => null),
        bridge.getLp(profile.puuid).catch(() => null),
      ]);
      writeRankCache(riotId, profile.solo, profile.puuid);
      if (alive) setLoad({ status: "ready", data: { profile, matches: history?.matches ?? [], lp: lp?.points ?? [] } });
    })().catch((err: unknown) => {
      console.error("accueil : profil", err);
      if (alive) setLoad({ status: "error", message: profileErrorText(err) });
    });
    return () => {
      alive = false;
    };
    // `key` décrit le Riot ID.
  }, [bridge, key, nonce]);
  return load;
}

type Result = "win" | "loss" | "remake";

function resultOf(m: MatchSummary, puuid: string): Result | null {
  const p = m.participants.find((x) => x.puuid === puuid);
  return p ? (m.remake ? "remake" : p.win ? "win" : "loss") : null;
}

/** Faits marquants récents, tirés des champs étendus (P2-04), 3 au plus. */
function highlights(matches: MatchSummary[], puuid: string, catalog: Catalog | null): string[] {
  const out: string[] = [];
  for (const m of matches.slice(0, 10)) {
    const p = m.participants.find((x) => x.puuid === puuid);
    if (!p) continue;
    const champ = championName(catalog, p.championId, p.championName);
    if (p.pentaKills > 0) out.push(t("home.hl.penta", { champion: champ }));
    else if (p.quadraKills > 0) out.push(t("home.hl.quadra", { champion: champ }));
    else if (p.firstBlood) out.push(t("home.hl.firstBlood", { champion: champ }));
    if (out.length === 3) break;
  }
  return out;
}

function Spark({ points }: { points: LpPoint[] }) {
  if (points.length < 2) return null;
  const ys = points.map(ladder);
  const lo = Math.min(...ys);
  const span = Math.max(...ys) - lo || 1;
  const d = ys
    .map((y, i) => `${i === 0 ? "M" : "L"}${((i / (ys.length - 1)) * 100).toFixed(1)} ${(22 - ((y - lo) / span) * 20).toFixed(1)}`)
    .join(" ");
  return (
    <svg className="spark" viewBox="0 0 100 24" preserveAspectRatio="none" role="img" aria-label={t("home.me.lpCurve")}>
      <path d={d} fill="none" stroke="var(--acc)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

interface Props {
  bridge: Bridge;
  riotId: RiotId | null | undefined;
  /** Compte lié (niveau, icône) : sert à l'affichage hors ligne. */
  account?: LinkedAccount | null;
  catalog: Catalog | null;
  onSettings(): void;
  onNavigate(tab: string): void;
}

export default function MeCard({ bridge, riotId, account = null, catalog, onSettings, onNavigate }: Props) {
  const [nonce, setNonce] = useState(0);
  return (
    <section className="card home-card" aria-labelledby="home-me">
      <div className="card-head">
        <h2 id="home-me" className="label">
          {t("home.me.title")}
        </h2>
      </div>
      {riotId === undefined ? (
        <div aria-busy="true">
          <Skel w={160} h={22} />
        </div>
      ) : riotId === null ? (
        <NoAccount onSettings={onSettings} />
      ) : (
        <MeBody bridge={bridge} riotId={riotId} account={account} catalog={catalog} nonce={nonce} retry={() => setNonce((n) => n + 1)} onNavigate={onNavigate} />
      )}
    </section>
  );
}

/** Aucun compte lié : ouvrir le client League, ou saisir un Riot ID dans la carte du compte. */
function NoAccount({ onSettings }: { onSettings(): void }) {
  const accounts = useAccounts();
  return (
    <div className="home-empty">
      <p>{t("account.homeEmpty")}</p>
      <div className="home-actions">
        {accounts && (
          <button type="button" className="seg" onClick={() => accounts.setPickerOpen(true)}>
            {t("account.addButton")}
          </button>
        )}
        <button type="button" className="seg" onClick={onSettings}>
          {t("common.openSettings")}
        </button>
      </div>
    </div>
  );
}

function MeBody({
  bridge,
  riotId,
  account,
  catalog,
  nonce,
  retry,
  onNavigate,
}: {
  bridge: Bridge;
  riotId: RiotId;
  account: LinkedAccount | null;
  catalog: Catalog | null;
  nonce: number;
  retry(): void;
  onNavigate(tab: string): void;
}) {
  const load = useMe(bridge, riotId, nonce);
  if (load.status === "loading")
    return (
      <div aria-busy="true" role="status">
        <Skel w={200} h={22} />
        <span className="sr-only">{t("profile.loading")}</span>
      </div>
    );
  if (load.status === "error") {
    // Serveur injoignable : le compte lié et le dernier rang connu restent affichés, marqués « non actualisé ».
    const cached = readRankCache(riotId, account?.puuid);
    if (account || cached)
      return (
        <div className="home-me">
          <div className="home-id">
            <strong>
              {riotId.gameName}
              <span className="muted mono">#{riotId.tagLine}</span>
            </strong>
            {account && <span className="muted mono">{t("account.level", { level: account.summonerLevel })}</span>}
            <span className="mono">
              {!cached
                ? t("account.rankUnknown")
                : cached.entry
                  ? `${rankLabel(cached.entry.tier, cached.entry.division)} · ${cached.entry.lp} LP`
                  : t("account.unranked")}
              <span className="muted"> · {t("account.stale")}</span>
            </span>
          </div>
          <p role="alert" className="muted">
            {load.message}
          </p>
          <button type="button" className="seg wide" onClick={retry}>
            {t("common.retry")}
          </button>
        </div>
      );
    return (
      <div className="home-empty">
        <p role="alert">{load.message}</p>
        <button type="button" className="seg wide" onClick={retry}>
          {t("common.retry")}
        </button>
      </div>
    );
  }
  const { profile, matches, lp } = load.data;
  const solo = profile.solo;
  const form = matches
    .slice(0, 10)
    .map((m) => resultOf(m, profile.puuid))
    .filter((r): r is Result => r !== null);
  const marks = highlights(matches, profile.puuid, catalog);
  return (
    <div className="home-me">
      <div className="home-id">
        <strong>
          {profile.gameName}
          <span className="muted mono">#{profile.tagLine}</span>
        </strong>
        <span className="mono">
          {solo ? `${rankLabel(solo.tier, solo.division)} · ${solo.lp} LP` : t("home.me.unranked")}
        </span>
        {profile.flex && (
          <span className="muted mono">
            {t("home.me.flex", { rank: rankLabel(profile.flex.tier, profile.flex.division), lp: profile.flex.lp })}
          </span>
        )}
      </div>
      <Spark points={lp} />
      {form.length > 0 && (
        <div className="home-form" role="img" aria-label={t("home.me.formLabel", { wins: form.filter((r) => r === "win").length, games: form.length })}>
          {form.map((r, i) => (
            <span key={i} className={`form-dot ${r}`} aria-hidden="true" />
          ))}
        </div>
      )}
      {marks.length > 0 && (
        <ul className="home-marks" aria-label={t("home.me.highlights")}>
          {marks.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      {matches.length > 0 && (
        <ul className="home-games" aria-label={t("home.me.lastGames")}>
          {matches.slice(0, 3).map((m) => {
            const p = m.participants.find((x) => x.puuid === profile.puuid);
            if (!p) return null;
            const res = resultOf(m, profile.puuid) ?? "loss";
            return (
              <li key={m.matchId}>
                <button type="button" className={`home-game ${res}`} onClick={() => onNavigate("history")}>
                  <span>{championName(catalog, p.championId, p.championName)}</span>
                  <span className="mono">
                    {p.kills}/{p.deaths}/{p.assists} · {kdaRatio(p.kills, p.deaths, p.assists)}
                  </span>
                  <span className="muted">{queueName(m.queueId)}</span>
                  <span className="home-res">{t(`home.res.${res}`)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
