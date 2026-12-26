import { useEffect, useState } from "react";
import { ownProfile } from "../player";
import { useBridge } from "../bridge";
import Icon from "../components/Icon";
import Select from "../components/Select";
import ProBuilds from "../components/pro/ProBuilds";
import Choice from "../components/selection/Choice";
import GameIcon from "../components/GameIcon";
import Counters, { opponentOf, revealed } from "../components/selection/Counters";
import ImportBar from "../components/selection/ImportBar";
import { tip } from "../ui/Tips";
import Loadout from "../components/selection/Loadout";
import OffRift from "../components/selection/OffRift";
import Runes from "../components/selection/Runes";
import { Timer } from "../components/selection/Teams";
import { teamPhases } from "../components/selection/estimate";
import { centeredOf } from "../components/home/dash/dash-data";
import RoleIcon from "../components/tierlist/RoleIcon";
import BuildPanel from "../scene/BuildPanel";
import { TeamColumn, TeamsPhases } from "../scene/Draft";
import { useScene } from "../scene/store";
import { useDamageMixes } from "../scene/DamageMix";
import { withBuild } from "../components/build/builds";
import { useDraftData } from "../components/selection/useDraftData";
import type { Ability } from "../generated/Ability";
import type { ChampionDetails } from "../generated/ChampionDetails";
import type { ChampionSummary } from "../generated/ChampionSummary";
import type { Settings } from "../generated/Settings";
import { ROLE_BUTTONS, ROLE_LABEL, splashUrl } from "../format";
import { t } from "../i18n";
import { useFadeOnChange } from "../motion";
import { championImage, championName } from "../profile-format";
import { isTransient, useRetry } from "../retry";
import type { TabProps } from "../tabs";

/** Files sans voie : ARAM et variantes, URF, modes tournants, Arena. */
const LANELESS = new Set([100, 450, 720, 900, 920, 1020, 1300, 1400, 1700, 1710, 1900, 2400]);
const NO_CHAMPIONS: ChampionSummary[] = [];

const LAST_KEY = "hpl.lastSelection";

/** Mon dernier champion, en scène tant que rien n'est choisi. */
function readLast(): number | null {
  try {
    const last = JSON.parse(localStorage.getItem(LAST_KEY) ?? "null") as { id?: unknown } | null;
    return typeof last?.id === "number" ? last.id : null;
  } catch {
    return null;
  }
}

