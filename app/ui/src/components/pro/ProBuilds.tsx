import { tip } from "../../ui/Tips";
import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import { initials, ROLE_LABEL } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { ProBuild } from "../../generated/ProBuild";
import type { ProBuilds as Data } from "../../generated/ProBuilds";
import type { ProSource } from "../../generated/ProSource";
import type { Region } from "../../generated/Region";
import type { Role } from "../../generated/Role";
import { dateFormat, t } from "../../i18n";
import { championImage, championName, duration, profileErrorText, since } from "../../profile-format";
import GameIcon from "../GameIcon";

const longDate = dateFormat({ dateStyle: "long", timeZone: "UTC" });
/** Objets montrés dans la colonne de la sélection. */
const COMPACT_ITEMS = 2;

const REGIONS: { value: Region | null; label: string }[] = [
  { value: null, label: t("pro.regionAll") },
  { value: "euw", label: "EUW" },
  { value: "kr", label: t("pro.regionKr") },
];

type Load = { status: "loading" } | { status: "ready"; data: Data } | { status: "failed"; err: unknown };

interface Props {
  championId: number;
  role: Role | null;
  catalog: Catalog | null;
  /** Colonne étroite de la sélection : runes et deux objets seulement. */
  compact?: boolean;
}

function Icon({ src }: { src: string | undefined }) {
  return <GameIcon src={src} className="pro-icon" fallback={<span className="pro-icon" />} lazy />;
}

function Row({ game, catalog, compact }: { game: ProBuild; catalog: Catalog | null; compact: boolean }) {
  const keystone = game.perkIds[0] ?? 0;
  const item = (id: number) => catalog?.itemNames[id] ?? t("common.unknown");
  const rune = (id: number) => catalog?.runeNames[id] ?? t("common.unknown");
  const items = compact ? game.items.slice(0, COMPACT_ITEMS) : game.items;
  const opponent = game.opponentChampionId;
  const flag = game.probable && (
    <span className="pro-flag" {...tip(t("pro.probableWhy"))}>
      {compact ? <span aria-hidden="true">?</span> : t("pro.probable")}
      {compact && <span className="sr-only">{t("pro.probable")}</span>}
      <span className="sr-only"> : {t("pro.probableWhy")}</span>
    </span>
  );
  return (
    <li className="pro-row">
      <span className="pro-avatar" aria-hidden="true">
        {initials(game.player)}
      </span>
      <span className="pro-who">
        <span className="pro-name">
          <strong {...tip(`${game.player} · ${game.team}`)}>{game.player}</strong>
          {!compact && flag}
        </span>
        <small>
          {compact && flag}
          <span>{since(game.playedAtMs, Date.now())}</span>
          <span className={compact ? "sr-only" : game.win ? "pro-win" : "pro-loss"}>{game.win ? t("pro.win") : t("pro.loss")}</span>
          {!compact && <span>{game.region.toUpperCase()}</span>}
        </small>
      </span>
      {!compact && (
        <span className="pro-detail">
          <span>
            <span className="sr-only">KDA </span>
            {game.kills} / {game.deaths} / {game.assists}
          </span>
          <small>
            {game.role && <span>{ROLE_LABEL[game.role]}</span>}
            <span>{duration(game.durationS)}</span>
            <span>{t("champpage.patchChip", { patch: game.patch })}</span>
          </small>
        </span>
      )}
      {!compact && (
        <span className="pro-vs">
          {opponent !== null && (
            <>
              <small>{t("draft.vs")}</small>
              <Icon src={championImage(catalog, opponent, "")} />
              <span className="sr-only">{championName(catalog, opponent, "")}</span>
            </>
          )}
        </span>
      )}
      <span className="pro-icons">
        <span aria-hidden="true">
          <Icon src={catalog?.runeIcons?.[keystone]} />
          <Icon src={catalog?.runeIcons?.[game.subStyleId]} />
        </span>
        {!compact && (
          <span aria-hidden="true">
            {game.spells.map((id, i) => (
              <Icon key={i} src={catalog?.spellIcons[id]} />
            ))}
          </span>
        )}
        <span aria-hidden="true">
          {items.map((id, i) => (
            <Icon key={i} src={catalog?.itemIcons[id]} />
          ))}
        </span>
        <span className="sr-only">{t("pro.build", { rune: rune(keystone), items: items.map(item).join(", ") })}</span>
      </span>
    </li>
  );
}

