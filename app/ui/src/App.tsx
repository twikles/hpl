import "./scene/styles";
import type { SettingsPage } from "./settings-pages";
import { t } from "./i18n";
import type { Role } from "./generated/Role";
import { useEffect, useMemo, useRef, useState } from "react";
import { FiltersProvider } from "./filters";
import { AccountsContext, useAccountsSource } from "./account";
import { BridgeContext, rereading, useBridge } from "./bridge";
import { trackBridge, type Activity } from "./bridge/activity";
import Icon from "./components/Icon";
import FullscreenWarning from "./components/FullscreenWarning";
import FirstRun from "./components/first-run/FirstRun";
import Header from "./components/Header";
import UpdateBanner from "./components/UpdateBanner";
import type { OpenMatch } from "./components/match/match-data";
import AccountCard from "./components/nav/AccountCard";
import Nav from "./scene/Nav";
import Scene from "./scene/Scene";
import { setScene } from "./scene/store";
import StatusButton from "./components/status/StatusButton";
import { addRecent, sameId } from "./components/search/recent";
import TopBar from "./components/search/TopBar";
import TopProgress from "./components/TopProgress";
import { inGame } from "./components/postgame/moments";
import { useMotionLevel } from "./motion";
import * as navHistory from "./nav-history";
import type { AppState } from "./generated/AppState";
import type { MyRiotId } from "./generated/MyRiotId";
import type { RiotId } from "./generated/RiotId";
import { useCatalog, usePlayer } from "./player";
import ErrorBoundary from "./ui/ErrorBoundary";
import Tips from "./ui/Tips";
import { ToastProvider } from "./ui/Toasts";
import { startTab } from "./start-tabs";
import { LADDER_VIEW, TABS, usesCatalog, usesPlayer, type Tab, type TierTab } from "./tabs";

/** Files TFT (1090 normale, 1100 classée, 1130, 1160…) : pas de récap, pas de bascule. */
const isTft = (queue: number | null | undefined) =>
  queue != null && ((queue >= 1090 && queue <= 1199) || queue === 1210 || queue === 1220);

/** Riot publie une partie avec un peu de retard : on relit une seconde fois après. */
const PUBLISHED_MS = 120_000;

/** Appelle `read` à la sortie d'une partie, puis une fois encore plus tard. */
function useAfterGame(state: AppState | null, read: () => void) {
  const latest = useRef(read);
  latest.current = read;
  const playing = state === null || typeof state.phase !== "string" ? null : state.phase === "inProgress";
  const was = useRef(false);
  const later = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (playing === null) return;
    const ended = was.current && !playing;
    was.current = playing;
    if (!ended) return;
    latest.current();
    clearTimeout(later.current);
    later.current = setTimeout(() => latest.current(), PUBLISHED_MS);
  }, [playing]);
  useEffect(() => () => clearTimeout(later.current), []);
}

export default function App({ initialTab = "home" }: { initialTab?: Tab }) {
  const base = useBridge();
  // Tous les écrans passent par le pont suivi : la barre du haut sait quand ils attendent.
  const activity = useMemo(() => trackBridge(base), [base]);
  return (
    <BridgeContext.Provider value={activity.bridge}>
      {/* Notifications et info-bulles : fenêtre principale seulement, jamais les fenêtres en jeu. */}
      <ToastProvider>
        <Shell initialTab={initialTab} activity={activity} />
      </ToastProvider>
      <Tips />
    </BridgeContext.Provider>
  );
}

