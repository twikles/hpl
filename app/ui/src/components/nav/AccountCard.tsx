import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { regionLabel } from "../home/dash/dash-data";
import { readRankCache, useAccounts, writeRankCache, type CachedRank } from "../../account";
import { useBridge } from "../../bridge";
import { initials } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { LinkedAccount } from "../../generated/LinkedAccount";
import type { RiotId } from "../../generated/RiotId";
import { t } from "../../i18n";
import { parseRiotId, profileIconUrl, rankLabel } from "../../profile-format";
import GameIcon from "../GameIcon";
import Icon from "../Icon";
import { useKeyedAction } from "../../ui/action";
import { useDismiss } from "../../ui/dismiss";
import { DIALOG_KEYS } from "../../ui/keys";
import { leaving, usePresence } from "../../ui/presence";

/** Rang solo du compte actif : profil serveur, sinon cache local marqué « non actualisé ». */
type Load = "loading" | "ready" | "failed";

function useSoloRank(
  riotId: RiotId | null | undefined,
  puuid: string | undefined,
  revision: number,
): { rank: CachedRank | null; load: Load } {
  const bridge = useBridge();
  const [rank, setRank] = useState<CachedRank | null>(null);
  const [load, setLoad] = useState<Load>("loading");
  const key = riotId ? `${riotId.gameName}#${riotId.tagLine}` : "";
  // Compte que `rank` et `load` décrivent : le rendu précède l'effet d'une image.
  const [shownKey, setShownKey] = useState(key);
  useEffect(() => {
    setShownKey(key);
    if (!riotId) {
      setRank(null);
      setLoad("ready");
      return;
    }
    let alive = true;
    setRank(readRankCache(riotId, puuid));
    setLoad("loading");
    bridge
      .getProfile(riotId.gameName, riotId.tagLine)
      .then((p) => {
        if (!alive) return;
        writeRankCache(riotId, p.solo, p.puuid);
        setRank({ entry: p.solo, atMs: Date.now() });
        setLoad("ready");
      })
      .catch((err: unknown) => {
        // Serveur injoignable : le dernier rang connu reste affiché, marqué « non actualisé ».
        console.error("carte du compte : profil", err);
        if (alive) setLoad("failed");
      });
    return () => {
      alive = false;
    };
    // `key` décrit le Riot ID.
  }, [bridge, key, revision]);
  return shownKey === key ? { rank, load } : { rank: null, load: "loading" };
}

function rankText(rank: CachedRank | null, load: Load): string {
  // Tant que la lecture est en cours, ni « inconnu » ni « non classé » : cela clignoterait.
  if (!rank) return load === "loading" ? t("account.rankLoading") : t("account.rankUnknown");
  return rank.entry ? `${rankLabel(rank.entry.tier, rank.entry.division)} · ${rank.entry.lp} LP` : t("account.unranked");
}

function Row({ account, current, catalog, busy, onPick, onRemove }: {
  account: LinkedAccount;
  current: boolean;
  catalog: Catalog | null;
  busy: boolean;
  onPick(): void;
  onRemove(): void;
}) {
  const name = `${account.riotId.gameName}#${account.riotId.tagLine}`;
  const [asking, setAsking] = useState(false);
  const cross = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  // Le focus va sur « Garder » (le choix sans risque), puis revient à la croix.
  const asked = useRef(false);
  useEffect(() => {
    if (asking) keep.current?.focus();
    else if (asked.current) cross.current?.focus();
    asked.current = asking;
  }, [asking]);

  if (asking)
    return (
      <li
        className="acc-row acc-ask"
        onKeyDown={(e) => {
          // Échap annule la question, pas la liste.
          if (DIALOG_KEYS[e.key] !== "close") return;
          e.preventDefault();
          setAsking(false);
        }}
      >
        <span>
          {t("ux.account.ask")} <strong>{name}</strong>
        </span>
        <button
          type="button"
          className="st-btn danger"
          onClick={() => {
            setAsking(false);
            onRemove();
          }}
        >
          {t("ux.account.remove")}
        </button>
        <button ref={keep} type="button" className="st-btn" onClick={() => setAsking(false)}>
          {t("ux.account.keep")}
        </button>
      </li>
    );
  return (
    <li className="acc-row">
      <button type="button" className="acc-pick" aria-current={current ? "true" : undefined} onClick={onPick}>
        <span className="acc-icon" aria-hidden="true">
          <GameIcon src={profileIconUrl(catalog, account.profileIconId)} fallback={initials(account.riotId.gameName)} />
        </span>
        <span className="acc-text">
          <span>{name}</span>
          {account.origin === "client" && <span className="muted">{t("account.fromClient")}</span>}
        </span>
      </button>
      <button ref={cross} type="button" className="acc-remove" aria-label={t("account.remove", { name })} aria-busy={busy || undefined} onClick={() => setAsking(true)}>
        <Icon name="close" size={14} />
      </button>
    </li>
  );
}