function Source({ source, compact }: { source: ProSource; compact: boolean }) {
  // Colonne étroite de la sélection : adresses sans protocole, pour tenir en peu de lignes.
  const address = (url: string) => (compact ? url.replace(/^https?:\/\//, "").replace(/\/$/, "") : url);
  const date = new Date(source.fetched);
  return (
    <footer className="pro-source">
      <p>{t("pro.source", { name: source.name, license: source.license, date: Number.isNaN(date.getTime()) ? source.fetched : longDate.format(date) })}</p>
      {/* Pas de liens cliquables : l'application n'ouvre pas encore le navigateur. */}
      <p className="pro-url">{address(source.url)}</p>
      <p className="pro-url">{address(source.licenseUrl)}</p>
    </footer>
  );
}

/** Parties récentes des joueurs pros sur un champion, avec la source de la liste. */
export default function ProBuilds({ championId, role, catalog, compact = false }: Props) {
  const bridge = useBridge();
  const [region, setRegion] = useState<Region | null>(null);
  const [tick, setTick] = useState(0);
  const [load, setLoad] = useState<Load>({ status: "loading" });

  useEffect(() => {
    let alive = true;
    setLoad({ status: "loading" });
    bridge
      .getProBuilds(championId, role, region)
      .then((data) => alive && setLoad({ status: "ready", data }))
      .catch((err: unknown) => {
        console.error("get_pro_builds", err);
        if (alive) setLoad({ status: "failed", err });
      });
    return () => {
      alive = false;
    };
  }, [bridge, championId, role, region, tick]);

  const old = load.status === "failed" && (load.err === "not_found" || load.err === "server");
  return (
    <section className={compact ? "pro compact" : "pro"} aria-label={t("pro.title")}>
      <div className="pro-head">
        <h3>{t("pro.title")}</h3>
        {!compact && (
          <div className="pro-regions" role="group" aria-label={t("pro.region")}>
            {REGIONS.map((r) => (
              <button key={r.label} type="button" aria-pressed={region === r.value} onClick={() => setRegion(r.value)}>
                {r.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {load.status === "loading" && (
        <div className="pro-loading" role="status" aria-label={t("pro.loading")}>
          <span className="skel block" />
          <span className="skel block" />
          <span className="skel block" />
        </div>
      )}
      {load.status === "failed" && (
        <>
          <p className="muted" role="status">
            {old ? t("pro.old") : profileErrorText(load.err)}
          </p>
          {!old && (
            <button type="button" className="st-btn" onClick={() => setTick((n) => n + 1)}>
              {t("common.retry")}
            </button>
          )}
        </>
      )}
      {load.status === "ready" && (
        <>
          {load.data.games.length === 0 ? (
            <p className="muted" role="status">
              {t("pro.none")}
            </p>
          ) : (
            // Défile dans la sélection : atteignable au clavier.
            <ul className="pro-list" aria-label={t("pro.list")} tabIndex={compact ? 0 : undefined}>
              {load.data.games.map((g, i) => (
                <Row key={`${g.player}-${g.playedAtMs}-${i}`} game={g} catalog={catalog} compact={compact} />
              ))}
            </ul>
          )}
          {!compact && load.data.games.some((g) => g.probable) && <p className="pro-legend">{t("pro.probableLegend")}</p>}
          {/* La mention de licence accompagne la liste affichée. */}
          {load.data.games.length > 0 && <Source compact={compact} source={load.data.source} />}
        </>
      )}
    </section>
  );
}