function Shell({ initialTab, activity }: { initialTab: Tab; activity: Activity }) {
  const bridge = useBridge();
  const [state, setState] = useState<AppState | null>(null);
  const [tab, setTab] = useState<Tab>(initialTab);
  // Profil et Historique ne chargent rien avant la première visite.
  const [playerUsed, setPlayerUsed] = useState(usesPlayer(initialTab));
  const [championId, setChampionId] = useState<number | null>(null);
  // Voie demandée avec le champion (contres de la sélection).
  const [championRole, setChampionRole] = useState<Role | null>(null);
  const [friend, setFriend] = useState<RiotId | null>(null);
  const [opponentId, setOpponentId] = useState<number | null>(null);
  // Un adversaire changé sur l'écran remplace l'étape d'historique au lieu d'en créer une.
  const amend = useRef(false);
  const [match, setMatch] = useState<OpenMatch | null>(null);
  // Entrée « Lens » du menu : une demande, consommée par l'écran Joueur.
  // Onglet intérieur du Profil et de la Collection : une étape comme une autre pour « Précédent ».
  const [view, setView] = useState<string | null>(null);
  const [ladder, setLadder] = useState(LADDER_VIEW);
  const [tierTab, setTierTab] = useState<TierTab>("ranked");
  // Comptes liés : le compte client est lié à la connexion, d'où la relecture quand l'état du client change.
  const accounts = useAccountsSource(bridge, state?.lcu ?? "unknown");
  const accountMe = useMemo<MyRiotId | null | undefined>(() => {
    if (!accounts.state) return undefined;
    const { riotId, source } = accounts.active;
    return riotId ? { riotId, source: source ?? "settings" } : null;
  }, [accounts.state, accounts.active]);
  const activeKey = accounts.active.riotId
    ? `${accounts.active.riotId.gameName}#${accounts.active.riotId.tagLine}`.toLowerCase()
    : "";
  // Un changement de compte recharge l'écran courant (clé qui change) et oublie l'ami
  // cherché. La première résolution du compte ne compte pas : rien n'est encore affiché.
  const prevKey = useRef<string | undefined>(undefined);
  const [switches, setSwitches] = useState(0);
  useEffect(() => {
    if (!accounts.state) return;
    if (prevKey.current !== undefined && prevKey.current !== activeKey) {
      setSwitches((n) => n + 1);
      setFriend(null);
      setMatch(null);
    }
    prevKey.current = activeKey;
  }, [accounts.state, activeKey]);
  const player = usePlayer(bridge, friend, playerUsed, accountMe);
  const [searchUsed, setSearchUsed] = useState(false);
  // Amis suivis, relus à chaque ouverture de la recherche (ils y passent en premier).
  const [followed, setFollowed] = useState<RiotId[]>([]);
  // Collection : noms et images seulement, sans rien lire du joueur.
  const [catalogUsed, setCatalogUsed] = useState(usesCatalog(initialTab));
  useEffect(() => {
    if (usesCatalog(tab)) setCatalogUsed(true);
  }, [tab]);
  const catalog = useCatalog(bridge, playerUsed || searchUsed || catalogUsed, state?.patch);
  // Onglet d'ouverture choisi dans les réglages, tant que rien d'autre n'a été demandé.
  useEffect(() => {
    if (initialTab !== "home") return;
    let alive = true;
    bridge
      .getSettings()
      .then((s) => {
        const wanted = startTab(s.startTab);
        if (!alive || !wanted || wanted === "home") return;
        setTab((current) => (current === "home" ? wanted : current));
        if (usesPlayer(wanted)) setPlayerUsed(true);
      })
      .catch((err: unknown) => console.error("get_settings", err));
    return () => {
      alive = false;
    };
  }, [bridge, initialTab]);
  // L'historique suit l'écran affiché, après rendu : « chercher puis ouvrir » ne fait qu'une entrée.
  const [history, setHistory] = useState(() => navHistory.start({ tab: initialTab, championId: null, friend: null }));
  useEffect(() => {
    const record = amend.current ? navHistory.replace : navHistory.push;
    amend.current = false;
    setHistory((h) => record(h, { tab, championId, championRole, friend, match, opponentId, view }));
  }, [tab, championId, championRole, friend, match, opponentId, view]);
  const [reloads, setReloads] = useState(0);
  const shownTab = useRef(tab);
  shownTab.current = tab;
  // Seul un joueur que le serveur a trouvé entre dans les recherches récentes.
  useEffect(() => {
    const p = player.profile;
    // Mon propre profil n'est pas une recherche.
    if (player.me && friend && sameId(player.me.riotId, friend)) return;
    if (player.status === "ready" && friend && p && sameId(p, friend)) addRecent(p);
  }, [player.status, player.profile, player.me, friend]);

  useEffect(() => {
    // Un évènement `hpl://state` est toujours plus récent que la réponse de
    // `getState` : celle-ci n'est appliquée que si aucun évènement n'est arrivé.
    let gotEvent = false;
    let active = true;
    const stop = bridge.onState((s) => {
      gotEvent = true;
      setState(s);
    });
    bridge
      .getState()
      .then((s) => {
        if (active && !gotEvent) setState(s);
      })
      .catch((err: unknown) => console.error("get_state indisponible", err));
    return () => {
      active = false;
      stop();
    };
  }, [bridge]);

  // Bascule automatique : entrer en sélection de champion ouvre la Sélection (même
  // depuis un autre écran : c'est le moment où l'import et les stats comptent) ;
  // en sortir fait disparaître son onglet et ramène à l'Accueil seulement si on
  // est encore dessus, pour ne pas arracher quelqu'un qui est parti lire son Profil ou ses Réglages.
  const onTab = (t: Tab) => {
    // Changer d'écran referme la partie ouverte : « Historique » montre la liste.
    setMatch(null);
    setView(null);
    // Entre les vues du Comparateur, le duel affiché reste.
    if (t !== tab && !(t === "matchups" && tab === "compare") && t !== "compare") setOpponentId(null);
    // L'Accueil montre toujours mon profil : l'ami cherché n'y suit pas.
    if (t === "home") setFriend(null);
    // Un écran demandé (clic ou bascule) n'est plus « venu tout seul ».
    autoLive.current = false;
    if (usesPlayer(t)) setPlayerUsed(true);
    // Revenir sur Profil depuis Réglages relit « Mon Riot ID ».
    if (usesPlayer(t) && tab === "settings" && !friend) player.reload();
    setTab(t);
  };
  // Précédent / suivant : réaffiche l'entrée telle quelle, sans les effets de `onTab`.
  const go = (h: typeof history) => {
    const entry = navHistory.current(h);
    autoLive.current = false;
    if (usesPlayer(entry.tab)) setPlayerUsed(true);
    if (usesPlayer(entry.tab) && tab === "settings" && !entry.friend) player.reload();
    setHistory(h);
    setTab(entry.tab);
    setChampionId(entry.championId);
    setChampionRole(entry.championRole ?? null);
    setFriend(entry.friend);
    setMatch(entry.match ?? null);
    setOpponentId(entry.opponentId ?? null);
    setView(entry.view ?? null);
  };
  const renewing = useRef(false);
  // L'écran reste monté : ses lectures repartent, ce qu'il montre attend la réponse.
  const screenBridge = useMemo(() => (reloads === 0 ? bridge : rereading(bridge)), [bridge, reloads]);
  const reload = () => {
    // Les Réglages ne se rechargent pas : la saisie non enregistrée serait perdue.
    if (tab === "settings") return;
    // Une relecture du profil à la fois : la suivante ramènerait l'ancienne réponse.
    if (renewing.current) return;
    // « Recharger » redemande aussi ce qui était encore récent.
    const again = () => {
      bridge.expire?.();
      setReloads((n) => n + 1);
    };
    // Profil déjà lu : le serveur relit d'abord rang et parties, puis l'écran.
    if (usesPlayer(tab) && tab !== "live" && player.status === "ready" && player.profile && player.renew) {
      renewing.current = true;
      void player.renew().then(() => {
        renewing.current = false;
        // Écran quitté entre-temps : rien à remonter.
        if (shownTab.current === tab) again();
      });
      return;
    }
    // En cours n'a besoin que de la partie : le profil n'est relu que s'il manque.
    if (usesPlayer(tab) && !(tab === "live" && player.profile)) player.reload();
    again();
  };
  useAfterGame(state, () => {
    player.refresh?.();
    accounts.refresh();
  });
  // Du lancement à la reconnexion, rien ne bouge ; la sélection reste animée.
  useMotionLevel(bridge, state?.phase !== "champSelect" && inGame(state?.phase));
  // Les apparitions en cascade ne jouent qu'à l'ouverture d'un écran : ensuite
  // (tri, filtre, rafraîchissement) les lignes arrivent sans bouger.
  const screenKey = `${tab}:${championId}:${friend?.gameName}:${switches}:${match ? "m" : ""}`;
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    delete el.dataset.settled;
    const timer = setTimeout(() => (el.dataset.settled = "true"), 800);
    return () => clearTimeout(timer);
  }, [screenKey]);

  // `null` : phase inconnue (`other`) ou état absent : ni entrée ni sortie.
  const inChampSelect = state === null || typeof state.phase !== "string" ? null : state.phase === "champSelect";
  const wasChampSelect = useRef<boolean | null>(null);
  useEffect(() => {
    if (inChampSelect === null) return;
    const was = wasChampSelect.current;
    wasChampSelect.current = inChampSelect;
    if (inChampSelect && !was) onTab("selection");
    // Seul le changement de phase déclenche la bascule ; `onTab` et `tab` sont ceux de ce rendu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inChampSelect]);
  // La Sélection n'existe que pendant une sélection : après, ni onglet, ni étape
  // d'historique, ni écran. En cours et Récap, plus bas, passent devant l'Accueil.
  // Une phase inconnue ne dit rien : on garde ce qu'on savait.
  const known = state !== null && (state.lcu === "champ_select" || inChampSelect !== null);
  const lastKnown = useRef(false);
  if (known) lastKnown.current = state.lcu === "champ_select" || inChampSelect === true;
  const selecting = lastKnown.current;
  const gone = known && !selecting;
  useEffect(() => {
    if (!gone) return;
    setHistory((h) => navHistory.drop(h, "selection"));
    if (tab === "selection") onTab("home");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone, tab]);
  // La partie commence : « En cours » s'ouvre, depuis les mêmes écrans
  // automatiques (Accueil, Sélection), jamais depuis un écran choisi.
  const inPlay = state === null || typeof state.phase !== "string" ? null : state.phase === "inProgress";
  const wasInPlay = useRef(false);
  const autoLive = useRef(false);

  useEffect(() => {
    if (inPlay === null) return;
    const was = wasInPlay.current;
    wasInPlay.current = inPlay;
    if (inPlay && !was && !isTft(state?.queueId) && (tab === "home" || tab === "selection")) {
      onTab("live");
      autoLive.current = true;
    } else if (!inPlay && was && autoLive.current && tab === "live" && state?.phase !== "endOfGame") {
      // Partie quittée sans écran de fin : retour à l'Accueil.
      onTab("home");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inPlay]);
  // Fin de partie : le Récap s'ouvre seulement depuis les écrans où la bascule
  // automatique laisse l'application (Accueil, Sélection), jamais depuis un écran choisi.
  const inEndOfGame = state === null || typeof state.phase !== "string" ? null : state.phase === "endOfGame";
  const wasEndOfGame = useRef<boolean | null>(null);
  useEffect(() => {
    if (inEndOfGame === null) return;
    const was = wasEndOfGame.current;
    wasEndOfGame.current = inEndOfGame;
    if (inEndOfGame && !was && !isTft(state?.queueId) && (tab === "home" || tab === "selection" || (tab === "live" && autoLive.current))) onTab("recap");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inEndOfGame]);

  // D'où vient la page Champion : le menu et son retour suivent.
  const [fromSelection, setFromSelection] = useState(false);
  const [settingsTarget, setSettingsTarget] = useState<{ page: SettingsPage } | null>(null);
  const openSettings = (page?: SettingsPage) => {
    setSettingsTarget(page ? { page } : null);
    onTab("settings");
  };
  const screenProps = {
    state,
    player,
    catalog,
    onSearch: (id: RiotId) => {
      setView(null);
      setFriend(id);
    },
    onBack: () => setFriend(null),
    onSettings: openSettings,
    settingsTarget,
    onSettingsPage: (page: SettingsPage) => setSettingsTarget({ page }),
    ladder,
    tierTab,
    onTierTab: setTierTab,
    onLadder: setLadder,
    onOtps: (id: number) => {
      setLadder({ otp: true, only: id, query: "" });
      onTab("ladder");
    },
    view,
    onView: setView,
    championId,
    fromSelection: fromSelection && selecting,
    championRole,
    onChampion: (id: number, role?: Role) => {
      if (tab !== "champion") setFromSelection(tab === "selection");
      setChampionId(id);
      setChampionRole(role ?? null);
      // Toute ouverture repart du classé.
      onTab("champion");
    },
    onMatchups: (id: number, opponent?: number) => {
      setChampionId(id);
      onTab("matchups");
      // Après `onTab`, qui oublie l'adversaire en arrivant d'un autre écran.
      if (opponent !== undefined) setOpponentId(opponent);
    },
    opponentId,
    onOpponent: (id: number) => {
      amend.current = true;
      setOpponentId(id);
    },
    match,
    onMatch: (m: OpenMatch | null) => {
      if (m && tab !== "history") onTab("history");
      setMatch(m);
    },
    onNavigate: (id: string) => {
      const known = TABS.find((def) => def.id === id);
      if (known) onTab(known.id);
    },
  };

  const openPlayer = (id: RiotId) => {
    onTab("profile");
    setFriend(id);
  };
  // Les écrans sans image à eux gardent la dernière, presque effacée.
  const staged = tab === "home" || tab === "selection" || tab === "tierlist" || tab === "history" || tab === "champion" || tab === "live" || tab === "scout" || tab === "recap" || (tab === "profile" && friend !== null);
  useEffect(() => {
    if (!staged) setScene({ side: "veil" });
  }, [staged]);

  return (
    <AccountsContext.Provider value={accounts}>
    <FiltersProvider resetKey={`${switches}:${friend && !(player.me && sameId(player.me.riotId, friend)) ? `${friend.gameName}#${friend.tagLine}`.toLowerCase() : ""}`}>
    <div className="app">
      <Scene />
      {/* La sélection dit elle-même, dans le bloc concerné, ce qui tarde. */}
      <TopProgress activity={activity} screenKey={`${screenKey}:${reloads}`} onRetry={tab === "selection" ? undefined : reload} />
      <Header
        nav={
          <Nav
            tab={tab === "champion" && fromSelection && selecting ? "selection" : tab}
            onTab={onTab}
            selecting={selecting}
            onMyProfile={tab === "profile" && (!friend || Boolean(player.me && sameId(player.me.riotId, friend)))}
            onProfile={openPlayer}
            onLens={(id) => {
              openPlayer(id);
              setView("lens");
            }}
          />
        }
        actions={
          <>
          <FullscreenWarning onSettings={() => openSettings("overlay")} />
          <UpdateBanner />
          <StatusButton lcu={state?.lcu} onSettings={() => openSettings("server")} />
          <button type="button" className="topbar-btn" aria-label={t("tab.settings")} title={t("tab.settings")} aria-current={tab === "settings" ? "page" : undefined} onClick={() => openSettings()}>
            <Icon name="settings" size={18} />
          </button>
          <AccountCard catalog={catalog} />
          </>
        }
      >
        <TopBar
          catalog={catalog}
          canBack={navHistory.canBack(history)}
          canForward={navHistory.canForward(history)}
          onBack={() => go(navHistory.back(history))}
          onForward={() => go(navHistory.forward(history))}
          onReload={reload}
          friends={followed}
          onOpen={() => {
            setSearchUsed(true);
            bridge
              .listFriends()
              .then((list) => setFollowed(list.map((f) => f.riotId)))
              .catch((err: unknown) => console.error("list_friends", err));
          }}
          onPlayer={(id) => {
            // Même joueur redemandé (après une erreur par exemple) : on relance la requête.
            if (friend && sameId(friend, id)) player.reload();
            onTab("profile");
            setFriend(id);
          }}
          onChampion={screenProps.onChampion}
          onMatchups={screenProps.onMatchups}
        />
      </Header>
      <div className="body" ref={body}>
        <ErrorBoundary kind="page" resetKey={`${screenKey}:${reloads}`}>
          <BridgeContext.Provider value={screenBridge}>
          {TABS.filter((def) => def.id === tab).map(({ id, component: Screen }) => (
            <Screen key={`${id}:${switches}`} {...screenProps} />
          ))}
          </BridgeContext.Provider>
        </ErrorBoundary>
        <FirstRun state={state} catalog={catalog} />
      </div>
    </div>
    </FiltersProvider>
    </AccountsContext.Provider>
  );
}
