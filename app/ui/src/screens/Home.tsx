import { useEffect, useState } from "react";
import { useActiveAccount } from "../account";
import { useBridge } from "../bridge";
import MeSection from "../components/home/MeSection";
import MetaCard from "../components/home/MetaCard";
import PatchChangesCard from "../components/home/PatchChangesCard";
import RotationCard from "../components/home/RotationCard";
import ServerCard from "../components/home/ServerCard";
import type { HomeResponse } from "../generated/HomeResponse";
import { t } from "../i18n";
import type { TabProps } from "../tabs";

type HomeLoad = { status: "loading" } | { status: "failed" } | { status: "ready"; home: HomeResponse };

/** Accueil : mon profil en tête, puis (plus petites) la méta du patch et l'état du serveur. */
export default function Home({ state, player, catalog, onSettings, onNavigate }: TabProps) {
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
    bridge
      .getHome(tier, max)
      .then((home) => alive && setLoad({ status: "ready", home }))
      .catch((err: unknown) => {
        console.error("get_home", err);
        if (alive) setLoad({ status: "failed" });
      });
    return () => {
      alive = false;
    };
  }, [bridge, ready, tier, max, nonce]);
  // Deux vues pour que chacune tienne dans la fenêtre sans défiler.
  const [view, setView] = useState<"me" | "meta">("me");
  const home = load.status === "ready" ? load.home : null;
  const failed = load.status === "failed";
  return (
    <main className="home" aria-label={t("home.title")}>
      <h1 className="sr-only">{t("tab.home")}</h1>
      <div className="home-switch" role="group" aria-label={t("home.view.aria")}>
        {(["me", "meta"] as const).map((v) => (
          <button key={v} type="button" className="seg wide" aria-pressed={view === v} onClick={() => setView(v)}>
            {t(`home.view.${v}`)}
          </button>
        ))}
      </div>
      <div className="home-view" hidden={view !== "me"}>
        <MeSection player={player} active={account} catalog={catalog} onSettings={onSettings} onNavigate={onNavigate} />
      </div>
      <div className="home-grid home-side" hidden={view !== "meta"}>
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
    </main>
  );
}
