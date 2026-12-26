import { tip } from "../../ui/Tips";
import { useEffect, useId, useRef, useState } from "react";
import { useBridge } from "../../bridge";
import type { Catalog } from "../../generated/Catalog";
import type { ProBuild } from "../../generated/ProBuild";
import type { ProBuilds as Data } from "../../generated/ProBuilds";
import type { ProSource } from "../../generated/ProSource";
import type { Region } from "../../generated/Region";
import type { Role } from "../../generated/Role";
import { dateFormat, numberFormat, t } from "../../i18n";
import { championImage, championName, duration, profileErrorText, since } from "../../profile-format";
import { useDismiss } from "../../ui/dismiss";
import { initials, nameOr } from "../../format";
import { ItemIcon, Rune } from "../champion/Icons";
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

const ratio = numberFormat({ minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** Cases d'un inventaire, bibelot à part. */
const SLOTS = 6;
/** À partir de ce prix, un objet est tenu pour fini. */
const FINISHED_GOLD = 2000;

/** Les deux objets qui disent le mieux le build : les premiers finis, sinon les premiers. */
function mainItems(items: readonly number[], catalog: Catalog | null): number[] {
  const finished = items.filter((id) => (catalog?.itemGold?.[id] ?? 0) >= FINISHED_GOLD);
  return (finished.length >= 2 ? finished : items).slice(0, 2);
}

interface RowProps {
  game: ProBuild;
  catalog: Catalog | null;
  compact: boolean;
  open: boolean;
  onToggle(): void;
}

/** Une partie : la ligne se déplie sur la page de runes et l'inventaire. */
function Row({ game, catalog, compact, open, onToggle }: RowProps) {
  const id = useId();
  const keystone = game.perkIds[0] ?? 0;
  const item = (i: number) => nameOr(catalog?.itemNames, i);
  const opponent = game.opponentChampionId;
  const versus = opponent === null ? null : `${t("draft.vs")} ${championName(catalog, opponent, "")}`;
  const about = `${game.team} · ${game.region.toUpperCase()} · ${t("champpage.patchChip", { patch: game.patch })}`;
  const result = game.win ? t("pro.win") : t("pro.loss");
  const score = `${game.kills}/${game.deaths}/${game.assists}`;
  const kda = `${ratio.format((game.kills + game.assists) / Math.max(1, game.deaths))} KDA`;

  const mark = (
    <span className="pb-res" {...tip(result)}>
      <span aria-hidden="true">{t(game.win ? "uxmeta.winShort" : "uxmeta.lossShort")}</span>
      <span className="sr-only">{result}</span>
    </span>
  );
  const when = (
    <time className="pb-age" dateTime={new Date(game.playedAtMs).toISOString()}>
      <span aria-hidden="true">{age(game.playedAtMs)}</span>
      <span className="sr-only">{since(game.playedAtMs, Date.now())}</span>
    </time>
  );
  const flag = game.probable && (
    <span className="pro-flag" {...tip(t("pro.probableWhy"))}>
      <span aria-hidden="true">?</span>
      <span className="sr-only">
        {t("pro.probable")} : {t("pro.probableWhy")}
      </span>
    </span>
  );
  const name = (
    <span className="pb-name">
      <strong {...tip(`${game.player} · ${about}`)}>{game.player}</strong>
      {flag}
    </span>
  );
  const runes = (
    <span className="pb-runes" aria-hidden="true">
      <Icon src={catalog?.runeIcons?.[keystone]} />
      <Icon src={catalog?.runeIcons?.[game.subStyleId]} />
    </span>
  );
  const spells = (
    <span className="pb-spells" aria-hidden="true">
      {game.spells.map((spell, i) => (
        <Icon key={i} src={catalog?.spellIcons[spell]} />
      ))}
    </span>
  );
  const champion = (
    <span className="pb-vs" {...tip(versus)}>
      <span aria-hidden="true">{t("draft.vs")}</span>
      <Icon src={opponent === null ? undefined : championImage(catalog, opponent, "")} />
      {versus && <span className="sr-only">{versus}</span>}
    </span>
  );
  const said = <span className="sr-only">{t("pro.build", { rune: nameOr(catalog?.runeNames, keystone), items: game.items.map(item).join(", ") })}</span>;

  return (
    <li className={`pb-row ${game.win ? "win" : "loss"}${open ? " open" : ""}`}>
      <button type="button" className="pb-line" aria-expanded={open} aria-controls={open ? id : undefined} onClick={onToggle}>
        {compact ? (
          <>
            <span className="pb-player">
              <span className="pb-face">
                <span className="pb-avatar" aria-hidden="true">{initials(game.player)}</span>
                {mark}
              </span>
              {name}
              {when}
              <span className="sr-only">{about}</span>
              <span className="sr-only">{`KDA ${score}${versus ? ` · ${versus}` : ""}`}</span>
              {said}
            </span>
            {runes}
            <span className="pb-items" aria-hidden="true">
              {mainItems(game.items, catalog).map((i, n) => (
                <Icon key={n} src={catalog?.itemIcons[i]} />
              ))}
            </span>
          </>
        ) : (
          <>
            <span className="pb-when">
              <span>
                {mark}
                {duration(game.durationS)}
              </span>
              {when}
            </span>
            <span className="pb-where" aria-hidden="true">
              <span>{game.region.toUpperCase()}</span>
              <span>{game.patch}</span>
            </span>
            <span className="pb-player">
              <span className="pb-avatar" aria-hidden="true">{initials(game.player)}</span>
              {name}
              <small aria-hidden="true">{game.team}</small>
              <span className="sr-only">{about}</span>
              {said}
            </span>
            {spells}
            {runes}
            <span className="pb-items" aria-hidden="true">
              {game.items.map((i, n) => (
                <Icon key={n} src={catalog?.itemIcons[i]} />
              ))}
              {Array.from({ length: Math.max(0, SLOTS - game.items.length) }, (_, n) => (
                <span key={n} className="pro-icon" />
              ))}
              <Icon src={game.trinket === null ? undefined : catalog?.itemIcons[game.trinket]} />
            </span>
            {champion}
            <span className="pb-kda">
              <span className="sr-only">KDA </span>
              <strong>{score}</strong>
              <small>{kda}</small>
            </span>
            <span className="pb-chev" aria-hidden="true" />
          </>
        )}
      </button>
      {open && (
        <div className="pb-detail" id={id}>
          {compact && (
            <p className="pb-facts">
              <strong>{score}</strong>
              <span>{kda}</span>
              <span>{duration(game.durationS)}</span>
              {champion}
            </p>
          )}
          <div className="pb-page" role="group" aria-label={t("runes.title")}>
            {[game.perkIds.slice(0, 4), game.perkIds.slice(4), game.shardIds].map((set, i) => (
              <span className="pb-set" key={i}>
                {set.map((rune, n) => (
                  <Rune key={n} id={rune} catalog={catalog} on />
                ))}
              </span>
            ))}
          </div>
          {compact && spells}
          {/* Inventaire de fin de partie : pas de chevrons, ce n'est pas l'ordre d'achat. */}
          <div className="pb-loot" role="group" aria-label={t("uxmeta.proInventory")}>
            {[...game.items, ...(game.trinket === null ? [] : [game.trinket])].map((i, n) => (
              <ItemIcon key={n} id={i} catalog={catalog} />
            ))}
          </div>
        </div>
      )}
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
  const [open, setOpen] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [load, setLoad] = useState<Load>({ status: "loading" });

  useEffect(() => setLoad({ status: "loading" }), [championId, role, region, tick]);
  useEffect(() => {
    let alive = true;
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

  const old = load.status === "failed" && load.err === "not_found";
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
              {load.data.games.map((g, i) => {
                const key = `${g.player}-${g.playedAtMs}-${i}`;
                return <Row key={key} game={g} catalog={catalog} compact={compact} open={open === key} onToggle={() => setOpen(open === key ? null : key)} />;
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
