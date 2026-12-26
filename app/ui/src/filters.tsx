import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

/** Files proposées par la barre de filtres ; « Normale » regroupe les identifiants 400 et 430. */
export const QUEUE_KEYS = ["all", "solo", "flex", "aram", "normal"] as const;
export type QueueKey = (typeof QUEUE_KEYS)[number];
export const QUEUE_IDS: Record<QueueKey, readonly number[] | null> = {
  all: null,
  solo: [420],
  flex: [440],
  aram: [450],
  normal: [400, 430],
};
export type ResultFilter = "all" | "win" | "loss";

export interface Filters {
  queue: QueueKey;
  /** Identifiant du champion, `""` = tous. Ne survit pas à un changement de file ni de compte. */
  champion: string;
  result: ResultFilter;
}

export const DEFAULT_FILTERS: Filters = { queue: "all", champion: "", result: "all" };
const STORAGE = "hpl.filters";

function readQueue(): QueueKey {
  try {
    const v = localStorage.getItem(STORAGE);
    return (QUEUE_KEYS as readonly string[]).includes(v ?? "") ? (v as QueueKey) : "all";
  } catch {
    return "all";
  }
}

interface FilterApi extends Filters {
  setQueue(q: QueueKey): void;
  setChampion(c: string): void;
  setResult(r: ResultFilter): void;
}

const Ctx = createContext<FilterApi | null>(null);

/** État commun de la barre de filtres : la file est mémorisée, champion et résultat repartent à zéro avec elle. */
export function FiltersProvider({ resetKey, children }: { resetKey: unknown; children: ReactNode }) {
  const [f, setF] = useState<Filters>(() => ({ ...DEFAULT_FILTERS, queue: readQueue() }));
  const prev = useRef(resetKey);
  useEffect(() => {
    if (prev.current === resetKey) return;
    prev.current = resetKey;
    setF((x) => ({ ...x, champion: "", result: "all" }));
  }, [resetKey]);
  const setQueue = useCallback((queue: QueueKey) => {
    try {
      localStorage.setItem(STORAGE, queue);
    } catch {
      /* stockage indisponible : la file reste valable pour la session */
    }
    setF({ queue, champion: "", result: "all" });
  }, []);
  const setChampion = useCallback((champion: string) => setF((x) => ({ ...x, champion })), []);
  const setResult = useCallback((result: ResultFilter) => setF((x) => ({ ...x, result })), []);
  const api = useMemo(() => ({ ...f, setQueue, setChampion, setResult }), [f, setQueue, setChampion, setResult]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

/** Hors fournisseur (tests isolés), un état local aux défauts. */
export function useFilters(): FilterApi {
  const shared = useContext(Ctx);
  const [local, setLocal] = useState<Filters>(DEFAULT_FILTERS);
  const own = useMemo<FilterApi>(
    () => ({
      ...local,
      setQueue: (queue) => setLocal({ queue, champion: "", result: "all" }),
      setChampion: (champion) => setLocal((x) => ({ ...x, champion })),
      setResult: (result) => setLocal((x) => ({ ...x, result })),
    }),
    [local],
  );
  return shared ?? own;
}
