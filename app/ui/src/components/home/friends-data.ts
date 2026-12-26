// Ce que l'on sait des amis suivis, et le budget d'appels pour le savoir.
//
// Le quota Riot (100 appels par 2 min, partagé avec le crawler) impose, ces
// vérifications étant automatiques :
// - « en partie ? » : chaque ami au plus toutes les 2 min, et 5 vérifications
//   au plus par fenêtre de 2 min (au-delà, les amis passent chacun leur tour),
//   en priorité de fond côté serveur ;
// - rang et dernière partie : un seul profil par fenêtre de 10 min, et chaque
//   ami au plus une fois par heure ;
// - rien tant que la fenêtre n'est pas visible.
// L'état vit hors des composants (par pont) : changer d'écran ne relance rien.
import { endedAt } from "../../profile-format";
import { rootOf, type Bridge } from "../../bridge";
import type { Friend } from "../../generated/Friend";
import type { LiveGame } from "../../generated/LiveGame";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { PlayerProfile } from "../../generated/PlayerProfile";
import type { Region } from "../../generated/Region";
import type { RankedEntry } from "../../generated/RankedEntry";

export const PRESENCE_MS = 120_000;
export const PRESENCE_BUDGET = 5;
export const PROFILE_EVERY_MS = 10 * 60_000;
export const PROFILE_FRESH_MS = 3_600_000;
/** Au-delà, une partie vue n'est plus annoncée (20 amis repassent toutes les 8 min). */
const SHOWN_MS = 10 * 60_000;

export interface Presence {
  checkedAt: number;
  /** `null` : pas en partie ; `undefined` : vérification impossible. */
  game: LiveGame | null | undefined;
}

export interface LastGame {
  championId: number;
  championName: string;
  win: boolean;
  remake: boolean;
  kills: number;
  deaths: number;
  assists: number;
  endedAtMs: number;
}

export interface Snapshot {
  rank: RankedEntry | null;
  lastGame: LastGame | null;
  /** 0 : à rafraîchir dès que le budget le permet. */
  checkedAtMs: number;
}

export interface FriendsMemory {
  presence: Map<string, Presence>;
  /** Amis dont le Riot ID ne mène plus à un profil. */
  missing: Set<string>;
  calls: number[];
  /** Après un quota atteint ou un serveur muet : plus aucun appel avant cette date. */
  pausedUntil: number;
  profileAt: number;
  tried: Map<string, number>;
  running: boolean;
}

const memories = new WeakMap<Bridge, FriendsMemory>();

export function friendsMemory(bridge: Bridge): FriendsMemory {
  let m = memories.get(rootOf(bridge));
  if (!m) {
    m = { presence: new Map(), missing: new Set(), calls: [], pausedUntil: 0, profileAt: -Infinity, tried: new Map(), running: false };
    memories.set(rootOf(bridge), m);
  }
  return m;
}

export const shownPresence = (m: FriendsMemory, puuid: string, now: number): Presence | undefined => {
  const p = m.presence.get(puuid);
  return p && now - p.checkedAt < SHOWN_MS ? p : undefined;
};

const key = (puuid: string) => `hpl.friend.${puuid}`;

export function readSnapshot(puuid: string): Snapshot | null {
  try {
    const raw = localStorage.getItem(key(puuid));
    return raw ? (JSON.parse(raw) as Snapshot) : null;
  } catch {
    return null;
  }
}

export function writeSnapshot(puuid: string, snapshot: Snapshot): void {
  try {
    localStorage.setItem(key(puuid), JSON.stringify(snapshot));
  } catch {
    // Stockage indisponible : l'instantané est facultatif.
  }
}

export function forgetSnapshot(puuid: string): void {
  try {
    localStorage.removeItem(key(puuid));
  } catch {
    // Rien à nettoyer.
  }
}

export const rankOf = (p: PlayerProfile): RankedEntry | null => p.solo ?? p.flex;

function lastGameOf(puuid: string, match: MatchSummary | undefined): LastGame | null {
  const me = match?.participants.find((p) => p.puuid === puuid);
  if (!match || !me) return null;
  const { championId, championName, win, kills, deaths, assists } = me;
  return { championId, championName, win, kills, deaths, assists, remake: match.remake, endedAtMs: endedAt(match) };
}

