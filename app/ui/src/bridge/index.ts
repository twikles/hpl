import { createContext, useContext } from "react";
import { accountsBridge, type AccountsBridge } from "./accounts";
import { coreBridge, type CoreBridge } from "./core";
import { friendsBridge, type FriendsBridge } from "./friends";
import { metaBridge, type MetaBridge } from "./meta";
import { notesBridge, type NotesBridge } from "./notes";
import { playerBridge, type PlayerBridge } from "./player";
import { recapBridge, type RecapBridge } from "./recap";

export type { CoreBridge, UpdateInfo } from "./core";
export type { AccountsBridge } from "./accounts";
export type { FriendsBridge } from "./friends";
export type { MetaBridge } from "./meta";
export type { NotesBridge } from "./notes";
export type { PlayerBridge } from "./player";
export type { RecapBridge } from "./recap";

/** Pont entre l'UI et le cœur Rust (implémenté par `app/src-tauri`). */
export type Bridge = CoreBridge & PlayerBridge & MetaBridge & AccountsBridge & RecapBridge & NotesBridge & FriendsBridge;

/** Implémentation Tauri 2 : un sous-pont par domaine (`core`, `player`). */
export const bridge: Bridge = { ...coreBridge, ...playerBridge, ...metaBridge, ...accountsBridge, ...recapBridge, ...notesBridge, ...friendsBridge };

export const BridgeContext = createContext<Bridge>(bridge);
export const useBridge = (): Bridge => useContext(BridgeContext);
