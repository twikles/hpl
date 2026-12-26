import { usePresence } from "../ui/presence";
import { useEffect, useRef, useState } from "react";
import { useBridge } from "../bridge";
import { isTransient, useRetry } from "../retry";
import { edge, isAllRanks, stepNote, tooFew } from "../components/champion/Matchups";
import Art from "../components/home/dash/Art";
import { centeredOf } from "../components/home/dash/dash-data";
import ChampionPicker from "../components/matchups/ChampionPicker";
import Frequent from "../components/matchups/Frequent";
import CompareTabs from "../components/compare/CompareTabs";
import { readKept, writeKept } from "../components/compare/store";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import RoleFilter from "../components/page/RoleFilter";
import Skel from "../components/Skeleton";
import { count, pct, ROLE_LABEL, toned } from "../format";
import type { MatchupsResponse } from "../generated/MatchupsResponse";
import type { Role } from "../generated/Role";
import { t } from "../i18n";
import { championName } from "../profile-format";
import { useScene } from "../scene/store";
import Versus from "../scene/Versus";
import type { TabProps } from "../tabs";
import { tip } from "../ui/Tips";

/** Adversaires proposés en puces sous le duel. */
const CHIPS = 12;
type Slot = "mine" | "theirs";

/** `undefined` : en cours ; `null` : aucune donnée ; `"failed"` : le serveur n'a pas répondu. */
function useDuels(championId: number | null, role: Role | null, tier: string | null, max: string | null) {
  const bridge = useBridge();
  const [value, setValue] = useState<{ key: string; data: MatchupsResponse | null | "failed" }>();
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<unknown>(null);
  const [asking, setAsking] = useState(false);
  const [tick] = useRetry(asking ? "pending" : isTransient(failure) ? "transient" : "done");
  const key = `${championId}/${role}/${tier}/${max}/${attempt}`;
  useEffect(() => {
    if (championId === null || tier === null) return;
    let alive = true;
    setAsking(true);
    bridge
      .getChampionMatchups(championId, role, tier, max, true)
      .then((data) => {
        if (!alive) return;
        setFailure(null);
        setValue({ key, data });
        setAsking(false);
      })
      .catch((err: unknown) => {
        console.error("get_champion_matchups", err);
        if (!alive) return;
        setFailure(err);
        setValue({ key, data: err === "not_found" ? null : "failed" });
        setAsking(false);
      });
    return () => {
      alive = false;
    };
  }, [bridge, key, tick]);
  return { duels: value && value.key === key ? value.data : undefined, retry: () => setAttempt((n) => n + 1) };
}