async function checkPresence(bridge: Bridge, m: FriendsMemory, friends: Friend[], stop: () => boolean, changed: () => void) {
  const now = Date.now();
  m.calls = m.calls.filter((at) => now - at < PRESENCE_MS);
  const checkedAt = (f: Friend) => m.presence.get(f.puuid)?.checkedAt ?? -Infinity;
  const due = friends
    .filter((f) => now - checkedAt(f) >= PRESENCE_MS)
    .sort((a, b) => checkedAt(a) - checkedAt(b))
    .slice(0, Math.max(0, PRESENCE_BUDGET - m.calls.length));
  // L'un après l'autre : pas de rafale sur la limite de 20 appels par seconde.
  for (const { puuid } of due) {
    if (stop()) return;
    m.calls.push(Date.now());
    try {
      m.presence.set(puuid, { checkedAt: Date.now(), game: await bridge.getFriendGame(puuid) });
    } catch (err) {
      const notInGame = err === "not_found";
      m.presence.set(puuid, { checkedAt: Date.now(), game: notInGame ? null : undefined });
      if (!notInGame) {
        // Quota atteint ou serveur injoignable : inutile d'insister sur les suivants.
        console.error("get_friend_game", err);
        m.pausedUntil = Date.now() + PRESENCE_MS;
        changed();
        return;
      }
    }
    changed();
  }
}

async function refreshProfile(bridge: Bridge, m: FriendsMemory, region: Region | undefined, friends: Friend[], stop: () => boolean, changed: () => void) {
  const now = Date.now();
  if (stop() || now - m.profileAt < PROFILE_EVERY_MS) return;
  const age = (f: Friend) => Math.max(readSnapshot(f.puuid)?.checkedAtMs ?? 0, m.tried.get(f.puuid) ?? 0);
  const next = friends.filter((f) => now - age(f) >= PROFILE_FRESH_MS).sort((a, b) => age(a) - age(b))[0];
  if (!next) return;
  m.profileAt = now;
  m.tried.set(next.puuid, now);
  // Liste d'avant, région inconnue : elle n'était qu'EUW ; ailleurs, un échec ne prouve rien.
  const miss = () => {
    if (next.region || region === "euw") m.missing.add(next.puuid);
  };
  try {
    const profile = await bridge.getProfile(next.riotId.gameName, next.riotId.tagLine);
    // Le même Nom#TAG repris par quelqu'un d'autre n'est pas mon ami.
    if (profile.puuid !== next.puuid) {
      miss();
    } else {
      // Trouvé ici : sa région est retenue.
      if (!next.region && region) await bridge.addFriend(next.puuid, next.riotId, next.profileIconId, region);
      // Même page que celle que le profil vient de lire : le cache du serveur répond.
      const page = await bridge.getHistory(next.puuid, 0, null);
      m.missing.delete(next.puuid);
      writeSnapshot(next.puuid, { rank: rankOf(profile), lastGame: lastGameOf(next.puuid, page.matches[0]), checkedAtMs: Date.now() });
    }
  } catch (err) {
    console.error("friend profile", err);
    if (err === "not_found") miss();
    else m.pausedUntil = Date.now() + PRESENCE_MS;
  }
  changed();
}

/** Un passage : ne fait que ce que le budget permet. Sans effet s'il y en a déjà un en cours. */
export async function refreshFriends(bridge: Bridge, friends: Friend[], stop: () => boolean, changed: () => void): Promise<void> {
  const m = friendsMemory(bridge);
  if (m.running || stop() || Date.now() < m.pausedUntil) return;
  m.running = true;
  try {
    const region = await bridge.getSettings().then(
      (s) => s.region,
      () => undefined,
    );
    // Un ami d'une autre région n'est pas interrogé, ni déclaré introuvable.
    const here = friends.filter((f) => {
      const elsewhere = !!f.region && !!region && f.region !== region;
      if (elsewhere) {
        m.missing.delete(f.puuid);
        m.presence.delete(f.puuid);
      }
      return !elsewhere;
    });
    await checkPresence(bridge, m, here, stop, changed);
    if (Date.now() >= m.pausedUntil) await refreshProfile(bridge, m, region, here, stop, changed);
  } finally {
    m.running = false;
  }
}
