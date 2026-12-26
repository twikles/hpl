import { useCallback, useEffect, useRef, useState } from "react";
import { useBridge } from "../../bridge";
import type { TKey } from "../../i18n";
import { watchWindow } from "../../window-visible";

/** Une lecture légère (cache du serveur), seulement fenêtre affichée. */
const CHECK_EVERY_MS = 60_000;

type Problem = "unreachable" | "timeout" | "unauthorized" | "error";
export type Server = "checking" | "ok" | Problem;

const PROBLEMS: Record<Problem, { short: TKey; long: TKey }> = {
  unreachable: { short: "status.unreachable", long: "status.unreachableHelp" },
  timeout: { short: "status.timeout", long: "status.timeoutHelp" },
  unauthorized: { short: "status.unauthorized", long: "status.unauthorizedHelp" },
  error: { short: "status.error", long: "status.errorHelp" },
};

/** `null` : rien à signaler. */
export const problemOf = (server: Server) => (server === "ok" || server === "checking" ? null : PROBLEMS[server]);

const kindOf = (err: unknown): Server => {
  // Un serveur occupé répond : rien à signaler.
  if (err === "rate_limited") return "ok";
  return err === "unreachable" || err === "timeout" || err === "unauthorized" ? err : "error";
};

/** État du serveur HPL, relu chaque minute tant que la fenêtre est affichée. */
export function useServer(): { server: Server; check(): void } {
  const bridge = useBridge();
  const [server, setServer] = useState<Server>("checking");
  // Une réponse plus ancienne que la dernière demande est ignorée.
  const asked = useRef(0);
  const check = useCallback(() => {
    const mine = ++asked.current;
    const settle = (next: Server) => mine === asked.current && setServer(next);
    bridge.checkServer().then(
      () => settle("ok"),
      (err: unknown) => settle(kindOf(err)),
    );
  }, [bridge]);
  useEffect(() => {
    const win = watchWindow(bridge);
    check();
    const timer = setInterval(() => win.shown() && check(), CHECK_EVERY_MS);
    return () => {
      clearInterval(timer);
      win.stop();
    };
  }, [bridge, check]);
  return { server, check };
}
