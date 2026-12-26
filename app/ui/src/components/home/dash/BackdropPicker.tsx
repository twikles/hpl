import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useBridge } from "../../../bridge";
import type { Catalog } from "../../../generated/Catalog";
import type { ChampionSkin } from "../../../generated/ChampionSkin";
import { t } from "../../../i18n";
import { championImage, championName } from "../../../profile-format";
import { TAB_KEYS } from "../../../ui/keys";
import Modal from "../../../ui/Modal";
import GameIcon from "../../GameIcon";
import Icon from "../../Icon";
import { fold } from "../../tierlist/format";
import { artOf, type Backdrop } from "./backdrop";

interface Props {
  catalog: Catalog | null;
  /** `null` : automatique. */
  value: Backdrop | null;
  /** Champion montré à l'ouverture en automatique. */
  start: number | null;
  closing: boolean;
  onPick(next: Backdrop | null): void;
  onClose(): void;
}

/** Choix de l'image d'accueil : un champion à gauche, ses skins à droite, appliqué au clic. */
export default function BackdropPicker({ catalog, value, start, closing, onPick, onClose }: Props) {
  const bridge = useBridge();
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState("");
  const [champion, setChampion] = useState(value?.champion ?? start);
  const [tries, setTries] = useState(0);
  const [answer, setAnswer] = useState<{ champion: number; skins: ChampionSkin[] | null }>();

  useEffect(() => {
    if (champion === null) return;
    let live = true;
    bridge.getChampionSkins(champion).then(
      (skins) => live && setAnswer({ champion, skins }),
      (err: unknown) => {
        console.error("get_champion_skins", err);
        if (live) setAnswer({ champion, skins: null });
      },
    );
    return () => {
      live = false;
    };
  }, [bridge, champion, tries]);

  // La liste s'ouvre sur le champion montré.
  useEffect(() => {
    // Sans rien renvoyer : `scrollIntoView` rend une promesse dans les Chromium récents.
    list.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: "center" });
  }, []);

  const champions = useMemo(
    () =>
      Object.entries(catalog?.championNames ?? {})
        .map(([id, name]) => ({ id: Number(id), name, search: fold(name) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [catalog],
  );
  const wanted = fold(query);
  const found = champions.filter((c) => c.search.includes(wanted));
  // Une seule étape de tabulation pour toute la liste ; les flèches y circulent.
  const stop = found.some((c) => c.id === champion) ? champion : found[0]?.id;
  const onArrow = (e: KeyboardEvent, i: number) => {
    const to = TAB_KEYS[e.key]?.(i, found.length);
    if (to === undefined) return;
    e.preventDefault();
    list.current?.querySelectorAll("button")[to]?.focus();
  };

  const got = answer?.champion === champion ? answer : undefined;
  const looks = [{ number: 0, name: t("backdrop.base") }, ...(got?.skins ?? [])];

  return (
    <Modal label={t("backdrop.title")} closing={closing} onClose={onClose} initialFocus={search} className="hbg">
      <header>
        <h2>{t("backdrop.title")}</h2>
        <button type="button" className="hbg-auto" aria-pressed={value === null} onClick={() => onPick(null)}>
          {t("backdrop.auto")}
        </button>
        <button type="button" className="hbg-close" aria-label={t("backdrop.done")} onClick={onClose}>
          <Icon name="close" size={18} />
        </button>
      </header>
      <div className="hbg-body">
        <div className="hbg-side">
          <label className="hbg-search">
            <Icon name="search" size={16} />
            <input ref={search} type="search" value={query} placeholder={t("backdrop.search")} aria-label={t("backdrop.search")} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <ul ref={list}>
            {found.map((c, i) => (
              <li key={c.id}>
                <button type="button" aria-pressed={champion === c.id} tabIndex={c.id === stop ? 0 : -1} onKeyDown={(e) => onArrow(e, i)} onClick={() => setChampion(c.id)}>
                  <GameIcon src={championImage(catalog, c.id, "")} fallback={null} lazy />
                  {c.name}
                </button>
              </li>
            ))}
          </ul>
          {found.length === 0 && <p role="status">{t("backdrop.none")}</p>}
        </div>
        {champion !== null && (
          <div className="hbg-main">
            {got?.skins === null && (
              <p role="alert">
                {t("backdrop.failed")}
                <button type="button" className="kb" onClick={() => setTries((n) => n + 1)}>
                  {t("common.retry")}
                </button>
              </p>
            )}
            <ul className="hbg-skins" key={champion} aria-busy={!got} aria-label={t("backdrop.skins", { name: championName(catalog, champion, "") })}>
              {looks.map((s) => {
                const on = value?.champion === champion && value.skin === s.number;
                const base = artOf(catalog, { champion, skin: 0 }, "loading") ?? undefined;
                return (
                  <li key={s.number}>
                    <button type="button" aria-pressed={on} onClick={() => onPick({ champion, skin: s.number })}>
                      <GameIcon src={artOf(catalog, { champion, skin: s.number }, "loading") ?? undefined} fallback={s.number ? <GameIcon src={base} fallback={null} lazy /> : null} lazy />
                      <span>{s.name}</span>
                      {on && <Icon name="check" size={18} />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}
