import { tip } from "../../ui/Tips";
import { useEffect, useRef, useState } from "react";
import { useBridge } from "../../bridge";
import type { Catalog } from "../../generated/Catalog";
import type { ProBuild } from "../../generated/ProBuild";
import type { ProBuilds as Data } from "../../generated/ProBuilds";
import type { ProSource } from "../../generated/ProSource";
import type { Region } from "../../generated/Region";
import type { Role } from "../../generated/Role";
import { dateFormat, numberFormat, t } from "../../i18n";
import { championImage, championName, profileErrorText, since } from "../../profile-format";
import { useDismiss } from "../../ui/dismiss";
import GameIcon from "../GameIcon";

const longDate = dateFormat({ dateStyle: "long", timeZone: "UTC" });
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
  /** Colonne étroite de la sélection : deux étages par partie. */
  compact?: boolean;
}

function Icon({ src }: { src: string | undefined }) {
  return <GameIcon src={src} className="pro-icon" fallback={<span className="pro-icon" />} lazy />;
}

const UNITS = (["minute", "hour", "day"] as const).map((unit) => numberFormat({ style: "unit", unit, unitDisplay: "narrow", maximumFractionDigits: 0 }));
/** Ancienneté en quelques signes : « 5 min », « 3 h », « 2 j ». */
function age(ms: number): string {
  const minutes = Math.max(1, Math.floor((Date.now() - ms) / 60_000));
  if (minutes < 60) return UNITS[0]!.format(minutes);
  return minutes < 1440 ? UNITS[1]!.format(Math.floor(minutes / 60)) : UNITS[2]!.format(Math.floor(minutes / 1440));
}

function Row({ game, catalog }: { game: ProBuild; catalog: Catalog | null }) {
  const keystone = game.perkIds[0] ?? 0;
  const item = (id: number) => catalog?.itemNames[id] ?? t("common.unknown");
  const rune = (id: number) => catalog?.runeNames[id] ?? t("common.unknown");
  const opponent = game.opponentChampionId;
  const versus = opponent === null ? null : `${t("draft.vs")} ${championName(catalog, opponent, "")}`;
  const about = `${game.team} · ${game.region.toUpperCase()} · ${t("champpage.patchChip", { patch: game.patch })}`;
  const result = game.win ? t("pro.win") : t("pro.loss");
  return (
    <li className={game.win ? "pb-row win" : "pb-row loss"}>
      <span className="pb-vs" {...tip(versus)}>
        <Icon src={opponent === null ? undefined : championImage(catalog, opponent, "")} />
        {versus && <span className="sr-only">{versus}</span>}
      </span>
      <span className="pb-res" {...tip(result)}>
        <span aria-hidden="true">{t(game.win ? "uxmeta.winShort" : "uxmeta.lossShort")}</span>
        <span className="sr-only">{result}</span>
      </span>
      <span className="pb-who">
        <strong {...tip(`${game.player} · ${about}`)}>{game.player}</strong>
        <span className="sr-only">{about}</span>
        {game.probable && (
          <span className="pro-flag" {...tip(t("pro.probableWhy"))}>
            <span aria-hidden="true">?</span>
            <span className="sr-only">
              {t("pro.probable")} : {t("pro.probableWhy")}
            </span>
          </span>
        )}
      </span>
      <span className="pb-kda">
        <span className="sr-only">KDA </span>
        {game.kills}
        <i>/</i>
        {game.deaths}
        <i>/</i>
        {game.assists}
      </span>
      <span className="pb-build">
        <span className="pb-runes" aria-hidden="true">
          <Icon src={catalog?.runeIcons?.[keystone]} />
          <Icon src={catalog?.runeIcons?.[game.subStyleId]} />
        </span>
        <span className="pb-spells" aria-hidden="true">
          {game.spells.map((id, i) => (
            <Icon key={i} src={catalog?.spellIcons[id]} />
          ))}
        </span>
        <span className="pb-items" aria-hidden="true">
          {game.items.map((id, i) => (
            <Icon key={i} src={catalog?.itemIcons[id]} />
          ))}
        </span>
        <span className="sr-only">{t("pro.build", { rune: rune(keystone), items: game.items.map(item).join(", ") })}</span>
      </span>
      <time className="pb-age" dateTime={new Date(game.playedAtMs).toISOString()}>
        <span aria-hidden="true">{age(game.playedAtMs)}</span>
        <span className="sr-only">{since(game.playedAtMs, Date.now())}</span>
      </time>
    </li>
  );
}

/** Source et licence de la liste, derrière un « i » : au survol, au clic et au clavier. */
function Source({ source }: { source: ProSource }) {
  const [pinned, setPinned] = useState(false);
  const [hover, setHover] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLSpanElement>(null);
  const shown = pinned || hover;
  const close = () => {
    setPinned(false);
    setHover(false);
  };
  useDismiss(shown, [button, box], close);
  const date = new Date(source.fetched);
  return (
    <span
      className="pro-info"
      ref={box}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setPinned(false)}
    >
      <button ref={button} type="button" aria-label={t("uxmeta.proSource")} aria-expanded={shown} onClick={() => setPinned((v) => !v)} />
      {shown && (
        <footer className="pro-source">
          <p>{t("pro.source", { name: source.name, license: source.license, date: Number.isNaN(date.getTime()) ? source.fetched : longDate.format(date) })}</p>
          {/* Pas de liens cliquables : l'application n'ouvre pas encore le navigateur. */}
          <p className="pro-url">{source.url}</p>
          <p className="pro-url">{source.licenseUrl}</p>
        </footer>
      )}
    </span>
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
        <div className="pb-title">
          <h3>{t("pro.title")}</h3>
          {load.status === "ready" && load.data.games.length > 0 && <Source source={load.data.source} />}
        </div>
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
                <Row key={`${g.player}-${g.playedAtMs}-${i}`} game={g} catalog={catalog} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
