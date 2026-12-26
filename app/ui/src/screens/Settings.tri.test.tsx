import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleSettings } from "../fixtures";
import { fakeBridge, type FakeBridge } from "../testing";
import Settings from "./Settings";

const show = (settings = sampleSettings(), bridge: FakeBridge = fakeBridge(null, settings)) => {
  render(
    <BridgeContext.Provider value={bridge}>
      <Settings />
    </BridgeContext.Provider>,
  );
  return bridge;
};
const nav = () => screen.findByRole("navigation", { name: "Rubriques des réglages" });
const goTo = async (name: string) => userEvent.click(within(await nav()).getByRole("button", { name }));
/** Libellés des lignes affichées, dans l'ordre. */
const labels = () => [...document.querySelectorAll(".st-content .st-label")].map((e) => e.textContent!.replace(/Version .*/, "Version"));
const advanced = () => screen.getByRole("button", { name: "Avancé" });
const PAGES = ["Général", "Serveur", "Comptes", "Aide et diagnostic", "Sélection", "Overlay en jeu", "Enregistrements"];

describe("Réglages : classement", () => {
  it("menu : quatre pages HPL puis trois pages League of Legends", async () => {
    show();
    const menu = await nav();
    const pages = [...menu.querySelectorAll(".st-page")].map((b) => b.textContent);
    expect(pages).toEqual(PAGES);
    expect([...menu.querySelectorAll("p")].map((e) => e.textContent)).toEqual(["HPL", "League of Legends"]);
  });

  it("Général : sept réglages visibles, le reste replié sous « Avancé »", async () => {
    show();
    await screen.findByRole("switch", { name: "Lancer au démarrage de Windows" });
    expect(labels()).toEqual(["Lancer au démarrage de Windows", "Réduire dans la zone de notification", "Notifications (partie trouvée, import fait)", "Langue", "Installation des mises à jour", "Version", "Mode léger"]);
    expect(advanced()).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(advanced());
    expect(advanced()).toHaveAttribute("aria-expanded", "true");
    expect(labels()).toContain("Accélération matérielle");
    expect(labels()).toContain("Notification : partie trouvée");
  });

  it("plus de choix de thème : un ancien « clair » enregistré est ignoré, l'application reste sombre", async () => {
    localStorage.setItem("hpl.theme", "light");
    show();
    await screen.findByRole("switch", { name: "Lancer au démarrage de Windows" });
    await userEvent.click(advanced());
    expect(labels()).not.toContain("Thème");
    expect(document.getElementById("theme-light")).toBeNull();
    localStorage.removeItem("hpl.theme");
  });

  it("notifications coupées : leurs trois avis sont masqués", async () => {
    show(sampleSettings({ notifications: false }));
    await screen.findByRole("switch", { name: "Lancer au démarrage de Windows" });
    await userEvent.click(advanced());
    expect(labels()).not.toContain("Notification : partie trouvée");
  });

  it("Serveur : seule l'invitation est visible quand le serveur répond", async () => {
    show();
    await goTo("Serveur");
    expect(await screen.findByLabelText("Coller un lien d'invitation")).toBeInTheDocument();
    expect(screen.queryByLabelText("Adresse du serveur")).not.toBeInTheDocument();
    await userEvent.click(advanced());
    expect(screen.getByLabelText("Adresse du serveur")).toBeInTheDocument();
    expect(screen.getByLabelText("Clé d'accès")).toBeInTheDocument();
  });

  it("Serveur injoignable : adresse et clé sont montrées directement", async () => {
    const bridge = fakeBridge(null, sampleSettings());
    bridge.getHome.mockRejectedValue({ kind: "unreachable" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    show(sampleSettings(), bridge);
    await goTo("Serveur");
    expect(await screen.findByLabelText("Adresse du serveur")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Avancé" })).not.toBeInTheDocument();
  });

  it("Aide et diagnostic : la remise à zéro est tout en bas", async () => {
    show();
    await goTo("Aide et diagnostic");
    const sections = [...document.querySelectorAll(".st-content > section")];
    expect(sections.at(-1)).toHaveClass("danger");
    expect(labels().at(-1)).toBe("Réinitialiser les données locales");
    expect(labels()).not.toContain("Journaux");
  });

  it("Overlay coupé : ni contenu ni apparence ; l'activer les montre", async () => {
    show();
    await goTo("Overlay en jeu");
    expect(labels()).toEqual(["Afficher l'overlay"]);
    expect(screen.queryByRole("button", { name: "Avancé" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: "Afficher l'overlay" }));
    expect(labels()).toEqual(["Afficher l'overlay", "Position de l'overlay"]);
    await userEvent.click(advanced());
    expect(labels()).toEqual(expect.arrayContaining(["Taille de l'overlay", "Fond opaque de l'overlay", "Opacité du fond", "Aperçu de l'overlay"]));
    await userEvent.click(screen.getByRole("switch", { name: "Fond opaque de l'overlay" }));
    expect(labels()).not.toContain("Opacité du fond");
  });

  it("Enregistrements coupés : l'interrupteur et les fichiers restent", async () => {
    show();
    await goTo("Enregistrements");
    expect(labels()).toEqual(["Enregistrer les parties", "Fichiers enregistrés"]);
  });

  it("la recherche trouve un réglage replié ou sans effet", async () => {
    show(sampleSettings({ autoImport: false }));
    const search = await screen.findByRole("searchbox", { name: "Chercher un réglage" });
    for (const [needle, label] of [["opacité", "Opacité du fond"], ["touche", "Flash sur"], ["accélération", "Accélération matérielle"], ["journaux", "Journaux"]] as const) {
      await userEvent.clear(search);
      await userEvent.type(search, needle);
      expect(labels()).toContain(label);
    }
  });

  it("plus de ligne « Appareils » ni de code de ce PC", async () => {
    const bridge = show();
    await goTo("Serveur");
    await userEvent.click(advanced());
    expect(screen.queryByText("Appareils")).not.toBeInTheDocument();
    expect(bridge).not.toHaveProperty("getDevices");
  });

  it("depuis un autre écran, « Ouvrir les Réglages » arrive sur la bonne page", async () => {
    render(
      <BridgeContext.Provider value={fakeBridge(null, sampleSettings())}>
        <App />
      </BridgeContext.Provider>,
    );
    await screen.findAllByText(/Niveau 312/);
    // Le bouton change de place quand le profil arrive : cliquer une fois chargé.
    await waitFor(() => expect(document.querySelector(".hm-season footer")).not.toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Overlay en jeu" }));
    expect(within(await nav()).getByRole("button", { name: "Overlay en jeu" })).toHaveAttribute("aria-current", "page");
  });
});
