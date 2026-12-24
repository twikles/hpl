// Barrière d'erreur d'affichage : une page qui lève ne vide plus la fenêtre.
import { Component, useEffect, useRef, type ReactNode } from "react";
import { bridge } from "../bridge";
import Header from "../components/Header";
import EmptyBox from "../components/page/EmptyBox";
import { t } from "../i18n";
import { fr } from "../i18n/ux-shell";

/**
 * `page` : un écran, le menu et les boutons de fenêtre restent autour.
 * `app` : toute la fenêtre principale. `window` : écran de chargement.
 * `quiet` : overlay en jeu, rien plutôt qu'un message par-dessus la partie.
 * `edit` : déplacement de l'overlay, fenêtre sans cadre et au premier plan qu'un
 * message rendrait impossible à fermer : elle se referme.
 */
export type BoundaryKind = "page" | "app" | "window" | "quiet" | "edit";

export function windowKind(win: { __HPL_OVERLAY__?: unknown; __HPL_LOADING__?: unknown }): BoundaryKind {
  if ("__HPL_OVERLAY__" in win) return win.__HPL_OVERLAY__ === "edit" ? "edit" : "quiet";
  return "__HPL_LOADING__" in win ? "window" : "app";
}

/** La racine ne doit pas dépendre de ce qui a peut-être causé la panne. */
function say(key: "ux.crash.page" | "ux.crash.app" | "ux.crash.reload" | "ux.crash.retry"): string {
  try {
    return t(key) || fr[key];
  } catch {
    return fr[key];
  }
}

function Message({ text, action, run }: { text: string; action: string; run(): void }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <EmptyBox
      actions={
        <button type="button" className="seg" onClick={run}>
          {action}
        </button>
      }
    >
      <p ref={ref} role="alert" tabIndex={-1}>
        {text}
      </p>
    </EmptyBox>
  );
}

interface Props {
  kind: BoundaryKind;
  /** Quand il change, la page en erreur est retentée. */
  resetKey?: string;
  onReload?(): void;
  onGiveUp?(): void;
  children: ReactNode;
}

interface State {
  failed: boolean;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    // Même canal que les autres erreurs (`watchUiErrors`), qui ne garde qu'un envoi par message.
    window.dispatchEvent(new ErrorEvent("error", { message: String(error) }));
    if (this.props.kind !== "edit") return;
    const giveUp = this.props.onGiveUp ?? (() => void bridge.setOverlayEditing(false).catch((err: unknown) => console.error("set_overlay_editing", err)));
    giveUp();
  }

  componentDidUpdate(before: Props, was: State) {
    // Seulement si le message était déjà là : une page qui lève en arrivant ne boucle pas.
    if (was.failed && this.state.failed && before.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  render() {
    const { kind, children, onReload = () => window.location.reload() } = this.props;
    if (!this.state.failed) return children;
    if (kind === "quiet" || kind === "edit") return null;
    if (kind === "page") {
      return (
        <main className="page">
          <Message text={say("ux.crash.page")} action={say("ux.crash.retry")} run={() => this.setState({ failed: false })} />
        </main>
      );
    }
    const message = <Message text={say("ux.crash.app")} action={say("ux.crash.reload")} run={onReload} />;
    if (kind === "window") return <main className="page">{message}</main>;
    return (
      <div className="app">
        {/* La fenêtre est sans cadre : sans ses boutons, on ne pourrait plus la fermer. */}
        <ErrorBoundary kind="quiet">
          <Header />
        </ErrorBoundary>
        <div className="body">
          <main className="page">{message}</main>
        </div>
      </div>
    );
  }
}