export default function Selection({ state, player, catalog, onChampion }: TabProps) {
  const bridge = useBridge();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [refused, setRefused] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importFailed, setImportFailed] = useState(false);
  const [kit, setKit] = useState<Ability[]>([]);
  const [details, setDetails] = useState<ChampionDetails | null>(null);
  const [picked, setPicked] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    bridge
      .getSettings()
      .then((s) => alive && setSettings(s))
      .catch((err: unknown) => console.error("get_settings", err));
    return () => {
      alive = false;
    };
  }, [bridge]);
  // Changé dans la zone de notification : « Flash » ne doit pas l'écraser.
  useEffect(() => bridge.onAutoImport((autoImport) => setSettings((s) => s && { ...s, autoImport })), [bridge]);

  const inSelect = state?.lcu === "champ_select";
  const draft = inSelect ? state.draft : null;
  const tier = state?.bracket ?? null;
  const max = state?.bracketMax ?? null;
  const { entries, loading, error: listError, retry: retryList, phasesOf } = useDraftData(draft, tier, max);
  const mixes = useDamageMixes(draft !== null);
  const champion = inSelect ? (state.selection?.championId ?? null) : null;
  // Changement de build : les runes et les objets arrivent en fondu.
  const build = `${champion}:${state?.role ?? ""}:${state?.buildChoice.runes}:${state?.buildChoice.core}`;
  const buildFade = useFadeOnChange<HTMLDivElement>(build, ".bp-line");
  // En scène : le champion choisi, sinon mon champion principal pendant l'attente.
  const waiting = ownProfile(player)?.topChampions[0]?.championId ?? readLast();
  const onStage = champion || waiting;
  useScene(onStage ? (centeredOf(catalog, onStage, "") ?? (champion ? (splashUrl(state?.labels)?.replace("/splash/", "/centered/") ?? null) : null)) : null, inSelect ? "center" : "wide");
  const role = state?.role ?? state?.stats?.role ?? null;

  // Kit et détail manqués à cause d'un serveur injoignable : redemandés.
  const [kitFailed, setKitFailed] = useState(false);
  const [detailsFailed, setDetailsFailed] = useState(false);
  const [kitTick] = useRetry(kitFailed ? "transient" : kit.length > 0 ? "done" : "pending");
  const [detailsTick] = useRetry(detailsFailed ? "transient" : details !== null ? "done" : "pending");

  // Une relecture du même champion garde ce qui est affiché.
  useEffect(() => setKit([]), [champion]);
  useEffect(() => setDetails(null), [champion, role, tier, max]);

  useEffect(() => {
    setKitFailed(false);
    if (champion === null) return;
    let alive = true;
    bridge
      .getChampionKit(champion)
      .then((k) => alive && setKit(k))
      .catch((err: unknown) => {
        console.error("get_champion_kit", err);
        if (alive) setKitFailed(isTransient(err));
      });
    return () => {
      alive = false;
    };
  }, [bridge, champion, kitTick]);

  useEffect(() => {
    setDetailsFailed(false);
    if (champion === null) return;
    let alive = true;
    bridge
      .getChampionDetails(champion, role, tier, max)
      .then((d) => alive && setDetails(d))
      .catch((err: unknown) => {
        console.error("get_champion_details", err);
        if (alive) setDetailsFailed(isTransient(err));
      });
    return () => {
      alive = false;
    };
  }, [bridge, champion, role, tier, max, detailsTick]);

  useEffect(() => {
    if (champion !== null) localStorage.setItem(LAST_KEY, JSON.stringify({ id: champion }));
  }, [champion]);

  // Sélection ouverte mais ni équipes ni champion encore lus.
  if (!inSelect || (!state.selection && !draft))
    return (
      <main className="dr-idle">
        <h1>{t("tab.selection")}</h1>
        <p role="status">{t("selection.reading")}</p>
      </main>
    );

  // Le profil chargé peut être celui d'un ami : seul le mien est « toi ».
  const mine = ownProfile(player);
  const onImport = () => {
    setImporting(true);
    setImportFailed(false);
    bridge
      .importNow()
      .catch((err: unknown) => {
        console.error("import_now", err);
        setImportFailed(true);
      })
      .finally(() => setImporting(false));
  };
  /** Demande au cœur : son échec est dit, pas seulement écrit dans le journal. */
  const ask = (what: string, run: () => Promise<unknown>, undo?: () => void) => {
    setRefused(false);
    run().catch((err: unknown) => {
      console.error(what, err);
      setRefused(true);
      undo?.();
    });
  };
  const save = (changes: Partial<Settings>) => {
    if (!settings) return;
    const next = { ...settings, ...changes };
    setSettings(next);
    ask("set_settings", () => bridge.setSettings(next), () => setSettings(settings));
  };

  const stats = state.stats ? withBuild(state.stats, state.buildChoice.runes) : null;
  const selection = state.selection;
  const done = state.lastImport?.result;
  const imported = done?.runes === "ok" && done.spells === "ok" && done.items === "ok";
  const me = draft?.allies.find((p) => p.me);
  const lane = state.role ?? selection?.role ?? me?.role ?? state.stats?.role ?? null;
  // Sans voie (ARAM, Arena, URF…), ni contres ni écran de choix.
  const laneless = state.queueId !== null && LANELESS.has(state.queueId);
  // Pendant les picks, tant que mon champion n'est pas verrouillé.
  const choosing = draft !== null && !laneless && !state.offRift && (draft.phase === "PLANNING" || draft.phase === "BAN_PICK") && !selection?.locked;
  const noBuild = !choosing && selection !== null && !state.stats && state.statsError === "no_data";
  const opponents = draft && !laneless ? revealed(draft) : [];
  const opponent = draft ? opponentOf(draft, entries, lane, picked) : null;
  const face = (id: number) => <GameIcon src={championImage(catalog, id, "")} fallback={null} />;
  const versus = selection?.locked && opponents.length > 0 && (
    <span className="sx-vs">
      <i aria-hidden="true">{t("draft.vs")}</i>
      <Select
        label={t("counters.opponent")}
        value={opponent === null ? "" : String(opponent)}
        onChange={(v) => setPicked(Number(v))}
        options={opponents.map((p) => ({ value: String(p.championId), label: championName(catalog, p.championId, ""), icon: face(p.championId) }))}
      />
    </span>
  );
  // Un seul adversaire déjà reconnu : rien à choisir.
  const foes = opponents.length > (opponent === null ? 0 : 1) && (
    <div className="sx-who-vs" role="group" aria-label={t("counters.opponent")}>
      {opponents.map((p) => {
        const who = championName(catalog, p.championId, "");
        return (
          <button key={p.championId} type="button" aria-pressed={opponent === p.championId} aria-label={who} {...tip(who)} onClick={() => setPicked(p.championId)}>
            <span className="sx-face" aria-hidden="true">
              {face(p.championId)}
            </span>
          </button>
        );
      })}
    </div>
  );
  const counters = draft && !laneless && (
    <Counters
      draft={draft}
      catalog={catalog}
      entries={entries}
      loading={loading}
      failed={listError !== null}
      lane={lane}
      tier={tier}
      max={max}
      recent={mine?.topChampions ?? NO_CHAMPIONS}
      mine={selection?.locked ? selection.championId : null}
      picked={picked}
      onOpen={onChampion}
    />
  );

  const tools = (
    <>
      {state.statsCached && (
        <span className="sx-cached" role="img" tabIndex={0} aria-label={t("draft.cached")} {...tip(t("draft.cached"))}>
          <Icon name="history" size={16} />
        </span>
      )}
      {imported && !importing && !importFailed && (
        <span className="bp-ready">
          <Icon name="check" size={14} /> {t("scene.ready")}
        </span>
      )}
      <ImportBar
        last={state.lastImport}
        blocked={!stats}
        // Build gardé, serveur pas encore entendu : rien n'est écrit.
        waiting={state.statsCached && state.loading}
        importing={importing}
        failed={importFailed}
        onImport={onImport}
      />
    </>
  );
  const flashKey = settings?.flashKey ?? null;
  const onSwap = () => save({ flashKey: settings?.flashKey === "D" ? "F" : "D" });
  const runes = <Runes state={state} stats={stats} catalog={catalog} onRetry={onImport} />;
  const phases = draft && <TeamsPhases mine={teamPhases(draft.allies.map(phasesOf))} theirs={teamPhases(draft.enemies.map(phasesOf))} />;

  return (
    <main className={draft ? "dr" : "dr alone"}>
      <h1 className="sr-only">{t("tab.selection")}</h1>
      {draft && <TeamColumn draft={draft} side="mine" catalog={catalog} entries={entries} mixes={mixes} />}
      <div className="dr-mid">
        {refused && (
          <p className="page-warn" role="alert">
            {t("draft.actionFailed")}
          </p>
        )}
        {draft && <Timer draft={draft} />}
        {choosing ? (
          <Choice
            draft={draft}
            catalog={catalog}
            entries={entries}
            loading={loading}
            error={listError}
            onRetry={retryList}
            lane={lane}
            tier={tier}
            max={max}
            hovered={selection?.championId || null}
            opponent={opponent}
            counters={opponents.length > 0 ? counters : null}
            foes={foes}
            own={mine && { champions: mine.topChampions, games: mine.recent.games }}
            onOpen={onChampion}
          />
        ) : state.offRift ? (
          <OffRift mode={state.offRift.mode} />
        ) : !selection ? (
          <>
            <div className="dr-note">
              <p>{t("selection.choose")}</p>
            </div>
            {phases}
            {counters && (
              <div className="pk alone">
                {foes}
                {counters}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="dr-star">
              <div className="dr-name">
                <h2 key={selection.championId}>{state.labels?.championName || championName(catalog, selection.championId, "")}</h2>
                <p className="sr-only">
                  <span>{t(selection.locked ? "champion.locked" : "champion.picking")}</span>{" "}
                  <span>{selection.role ? t("champion.assigned", { role: ROLE_LABEL[selection.role] }) : t("champion.noRole")}</span>
                </p>
              </div>
              <div>
                {versus}
                <div className="pills icons" role="group" aria-label={t("champion.role")}>
                  {ROLE_BUTTONS.map((b) => (
                    <button key={b.role} type="button" aria-pressed={role === b.role} aria-label={ROLE_LABEL[b.role]} {...tip(ROLE_LABEL[b.role])} onClick={() => ask("set_role", () => bridge.setRole(b.role))}>
                      <RoleIcon role={b.role} />
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div ref={buildFade} className="dr-build">
                <BuildPanel
                  state={state}
                  stats={stats}
                  details={details}
                  catalog={catalog}
                  kit={kit}
                  flashKey={flashKey}
                  onSwap={onSwap}
                  onChoose={(runesAt, coreAt) => ask("choose_build", () => bridge.chooseBuild(runesAt, coreAt))}
                  tools={stats ? tools : undefined}
                  empty={
                    noBuild ? (
                      <div className="dr-note" role="status">
                        <p>{t("draft.noBuildWhy")}</p>
                        {selection.championId > 0 && (
                          <button type="button" className="kb main" onClick={() => onChampion(selection.championId, lane ?? undefined)}>
                            {t("draft.openChampion")}
                          </button>
                        )}
                      </div>
                    ) : (
                      runes
                    )
                  }
                  views={{
                    runes: stats && runes,
                    items: stats && <Loadout state={state} stats={stats} details={details} catalog={catalog} />,
                    duel: counters || undefined,
                    pros: selection.championId > 0 && <ProBuilds championId={selection.championId} role={lane} catalog={catalog} compact />,
                    teams: phases,
                  }}
                />
            </div>
          </>
        )}
      </div>
      {draft && <TeamColumn draft={draft} side="theirs" catalog={catalog} entries={entries} mixes={mixes} versus={choosing ? null : opponent} onVersus={choosing || !selection?.locked ? undefined : setPicked} />}
    </main>
  );
}
