// Carte d'un joueur d'une partie et mise en page « deux rangées de cinq »,
// communes à l'écran de chargement et à « En cours » (styles : `.hc` dans theme.css).
import { tip } from "../../ui/Tips";
import { useId, type ReactNode } from "react";
import type { LivePlayerTags } from "../../generated/LivePlayerTags";
import { plural, t } from "../../i18n";
import GameIcon from "../GameIcon";
import { phrase, type Phrase } from "./phrase";

/** Sous ce nombre de parties connues : ni phrase ni losanges. */
const KNOWN_FROM = 5;

interface Props {
  name: string;
  /** Ouvre le profil (absent : nom non cliquable). */
  onOpen?: () => void;
  openLabel?: string;
  champion: string;
  art: string | null;
  /** Vide quand le rang n'est pas connu. */
  rank: string;
  /** `undefined` : rien de calculé (masqué, bot, pas encore lu). */
  read?: LivePlayerTags;
  me: boolean;
  /** Tutoyer sur cette carte (par défaut : la sienne). */
  self?: boolean;
  /** Nom du joueur consulté quand ce n'est pas soi. */
  other?: string;
  /** Ce que la carte ne montre pas : lu par les lecteurs d'écran et au survol. */
  hint?: string;
  details?: ReactNode;
  /** Posé sur l'illustration (note personnelle). */
  extra?: ReactNode;
}

function Line({ text, tip }: Phrase) {
  const id = useId();
  return (
    <>
      <span className="hc-said" tabIndex={0} aria-describedby={id} onKeyDown={(e) => e.key === "Escape" && e.currentTarget.blur()}>
        {text}
      </span>
      <span role="tooltip" id={id} className="hc-tip">
        {tip}
      </span>
    </>
  );
}

function Form({ form }: { form: boolean[] }) {
  const wins = form.filter(Boolean).length;
  return (
    // La plus ancienne à gauche.
    <div className="hc-form" {...tip(t("live.legend"))} role="img" aria-label={t(plural(wins) ? "read.form" : "read.formOne", { n: form.length, wins })}>
      {[...form].reverse().map((win, i) => (
        <span key={i} className={win ? "win" : "loss"} />
      ))}
    </div>
  );
}

export default function PlayerCard({ name, onOpen, openLabel, champion, art, rank, read, me, self = me, other, hint, details, extra }: Props) {
  const known = read && read.games >= KNOWN_FROM ? read : undefined;
  // Les étiquettes « déjà croisé » ne dépendent pas de l'historique du joueur.
  const said = read ? phrase(read.tags, champion, self, other) : null;
  return (
    <li className={`hc${me ? " me" : ""}`}>
      {/* Info-bulle native : la fenêtre de chargement n'a pas la couche commune, et elle est coupée en partie. */}
      <div className="hc-art" title={hint}>
        <GameIcon src={art ?? undefined} fallback={<span className="hc-noart" />} />
        <span className="sr-only">{champion}</span>
        <div className="hc-shade" />
        <div className="hc-id">
          <div className="hc-name">
            {onOpen ? (
              <button type="button" aria-label={openLabel} onClick={onOpen}>
                {name}
              </button>
            ) : (
              name
            )}
          </div>
          <div className="hc-rank">{rank || "\u00a0"}</div>
        </div>
      </div>
      {extra && <div className="hc-extra">{extra}</div>}
      <div className="hc-body">
        <p>{said && <Line {...said} />}</p>
        {known ? <Form form={known.form} /> : <div className="hc-form" />}
        {details && <div className="sr-only">{details}</div>}
      </div>
    </li>
  );
}

export interface Side {
  label: string;
  foe: boolean;
  hint?: string;
  cards: ReactNode;
  details?: ReactNode;
}

export function Versus({ sides }: { sides: Side[] }) {
  return (
    <div className="hc-board">
      {sides.map((side, i) => (
        <div key={side.label}>
          {i > 0 && <p className="hc-vs">{t("live.versus")}</p>}
          <section className={`hc-side${side.foe ? " foe" : ""}`} aria-label={side.label}>
            <h2 title={side.hint}>{side.label}</h2>
            <ul>{side.cards}</ul>
            {side.details}
          </section>
        </div>
      ))}
      <p className="sr-only">{t("live.legend")}</p>
    </div>
  );
}
