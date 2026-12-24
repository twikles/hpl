import Glider from "../components/Glider";
import { useState } from "react";
import Champions, { type Picks } from "../components/compare/Champions";
import Players, { type Pair } from "../components/compare/Players";
import Icon from "../components/Icon";
import PageHead from "../components/page/PageHead";
import { t } from "../i18n";
import type { TabProps } from "../tabs";

const STORE = "hpl.compare";
interface Kept {
  mode: "champions" | "players";
  picks: Picks;
  pair: Pair;
}

/** Les choix restent quand on change d'écran, jusqu'à la fermeture de la fenêtre. */
function read(): Kept {
  const empty: Kept = { mode: "champions", picks: [null, null], pair: null };
  try {
    return { ...empty, ...(JSON.parse(sessionStorage.getItem(STORE) ?? "{}") as Partial<Kept>) };
  } catch {
    return empty;
  }
}

export default function Compare({ state, catalog, player }: TabProps) {
  const [kept, setKept] = useState(read);
  const keep = (over: Partial<Kept>) => {
    const next = { ...kept, ...over };
    setKept(next);
    try {
      sessionStorage.setItem(STORE, JSON.stringify(next));
    } catch {
      // Stockage indisponible : les choix ne sont pas gardés.
    }
  };
  return (
    <main className="page compare" aria-label={t("tab.compare")}>
      <PageHead icon={<Icon name="compare" size={22} />} title={t("compare.title")} subtitle={t("compare.sub")}>
        <div className="head-tabs" role="group" aria-label={t("compare.what")}>
          <Glider />
          <button type="button" aria-pressed={kept.mode === "champions"} onClick={() => keep({ mode: "champions" })}>
            {t("compare.champions")}
          </button>
          <button type="button" aria-pressed={kept.mode === "players"} onClick={() => keep({ mode: "players" })}>
            {t("compare.players")}
          </button>
        </div>
      </PageHead>
      {kept.mode === "champions" ? (
        <Champions catalog={catalog} bracket={state?.bracket ?? null} bracketMax={state?.bracketMax ?? null} picks={kept.picks} onPicks={(picks) => keep({ picks })} />
      ) : (
        <Players catalog={catalog} me={player.me?.riotId ?? null} pair={kept.pair} onPair={(pair) => keep({ pair })} />
      )}
    </main>
  );
}