/** Carte du compte actif dans la barre du haut : rang, bascule, ajout et retrait de comptes liés. */
export default function AccountCard({ catalog }: { catalog: Catalog | null }) {
  const accounts = useAccounts();
  const { rank, load } = useSoloRank(accounts?.active.riotId, accounts?.active.account?.puuid, accounts?.revision ?? 0);
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const open = accounts?.pickerOpen ?? false;
  const pop = usePresence(open);
  const removal = useKeyedAction();
  const adding = useKeyedAction();
  const switching = useKeyedAction();

  useEffect(() => {
    if (open) box.current?.querySelector<HTMLElement>("button, input")?.focus();
  }, [open]);

  // Placée sous la carte, et recalculée si la fenêtre ou le menu bouge.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const card = toggle.current?.getBoundingClientRect();
      if (!card || !box.current) return;
      box.current.style.right = `${Math.max(window.innerWidth - card.right, 8)}px`;
      box.current.style.top = `${card.bottom + 8}px`;
      box.current.style.maxHeight = `${Math.max(window.innerHeight - card.bottom - 16, 0)}px`;
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  // Boîte non modale : un clic en dehors la ferme (le focus reste où l'utilisateur a cliqué).
  useDismiss(open, [toggle, box], () => accounts?.setPickerOpen(false));

  if (!accounts) return null;
  const { active, state } = accounts;
  const list = state?.accounts ?? [];
  const close = () => {
    accounts.setPickerOpen(false);
    toggle.current?.focus();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const id = parseRiotId(draft);
    setInvalid(id === null);
    if (id)
      adding.run(`${id.gameName}#${id.tagLine}`, async () => {
        if (await accounts.add(id)) setDraft("");
      });
  };

  const account = active.account;
  const icon = account ? profileIconUrl(catalog, account.profileIconId) : undefined;
  return (
    <div className="acc">
      <button ref={toggle} type="button" className="acc-card" aria-expanded={open} aria-haspopup="dialog" onClick={() => accounts.setPickerOpen(!open)}>
        <span className="acc-icon" aria-hidden="true">
          <GameIcon src={icon} fallback={account ? initials(account.riotId.gameName) : "?"} />
          {account && regionLabel(account.region) && <span className="acc-region">{regionLabel(account.region)}</span>}
          {account && <span className="acc-level">{account.summonerLevel}</span>}
        </span>
        <span className="acc-text">
          {account ? (
            <>
              <span className="acc-name">{account.riotId.gameName}</span>
              <span className="muted">#{account.riotId.tagLine}</span>
              <span className="sr-only">{t("account.level", { level: account.summonerLevel })}</span>
              <span className="acc-rank">
                {rankText(rank, load)}
                {load === "failed" && <span className="muted"> · {t("account.stale")}</span>}
              </span>
            </>
          ) : (
            <span className="acc-name">{active.riotId === undefined ? t("account.loading") : t("account.none")}</span>
          )}
        </span>
      </button>
      {pop.shown && (
        <div ref={box} className={pop.closing ? "acc-pop ui-closing" : "acc-pop"} role="dialog" aria-label={t("account.list")} {...leaving(pop.closing)}>
          {list.length === 0 ? (
            <p className="muted">{t("account.empty")}</p>
          ) : (
            <ul>
              {list.map((a) => (
                <Row
                  key={`${a.riotId.gameName}#${a.riotId.tagLine}`}
                  account={a}
                  catalog={catalog}
                  current={active.account === a}
                  busy={removal.busy(a.puuid)}
                  onPick={() => {
                    switching.run(a.puuid, () => accounts.switchTo(a.riotId));
                    close();
                  }}
                  onRemove={() => {
                    // La ligne va partir : le focus reste dans la liste.
                    box.current?.querySelector<HTMLElement>("input")?.focus();
                    removal.run(a.puuid, () => accounts.remove(a.riotId));
                  }}
                />
              ))}
            </ul>
          )}
          <form onSubmit={submit}>
            <label htmlFor="acc-add">{t("account.add")}</label>
            <input
              id="acc-add"
              className="text-input"
              placeholder={t("settings.riotIdPlaceholder")}
              spellCheck={false}
              autoComplete="off"
              value={draft}
              aria-invalid={invalid}
              onChange={(e) => {
                setDraft(e.target.value);
                setInvalid(false);
              }}
            />
            <button type="submit" className="seg" aria-busy={adding.any || undefined}>
              {t("account.addButton")}
            </button>
            {(invalid || accounts.error) && (
              <p role="alert" className="muted">
                {invalid ? t("search.invalid") : accounts.error}
              </p>
            )}
          </form>
        </div>
      )}
    </div>
  );
}
