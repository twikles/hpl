import { afterEach, describe, expect, it, vi } from "vitest";
import { en } from "./en";
import { fr } from "./fr";

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

/** Recharge les modules dans la langue gardée, comme au démarrage de la fenêtre. */
async function load(lang: string | null) {
  vi.resetModules();
  localStorage.clear();
  if (lang) localStorage.setItem("hpl.lang", lang);
  return { i18n: await import("./index"), format: await import("../format"), profile: await import("../profile-format") };
}
afterEach(() => localStorage.clear());

describe("dictionnaires", () => {
  it("l'anglais a toutes les clés du français, et aucune autre", () => {
    expect(Object.keys(fr).filter((k) => !(k in en))).toEqual([]);
    expect(Object.keys(en).filter((k) => !(k in fr))).toEqual([]);
  });

  it("chaque texte garde les mêmes paramètres, et n'est pas vide", () => {
    const bad = Object.entries(fr).flatMap(([key, text]) => {
      const other: string = (en as Record<string, string>)[key] ?? "";
      const same = JSON.stringify(placeholders(text)) === JSON.stringify(placeholders(other));
      return same && (other.trim() !== "" || text.trim() === "") ? [] : [`${key} : « ${text} » / « ${other} »`];
    });
    expect(bad).toEqual([]);
  });

  it("aucun texte anglais ne reste accentué", () => {
    // « Français » est le nom de la langue, écrit dans la sienne.
    const left = Object.entries(en).filter(([key, text]) => key !== "settings.languageFr" && /[àâçéèêëîïôùûœ«»]/i.test(text));
    expect(left).toEqual([]);
  });
});

describe("langue de l'interface", () => {
  it("français par défaut", async () => {
    const { i18n, format } = await load(null);
    expect(i18n.LANG).toBe("fr");
    expect(i18n.t("common.retry")).toBe("Réessayer");
    expect(format.pct(0.524)).toMatch(/^52,4\s%$/);
    expect(i18n.plural(0)).toBe(false);
    expect(i18n.plural(2)).toBe(true);
  });

  it("en anglais : textes, nombres, dates, tables construites au chargement et pluriels", async () => {
    const { i18n, format, profile } = await load("en");
    expect(i18n.t("common.retry")).toBe("Retry");
    expect(format.pct(0.524)).toBe("52.4%");
    expect(format.count(18402)).toBe("18,402");
    expect(format.ROLE_LABEL.mid).toBe("Mid");
    expect(profile.queueName(420)).toBe("Ranked Solo/Duo");
    expect(i18n.dateFormat({ month: "long", timeZone: "UTC" }).format(0)).toBe("January");
    expect(i18n.plural(0)).toBe(true);
    expect(i18n.plural(1)).toBe(false);
    expect(document.documentElement.lang).toBe("en");
  });

  it("changer de langue garde le choix et recharge la fenêtre, une fois", async () => {
    const { i18n } = await load(null);
    const reload = vi.fn();
    i18n.applyLanguage("fr", reload);
    expect(reload).not.toHaveBeenCalled();
    i18n.applyLanguage("en", reload);
    expect(localStorage.getItem("hpl.lang")).toBe("en");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("sans stockage possible, ne recharge pas en boucle", async () => {
    const { i18n } = await load(null);
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("refusé");
    });
    const reload = vi.fn();
    i18n.applyLanguage("en", reload);
    expect(reload).not.toHaveBeenCalled();
    set.mockRestore();
  });
});
