import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import type { AppState } from "../../generated/AppState";
import type { Catalog } from "../../generated/Catalog";
import type { Settings } from "../../generated/Settings";
import { notesSince, type Note } from "./news";
import Welcome from "./Welcome";
import WhatsNew from "./WhatsNew";

const SEEN = "hpl.whatsnew";

const readSeen = () => {
  try {
    return localStorage.getItem(SEEN);
  } catch {
    return null;
  }
};
const writeSeen = (version: string) => {
  try {
    localStorage.setItem(SEEN, version);
  } catch {
    // Sans stockage, les nouveautés reviendront : rien de grave.
  }
};

/** Ni sélection, ni partie (ni ce qui y mène) ; dans le doute, on attend. */
function calm(state: AppState | null): boolean {
  if (!state || state.lcu === "champ_select") return false;
  const phase = state.phase;
  return phase === "idle" || phase === "lobby" || phase === "matchmaking" || phase === "endOfGame";
}

type Pending = { kind: "welcome"; settings: Settings } | { kind: "news"; notes: Note[]; version: string } | null;

/** Le guide d'une installation neuve, sinon les nouveautés après une mise à jour. */
export default function FirstRun({ state, catalog }: { state: AppState | null; catalog: Catalog | null }) {
  const bridge = useBridge();
  const [pending, setPending] = useState<Pending>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([bridge.getSettings(), bridge.getVersion()])
      .then(([settings, version]) => {
        if (!alive) return;
        if (settings.onboardingDone === false) {
          // Une installation neuve n'a rien de « nouveau » à lire.
          writeSeen(version);
          setPending({ kind: "welcome", settings });
          return;
        }
        const notes = notesSince(readSeen(), version);
        if (notes.length === 0) writeSeen(version);
        else setPending({ kind: "news", notes, version });
      })
      .catch((err: unknown) => console.error("first_run", err));
    return () => {
      alive = false;
    };
  }, [bridge]);

  if (!pending || !calm(state)) return null;
  if (pending.kind === "welcome") return <Welcome initial={pending.settings} catalog={catalog} onDone={() => setPending(null)} />;
  return (
    <WhatsNew
      notes={pending.notes}
      onClose={() => {
        writeSeen(pending.version);
        setPending(null);
      }}
    />
  );
}
