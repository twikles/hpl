import { createContext, useContext } from "react";
import type { Peek } from "./cache";
import { accountsBridge, type AccountsBridge } from "./accounts";
import { collectionBridge, type CollectionBridge } from "./collection";
import { coreBridge, type CoreBridge } from "./core";
import { friendsBridge, type FriendsBridge } from "./friends";
import { metaBridge, type MetaBridge } from "./meta";
import { notesBridge, type NotesBridge } from "./notes";
import { playerBridge, type PlayerBridge } from "./player";
import { recapBridge, type RecapBridge } from "./recap";
import { windowBridge, type WindowBridge } from "./window";

export type { CoreBridge, UpdateInfo } from "./core";
export type { AccountsBridge } from "./accounts";
export type { CollectionBridge } from "./collection";
export type { FriendsBridge } from "./friends";
export type { MetaBridge } from "./meta";
export type { NotesBridge } from "./notes";
export type { PlayerBridge } from "./player";
export type { RecapBridge } from "./recap";
export type { WindowBridge } from "./window";

/** Pont entre l'UI et le cœur Rust (implémenté par `app/src-tauri`). */
export type Bridge = CoreBridge & PlayerBridge & MetaBridge & AccountsBridge & RecapBridge & NotesBridge & FriendsBridge & CollectionBridge & WindowBridge & {
  /** Présent quand les réponses sont gardées (`cachedBridge`). */
  peek?: Peek;
  /** Les réponses gardées restent affichables mais seront redemandées. */
  expire?(): void;
  /** Le pont d'origine, quand celui-ci n'en est qu'une relecture (`rereading`). */
  root?: Bridge;
};

/** Le même pont sous une nouvelle identité : les lectures de l'écran repartent, l'écran reste monté. */
export const rereading = (base: Bridge): Bridge => Object.create(base, { root: { value: rootOf(base) } }) as Bridge;
/** Clé stable de ce qui se retient par pont (budgets d'appels, brouillons). */
export const rootOf = (b: Bridge): Bridge => b.root ?? b;

/** Implémentation Tauri 2 : un sous-pont par domaine (`core`, `player`). */
export const bridge: Bridge = { ...coreBridge, ...playerBridge, ...metaBridge, ...accountsBridge, ...recapBridge, ...notesBridge, ...friendsBridge, ...collectionBridge, ...windowBridge };

export const BridgeContext = createContext<Bridge>(bridge);
export const useBridge = (): Bridge => useContext(BridgeContext);
