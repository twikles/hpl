import { useState, type FormEvent } from "react";
import { useAccounts } from "../../account";
import { useBridge } from "../../bridge";
import type { Catalog } from "../../generated/Catalog";
import type { FlashKey } from "../../generated/FlashKey";
import type { Region } from "../../generated/Region";
import type { Settings } from "../../generated/Settings";
import { applyLanguage, t } from "../../i18n";
import { parseRiotId } from "../../profile-format";
import Glider from "../Glider";
import Select from "../Select";
import AccountsList from "../settings/AccountsList";
import { Row, Switch, type RowDef } from "../settings/Rows";
import Dialog, { useLeave } from "./Dialog";

const STEPS = ["welcome.where", "welcome.account", "welcome.useful"] as const;

/** Premier lancement : trois écrans courts, chacun passable. */
export default function Welcome({ initial, catalog, onDone }: { initial: Settings; catalog: Catalog | null; onDone(): void }) {
  const bridge = useBridge();
  const accounts = useAccounts();
  const [step, setStep] = useState(0);
  const [settings, setSettings] = useState(initial);
  const [failed, setFailed] = useState(false);
  const [riotId, setRiotId] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [adding, setAdding] = useState(false);
  const [invite, setInvite] = useState("");
  const [invited, setInvited] = useState("");
  const { closing, leave } = useLeave();

  /** Écrit par-dessus ce qui est enregistré : le compte et l'invitation passent par d'autres commandes. */
  const write = async (changes: Partial<Settings>) => {
    const next = { ...(await bridge.getSettings()), ...changes };
    await bridge.setSettings(next);
  };
  const apply = (changes: Partial<Settings>) => {
    const before = settings;
    setSettings((s) => ({ ...s, ...changes }));
    setFailed(false);
    write(changes)
      .then(() => changes.language !== undefined && applyLanguage(changes.language))
      .catch((err: unknown) => {
        console.error("set_settings", err);
        setSettings(before);
        setFailed(true);
      });
  };
  // Sans écriture possible, le guide se ferme quand même et reviendra au prochain lancement.
  const finish = () => {
    write({ onboardingDone: true }).catch((err: unknown) => console.error("set_settings", err));
    leave(onDone);
  };

  const addAccount = (e: FormEvent) => {
    e.preventDefault();
    const id = parseRiotId(riotId);
    setInvalid(!id);
    if (!id || !accounts) return;
    setAdding(true);
    void accounts.add(id).then((ok) => {
      setAdding(false);
      if (ok) setRiotId("");
    });
  };
  const importInvite = (e: FormEvent) => {
    e.preventDefault();
    // Installation neuve : aucun réglage à protéger, pas de confirmation à demander.
    bridge
      .importInvite(invite.trim(), true)
      .then((r) => {
        setInvite("");
        setInvited(t("invite.done", { server: r.serverUrl }));
      })
      .catch(() => setInvited(t("invite.invalid")));
  };

  const toggle = (key: "launchAtStartup" | "closeToTray" | "notifications" | "autoImport", id: string, label: string, help: string): RowDef => ({
    key,
    label,
    help,
    htmlFor: id,
    control: <Switch id={id} checked={settings[key]} onChange={(v) => apply({ [key]: v })} />,
  });

  const rows: RowDef[][] = [
    [
      {
        key: "language",
        label: t("settings.language"),
        htmlFor: "fr-language",
        control: (
          <Select
            id="fr-language"
            label={t("settings.language")}
            value={settings.language ?? "fr"}
            onChange={(v) => apply({ language: v === "en" ? "en" : "fr" })}
            options={[
              { value: "fr", label: t("settings.languageFr") },
              { value: "en", label: t("settings.languageEn") },
            ]}
          />
        ),
      },
      {
        key: "region",
        label: t("settings.region"),
        help: t("settings.regionHelp"),
        htmlFor: "fr-region",
        control: (
          <Select<Region>
            id="fr-region"
            label={t("settings.region")}
            value={settings.region}
            onChange={(v) => apply({ region: v })}
            options={[
              { value: "euw", label: t("settings.regionEuw") },
              { value: "kr", label: t("settings.regionKr") },
            ]}
          />
        ),
      },
    ],
    [
      {
        key: "riotId",
        label: t("settings.myRiotId"),
        help: t("welcome.accountHelp"),
        htmlFor: "fr-riot-id",
        control: (
          <form onSubmit={addAccount}>
            <input id="fr-riot-id" className="st-input" type="text" placeholder={t("settings.riotIdPlaceholder")} spellCheck={false} autoComplete="off" aria-invalid={invalid} value={riotId} onChange={(e) => setRiotId(e.target.value)} />
            <button type="submit" className="st-btn" disabled={adding || riotId.trim() === ""}>
              {t("welcome.add")}
            </button>
          </form>
        ),
        below: (
          <>
            {(invalid || accounts?.error) && (
              <p className="st-note warn" role="alert">
                {invalid ? t("search.invalid") : accounts?.error}
              </p>
            )}
            {(accounts?.state?.accounts.length ?? 0) > 0 && (
              <>
                <p className="st-note">{t("welcome.accountFound")}</p>
                <AccountsList catalog={catalog} />
              </>
            )}
          </>
        ),
      },
      {
        key: "invite",
        label: t("invite.label"),
        help: t("welcome.inviteHelp"),
        htmlFor: "fr-invite",
        control: (
          <form onSubmit={importInvite}>
            <input id="fr-invite" className="st-input" type="password" autoComplete="off" spellCheck={false} placeholder="hpl://join?…" value={invite} onChange={(e) => setInvite(e.target.value)} />
            <button type="submit" className="st-btn" disabled={invite.trim() === ""}>
              {t("invite.import")}
            </button>
          </form>
        ),
        below: (
          <p className="st-note" role="status">
            {invited}
          </p>
        ),
      },
    ],
    [
      toggle("launchAtStartup", "fr-startup", t("settings.startup"), t("settings.startupHelp")),
      toggle("closeToTray", "fr-tray", t("settings.closeToTray"), t("settings.closeToTrayHelp")),
      toggle("autoImport", "fr-import", t("settings.autoImport"), t("settings.autoImportHelp")),
      {
        key: "flash",
        label: t("settings.flash"),
        help: t("settings.flashHelp"),
        control: (
          <div className="st-segment" role="group" aria-label={t("settings.flash")}>
            <Glider />
            {(["D", "F"] as FlashKey[]).map((k) => (
              <button key={k} type="button" aria-pressed={settings.flashKey === k} onClick={() => apply({ flashKey: k })}>
                {k}
              </button>
            ))}
          </div>
        ),
      },
      toggle("notifications", "fr-notify", t("notify.setting"), t("settings.notificationsHelp")),
    ],
  ];

  const last = step === STEPS.length - 1;
  return (
    <Dialog title={t("welcome.title")} closing={closing} onDismiss={finish}>
      <p className="fr-step">{t("welcome.step", { n: step + 1, total: STEPS.length })}</p>
      <div className="fr-body">
        <h3 aria-live="polite">{t(STEPS[step]!)}</h3>
        {rows[step]!.map((row) => (
          <Row {...row} key={row.key} />
        ))}
        {failed && (
          <p className="st-note warn" role="alert">
            {t("settings.saveFailed")}
          </p>
        )}
        {last && <p className="st-note">{t("welcome.later")}</p>}
      </div>
      <div className="fr-foot">
        <button type="button" className="st-btn fr-skip" onClick={finish}>
          {t("welcome.skip")}
        </button>
        {step > 0 && (
          <button type="button" className="st-btn" onClick={() => setStep(step - 1)}>
            {t("welcome.back")}
          </button>
        )}
        {/* La clé garde le focus sur le bouton d'un écran à l'autre. */}
        <button key="next" type="button" className="st-btn primary" onClick={() => (last ? finish() : setStep(step + 1))}>
          {last ? t("welcome.done") : t("welcome.next")}
        </button>
      </div>
    </Dialog>
  );
}
