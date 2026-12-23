import Select from "../components/Select";
import { RANK_OPTIONS } from "../components/rank-options";
import { useEffect, useRef, useState } from "react";
import { useAccounts } from "../account";
import type { OverlayState } from "../generated/OverlayState";
import type { Region } from "../generated/Region";
import type { UpdateInfo } from "../bridge";
import { useBridge } from "../bridge";
import EmptyBox from "../components/page/EmptyBox";
import ChampionListEditor, { ChampionOptions } from "../components/settings/ChampionListEditor";
import ChampionPoolEditor, { EMPTY_POOL_INPUTS, POOL_MAX } from "../components/settings/ChampionPoolEditor";
import ReportDialog from "../components/status/ReportDialog";
import AccountsList from "../components/settings/AccountsList";
import { diagnostic } from "../components/settings/diagnostic";
import { Row, Switch, type RowDef } from "../components/settings/Rows";
import DevicesPanel from "../components/devices/DevicesPanel";
import { clipRows, useRecordingRows } from "../components/settings/Recording";
import { OverlayOpacity, OverlayScale, useOverlayMove } from "../components/settings/OverlayMove";
import { OverlayPanel } from "../overlay/Overlay";
import { bracketTag } from "../format";
import PageHead from "../components/page/PageHead";
import Icon from "../components/Icon";
import { t, LOCALE, applyLanguage } from "../i18n";
import { parseRiotId } from "../profile-format";
import Glider from "../components/Glider";
import { setAnimationsEnabled } from "../motion";
import { rememberSettingsTab } from "../language-boot";
import { START_TABS, startTab } from "../start-tabs";
import type { AppState } from "../generated/AppState";
import type { Bracket } from "../generated/Bracket";
import type { Catalog } from "../generated/Catalog";
import type { FlashKey } from "../generated/FlashKey";
import type { Settings as SettingsT } from "../generated/Settings";

type InviteStep =
  | { kind: "idle" }
  | { kind: "confirm"; server: string }
  | { kind: "done"; server: string }
  | { kind: "error"; message: string };

type Status = "idle" | "saving" | "saved" | "error";

/** Valeur du menu pour `statsBracket: null` (Auto : le rang solo/duo du joueur). */
const AUTO = "AUTO";

/** Patch et tranche des stats en cours (anciennement dans l'en-tête). */
function current(state: AppState | null | undefined): string {
  const patch = state?.patch ?? state?.stats?.patch ?? "—";
  // Tranche des stats affichées, sinon celle qui sera demandée ; même source
  // pour le palier maximum (`null` = sans borne).
  const bracket = state?.stats ? state.stats.bracket : state?.bracket;
  const bracketMax = state?.stats ? state.stats.bracketMax : state?.bracketMax;
  return t("settings.currentValue", { patch, bracket: bracket ? bracketTag(bracket, bracketMax) : "—" });
}

type Page = "general" | "game";
type CardId = "app" | "server" | "accounts" | "danger" | "import" | "stats" | "pool" | "bans" | "record";
type Draft = Pick<SettingsT, "serverUrl" | "accessKey" | "myRiotId">;

const PAGES = [
  { id: "general", icon: "sliders", group: "settings.group.hpl", title: "settings.page.general", sub: "settings.page.generalSub", cards: ["app", "server", "accounts", "danger"] },
  { id: "game", icon: "swords", group: "settings.group.league", title: "settings.page.game", sub: "settings.page.gameSub", cards: ["import", "stats", "pool", "bans", "record"] },
] as const;

/** Titre de la carte et nom de la sous-partie dans la navigation. */
const CARDS = {
  app: { title: "settings.card.app", short: "settings.card.app" },
  server: { title: "settings.card.server", short: "settings.card.server" },
  accounts: { title: "settings.card.accounts", short: "settings.card.accounts" },
  danger: { title: "settings.card.danger", short: "settings.card.danger" },
  import: { title: "settings.autoImport", short: "settings.short.import" },
  stats: { title: "settings.card.stats", short: "settings.card.stats" },
  pool: { title: "settings.card.pool", short: "settings.short.pool" },
  bans: { title: "settings.card.bans", short: "settings.short.bans" },
  record: { title: "settings.card.record", short: "settings.short.record" },
} as const;

