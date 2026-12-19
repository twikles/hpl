import { t } from "../../i18n";
import { QUEUE_KEYS, useFilters, type QueueKey, type ResultFilter } from "../../filters";

const QUEUE_LABEL: Record<QueueKey, ReturnType<typeof keyOf>> = {
  all: keyOf("history.filter.allQueues"),
  solo: keyOf("queue.soloDuo"),
  flex: keyOf("queue.flex"),
  aram: keyOf("filters.aram"),
  normal: keyOf("queue.normal"),
};
function keyOf<K extends Parameters<typeof t>[0]>(k: K): K {
  return k;
}

interface Props {
  /** Champions jouables dans la sélection chargée. */
  champions: readonly string[];
}

/** Barre commune file / champion / résultat, lue et écrite dans l'état partagé (`filters.tsx`). */
export default function FilterBar({ champions }: Props) {
  const f = useFilters();
  return (
    <div className="history-filters" role="group" aria-label={t("history.filters")}>
      <select className="text-input" aria-label={t("history.filter.queue")} value={f.queue} onChange={(e) => f.setQueue(e.target.value as QueueKey)}>
        {QUEUE_KEYS.map((q) => (
          <option key={q} value={q}>
            {t(QUEUE_LABEL[q])}
          </option>
        ))}
      </select>
      <select className="text-input" aria-label={t("history.filter.champion")} value={f.champion} onChange={(e) => f.setChampion(e.target.value)}>
        <option value="">{t("history.filter.allChampions")}</option>
        {champions.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      <select className="text-input" aria-label={t("history.filter.result")} value={f.result} onChange={(e) => f.setResult(e.target.value as ResultFilter)}>
        <option value="all">{t("history.filter.allResults")}</option>
        <option value="win">{t("history.filter.wins")}</option>
        <option value="loss">{t("history.filter.losses")}</option>
      </select>
    </div>
  );
}
