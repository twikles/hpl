import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { trackBridge } from "./bridge/activity";
import type { Bridge } from "./bridge";
import TopProgress from "./components/TopProgress";
import { sampleDraft, sampleSettings, sampleState } from "./fixtures";
import type { AppState } from "./generated/AppState";
import { fakeBridge, settingsPage } from "./testing";
import css from "./theme-source";

const level = () => document.documentElement.dataset.motion;

function app(state: AppState, settings = sampleSettings(), tab: "home" | "settings" | "selection" = "home") {
  const bridge = fakeBridge(state, settings);
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab={tab} />
    </BridgeContext.Provider>,
  );
  return bridge;
}

const idle = () => sampleState({ phase: "idle", selection: null, stats: null, labels: null, lcu: "connected" });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("niveau d'animation", () => {
  it("suit Windows par défaut", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    app(idle());
    await vi.waitFor(() => expect(level()).toBe("full"));
  });

  it("est réduit quand Windows coupe les effets d'animation", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    app(idle());
    await vi.waitFor(() => expect(level()).toBe("reduced"));
  });

  it("le mode léger se règle dans Réglages > Général, et agit tout de suite", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    const bridge = app(idle(), sampleSettings(), "settings");
    await settingsPage("Général");
    const lite = screen.getByRole("switch", { name: /Mode léger/ });
    expect(lite).not.toBeChecked();
    await userEvent.click(lite);
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ animations: false }));
    await vi.waitFor(() => expect(level()).toBe("reduced"));
    expect(document.documentElement).toHaveAttribute("data-lite");
    expect(localStorage.getItem("hpl.lite")).toBe("1");
    await userEvent.click(lite);
    await vi.waitFor(() => expect(level()).toBe("full"));
    expect(document.documentElement).not.toHaveAttribute("data-lite");
  });

  it("est en pause pendant une partie et quand la fenêtre est cachée", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    const bridge = app(idle());
    await vi.waitFor(() => expect(level()).toBe("full"));
    act(() => bridge.emit(sampleState({ phase: "inProgress" })));
    expect(level()).toBe("paused");
    act(() => bridge.emit(idle()));
    expect(level()).toBe("full");
    act(() => bridge.emitVisible(false));
    expect(level()).toBe("paused");
  });
});

