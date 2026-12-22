import Icon from "../components/Icon";
import { useEffect, useState, type FormEvent } from "react";
import { useAccounts } from "../account";
import type { UpdateInfo } from "../bridge";
import { useBridge } from "../bridge";
import EmptyBox from "../components/page/EmptyBox";
import PageHead from "../components/page/PageHead";
import { BRACKET_OPTIONS, bracketTag } from "../format";
import { t } from "../i18n";
import { parseRiotId } from "../profile-format";
import type { AppState } from "../generated/AppState";
import type { Bracket } from "../generated/Bracket";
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

export default function Settings({ state }: { state?: AppState | null }) {
  const bridge = useBridge();
  const [form, setForm] = useState<SettingsT | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [version, setVersion] = useState("");
  const [check, setCheck] = useState<"idle" | "checking" | "uptodate" | "found" | "error">("idle");
  const [found, setFound] = useState<UpdateInfo | null>(null);
  const [checkError, setCheckError] = useState("");
  const [invite, setInvite] = useState("");
  const [inviteStep, setInviteStep] = useState<InviteStep>({ kind: "idle" });
  const revision = useAccounts()?.revision ?? 0;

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

  useEffect(() => {
    let alive = true;
    bridge
      .getSettings()
      .then((s) => alive && setForm(s))
      .catch((err: unknown) => {
        console.error("get_settings", err);
        if (alive) setLoadFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [bridge]);

  // Après un ajout, un retrait ou une bascule de compte, le formulaire ouvert garde
  // un « Mon Riot ID » périmé : l'enregistrer ferait revivre un compte retiré
  // (la migration des anciens réglages le recrée). On relit ce champ seul, sans
  // perdre les autres modifications en cours.
  useEffect(() => {
    if (revision === 0) return;
    let alive = true;
    bridge
      .getSettings()
      .then((s) => alive && setForm((f) => (f ? { ...f, myRiotId: s.myRiotId } : f)))
      .catch((err: unknown) => console.error("get_settings", err));
    return () => {
      alive = false;
    };
  }, [bridge, revision]);

  const head = <PageHead icon={<Icon name="settings" size={22} />} title={t("settings.title")} subtitle={t("page.settings.sub")} />;

  if (!form) {
    return (
      <main className="page settings">
        {head}
        <EmptyBox pulse={!loadFailed}>
          <p>{loadFailed ? t("settings.loadFailed") : t("settings.loading")}</p>
        </EmptyBox>
      </main>
    );
  }

  const set = <K extends keyof SettingsT>(k: K, v: SettingsT[K]) => {
    setForm({ ...form, [k]: v });
    setStatus("idle");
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
        return bridge.getSettings().then((s) => setForm((f) => (f ? { ...f, serverUrl: s.serverUrl, accessKey: s.accessKey } : f)));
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

  const riotIdInvalid = form.myRiotId.trim() !== "" && parseRiotId(form.myRiotId) === null;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (riotIdInvalid) return;
    setStatus("saving");
    bridge
      .setSettings(form)
      .then(() => setStatus("saved"))
      .catch((err: unknown) => {
        console.error("set_settings", err);
        setStatus("error");
      });
  };

  return (
    <main className="page settings">
      {head}
      <div className="settings-grid">
      <form onSubmit={onSubmit}>
        <div className="fields">
          <div className="field">
            <label htmlFor="server-url">{t("settings.serverUrl")}</label>
            <input
              id="server-url"
              className="text-input"
              type="text"
              placeholder="http://192.168.1.20:8787"
              spellCheck={false}
              value={form.serverUrl}
              onChange={(e) => set("serverUrl", e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="access-key">{t("settings.accessKey")}</label>
            <input
              id="access-key"
              className="text-input"
              type="password"
              autoComplete="off"
              value={form.accessKey}
              onChange={(e) => set("accessKey", e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="my-riot-id">{t("settings.myRiotId")}</label>
            <div className="field-stack">
              <input
                id="my-riot-id"
                className="text-input"
                type="text"
                placeholder={t("settings.riotIdPlaceholder")}
                spellCheck={false}
                autoComplete="off"
                value={form.myRiotId}
                aria-invalid={riotIdInvalid}
                aria-describedby="my-riot-id-hint"
                onChange={(e) => set("myRiotId", e.target.value)}
              />
              <span id="my-riot-id-hint" className="hint">
                {riotIdInvalid
                  ? t("search.invalid")
                  : t("settings.riotIdHint")}
              </span>
            </div>
          </div>
          <div className="field">
            <label htmlFor="auto-import">{t("settings.autoImport")}</label>
            <input
              id="auto-import"
              type="checkbox"
              checked={form.autoImport}
              onChange={(e) => set("autoImport", e.target.checked)}
            />
          </div>
          <div className="field">
            <label htmlFor="notifications">{t("notify.setting")}</label>
            <input
              id="notifications"
              type="checkbox"
              checked={form.notifications}
              onChange={(e) => set("notifications", e.target.checked)}
            />
          </div>
          <div className="field">
            <span className="field-name" id="import-parts-label">
              {t("importparts.label")}
            </span>
            <div role="group" aria-labelledby="import-parts-label">
              {(
                [
                  ["importRunes", "importparts.runes"],
                  ["importSpells", "importparts.spells"],
                  ["importItems", "importparts.items"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="check">
                  <input type="checkbox" checked={form[key]} onChange={(e) => set(key, e.target.checked)} />
                  {t(label)}
                </label>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="field-name" id="flash-label">
              {t("settings.flash")}
            </span>
            <div className="flash" role="group" aria-labelledby="flash-label">
              {(["D", "F"] as FlashKey[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  className="seg"
                  aria-pressed={form.flashKey === k}
                  onClick={() => set("flashKey", k)}
                >
                  {k}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <label htmlFor="stats-bracket">{t("settings.bracket")}</label>
            <select
              id="stats-bracket"
              className="text-input"
              title={t("settings.bracketTitle")}
              value={form.statsBracket ?? AUTO}
              onChange={(e) => set("statsBracket", e.target.value === AUTO ? null : (e.target.value as Bracket))}
            >
              <option value={AUTO}>{t("settings.bracketAuto")}</option>
              {BRACKET_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <span className="field-name">
              {t("settings.current")}
            </span>
            <span className="field-value">
              {current(state)}
            </span>
          </div>
          <div className="field">
            <label htmlFor="startup">{t("settings.startup")}</label>
            <input
              id="startup"
              type="checkbox"
              checked={form.launchAtStartup}
              onChange={(e) => set("launchAtStartup", e.target.checked)}
            />
          </div>
        </div>
        <div className="save-row">
          <button type="submit" className="save" disabled={status === "saving" || riotIdInvalid}>
            {t("settings.save")}
          </button>
          <span className="reason" role="status">
            {status === "saved" && t("settings.saved")}
            {status === "error" && t("settings.saveFailed")}
          </span>
        </div>
      </form>
      <div className="settings-side">
      <section className="card about" aria-label={t("invite.title")}>
        <label htmlFor="invite-link" className="field-name">
          {t("invite.label")}
        </label>
        <input
          id="invite-link"
          className="text-input"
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
        <button type="button" className="seg" disabled={invite.trim() === ""} onClick={() => runInvite(false)}>
          {t("invite.import")}
        </button>
        {inviteStep.kind === "confirm" && (
          <span className="reason" role="alertdialog" aria-label={t("invite.title")}>
            {t("invite.confirm", { server: inviteStep.server })}
            <button type="button" className="seg" onClick={() => runInvite(true)}>
              {t("invite.replace")}
            </button>
            <button type="button" className="seg" onClick={() => setInviteStep({ kind: "idle" })}>
              {t("invite.cancel")}
            </button>
          </span>
        )}
        <span className="reason" role="status">
          {inviteStep.kind === "done" && t("invite.done", { server: inviteStep.server })}
          {inviteStep.kind === "error" && inviteStep.message}
        </span>
      </section>
      <section className="card about" aria-label={t("settings.updates")}>
        <span className="field-name">{t("settings.version", { version: version || "…" })}</span>
        <button type="button" className="seg" disabled={check === "checking"} onClick={onCheck}>
          {t("settings.checkUpdate")}
        </button>
        <span className="reason" role="status">
          {check === "checking" && t("settings.checking")}
          {check === "uptodate" && t("settings.upToDate")}
          {check === "found" && found && t("update.available", { version: found.version })}
          {check === "error" && checkError}
        </span>
      </section>
      </div>
      </div>
    </main>
  );
}