/** Sans accents ni casse. */
const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase(LOCALE);

/** Exemple montré dans les réglages : quelques icônes du catalogue. */
function overlayPreview(s: SettingsT, catalog: Catalog | null): OverlayState {
  const pick = (icons: Record<number, string> | undefined, names: Record<number, string> | undefined, n: number) =>
    Object.entries(icons ?? {})
      .slice(0, n)
      .map(([id, icon]) => ({ id: Number(id), name: names?.[Number(id)] ?? "", icon, gold: 0 }));
  const items = pick(catalog?.itemIcons, catalog?.itemNames, 4);
  return {
    championName: "",
    start: items.slice(0, 1),
    build: items.slice(1),
    ...(s.overlayDetails && { spells: pick(catalog?.spellIcons, catalog?.spellNames, 2), runes: pick(catalog?.runeIcons, catalog?.runeNames, 6), skillOrder: ["Q", "E", "W"], skillPath: ["Q", "W", "E", "Q", "Q", "R", "Q", "E", "Q", "E", "R"] }),
    solid: s.overlaySolid,
    opacity: s.overlayOpacity,
  };
}

export default function Settings({ state, catalog = null }: { state?: AppState | null; catalog?: Catalog | null }) {
  const bridge = useBridge();
  const [saved, setSaved] = useState<SettingsT | null>(null);
  // Référence à jour entre deux rendus : deux bascules rapides s'additionnent.
  const savedRef = useRef<SettingsT | null>(null);
  const [draft, setDraft] = useState<Draft>({ serverUrl: "", accessKey: "", myRiotId: "" });
  const [loadFailed, setLoadFailed] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  // Réglages demandés mais pas écrits : « Réessayer » les redemande.
  const [failed, setFailed] = useState<Partial<SettingsT>>({});
  const failedRef = useRef<Partial<SettingsT>>({});
  const [attempt, setAttempt] = useState(0);
  // Dernière écriture de chaque champ : un échec dépassé ne défait ni ne rejoue rien.
  const writes = useRef(0);
  const lastWrite = useRef<Partial<Record<keyof SettingsT, number>>>({});
  const [poolInputs, setPoolInputs] = useState(EMPTY_POOL_INPUTS);
  const [banInput, setBanInput] = useState("");
  const [anyInput, setAnyInput] = useState("");
  const [page, setPage] = useState<Page>("general");
  const [query, setQuery] = useState("");
  const [version, setVersion] = useState("");
  const [copied, setCopied] = useState<boolean | null>(null);
  const [check, setCheck] = useState<"idle" | "checking" | "uptodate" | "found" | "error">("idle");
  const [found, setFound] = useState<UpdateInfo | null>(null);
  const [checkError, setCheckError] = useState("");
  const [logs, setLogs] = useState<{ path: string } | "failed" | null>(null);
  const [reset, setReset] = useState<"idle" | "confirm" | "failed">("idle");
  const [reporting, setReporting] = useState(false);
  const [invite, setInvite] = useState("");
  const [inviteStep, setInviteStep] = useState<InviteStep>({ kind: "idle" });
  const revision = useAccounts()?.revision ?? 0;
  const overlayMove = useOverlayMove(bridge);
  const recordingRows = useRecordingRows(bridge, saved?.recordingMaxGb ?? 0, (gb) => apply({ recordingMaxGb: gb }));

  const keep = (next: SettingsT) => {
    savedRef.current = next;
    setSaved(next);
  };
  const draftOf = (s: SettingsT): Draft => ({ serverUrl: s.serverUrl, accessKey: s.accessKey, myRiotId: s.myRiotId });

  useEffect(() => {
    let alive = true;
    bridge
      .getVersion()
      .then((v) => alive && setVersion(v))
      .catch((err: unknown) => console.error("get_version", err));
    return () => {
      alive = false;
    };
  }, [bridge]);

  useEffect(() => {
    let alive = true;
    setLoadFailed(false);
    bridge
      .getSettings()
      .then((s) => {
        if (!alive) return;
        keep(s);
        setDraft(draftOf(s));
      })
      .catch((err: unknown) => {
        console.error("get_settings", err);
        if (alive) setLoadFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [bridge, attempt]);

  // Après un ajout, un retrait ou une bascule de compte, « Mon Riot ID » affiché est
  // périmé : l'enregistrer ferait revivre un compte retiré. On relit ce champ seul.
  useEffect(() => {
    if (revision === 0) return;
    let alive = true;
    bridge
      .getSettings()
      .then((s) => {
        if (!alive || !savedRef.current) return;
        keep({ ...savedRef.current, myRiotId: s.myRiotId });
        setDraft((d) => ({ ...d, myRiotId: s.myRiotId }));
      })
      .catch((err: unknown) => console.error("get_settings", err));
    return () => {
      alive = false;
    };
  }, [bridge, revision]);

  if (!saved) {
    return (
      <main className="page settings" aria-label={t("settings.title")}>
        <PageHead icon={<Icon name="settings" size={22} />} title={t("settings.title")} subtitle={t("page.settings.sub")} />
        <EmptyBox pulse={!loadFailed}>
          <p>{loadFailed ? t("settings.loadFailed") : t("settings.loading")}</p>
          {loadFailed && (
            <button type="button" className="seg wide" onClick={() => setAttempt((n) => n + 1)}>
              {t("common.retry")}
            </button>
          )}
        </EmptyBox>
      </main>
    );
  }

  /** Enregistre `changes` par-dessus les réglages enregistrés ; les annule si l'écriture échoue. */
  const apply = (changes: Partial<SettingsT>) => {
    const before = savedRef.current!;
    const next = { ...before, ...changes };
    const keys = Object.keys(changes) as (keyof SettingsT)[];
    const pending = (update: Partial<SettingsT>) => {
      failedRef.current = update;
      setFailed(update);
    };
    const write = ++writes.current;
    for (const k of keys) lastWrite.current[k] = write;
    keep(next);
    setStatus("saving");
    bridge
      .setSettings(next)
      .then(() => {
        // Un réglage réécrit n'est plus à réessayer : sa valeur fait foi.
        const rest = { ...failedRef.current };
        for (const k of keys) delete rest[k];
        pending(rest);
        setStatus(Object.keys(rest).length ? "error" : "saved");
        if (changes.language !== undefined) {
          rememberSettingsTab();
          applyLanguage(changes.language);
        }
      })
      .catch((err: unknown) => {
        console.error("set_settings", err);
        // Un champ réécrit depuis part avec sa nouvelle valeur : cet échec ne le concerne plus.
        const mine = keys.filter((k) => lastWrite.current[k] === write);
        if (mine.length === 0) return;
        const pick = (from: Partial<SettingsT>) => Object.fromEntries(mine.map((k) => [k, from[k]]));
        keep({ ...savedRef.current!, ...pick(before) });
        pending({ ...failedRef.current, ...pick(next) });
        setStatus("error");
      });
  };

  const onCheck = () => {
    setCheck("checking");
    bridge
      .checkUpdate()
      .then((u) => {
        setFound(u);
        setCheck(u ? "found" : "uptodate");
      })
      .catch((err: unknown) => {
        console.error("check_update", err);
        setCheckError(typeof err === "string" && err ? err : t("settings.checkFailed"));
        setCheck("error");
      });
  };

  const runInvite = (confirmed: boolean) => {
    bridge
      .importInvite(invite.trim(), confirmed)
      .then((r) => {
        if (r.status === "needs_confirmation") {
          setInviteStep({ kind: "confirm", server: r.serverUrl });
          return;
        }
        setInvite("");
        setInviteStep({ kind: "done", server: r.serverUrl });
        // Seuls l'adresse et la clé changent : les autres modifications en cours restent.
        return bridge.getSettings().then((s) => {
          keep({ ...savedRef.current!, serverUrl: s.serverUrl, accessKey: s.accessKey });
          setDraft((d) => ({ ...d, serverUrl: s.serverUrl, accessKey: s.accessKey }));
        });
      })
      .catch((err: unknown) => {
        // Le lien (donc la clé) n'est jamais écrit dans la console.
        const message =
          err === "unknown_scheme"
            ? t("invite.notInvite")
            : err === "save_failed"
              ? t("invite.saveFailed")
              : typeof err === "string" && err
              ? t("invite.invalid")
              : t("invite.failed");
        setInviteStep({ kind: "error", message });
      });
  };

  const exportLogs = () => {
    setLogs(null);
    bridge
      .exportLogs()
      .then((path) => setLogs({ path }))
      .catch((err: unknown) => {
        console.error("export_logs", err);
        setLogs("failed");
      });
  };

  const erase = () => {
    bridge
      .resetLocalData()
      .then(() => {
        localStorage.clear();
        window.location.reload();
      })
      .catch((err: unknown) => {
        console.error("reset_local_data", err);
        setReset("failed");
      });
  };

  const riotIdInvalid = draft.myRiotId.trim() !== "" && parseRiotId(draft.myRiotId) === null;
  const toggle = (key: "launchAtStartup" | "closeToTray" | "notifications" | "autoImport" | "overlayEnabled" | "overlayGoldEnabled" | "loadingScreenEnabled" | "hardwareAcceleration" | "notifyReadyCheck" | "notifyImportDone" | "notifyImportFailed" | "recordingEnabled" | "focusOnSelect" | "focusBackToLeague" | "hideHovers" | "alwaysMatchup" | "overlayDetails" | "overlaySolid" | "recordingClipsOnly" | "sendErrors", id: string, label: string, help: string): RowDef => ({
    key,
    label,
    help,
    htmlFor: id,
    control: <Switch id={id} checked={saved[key]} onChange={(v) => apply({ [key]: v })} />,
  });

  const notice = (key: "notifyReadyCheck" | "notifyImportDone" | "notifyImportFailed", id: string, label: string, help: string): RowDef => ({
    ...toggle(key, id, label, help),
    sub: true,
    control: <Switch id={id} checked={saved[key]} disabled={!saved.notifications} onChange={(v) => apply({ [key]: v })} />,
  });

  const rows: Record<CardId, RowDef[]> = {
    record: [toggle("recordingEnabled", "recording", t("record.enable"), t("record.enableHelp")), toggle("recordingClipsOnly", "clips-only", t("record.clipsOnly"), t("record.clipsOnlyHelp")), ...clipRows(saved, apply), ...recordingRows],
    app: [
      toggle("launchAtStartup", "startup", t("settings.startup"), t("settings.startupHelp")),
      toggle("closeToTray", "close-to-tray", t("settings.closeToTray"), t("settings.closeToTrayHelp")),
      toggle("overlayEnabled", "overlay", t("settings.overlay"), t("settings.overlayHelp")),
      toggle("overlayGoldEnabled", "overlay-gold", t("settings.overlayGold"), t("settings.overlayGoldHelp")),
      { key: "overlayPosition", label: t("settings.overlayPosition"), help: t("settings.overlayPositionHelp"), ...overlayMove },
      {
        key: "overlayScale",
        label: t("settings.overlayScale"),
        help: t("settings.overlayScaleHelp"),
        htmlFor: "overlay-scale",
        control: <OverlayScale id="overlay-scale" value={saved.overlayScale} onCommit={(v) => apply({ overlayScale: v })} />,
      },
      toggle("overlayDetails", "overlay-details", t("settings.overlayDetails"), t("settings.overlayDetailsHelp")),
      toggle("overlaySolid", "overlay-solid", t("settings.overlaySolid"), t("settings.overlaySolidHelp")),
      {
        key: "overlayOpacity",
        label: t("settings.overlayOpacity"),
        help: t("settings.overlayOpacityHelp"),
        htmlFor: "overlay-opacity",
        control: <OverlayOpacity id="overlay-opacity" value={saved.overlayOpacity} disabled={saved.overlaySolid} onCommit={(v) => apply({ overlayOpacity: v })} />,
      },
      {
        key: "overlayPreview",
        label: t("settings.overlayPreview"),
        help: t("settings.overlayPreviewHelp"),
        control: null,
        below: (
          <figure className="ov-preview" aria-label={t("settings.overlayPreview")}>
            <OverlayPanel state={overlayPreview(saved, catalog)} />
          </figure>
        ),
      },
      toggle("loadingScreenEnabled", "loading-screen", t("settings.loadingScreen"), t("settings.loadingScreenHelp")),
      {
        key: "startTab",
        label: t("settings.startTab"),
        help: t("settings.startTabHelp"),
        htmlFor: "start-tab",
        control: (
          <Select id="start-tab" label={t("settings.startTab")} value={startTab(saved.startTab) ?? "home"} onChange={(v) => apply({ startTab: v })} options={START_TABS.map((s) => ({ value: s.id, label: t(s.labelKey) }))} />
        ),
      },
      {
        key: "language",
        label: t("settings.language"),
        help: t("settings.languageHelp"),
        htmlFor: "language",
        control: (
          <Select
            id="language"
            label={t("settings.language")}
            value={saved.language ?? "fr"}
            onChange={(v) => apply({ language: v === "en" ? "en" : "fr" })}
            options={[
              { value: "fr", label: t("settings.languageFr") },
              { value: "en", label: t("settings.languageEn") },
            ]}
          />
        ),
      },
      {
        key: "updateMode",
        label: t("settings.updateMode"),
        help: t("settings.updateModeHelp"),
        htmlFor: "update-mode",
        control: (
          <Select
            id="update-mode"
            label={t("settings.updateMode")}
            value={saved.updateMode ?? "auto"}
            onChange={(v) => apply({ updateMode: v === "ask" ? "ask" : "auto" })}
            options={[
              { value: "auto", label: t("settings.updateAuto") },
              { value: "ask", label: t("settings.updateAsk") },
            ]}
          />
        ),
      },
      {
        key: "animations",
        label: t("settings.animations"),
        help: t("settings.animationsHelp"),
        htmlFor: "animations",
        control: (
          <Select
            id="animations"
            label={t("settings.animations")}
            value={saved.animations === false ? "off" : "system"}
            onChange={(v) => {
              setAnimationsEnabled(v === "system");
              apply({ animations: v === "system" });
            }}
            options={[
              { value: "system", label: t("settings.animationsSystem") },
              { value: "off", label: t("settings.animationsOff") },
            ]}
          />
        ),
      },
      toggle("notifications", "notifications", t("notify.setting"), t("settings.notificationsHelp")),
      notice("notifyReadyCheck", "notify-ready", t("settings.notifyReady"), t("settings.notifyReadyHelp")),
      notice("notifyImportDone", "notify-import", t("settings.notifyImportDone"), t("settings.notifyImportDoneHelp")),
      notice("notifyImportFailed", "notify-failed", t("settings.notifyImportFailed"), t("settings.notifyImportFailedHelp")),
      toggle("hardwareAcceleration", "hardware-acceleration", t("settings.hardware"), t("settings.hardwareHelp")),
      {
        key: "version",
        label: t("settings.version", { version: version || "…" }),
        help: t("settings.versionHelp"),
        control: (
          <button type="button" className="st-btn" disabled={check === "checking"} onClick={onCheck}>
            {t("settings.checkUpdate")}
          </button>
        ),
        below: (
          <p className="st-note" role="status">
            {check === "checking" && t("settings.checking")}
            {check === "uptodate" && t("settings.upToDate")}
            {check === "found" && found && t("update.available", { version: found.version })}
            {check === "error" && checkError}
          </p>
        ),
      },
      {
        key: "diagnostic",
        label: t("settings.diagnostic"),
        help: t("settings.diagnosticHelp"),
        control: (
          <button
            type="button"
            className="st-btn"
            onClick={() => {
              const text = diagnostic({ version, state, language: navigator.language, system: navigator.userAgent });
              navigator.clipboard.writeText(text).then(
                () => setCopied(true),
                () => setCopied(false),
              );
            }}
          >
            {t("settings.copy")}
          </button>
        ),
        below: (
          <p className="st-note" role="status">
            {copied !== null && t(copied ? "settings.copied" : "settings.copyFailed")}
          </p>
        ),
      },
      {
        key: "logs",
        label: t("settings.logs"),
        help: t("settings.logsHelp"),
        control: (
          <button type="button" className="st-btn" onClick={exportLogs}>
            {t("settings.exportLogs")}
          </button>
        ),
        below: (
          <p className="st-note" role="status">
            {logs === "failed" ? t("settings.logsFailed") : logs && t("settings.logsDone", { path: logs.path })}
          </p>
        ),
      },
      {
        key: "report",
        label: t("settings.report"),
        help: t("settings.reportHelp"),
        control: (
          <button type="button" className="st-btn" onClick={() => setReporting(true)}>
            {t("report.title")}
          </button>
        ),
        below: reporting ? <ReportDialog onClose={() => setReporting(false)} /> : undefined,
      },
      toggle("sendErrors", "send-errors", t("settings.sendErrors"), t("settings.sendErrorsHelp")),
    ],
    server: [
      {
        key: "serverUrl",
        label: t("settings.serverUrl"),
        help: t("settings.serverUrlHelp"),
        htmlFor: "server-url",
        control: <input id="server-url" className="st-input wide" type="text" placeholder="http://192.168.1.20:8787" spellCheck={false} value={draft.serverUrl} onChange={(e) => setDraft({ ...draft, serverUrl: e.target.value })} />,
      },
      {
        key: "accessKey",
        label: t("settings.accessKey"),
        help: t("settings.accessKeyHelp"),
        htmlFor: "access-key",
        control: <input id="access-key" className="st-input wide" type="password" autoComplete="off" value={draft.accessKey} onChange={(e) => setDraft({ ...draft, accessKey: e.target.value })} />,
        below: (
          <button type="button" className="st-btn primary" onClick={() => apply({ serverUrl: draft.serverUrl, accessKey: draft.accessKey })}>
            {t("settings.saveServer")}
          </button>
        ),
      },
      {
        key: "devices",
        label: t("devices.label"),
        help: t("devices.help"),
        control: null,
        below: <DevicesPanel />,
      },
      {
        key: "invite",
        label: t("invite.label"),
        help: t("settings.inviteHelp"),
        htmlFor: "invite-link",
        control: (
          <>
            <input
              id="invite-link"
              className="st-input wide"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="hpl://join?…"
              value={invite}
              onChange={(e) => {
                setInvite(e.target.value);
                setInviteStep({ kind: "idle" });
              }}
            />
            <button type="button" className="st-btn" disabled={invite.trim() === ""} onClick={() => runInvite(false)}>
              {t("invite.import")}
            </button>
          </>
        ),
        below: (
          <>
            {inviteStep.kind === "confirm" && (
              <div className="st-confirm" role="alertdialog" aria-label={t("invite.title")}>
                <span>{t("invite.confirm", { server: inviteStep.server })}</span>
                <button type="button" className="st-btn primary" onClick={() => runInvite(true)}>
                  {t("invite.replace")}
                </button>
                <button type="button" className="st-btn" onClick={() => setInviteStep({ kind: "idle" })}>
                  {t("invite.cancel")}
                </button>
              </div>
            )}
            <p className="st-note" role="status">
              {inviteStep.kind === "done" && t("invite.done", { server: inviteStep.server })}
              {inviteStep.kind === "error" && inviteStep.message}
            </p>
          </>
        ),
      },
    ],
    accounts: [
      {
        key: "riotId",
        label: t("settings.myRiotId"),
        help: t("settings.riotIdHint"),
        htmlFor: "my-riot-id",
        control: (
          <>
            <input
              id="my-riot-id"
              className="st-input"
              type="text"
              placeholder={t("settings.riotIdPlaceholder")}
              spellCheck={false}
              autoComplete="off"
              value={draft.myRiotId}
              aria-invalid={riotIdInvalid}
              onChange={(e) => setDraft({ ...draft, myRiotId: e.target.value })}
            />
            <button type="button" className="st-btn" aria-label={t("settings.saveRiotId")} disabled={riotIdInvalid} onClick={() => apply({ myRiotId: draft.myRiotId })}>
              {t("settings.save")}
            </button>
          </>
        ),
        below: riotIdInvalid ? <p className="st-note warn">{t("search.invalid")}</p> : undefined,
      },
      {
        key: "known",
        label: t("settings.knownAccounts"),
        help: t("settings.knownAccountsHelp"),
        control: null,
        below: <AccountsList catalog={catalog} />,
      },
    ],
    danger: [
      {
        key: "reset",
        label: t("settings.reset"),
        help: t("settings.resetHelp"),
        control: (
          <button type="button" className="st-btn danger" onClick={() => setReset("confirm")}>
            {t("settings.resetButton")}
          </button>
        ),
        below:
          reset === "confirm" ? (
            <div className="st-confirm" role="alertdialog" aria-label={t("settings.reset")}>
              <span>{t("settings.resetConfirm")}</span>
              <button type="button" className="st-btn danger" onClick={erase}>
                {t("settings.resetYes")}
              </button>
              <button type="button" className="st-btn" onClick={() => setReset("idle")}>
                {t("invite.cancel")}
              </button>
            </div>
          ) : reset === "failed" ? (
            <p className="st-note warn" role="alert">
              {t("settings.resetFailed")}
            </p>
          ) : undefined,
      },
    ],
    import: [
      toggle("autoImport", "auto-import", t("settings.autoImport"), t("settings.autoImportHelp")),
      {
        key: "parts",
        label: t("importparts.label"),
        help: t("settings.partsHelp"),
        control: null,
        below: (
          <div className="st-parts" role="group" aria-label={t("importparts.label")}>
            {(
              [
                ["importRunes", "importparts.runes"],
                ["importSpells", "importparts.spells"],
                ["importItems", "importparts.items"],
              ] as const
            ).map(([key, label]) => (
              <label key={key}>
                {t(label)}
                <Switch id={key} checked={saved[key]} onChange={(v) => apply({ [key]: v })} />
              </label>
            ))}
          </div>
        ),
      },
      {
        key: "flash",
        label: t("settings.flash"),
        help: t("settings.flashHelp"),
        control: (
          <div className="st-segment" role="group" aria-label={t("settings.flash")}>
            <Glider />
            {(["D", "F"] as FlashKey[]).map((k) => (
              <button key={k} type="button" aria-pressed={saved.flashKey === k} onClick={() => apply({ flashKey: k })}>
                {k}
              </button>
            ))}
          </div>
        ),
      },
      toggle("focusOnSelect", "focus-on-select", t("settings.focusOnSelect"), t("settings.focusOnSelectHelp")),
      toggle("focusBackToLeague", "focus-back", t("settings.focusBack"), t("settings.focusBackHelp")),
      toggle("hideHovers", "hide-hovers", t("settings.hideHovers"), t("settings.hideHoversHelp")),
      toggle("alwaysMatchup", "always-matchup", t("settings.alwaysMatchup"), t("settings.alwaysMatchupHelp")),
    ],
    pool: [
      {
        key: "pool",
        label: t("settings.pool"),
        help: t("settings.poolHelp", { n: POOL_MAX }),
        control: null,
        below: (
          <>
            <ChampionPoolEditor pool={saved.championPool} catalog={catalog} inputs={poolInputs} onInputs={setPoolInputs} onChange={(championPool) => apply({ championPool })} any={{ ids: saved.poolAny, input: anyInput, onInput: setAnyInput, onChange: (poolAny) => apply({ poolAny }) }} />
            {(failed.championPool || failed.poolAny) && (
              <p className="st-note warn" role="alert">
                {t("settings.poolFailed")}
              </p>
            )}
          </>
        ),
      },
    ],
    bans: [
      {
        key: "bans",
        label: t("settings.banList"),
        help: t("settings.banListHelp", { n: POOL_MAX }),
        control: null,
        below: (
          <div className="st-pool">
            <ChampionOptions catalog={catalog} />
            <ChampionListEditor
              title={t("settings.short.bans")}
              groupLabel={t("settings.banListGroup")}
              addLabel={t("settings.banListAdd")}
              ids={saved.banList}
              catalog={catalog}
              input={banInput}
              onInput={setBanInput}
              onChange={(banList) => apply({ banList })}
            />
            {failed.banList && (
              <p className="st-note warn" role="alert">
                {t("settings.poolFailed")}
              </p>
            )}
          </div>
        ),
      },
    ],
    stats: [
      {
        key: "region",
        label: t("settings.region"),
        help: t("settings.regionHelp"),
        htmlFor: "region",
        control: (
          <Select<Region>
            id="region"
            label={t("settings.region")}
            value={saved.region}
            onChange={(v) => apply({ region: v })}
            options={[
              { value: "euw", label: t("settings.regionEuw") },
              { value: "kr", label: t("settings.regionKr") },
            ]}
          />
        ),
      },
      {
        key: "bracket",
        label: t("settings.bracket"),
        help: t("settings.bracketTitle"),
        htmlFor: "stats-bracket",
        control: (
          <Select<Bracket | typeof AUTO>
            id="stats-bracket"
            label={t("settings.bracketTitle")}
            value={saved.statsBracket ?? AUTO}
            onChange={(v) => apply({ statsBracket: v === AUTO ? null : v })}
            options={[{ value: AUTO, label: t("settings.bracketAuto") }, ...RANK_OPTIONS]}
          />
        ),
      },
      {
        key: "current",
        label: t("settings.current"),
        help: t("settings.currentHelp"),
        control: <span className="st-value">{current(state)}</span>,
      },
    ],
  };

  const needle = fold(query.trim());
  const shownPage = PAGES.find((p) => p.id === page)!;
  const cards = (needle ? PAGES.flatMap((p) => p.cards as readonly CardId[]) : (shownPage.cards as readonly CardId[]))
    .map((id) => ({ id, rows: needle ? rows[id].filter((r) => fold(`${r.label} ${r.help ?? ""}`).includes(needle)) : rows[id] }))
    .filter((c) => c.rows.length > 0);

  const go = (next: Page, card?: CardId) => {
    setPage(next);
    setQuery("");
    setReset("idle");
    // Après le rendu de la page visée.
    if (card) setTimeout(() => document.getElementById(`st-${card}`)?.scrollIntoView?.({ block: "start", behavior: "smooth" }), 0);
  };

  return (
    <main className="page settings" aria-label={t("settings.title")}>
      <PageHead icon={<Icon name="settings" size={22} />} title={t("settings.title")} subtitle={t("page.settings.sub")} />
      <div className="st-layout">
        <nav className="st-nav" aria-label={t("settings.sections")}>
          <input type="search" className="st-input" aria-label={t("settings.search")} placeholder={t("settings.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
          {PAGES.map((p) => (
            <div key={p.id}>
              <p>{t(p.group)}</p>
              <button type="button" className="st-page" aria-current={!needle && page === p.id ? "page" : undefined} onClick={() => go(p.id)}>
                <Icon name={p.icon} size={16} />
                {t(p.title)}
              </button>
              {!needle && page === p.id && (
                <ul>
                  {p.cards.map((c) => (
                    <li key={c}>
                      <button type="button" onClick={() => go(p.id, c)}>
                        {t(CARDS[c].short)}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </nav>
        <div className="st-content">
          <header>
            <h2>{needle ? t("settings.results") : t(shownPage.title)}</h2>
            <p>{needle ? t("settings.resultsSub", { query: query.trim() }) : t(shownPage.sub)}</p>
            <span className="st-status" role="status">
              {status === "saved" && t("settings.saved")}
              {status === "error" && t("settings.saveFailed")}
            </span>
            {status === "error" && (
              <button type="button" className="st-btn st-retry" onClick={() => apply(failedRef.current)}>
                {t("common.retry")}
              </button>
            )}
          </header>
          {cards.length === 0 && <p className="st-note">{t("settings.noMatch")}</p>}
          {cards.map((c) => (
            <section key={c.id} id={`st-${c.id}`} className={c.id === "danger" ? "st-card danger" : "st-card"} aria-labelledby={`st-${c.id}-title`}>
              <h2 id={`st-${c.id}-title`}>{t(CARDS[c.id].title)}</h2>
              {c.rows.map((row) => (
                <Row {...row} key={row.key} />
              ))}
            </section>
          ))}
        </div>
      </div>
    </main>
  );
}
