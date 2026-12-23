/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import main from "./main.tsx?raw";
import styles from "./main-styles.ts?raw";
import tier from "./components/tierlist/TierTable.tsx?raw";

describe("poids", () => {
  it("chaque fenêtre ne charge que son écran", () => {
    for (const module of ["./App", "./overlay/Overlay", "./overlay/OverlayEdit", "./loading/Loading"]) {
      expect(main).toContain(`import("${module}")`);
      expect(main).not.toMatch(new RegExp(`from "${module}"`));
    }
  });

  it("les polices ne sont livrées qu'en woff2", () => {
    expect(styles).not.toContain('"@fontsource/');
  });

  it("la feuille de l'overlay, que les Réglages utilisent, reste chargée partout", () => {
    expect(styles).toContain('import "./overlay/overlay.css"');
  });

  it("les portraits d'une longue liste attendent d'être à l'écran", () => {
    expect(tier).toContain('loading="lazy"');
  });
});
