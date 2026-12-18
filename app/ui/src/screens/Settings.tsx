import { useEffect, useState, type FormEvent } from "react";
import type { UpdateInfo } from "../bridge";
import { useBridge } from "../bridge";
import { BRACKET_OPTIONS } from "../format";
import { parseRiotId } from "../profile-format";
import type { Bracket } from "../generated/Bracket";
import type { FlashKey } from "../generated/FlashKey";
import type { Settings as SettingsT } from "../generated/Settings";

type Status = "idle" | "saving" | "saved" | "error";

/** Valeur du menu pour `statsBracket: null` (Auto : le rang solo/duo du joueur). */
const AUTO = "AUTO";

export default function Settings() {
  const bridge = useBridge();
  const [form, setForm] = useState<SettingsT | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [version, setVersion] = useState("");
  const [check, setCheck] = useState<"idle" | "checking" | "uptodate" | "found" | "error">("idle");
  const [found, setFound] = useState<UpdateInfo | null>(null);
  const [checkError, setCheckError] = useState("");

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
        setCheckError(typeof err === "string" && err ? err : "Recherche impossible.");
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

  if (!form) {
    return (
      <main className="settings">
        <p className="empty">{loadFailed ? "Impossible de lire les réglages." : "Chargement des réglages…"}</p>
      </main>
    );
  }

  const set = <K extends keyof SettingsT>(k: K, v: SettingsT[K]) => {
    setForm({ ...form, [k]: v });
    setStatus("idle");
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
    <main className="settings">
      <form onSubmit={onSubmit}>
        <h1>Réglages</h1>
        <div className="fields">
          <div className="field">
            <label htmlFor="server-url">Adresse du serveur</label>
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
            <label htmlFor="access-key">Clé d'accès</label>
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
            <label htmlFor="my-riot-id">Mon Riot ID</label>
            <div className="field-stack">
              <input
                id="my-riot-id"
                className="text-input"
                type="text"
                placeholder="Nom#TAG"
                spellCheck={false}
                autoComplete="off"
                value={form.myRiotId}
                aria-invalid={riotIdInvalid}
                aria-describedby="my-riot-id-hint"
                onChange={(e) => set("myRiotId", e.target.value)}
              />
              <span id="my-riot-id-hint" className="hint">
                {riotIdInvalid
                  ? "Format attendu : Nom#TAG"
                  : "Utilisé par Profil et Historique quand le client League est fermé."}
              </span>
            </div>
          </div>
          <div className="field">
            <label htmlFor="auto-import">Import automatique</label>
            <input
              id="auto-import"
              type="checkbox"
              checked={form.autoImport}
              onChange={(e) => set("autoImport", e.target.checked)}
            />
          </div>
          <div className="field">
            <span className="field-name" id="flash-label">
              Flash sur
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
            <label htmlFor="stats-bracket">Rang des stats</label>
            <select
              id="stats-bracket"
              className="text-input"
              title="Auto : ton rang en solo/duo et le rang juste au-dessus (ex. Argent–Or ; Diamant+ et Maître+ en haut ; Tous si non classé)"
              value={form.statsBracket ?? AUTO}
              onChange={(e) => set("statsBracket", e.target.value === AUTO ? null : (e.target.value as Bracket))}
            >
              <option value={AUTO}>Auto</option>
              {BRACKET_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="startup">Lancer au démarrage de Windows</label>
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
            Enregistrer
          </button>
          <span className="reason" role="status">
            {status === "saved" && "Réglages enregistrés."}
            {status === "error" && "Impossible d'enregistrer les réglages."}
          </span>
        </div>
      </form>
      <section className="about" aria-label="Mises à jour">
        <span className="field-name">Version {version || "…"}</span>
        <button type="button" className="seg" disabled={check === "checking"} onClick={onCheck}>
          Rechercher une mise à jour
        </button>
        <span className="reason" role="status">
          {check === "checking" && "Recherche…"}
          {check === "uptodate" && "HPL est à jour"}
          {check === "found" && found && `Mise à jour ${found.version} disponible`}
          {check === "error" && checkError}
        </span>
      </section>
    </main>
  );
}
