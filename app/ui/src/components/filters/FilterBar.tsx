import Select from "../Select";
import { t, type TKey } from "../../i18n";
import { QUEUE_KEYS, useFilters, type QueueKey, type ResultFilter } from "../../filters";

const QUEUE_LABEL: Record<QueueKey, TKey> = {
  all: "history.filter.allQueues",
  solo: "queue.soloDuo",
  flex: "queue.flex",
  aram: "filters.aram",
  normal: "queue.normal",
};

interface Props {
  /** Champions joués : identifiant et nom affiché. */
  champions: readonly { id: number; name: string }[];
}

/** Barre commune file / champion / résultat, lue et écrite dans l'état partagé (`filters.tsx`). */
export default function FilterBar({ champions }: Props) {
  const f = useFilters();
  return (
    <div className="history-filters" role="group" aria-label={t("history.filters")}>
      <Select
        label={t("history.filter.queue")}
        value={f.queue}
        onChange={(v) => f.setQueue(v)}
        options={QUEUE_KEYS.map((q) => ({ value: q, label: t(QUEUE_LABEL[q]) }))}
      />
      <Select
        label={t("history.filter.champion")}
        value={f.champion}
        onChange={(v) => f.setChampion(v)}
        options={[{ value: "", label: t("history.filter.allChampions") }, ...champions.map((c) => ({ value: String(c.id), label: c.name }))]}
      />
      <Select<ResultFilter>
        label={t("history.filter.result")}
        value={f.result}
        onChange={(v) => f.setResult(v)}
        options={[
          { value: "all", label: t("history.filter.allResults") },
          { value: "win", label: t("history.filter.wins") },
          { value: "loss", label: t("history.filter.losses") },
        ]}
      />
    </div>
  );
}
