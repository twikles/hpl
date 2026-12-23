import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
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
import { CLOSE_KEY } from "./keys";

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
  useEffect(() => {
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
  return { rank, load };
}

function rankText(rank: CachedRank | null, load: Load): string {
  // Tant que la lecture est en cours, ni « inconnu » ni « non classé » : cela clignoterait.
  if (!rank) return load === "loading" ? t("account.rankLoading") : t("account.rankUnknown");
  return rank.entry ? `${rankLabel(rank.entry.tier, rank.entry.division)} · ${rank.entry.lp} LP` : t("account.unranked");
}

function Row({ account, current, catalog, onPick, onRemove }: {
  account: LinkedAccount;
  current: boolean;
  catalog: Catalog | null;
  onPick(): void;
  onRemove(): void;
}) {
  const name = `${account.riotId.gameName}#${account.riotId.tagLine}`;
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
      <button type="button" className="acc-remove" aria-label={t("account.remove", { name })} onClick={onRemove}>
        <span aria-hidden="true">×</span>
      </button>
    </li>
  );
}

/** Carte du compte actif en bas du menu : rang, bascule, ajout et retrait de comptes liés. */
export default function AccountCard({ catalog }: { catalog: Catalog | null }) {
  const accounts = useAccounts();
  const { rank, load } = useSoloRank(accounts?.active.riotId, accounts?.active.account?.puuid, accounts?.revision ?? 0);
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const open = accounts?.pickerOpen ?? false;

  useEffect(() => {
    if (open) box.current?.querySelector<HTMLElement>("button, input")?.focus();
  }, [open]);

  // Placée au-dessus de la carte, et recalculée si la fenêtre ou le menu bouge.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const card = toggle.current?.getBoundingClientRect();
      if (!card || !box.current) return;
      box.current.style.left = `${Math.max(card.left, 8)}px`;
      box.current.style.bottom = `${window.innerHeight - card.top + 8}px`;
      box.current.style.maxHeight = `${Math.max(card.top - 16, 0)}px`;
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
  const setPickerOpen = accounts?.setPickerOpen;
  useEffect(() => {
    if (!open || !setPickerOpen) return;
    const away = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!box.current?.contains(target) && !toggle.current?.contains(target)) setPickerOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open, setPickerOpen]);

  if (!accounts) return null;
  const { active, state } = accounts;
  const list = state?.accounts ?? [];
  const close = () => {
    accounts.setPickerOpen(false);
    toggle.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key.toLowerCase() === CLOSE_KEY) {
      e.stopPropagation();
      close();
    }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const id = parseRiotId(draft);
    setInvalid(id === null);
    if (!id) return;
    if (await accounts.add(id)) setDraft("");
  };

  const account = active.account;
  const icon = account ? profileIconUrl(catalog, account.profileIconId) : undefined;
  return (
    <div className="acc" onKeyDown={onKeyDown}>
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
      {open && (
        <div ref={box} className="acc-pop" role="dialog" aria-label={t("account.list")}>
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
                  onPick={() => {
                    void accounts.switchTo(a.riotId);
                    close();
                  }}
                  onRemove={() => void accounts.remove(a.riotId)}
                />
              ))}
            </ul>
          )}
          <form onSubmit={(e) => void submit(e)}>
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
            <button type="submit" className="seg">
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
