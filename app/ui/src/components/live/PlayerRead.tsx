// Lecture d'un joueur : une ou deux phrases tirées de ses étiquettes (chiffre au
// survol et au clavier) et sa forme récente. La présentation vit ici et dans
// `player-read.css` ; le calcul est entièrement fait par le serveur.
import { useId } from "react";
import type { LivePlayerTags } from "../../generated/LivePlayerTags";
import type { LiveTag } from "../../generated/LiveTag";
import type { TagKind } from "../../generated/TagKind";
import { count } from "../../format";
import { numberFormat, plural, t, type TKey } from "../../i18n";
import "./player-read.css";

export interface Part {
  text: string;
  tip?: string;
}

const KINDS: Record<TagKind, true> = {
  on_fire: true, tilt: true, revenge: true, old_friend: true, tourist: true, at_home: true,
  insomniac: true, first_blood: true, team_player: true, loner: true, reaper: true,
  demolisher: true, in_the_dark: true, marathoner: true, sprinter: true,
};

/** Sous ce nombre de parties, pas de taux de victoire. */
const RATE_FROM = 5;

/** « [Chez lui] sur {champion} » : le mot entre crochets porte le chiffre. */
function clause(tag: LiveTag, champion: string): Part[] {
  const params = { champion, n: count(tag.value), v: numberFormat({ maximumFractionDigits: 1 }).format(tag.value), games: count(tag.games) };
  const [before = "", word = "", after = ""] = t(`tag.${tag.kind}` as TKey, params).split(/[[\]]/);
  const tip = t(`tagTip.${tag.kind}` as TKey, params);
  return [{ text: before }, { text: word, tip }, { text: after }].filter((p) => p.text);
}

const firstLetter = (parts: Part[], to: (c: string) => string): Part[] =>
  parts.map((p, i) => (i ? p : { ...p, text: to(p.text.slice(0, 1)) + p.text.slice(1) }));

/** Deux phrases au plus : les deux premières étiquettes ensemble, la suite à part.
 * Une étiquette d'un serveur plus récent est ignorée. */
export function sentences(tags: LiveTag[], champion: string): Part[][] {
  const clauses = tags.filter((tag) => KINDS[tag.kind]).map((tag) => clause(tag, champion));
  const [one, two, ...rest] = clauses;
  const joined = one && two ? [...one, { text: t("read.and") }, ...firstLetter(two, (c) => c.toLowerCase())] : one;
  return [joined, ...rest]
    .filter((s): s is Part[] => !!s)
    .map((s) => [...firstLetter(s, (c) => c.toUpperCase()), { text: "." }]);
}

function Word({ text, tip }: Required<Part>) {
  const id = useId();
  return (
    <span className="read-term">
      <span className="read-word" tabIndex={0} aria-describedby={id} onKeyDown={(e) => e.key === "Escape" && e.currentTarget.blur()}>
        {text}
      </span>
      <span role="tooltip" id={id} className="read-tip">
        {tip}
      </span>
    </span>
  );
}

function Form({ read }: { read: LivePlayerTags }) {
  if (!read.games) return null;
  const won = read.form.filter(Boolean).length;
  const label = t(plural(won) ? "read.form" : "read.formOne", { n: read.form.length, wins: won });
  return (
    <span className="read-form">
      {/* La plus ancienne à gauche ; la hauteur, pas la couleur, dit le résultat. */}
      <span role="img" aria-label={label} className="read-bars">
        {[...read.form].reverse().map((win, i) => (
          <span key={i} className={win ? "win" : "loss"} />
        ))}
      </span>
      <span className="muted">
        {read.games >= RATE_FROM
          ? t("read.rate", { rate: Math.round((read.wins * 100) / read.games), games: count(read.games) })
          : t(plural(read.games) ? "read.games" : "read.gamesOne", { games: count(read.games) })}
      </span>
    </span>
  );
}

export default function PlayerRead({ read, champion }: { read: LivePlayerTags; champion: string }) {
  const text = sentences(read.tags, champion);
  if (!text.length && !read.games) return null;
  return (
    <span className="read">
      {text.length > 0 && (
        <span className="read-text">
          {text.map((sentence, i) => (
            <span key={i}>
              {sentence.map((part, j) => (part.tip ? <Word key={j} text={part.text} tip={part.tip} /> : part.text))}{" "}
            </span>
          ))}
        </span>
      )}
      <Form read={read} />
    </span>
  );
}