describe("règles d'animation des styles", () => {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");

  it("déclare les durées et la courbe communes", () => {
    for (const v of ["--d-fast: 100ms", "--d-close: 150ms", "--d-open: 200ms", "--d-big: 350ms", "--ease: cubic-bezier(0.2, 0, 0, 1)"]) expect(plain).toContain(v);
  });

  it("appuie à 0,98", () => {
    expect(plain).toMatch(/button:active:not\(:disabled\) \{[^}]*scale: 0\.98/);
  });

  it("ne boucle que pendant un chargement", () => {
    const looping = plain.split("}").filter((r) => /animation:[^;]*infinite/.test(r)).map((r) => r.split("{")[0]!.trim());
    for (const selector of looping) expect(selector).toMatch(/skel|top-progress|import-progress|aria-busy/);
  });

  it("n'anime ni largeur, ni hauteur, ni position", () => {
    expect(plain).not.toMatch(/transition:[^;}]*\b(width|height|top|left|margin)\b/);
    for (const frames of plain.match(/@keyframes [\w-]+ \{(?:[^{}]*\{[^}]*\})*\s*\}/g) ?? []) expect(frames).not.toMatch(/[{;]\s*(width|height|top|left|margin)\s*:/);
  });

  it("ne dépasse jamais 400 ms hors chargement", () => {
    for (const rule of plain.split("}")) {
      if (/skel|top-progress|import-progress|aria-busy/.test(rule)) continue;
      for (const decl of rule.match(/(?:animation|transition)(?:-duration)?:[^;{]*/g) ?? []) {
        for (const part of decl.split(/,(?![^(]*\))/)) {
          const first = /(\d*\.?\d+)(ms|s)\b/.exec(part);
          if (first) expect(Number(first[1]) * (first[2] === "s" ? 1000 : 1), decl).toBeLessThanOrEqual(400);
        }
      }
    }
  });

  it("attend 300 ms avant de montrer un chargement ou une infobulle", () => {
    expect(plain).toMatch(/\.skel \{[^}]*300ms/);
    expect(plain).toMatch(/\.top-progress \{[^}]*300ms/);
    expect(plain).toMatch(/\.cp-tip \{[^}]*300ms/);
  });

  it("en mode réduit, retire déplacements, échelles et tracés ; en pause, tout s'arrête", () => {
    expect(plain).toMatch(/html\[data-motion="reduced"\] \{[^}]*--move: 0px/);
    expect(plain).toMatch(/html\[data-motion="paused"\] \*[^{]*\{[^}]*animation: none !important/);
  });
});

describe("chargement de plus de 10 s", () => {
  it("le dit et propose Réessayer", async () => {
    vi.useFakeTimers();
    const base = { getHome: () => new Promise(() => {}), onState: () => () => {} } as unknown as Bridge;
    const activity = trackBridge(base);
    const retry = vi.fn();
    void (activity.bridge.getHome as () => Promise<unknown>)();
    render(<TopProgress activity={activity} screenKey="a" onRetry={retry} />);
    await act(() => vi.advanceTimersByTimeAsync(9000));
    expect(screen.queryByRole("button", { name: "Réessayer" })).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(1100));
    expect(screen.getByRole("status")).toHaveTextContent("C'est plus long que prévu.");
    act(() => screen.getByRole("button", { name: "Réessayer" }).click());
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe("repères qui glissent et mise en évidence", () => {
  it("la barre du haut a un repère, sous l'écran courant", async () => {
    app(idle());
    await screen.findByRole("navigation");
    const marks = screen.getByRole("navigation").querySelectorAll(".kn-mark");
    expect(marks).toHaveLength(1);
    expect(marks[0]!.closest("button")).toHaveAttribute("aria-current", "page");
  });

  it("« à toi de jouer » est signalé sur ma carte", async () => {
    app(sampleState({ draft: sampleDraft({ myTurn: true }) }), sampleSettings(), "selection");
    const mine = await screen.findByRole("list", { name: "Ton équipe" });
    expect(mine.querySelectorAll("li.turn")).toHaveLength(1);
    expect(mine.querySelector("li.turn")).toHaveTextContent("À toi de choisir");
  });
});

describe("états communs des commandes", () => {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selectors: selector!.split(/,(?![^()]*\))/).map((s) => s.trim()),
    body: body!,
  }));
  const bodies = (selector: string) => rules.filter((r) => r.selectors.includes(selector)).map((r) => r.body).join(";");

  it("un bouton sans liste propre adoucit fond, bordure, couleur, ombre, opacité et appui", () => {
    for (const p of ["background-color", "border-color", "color", "box-shadow", "opacity", "scale"]) {
      expect(bodies("button")).toMatch(new RegExp(`transition:[^;]*(^|[ ,:])${p} var\\(--d-fast\\)`));
    }
  });

  it("une liste propre de transitions garde l'appui", () => {
    const own = rules.filter((r) => /transition:/.test(r.body) && r.selectors.some((s) => /^(\.nav-item|\.seg|\.import|\.save|\.cp-cards button|\.st-btn)$/.test(s)));
    expect(own.length).toBeGreaterThanOrEqual(6);
    for (const r of own) expect(r.body, r.selectors.join()).toMatch(/transition:[^;]*scale var\(--d-fast\)/);
  });

  it("l'appui n'est déclaré qu'une fois", () => {
    for (const r of rules.filter((r) => r.selectors.some((s) => s.includes(":active")))) expect(r.body, r.selectors.join()).not.toContain("transform: scale");
  });

  it("un bouton inactif ne réagit ni au survol ni à l'appui", () => {
    expect(bodies('button[aria-disabled="true"]')).toContain("cursor: not-allowed");
    expect(bodies('button[aria-disabled="true"]:active')).toContain("scale: none");
    expect(bodies('.seg[aria-disabled="true"]:hover:not(:disabled)')).toContain("border-color: var(--line)");
  });

  it("les onglets et boutons sans survol en ont un", () => {
    for (const s of [
      '.head-tabs button:hover:not([aria-pressed="true"])',
      '.st-segment button:hover:not([aria-pressed="true"])',
      '.dpills button:hover:not([aria-pressed="true"])',
      ".st-btn.primary:hover:not(:disabled)",
      ".st-btn.danger:hover:not(:disabled)",
    ]) expect(bodies(s), s).not.toBe("");
  });

  it("les champs ont le même survol, le même focus et un état d'erreur", () => {
    for (const s of [".text-input", ".st-input", ".col-search", ".tl-search", ".sx-search"]) {
      const focus = s.endsWith("search") ? `${s}:focus-within` : `${s}:focus`;
      expect(bodies(focus), focus).toContain("0 0 0 3px var(--acc-20)");
      expect(rules.some((r) => r.selectors.some((x) => x.startsWith(`${s}:where(:hover`))), `${s} : le survol ne doit pas l'emporter sur le focus ni sur l'erreur`).toBe(true);
    }
    expect(bodies('.text-input[aria-invalid="true"]')).toContain("border-color: var(--rose)");
    expect(bodies('.st-input[aria-invalid="true"]')).toContain("border-color: var(--rose)");
  });

  it("un bouton occupé montre la barre qui défile, sans changement de largeur", () => {
    const bar = 'button[aria-busy="true"]:not(:has(.import-progress))::after';
    expect(bodies(bar)).toMatch(/animation: sweep [^;]*infinite/);
    expect(bodies(bar)).toContain("position: absolute");
    expect(bodies(`html[data-motion="reduced"] ${bar}`)).toContain("animation: none !important");
  });

  it("les interrupteurs offrent une cible de 24 px", () => {
    expect(bodies(".st-switch::before")).toContain("inset: -2px 0");
    expect(bodies(".tl-switch input::before")).toContain("inset: -3px 0");
  });
});
