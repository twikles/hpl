import Info from "../page/Info";
import { tip } from "../../ui/Tips";
import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import { count, pct } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { StudioOverview } from "../../generated/StudioOverview";
import { t } from "../../i18n";
import { championImage, championName, profileErrorText, profileIconUrl, tierFr } from "../../profile-format";
import GameIcon from "../GameIcon";
import EmptyBox from "../page/EmptyBox";
import Select from "../Select";

type Load = { key: string; data?: StudioOverview; err?: unknown };

/** Une ligne à barre : la barre est à l'échelle de la plus grande valeur. */
function Bar({ label, icon, value, max, detail }: { label: string; icon?: React.ReactNode; value: number; max: number; detail: string }) {
  return (
    <li>
      <span className="ovw-name">
        {icon}
        {label}
      </span>
      <span className="studio-bar" aria-hidden="true">
        <span style={{ width: `${max > 0 ? (value / max) * 100 : 0}%` }} />
      </span>
      <span className="ovw-value">{detail}</span>
    </li>
  );
}

function Box({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <section className="studio-box ovw-box" aria-label={title}>
      <h3 aria-label={title}>
        {title} <Info text={note} />
      </h3>
      {children}
    </section>
  );
}

/** Les heures du serveur sont en UTC : remises à l'heure de ce PC (à l'heure près). */
function localHours(utc: number[]): number[] {
  const shift = Math.round(-new Date().getTimezoneOffset() / 60);
  return utc.map((_, h) => utc[(h - shift + 24) % 24]!);
}

function Boxes({ data, catalog }: { data: StudioOverview; catalog: Catalog | null }) {
  const share = (n: number) => (data.matches > 0 ? n / data.matches : 0);
  const hours = localHours(data.hours);
  const peak = Math.max(0, ...hours);
  const played = hours.reduce((sum, n) => sum + n, 0);
  return (
    <div className="ovw-grid">
      <Box title={t("studio.ovw.ranks")} note={t("studio.ovw.ranksNote")}>
        <ul className="ovw-bars">
          {data.ranks.map((r) => (
            <Bar key={r.tier} label={tierFr(r.tier)} value={r.games} max={Math.max(...data.ranks.map((x) => x.games))} detail={pct(share(r.games))} />
          ))}
        </ul>
      </Box>
      <Box title={t("studio.ovw.bans")} note={t("studio.ovw.bansNote")}>
        <ul className="ovw-bars">
          {data.bans.map((b) => (
            <Bar key={b.championId} label={championName(catalog, b.championId, "")} icon={<GameIcon src={championImage(catalog, b.championId, "")} fallback={null} />} value={b.bans} max={data.bans[0]!.bans} detail={t("studio.ovw.per100", { n: count(Math.round(share(b.bans) * 100)) })} />
          ))}
        </ul>
      </Box>
      <Box title={t("studio.ovw.hours")} note={t("studio.ovw.hoursNote")}>
        {hours.length === 0 ? (
          <p>{t("studio.ovw.noHours")}</p>
        ) : (
          <ol className="ovw-hours">
            {hours.map((n, h) => (
              <li key={h} aria-label={t("studio.ovw.hour", { h, share: pct(played > 0 ? n / played : 0) })} {...tip(t("studio.ovw.hour", { h, share: pct(played > 0 ? n / played : 0) }))}>
                <span style={{ height: `calc((100% - 20px) * ${peak > 0 ? n / peak : 0})` }} />
                <small aria-hidden="true">{h % 3 === 0 ? h : ""}</small>
              </li>
            ))}
          </ol>
        )}
      </Box>
      <Box title={t("studio.ovw.icons")} note={t("studio.ovw.iconsNote", { n: count(data.iconPlayers) })}>
        <ul className="ovw-icons">
          {data.icons.map((i) => (
            <li key={i.iconId}>
              <GameIcon src={profileIconUrl(catalog, i.iconId)} fallback={<span className="dnoimg">{i.iconId}</span>} />
              <small>{count(i.players)}</small>
            </li>
          ))}
        </ul>
      </Box>
    </div>
  );
}

/** Les pages d'ensemble du Data Studio. */
export default function Overview({ catalog }: { catalog: Catalog | null }) {
  const bridge = useBridge();
  const [patch, setPatch] = useState<string | null>(null);
  const [patches, setPatches] = useState<string[]>([]);
  const [load, setLoad] = useState<Load | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${patch}:${attempt}`;

  useEffect(() => {
    let alive = true;
    bridge
      .getStudioOverview(patch)
      .then((data) => {
        if (!alive) return;
        setPatches(data.patches);
        setLoad({ key, data });
      })
      .catch((err: unknown) => {
        console.error("get_studio_overview", err);
        if (alive) setLoad({ key, err });
      });
    return () => {
      alive = false;
    };
    // `key` résume le patch et l'essai.
  }, [bridge, key]);

  const answer = load?.key === key ? load : null;
  return (
    <div className="studio-content">
      {patches.length > 1 && (
        <div className="studio-bar-filters">
          <Select id="studio-ovw-patch" label={t("studio.period")} value={patch ?? patches[0]!} onChange={(v) => setPatch(v === patches[0] ? null : v)} options={patches.map((p) => ({ value: p, label: t("champpage.patchChip", { patch: p }) }))} />
        </div>
      )}
      {!answer ? (
        <p className="studio-note" role="status">
          {t("common.loading")}
        </p>
      ) : !answer.data ? (
        <EmptyBox>
          <p role="alert">{answer.err === "not_found" ? t("studio.oldServer") : profileErrorText(answer.err)}</p>
          {answer.err !== "not_found" && (
            <button type="button" className="seg wide" onClick={() => setAttempt((n) => n + 1)}>
              {t("common.retry")}
            </button>
          )}
        </EmptyBox>
      ) : (
        <>
          <p className="studio-note">
            {/* Le patch est déjà dans le menu quand il y a le choix. */}
            {patches.length <= 1 && `${t("champpage.patchChip", { patch: answer.data.patch })} · `}
            {t("studio.ovw.head", { n: count(answer.data.matches) })}
          </p>
          <Boxes data={answer.data} catalog={catalog} />
        </>
      )}
    </div>
  );
}
