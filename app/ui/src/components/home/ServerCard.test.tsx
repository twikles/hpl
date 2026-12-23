import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { sampleHome } from "../../fixtures";
import type { ServerAlert } from "../../generated/ServerAlert";
import ServerCard from "./ServerCard";

const card = (alerts: ServerAlert[]) => {
  const home = sampleHome();
  home.crawler.alerts = alerts;
  return render(<ServerCard home={home} failed={false} onSettings={() => {}} onRetry={() => {}} />);
};

describe("alertes de la carte serveur", () => {
  it("rien quand tout va bien", () => {
    card([]);
    expect(screen.queryByRole("list", { name: "Alertes du serveur" })).toBeNull();
  });

  it("une ligne par ennui, y compris inconnu d'une appli plus ancienne", () => {
    card(["disk_low", "backup_failed", "nouveau" as ServerAlert]);
    const list = screen.getByRole("list", { name: "Alertes du serveur" });
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Disque du serveur presque plein",
      "La dernière sauvegarde du serveur a échoué",
      "Le serveur signale un problème",
    ]);
  });
});
