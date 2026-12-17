// Outils de test : un faux Bridge piloté à la main.
import { vi } from "vitest";
import type { Bridge } from "./bridge";
import type { AppState } from "./generated/AppState";
import type { Settings } from "./generated/Settings";
import { sampleSettings } from "./fixtures";

export type FakeBridge = Bridge & {
  emit(s: AppState): void;
  importNow: ReturnType<typeof vi.fn<() => Promise<void>>>;
  setRole: ReturnType<typeof vi.fn<Bridge["setRole"]>>;
  getSettings: ReturnType<typeof vi.fn<() => Promise<Settings>>>;
  setSettings: ReturnType<typeof vi.fn<Bridge["setSettings"]>>;
};

export function fakeBridge(initial: AppState | null, settings: Settings = sampleSettings()): FakeBridge {
  const listeners = new Set<(s: AppState) => void>();
  let current = initial;
  return {
    onState(cb) {
      listeners.add(cb);
      if (current) cb(current);
      return () => listeners.delete(cb);
    },
    emit(s) {
      current = s;
      listeners.forEach((cb) => cb(s));
    },
    importNow: vi.fn(() => Promise.resolve()),
    setRole: vi.fn(() => Promise.resolve()),
    getSettings: vi.fn(() => Promise.resolve(settings)),
    setSettings: vi.fn(() => Promise.resolve()),
  };
}
