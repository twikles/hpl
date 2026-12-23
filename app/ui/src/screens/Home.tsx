import { useEffect, useRef, useState } from "react";
import { useActiveAccount } from "../account";
import { useBridge } from "../bridge";
import { RotationTile } from "../components/home/dash/DashTiles";
import MeSection from "../components/home/MeSection";
import MetaCard from "../components/home/MetaCard";
import PatchChangesCard from "../components/home/PatchChangesCard";
import RotationCard from "../components/home/RotationCard";
import ServerCard from "../components/home/ServerCard";
import { useServerCard } from "../components/home/useServerCard";
import type { HomeResponse } from "../generated/HomeResponse";
import { t } from "../i18n";
import { isTransient } from "../retry";
import type { TabProps } from "../tabs";

type HomeLoad = { status: "loading" } | { status: "failed" } | { status: "ready"; home: HomeResponse };

/** Accueil : le tableau de bord, et le détail du patch derrière la tuile de rotation. */
export default function Home({ state, player, catalog, onSettings, onNavigate, onSearch, onMatch }: TabProps) {
  const bridge = useBridge();
  const account = useActiveAccount();
  const [nonce, setNonce] = useState(0);
  const [load, setLoad] = useState<HomeLoad>({ status: "loading" });
  // Même tranche que la sélection (Auto résolu par l'orchestrateur) ; `null` tant que l'état manque.
  const tier = state?.bracket ?? null;
  const max = state?.bracketMax ?? null;
  // Pas d'appel avant d'avoir l'état : sinon la tranche partirait vide, puis serait redemandée.
  const ready = state !== null;
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    const kept = bridge.peek?.("getHome", tier, max);
    if (kept) setLoad({ status: "ready", home: kept });
    bridge
      .getHome(tier, max)
      .then((home) => alive && setLoad({ status: "ready", home }))
      .catch((err: unknown) => {
        console.error("get_home", err);
        if (alive && !(kept && isTransient(err))) setLoad({ status: "failed" });
      });
    return () => {
      alive = false;
    };
  }, [bridge, ready, tier, max, nonce]);
  const rotation = useServerCard(() => bridge.getRotation(), () => bridge.peek?.("getRotation"));
  // La tuile de rotation ouvre le détail (méta, changements, rotation, serveur).
  const [view, setView] = useState<"dash" | "meta">("dash");
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (view === "meta") back.current?.focus();
  }, [view]);
  const home = load.status === "ready" ? load.home : null;
  const failed = load.status === "failed";
  const openMeta = () => setView("meta");
  const meta = <RotationTile rotation={rotation} catalog={catalog} onOpen={openMeta} />;
  return (
    <main className="dashboard" aria-label={t("tab.home")}>
      <div className="dash-view" hidden={view !== "dash"}>
        <MeSection
          player={player}
          active={account}
          catalog={catalog}
          meta={meta}
          onSettings={onSettings}
          onNavigate={onNavigate}
          onSearch={onSearch}
          onMatch={onMatch}
        />
      </div>
      <div className="dash-detail" hidden={view !== "meta"}>
        <div className="dash-top">
          <button ref={back} type="button" className="seg" onClick={() => setView("dash")}>
            {t("dash.back")}
          </button>
          <h1>{t("home.meta.title")}</h1>
        </div>
        <div className="home-grid">
          <MetaCard home={home} failed={failed} catalog={catalog} onSettings={onSettings} onNavigate={onNavigate} />
          <PatchChangesCard catalog={catalog} />
          <RotationCard catalog={catalog} onNavigate={onNavigate} />
          <ServerCard
            home={home}
            failed={failed}
            onSettings={onSettings}
            onRetry={() => {
              setLoad({ status: "loading" });
              setNonce((n) => n + 1);
            }}
          />
        </div>
      </div>
    </main>
  );
}
