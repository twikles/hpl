// Joueur affiché par Profil et Historique : moi (client League ou réglage
// « Mon Riot ID ») ou un ami cherché par Riot ID.
import { LANG } from "./i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Bridge } from "./bridge";
import type { Catalog } from "./generated/Catalog";
import type { MyRiotId } from "./generated/MyRiotId";
import type { PlayerProfile } from "./generated/PlayerProfile";
import type { RiotId } from "./generated/RiotId";
import { profileErrorText } from "./profile-format";
import { isTransient } from "./retry";

export type PlayerStatus = "resolving" | "no_id" | "loading" | "ready" | "error";

export interface PlayerView {
  /** Mon Riot ID ; `undefined` tant qu'il n'est pas connu. */
  me: MyRiotId | null | undefined;
  /** Ami affiché ; `null` = moi. */
  friend: RiotId | null;
  status: PlayerStatus;
  profile: PlayerProfile | null;
  error: string;
  reload(): void;
  /** Relit le même joueur sans rien effacer ni montrer d'attente. */
  refresh?(): void;
  /** Demande au serveur de relire le rang et les parties ; résolu quand c'est fait ou refusé. */
  renew?(): Promise<void>;
  /** Pourquoi la dernière relecture demandée n'a rien donné (le profil reste affiché). */
  notice?: string;
}

const RETRY_MS = 30_000;
const NOTICE_MS = 8_000;
const MAX_RETRIES = 3;
/** Refus qu'une nouvelle demande ne changera pas. */
const REFUSED = new Set<unknown>(["not_found", "unauthorized", "invalid_riot_id"]);

const sameId = (a: RiotId | null, b: RiotId | null) =>
  a?.gameName.toLowerCase() === b?.gameName.toLowerCase() && a?.tagLine.toLowerCase() === b?.tagLine.toLowerCase();

/** Le profil chargé, seulement si c'est le mien : celui d'un ami n'est jamais « mes » parties. */
export const ownProfile = ({ profile, me }: Pick<PlayerView, "profile" | "me">) => (profile && me && sameId(me.riotId, profile) ? profile : undefined);

/**
 * Charge le profil de `friend` (ou le mien). Rien n'est demandé tant que
 * `active` est faux : le profil coûte des requêtes Riot au serveur.
 */
