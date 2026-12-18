import { createContext, useContext } from "react";
import { coreBridge, type CoreBridge } from "./core";
import { playerBridge, type PlayerBridge } from "./player";

export type { CoreBridge, UpdateInfo } from "./core";
export type { PlayerBridge } from "./player";

/** Pont entre l'UI et le cœur Rust (implémenté par `app/src-tauri`). */
export type Bridge = CoreBridge & PlayerBridge;

/** Implémentation Tauri 2 : un sous-pont par domaine (`core`, `player`). */
export const bridge: Bridge = { ...coreBridge, ...playerBridge };

export const BridgeContext = createContext<Bridge>(bridge);
export const useBridge = (): Bridge => useContext(BridgeContext);
