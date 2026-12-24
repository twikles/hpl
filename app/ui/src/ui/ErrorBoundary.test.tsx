import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleState } from "../fixtures";
import { t } from "../i18n";
import { fakeBridge } from "../testing";
import { watchUiErrors } from "../ui-errors";
import ErrorBoundary, { windowKind } from "./ErrorBoundary";

const broken = vi.hoisted(() => ({ on: false }));
vi.mock("../screens/Selection", () => ({
  default: () => {
    if (broken.on) throw new Error("écran cassé");
    return <main>sélection en place</main>;
  },
}));

function Fragile() {
  if (broken.on) throw new Error("boum");
  return <p>contenu</p>;
}

beforeEach(() => {
  // React écrit lui-même les erreurs interceptées : le bruit n'apprend rien ici.
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  broken.on = false;
  vi.restoreAllMocks();
});

describe("barrière de page", () => {
  const page = (resetKey = "a") => (
    <>
      <nav>menu</nav>
      <ErrorBoundary kind="page" resetKey={resetKey}>
        <Fragile />
      </ErrorBoundary>
    </>
  );

  it("remplace la page seule, avec un message annoncé qui prend le focus", () => {
    broken.on = true;
    render(page());
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(t("ux.crash.page"));
    expect(alert).toHaveFocus();
    expect(screen.getByText("menu")).toBeInTheDocument();
  });

  it("« Réessayer » remonte la page", async () => {
    broken.on = true;
    render(page());
    broken.on = false;
    await userEvent.click(screen.getByRole("button", { name: t("ux.crash.retry") }));
    expect(screen.getByText("contenu")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("changer de page réarme la barrière ; la même page reste sur le message", () => {
    broken.on = true;
    const view = render(page("a"));
    broken.on = false;
    view.rerender(page("a"));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    view.rerender(page("b"));
    expect(screen.getByText("contenu")).toBeInTheDocument();
  });

  it("une page qui lève en arrivant n'est pas relancée en boucle", () => {
    const view = render(page("a"));
    broken.on = true;
    view.rerender(page("b"));
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("l'erreur part au journal une seule fois, même après un nouvel essai", async () => {
    const report = vi.fn((_message: string) => Promise.resolve());
    const stop = watchUiErrors(report);
    broken.on = true;
    render(page());
    await userEvent.click(screen.getByRole("button", { name: t("ux.crash.retry") }));
    stop();
    expect(report.mock.calls.filter(([message]) => message === "Error: boum")).toHaveLength(1);
  });
});

describe("barrière racine", () => {
  it("garde les boutons de fenêtre et propose de recharger", async () => {
    const reload = vi.fn();
    broken.on = true;
    render(
      <ErrorBoundary kind="app" onReload={reload}>
        <Fragile />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(t("ux.crash.app"));
    expect(screen.getByRole("button", { name: t("window.close") })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: t("ux.crash.reload") }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("dans une petite fenêtre, sans l'en-tête de l'application", () => {
    broken.on = true;
    render(
      <ErrorBoundary kind="window">
        <Fragile />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("button", { name: t("ux.crash.reload") })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t("window.close") })).toBeNull();
  });

  it("l'overlay en jeu n'affiche rien, mais l'erreur part au journal", () => {
    const report = vi.fn((_message: string) => Promise.resolve());
    const stop = watchUiErrors(report);
    broken.on = true;
    const { container } = render(
      <ErrorBoundary kind="quiet">
        <Fragile />
      </ErrorBoundary>,
    );
    stop();
    expect(container).toBeEmptyDOMElement();
    expect(report).toHaveBeenCalledWith("Error: boum");
  });

  it("la fenêtre de déplacement de l'overlay, sans cadre, se referme au lieu de rester", () => {
    const giveUp = vi.fn();
    broken.on = true;
    const { container } = render(
      <ErrorBoundary kind="edit" onGiveUp={giveUp}>
        <Fragile />
      </ErrorBoundary>,
    );
    expect(container).toBeEmptyDOMElement();
    expect(giveUp).toHaveBeenCalledTimes(1);
  });

  it("chaque fenêtre a sa barrière", () => {
    expect(windowKind({})).toBe("app");
    expect(windowKind({ __HPL_OVERLAY__: true })).toBe("quiet");
    expect(windowKind({ __HPL_OVERLAY__: "edit" })).toBe("edit");
    expect(windowKind({ __HPL_LOADING__: true })).toBe("window");
  });

  it("reste lisible quand les traductions échouent", async () => {
    vi.resetModules();
    vi.doMock("../i18n", () => ({
      t: () => {
        throw new Error("pas de dictionnaire");
      },
    }));
    const { default: Guard } = await import("./ErrorBoundary");
    broken.on = true;
    render(
      <Guard kind="window">
        <Fragile />
      </Guard>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("HPL n'a pas pu s'afficher");
    vi.doUnmock("../i18n");
  });
});

describe("quand rien ne casse", () => {
  it("la barrière ne remonte pas la page quand la clé change", () => {
    const mounted = vi.fn();
    function Kept() {
      useEffect(() => mounted(), []);
      return <p>contenu</p>;
    }
    const view = render(<ErrorBoundary kind="page" resetKey="a"><Kept /></ErrorBoundary>);
    view.rerender(<ErrorBoundary kind="page" resetKey="b"><Kept /></ErrorBoundary>);
    expect(mounted).toHaveBeenCalledTimes(1);
  });
});

describe("dans l'application", () => {
  it("une page qui lève laisse le menu utilisable, et une autre page s'ouvre", async () => {
    broken.on = true;
    render(
      <BridgeContext.Provider value={fakeBridge(sampleState(), undefined, { replay: false })}>
        <App initialTab="selection" />
      </BridgeContext.Provider>,
    );
    expect(await screen.findByText(t("ux.crash.page"))).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: t("tab.ladder") }));
    await waitFor(() => expect(screen.queryByText(t("ux.crash.page"))).toBeNull());
    await act(async () => {});
  });
});