export function usePlayer(
  bridge: Bridge,
  friend: RiotId | null,
  active: boolean,
  /** Compte actif des comptes liés ; `undefined` : lecture en cours (repli sur `get_my_riot_id`). */
  account?: MyRiotId | null,
): PlayerView {
  const [fetched, setMe] = useState<MyRiotId | null | undefined>(undefined);
  const me = account !== undefined ? account : fetched;
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [status, setStatus] = useState<PlayerStatus>("resolving");
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);
  const shown = useRef<RiotId | null>(null);
  const quiet = useRef(false);
  const refused = useRef(false);
  const statusNow = useRef(status);
  statusNow.current = status;

  useEffect(() => {
    if (!active || account !== undefined) return;
    let alive = true;
    bridge
      .getMyRiotId()
      .then((id) => alive && setMe(id))
      .catch((err: unknown) => {
        console.error("get_my_riot_id", err);
        if (alive) setMe(null);
      });
    return () => {
      alive = false;
    };
  }, [bridge, active, nonce, account === undefined]);

  const whoRaw: RiotId | null = friend ?? me?.riotId ?? null;
  const whoKey = whoRaw ? `${whoRaw.gameName}#${whoRaw.tagLine}`.toLowerCase() : "";
  // Stable while the Riot ID is the same: a fresh `me` object with the same ID
  // (back from Réglages) must not start the profile twice.
  const who = useMemo(() => whoRaw, [whoKey]);
  const meKnown = me !== undefined;
  const friendKey = friend ? `${friend.gameName}#${friend.tagLine}` : "";

  useEffect(() => {
    if (!active) return;
    if (!who) {
      setProfile(null);
      setStatus(friend === null && !meKnown ? "resolving" : "no_id");
      return;
    }
    let alive = true;
    // Le profil précédent reste visible si c'est le même joueur (rechargement).
    const kept = bridge.peek?.("getProfile", who.gameName, who.tagLine);
    // Discrète seulement si l'écran est au repos : sinon elle remplace un chargement, qu'elle doit conclure.
    const silent = quiet.current && sameId(shown.current, who) && statusNow.current === "ready";
    quiet.current = false;
    if (!sameId(shown.current, who)) setProfile(kept ?? null);
    if (!silent) {
      setStatus("loading");
      setError("");
    }
    bridge
      .getProfile(who.gameName, who.tagLine)
      .then((p) => {
        if (!alive) return;
        shown.current = who;
        setProfile(p);
        setStatus("ready");
      })
      .catch((err: unknown) => {
        console.error("get_profile", err);
        // Relecture discrète ratée : ce qui est affiché reste.
        if (!alive || silent) return;
        // Serveur injoignable : le profil gardé reste à l'écran.
        if (kept && isTransient(err)) {
          shown.current = who;
          setProfile(kept);
          return setStatus("ready");
        }
        refused.current = REFUSED.has(err);
        setError(profileErrorText(err));
        setStatus("error");
      });
    return () => {
      alive = false;
    };
    // `who` est décrit par `whoKey` ; `friend` n'intervient que par `friendKey`.
  }, [bridge, active, who, meKnown, friendKey, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const refresh = useCallback(() => {
    quiet.current = true;
    setNonce((n) => n + 1);
  }, []);
  const [notice, setNotice] = useState("");
  const asked = useRef(whoKey);
  asked.current = whoKey;
  useEffect(() => setNotice(""), [whoKey]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  const renew = useCallback(async () => {
    const id = shown.current;
    if (!id) return;
    const key = `${id.gameName}#${id.tagLine}`.toLowerCase();
    setStatus("loading");
    try {
      const fresh = await bridge.refreshProfile(id.gameName, id.tagLine);
      if (asked.current !== key) return;
      setNotice("");
      setProfile(fresh);
      setError("");
    } catch (err) {
      console.error("refresh_profile", err);
      if (asked.current !== key) return;
      setNotice(profileErrorText(err));
    }
    setStatus("ready");
  }, [bridge]);
  // Serveur occupé ou plafond atteint : on redemande tout seul, quelques fois.
  const retries = useRef(0);
  useEffect(() => {
    retries.current = 0;
  }, [whoKey]);
  useEffect(() => {
    if (status === "ready") retries.current = 0;
    if (status !== "error" || !active || refused.current || retries.current >= MAX_RETRIES) return;
    const timer = setTimeout(() => {
      retries.current += 1;
      reload();
    }, RETRY_MS);
    return () => clearTimeout(timer);
  }, [status, active, reload]);
  return { me, friend, status, profile, error, reload, refresh, renew, notice };
}

/** Catalogue Data Dragon ; redemandé toutes les 15 s tant qu'il est vide. */
export function useCatalog(bridge: Bridge, active: boolean, patch: string | null = null): Catalog | null {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  // Dernier patch vu : sans sélection il n'y en a pas, ce qui n'est pas un changement.
  const seen = useRef<string | null>(null);
  const before = seen.current;
  if (patch) seen.current = patch;
  const stamp = seen.current;
  // Le premier patch vu est celui du catalogue déjà lu.
  const [read, setRead] = useState(0);
  if (before !== null && stamp !== before) setRead((n) => n + 1);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      bridge
        .getCatalog()
        .then((c) => {
          if (!alive) return;
          setCatalog(c);
          if (!c.version) timer = setTimeout(load, 15_000);
          // Après un changement de langue, le cœur recharge les noms : bientôt.
          else if ((c.language ?? LANG) !== LANG) timer = setTimeout(load, 2_000);
        })
        .catch((err: unknown) => {
          console.error("get_catalog", err);
          if (alive) timer = setTimeout(load, 15_000);
        });
    };
    load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [bridge, active, read]);
  return catalog;
}
