import { invoke } from "@tauri-apps/api/core";
import type { Friend } from "../generated/Friend";
import type { LiveGame } from "../generated/LiveGame";
import type { Region } from "../generated/Region";
import type { RiotId } from "../generated/RiotId";

/**
 * Amis suivis : la liste reste sur le PC. Les trois commandes de liste rendent
 * la liste à jour et rejettent avec un code (`invalid_player`, `full`, `corrupt`, `io`).
 */
export interface FriendsBridge {
  listFriends(): Promise<Friend[]>;
  /** `region` : celle de l'ami ; absente, celle des réglages. */
  addFriend(puuid: string, riotId: RiotId, profileIconId: number, region?: Region): Promise<Friend[]>;
  removeFriend(puuid: string): Promise<Friend[]>;
  /** Partie en cours d'un ami (cache serveur de 2 min) ; rejette `not_found` s'il n'est pas en partie. */
  getFriendGame(puuid: string): Promise<LiveGame>;
}

export const friendsBridge: FriendsBridge = {
  listFriends: () => invoke<Friend[]>("list_friends"),
  addFriend: (puuid, { gameName, tagLine }, profileIconId, region) =>
    invoke<Friend[]>("add_friend", { puuid, gameName, tagLine, profileIconId, region }),
  removeFriend: (puuid) => invoke<Friend[]>("remove_friend", { puuid }),
  getFriendGame: (puuid) => invoke<LiveGame>("get_friend_game", { puuid }),
};