/** Duel de voie entre deux champions, avec nos chiffres et leur échantillon. */
export default function Matchups({ state, catalog, championId, onMatchups, opponentId = null, onOpponent, onNavigate }: TabProps) {
  const [other, setOther] = useState<number | null>(opponentId);
  // La recherche et précédent / suivant imposent un adversaire à un écran déjà ouvert.
  const [given, setGiven] = useState(opponentId);
  if (given !== opponentId) {
    setGiven(opponentId);
    setOther(opponentId);
  }
  const choose = (id: number) => {
    setOther(id);
    onOpponent?.(id);
  };
  const [role, setRole] = useState<Role | null>(null);
  const [picking, setPicking] = useState<Slot | null>(null);
  const picker = usePresence(picking);
  const slots = { mine: useRef<HTMLButtonElement>(null), theirs: useRef<HTMLButtonElement>(null) };
  const theirs = other === championId ? null : other;
  const { duels, retry } = useDuels(championId, role, state?.bracket ?? null, state?.bracketMax ?? null);
  const nameOf = (id: number) => championName(catalog, id, "");
  useScene(championId === null ? null : centeredOf(catalog, championId, ""), "veil");

  const close = () => {
    if (picking) slots[picking].current?.focus();
    setPicking(null);
  };
  const pick = (id: number) => {
    if (picking === "mine") onMatchups(id);
    else choose(id);
    close();
  };

  const slot = (which: Slot, id: number | null) => ({
    art: id === null ? null : centeredOf(catalog, id, ""),
    name: id === null ? t(`matchups.${which}`) : nameOf(id),
    pick: {
      ref: slots[which],
      label: t("matchups.slot", { slot: t(`matchups.${which}`), name: id === null ? t("matchups.empty") : nameOf(id) }),
      onClick: () => setPicking(which),
    },
  });

  const found = typeof duels === "object" && duels !== null ? duels.matchups.find((m) => m.opponentId === theirs) : undefined;
  const duel = () => {
    if (championId === null) return null;
    if (duels === undefined)
      return (
        <div className="mu-duel mu-loading">
          <p className="sr-only" role="status">
            {t("matchups.loading")}
          </p>
          <Skel w="70%" h={30} r={6} />
          <Skel w="100%" h={6} r={3} />
          <Skel w="40%" />
        </div>
      );
    if (duels === "failed")
      return (
        <EmptyBox>
          <p role="alert">{t("matchups.failed")}</p>
          <button type="button" className="seg wide" onClick={retry}>
            {t("common.retry")}
          </button>
        </EmptyBox>
      );
    if (duels === null)
      return (
        <EmptyBox>
          <p role="status">{t("matchups.none")}</p>
        </EmptyBox>
      );
    const chips = duels.matchups.slice(0, CHIPS);
    const widened = found && stepNote(found.step, isAllRanks(duels));
    return (
      <>
        {theirs !== null && (
          <section key={theirs} className="mu-duel" aria-label={t("matchups.duel", { a: nameOf(championId), b: nameOf(theirs) })}>
            {found ? (
              <>
                <div className="mu-rates">
                  <p className={found.winRate >= 0.5 && toned(found.games) ? "up" : undefined}>
                    <strong>{pct(found.winRate)}</strong>
                    <small>{t("matchups.winRate")}</small>
                  </p>
                  <p className="mu-mid">
                    <strong>{t("matchups.games", { n: count(found.games) })}</strong>
                    <small>{edge(found.winRate)}</small>
                  </p>
                  <p className={found.winRate < 0.5 && toned(found.games) ? "up" : undefined}>
                    <strong>{pct(1 - found.winRate)}</strong>
                    <small>{t("matchups.winRate")}</small>
                  </p>
                </div>
                <span className="mu-bar" aria-hidden="true">
                  <span style={{ width: `${found.winRate * 100}%` }} />
                </span>
              </>
            ) : (
              <p>{t("matchups.few")}</p>
            )}
            <small className="muted">
              {ROLE_LABEL[duels.role]}
              {" · "}
              {/* Élargi : les parties et le patch de la réponse ne décrivent que la tranche courante. */}
              {widened ? t("matchups.widened", { step: widened }) : t("matchups.context", { games: count(duels.games), patch: duels.patch })}
            </small>
            {duels.fromPreviousPatch && <small className="muted">{t("matchups.previous")}</small>}
          </section>
        )}
        {chips.length > 0 ? (
          <section className="mu-known">
          <h2>
            {t("matchups.known")} <small>{t("matchups.knownHint", { name: nameOf(championId) })}</small>
          </h2>
          <ul className="mu-chips" aria-label={t("matchups.known")}>
            {chips.map((m) => (
              <li key={m.opponentId}>
                <button type="button" aria-pressed={m.opponentId === theirs} {...tip(stepNote(m.step, isAllRanks(duels)))} onClick={() => choose(m.opponentId)}>
                  <Art src={centeredOf(catalog, m.opponentId, "")} lazy />
                  <strong>{nameOf(m.opponentId)}</strong>
                  <b className={!toned(m.games) || Math.abs(m.winRate - 0.5) < 0.01 ? undefined : m.winRate > 0.5 ? "up" : "down"}>{pct(m.winRate)}</b>
                  <small>
                    {t("matchups.games", { n: count(m.games) })}
                  </small>
                </button>
              </li>
            ))}
          </ul>
          </section>
        ) : (
          theirs === null && <p className="muted mu-note">{tooFew(duels.games)}</p>
        )}
      </>
    );
  };

  return (
    <main className="page matchups" aria-label={t("matchups.title")}>
      <PageHead title={t("tab.compare")}>
        {championId !== null && <RoleFilter label={t("matchups.roles")} allLabel={t("matchups.autoRole")} value={role} onChange={setRole} />}
        <CompareTabs
          on="matchups"
          onView={(view) => {
            if (view === "matchups") return;
            writeKept({ ...readKept(), mode: view });
            onNavigate("compare");
          }}
        />
      </PageHead>
      <div className="mu-body">
        <Versus sides={[slot("mine", championId), slot("theirs", theirs)]}>
          <span className="vs-word" aria-hidden="true">
            vs
          </span>
        </Versus>
        {duel()}
        {/* Rien de choisi, ou un champion sans duel connu : on propose ceux qui ont des données. */}
        {(championId === null || duels === null || (typeof duels === "object" && duels.matchups.length === 0)) && state && (
          <Frequent
            catalog={catalog}
            tier={state.bracket}
            max={state.bracketMax ?? null}
            onPick={(mine, against) => {
              setOther(against);
              onMatchups(mine, against);
            }}
          />
        )}
      </div>
      {picker.shown && (
        <ChampionPicker
          closing={picker.closing}
          title={t(`matchups.pick.${picker.shown}`)}
          catalog={catalog}
          exclude={picker.shown === "mine" ? theirs : championId}
          onPick={pick}
          onClose={close}
        />
      )}
    </main>
  );
}
