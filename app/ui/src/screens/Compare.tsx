import { useState } from "react";
import Champions from "../components/compare/Champions";
import CompareTabs from "../components/compare/CompareTabs";
import Players from "../components/compare/Players";
import { readKept, writeKept, type Kept } from "../components/compare/store";
import PageHead from "../components/page/PageHead";
import { t } from "../i18n";
import type { TabProps } from "../tabs";

export default function Compare({ state, catalog, player, onNavigate }: TabProps) {
  const [kept, setKept] = useState(readKept);
  const keep = (over: Partial<Kept>) => {
    const next = { ...kept, ...over };
    setKept(next);
    writeKept(next);
  };
  return (
    <main className="page compare" aria-label={t("tab.compare")}>
      <PageHead title={t("tab.compare")}>
        <CompareTabs on={kept.mode} onView={(view) => (view === "matchups" ? onNavigate(view) : keep({ mode: view }))} />
      </PageHead>
      {kept.mode === "champions" ? (
        <Champions catalog={catalog} bracket={state?.bracket ?? null} bracketMax={state?.bracketMax ?? null} picks={kept.picks} onPicks={(picks) => keep({ picks })} />
      ) : (
        <Players catalog={catalog} me={player.me?.riotId ?? null} pair={kept.pair} onPair={(pair) => keep({ pair })} />
      )}
    </main>
  );
}
