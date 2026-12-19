import type { Catalog } from "../../generated/Catalog";
import type { MatchParticipant } from "../../generated/MatchParticipant";
import { t } from "../../i18n";
import { thousands } from "../../profile-format";

/** Affiché à la place d'une valeur inconnue (partie stockée avant l'ajout des champs). */
export const UNKNOWN = "—";

/**
 * Les champs étendus valent 0 / faux / vide sur un ancien corps de partie : un
 * zéro n'y est donc pas fiable. Une page de runes, un score de vision ou des
 * dégâts subis non nuls prouvent que le corps les contient. Faux négatif rare,
 * assumé : si les runes n'ont pas été extraites et que vision, dégâts subis et
 * soins valent vraiment 0, la ligne s'affiche en tirets.
 */
export function hasExtended(p: MatchParticipant): boolean {
  return (
    p.perks.length > 0 ||
    p.primaryStyle > 0 ||
    p.visionScore > 0 ||
    p.wardsPlaced > 0 ||
    p.damageTaken > 0 ||
    p.healing > 0
  );
}

function Group({ title, rows }: { title: string; rows: [string, string][] }) {
  return (
    <section className="ext-group">
      <h4 className="label">{title}</h4>
      <dl>
        {rows.map(([name, value]) => (
          <div key={name} className="ext-row">
            <dt>{name}</dt>
            <dd className="mono">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function RuneList({ ids, catalog }: { ids: number[]; catalog: Catalog | null }) {
  return (
    <>
      {ids.map((id, i) => (
        <span key={i} className="ext-rune">
          {catalog?.runeNames[id] ?? `#${id}`}
        </span>
      ))}
    </>
  );
}

interface Props {
  player: MatchParticipant;
  catalog: Catalog | null;
}

/** Stats étendues d'un joueur : vision, encaissement, objectifs, combat, runes. */
export default function ExtendedStats({ player: p, catalog }: Props) {
  const known = hasExtended(p);
  const n = (v: number) => (known ? thousands(v) : UNKNOWN);
  const flag = (v: boolean, assist = false) =>
    !known ? UNKNOWN : v ? t("extstats.yes") : assist ? t("extstats.assist") : t("extstats.no");
  const style = (id: number) => (id > 0 ? (catalog?.runeNames[id] ?? `#${id}`) : UNKNOWN);
  const runes = known && p.perks.length > 0;
  return (
    <div className="ext-stats" aria-label={t("extstats.title")} role="group">
      <Group
        title={t("extstats.vision")}
        rows={[
          [t("extstats.visionScore"), n(p.visionScore)],
          [t("extstats.wardsPlaced"), n(p.wardsPlaced)],
          [t("extstats.wardsKilled"), n(p.wardsKilled)],
          [t("extstats.controlWards"), n(p.controlWardsPlaced)],
        ]}
      />
      <Group
        title={t("extstats.tank")}
        rows={[
          [t("extstats.damageTaken"), n(p.damageTaken)],
          [t("extstats.damageMitigated"), n(p.damageMitigated)],
          [t("extstats.healing"), n(p.healing)],
          [t("extstats.healsOnAllies"), n(p.healsOnAllies)],
        ]}
      />
      <Group
        title={t("extstats.objectives")}
        rows={[
          [t("extstats.objectiveDamage"), n(p.objectiveDamage)],
          [t("extstats.turretDamage"), n(p.turretDamage)],
          [t("extstats.turrets"), n(p.turretsDestroyed)],
          [t("extstats.inhibitors"), n(p.inhibitorsDestroyed)],
          [t("extstats.dragons"), n(p.dragons)],
          [t("extstats.barons"), n(p.barons)],
        ]}
      />
      <Group
        title={t("extstats.combat")}
        rows={[
          [t("extstats.doubles"), n(p.doubleKills)],
          [t("extstats.triples"), n(p.tripleKills)],
          [t("extstats.quadras"), n(p.quadraKills)],
          [t("extstats.pentas"), n(p.pentaKills)],
          [t("extstats.largestMulti"), n(p.largestMultiKill)],
          [t("extstats.firstBlood"), flag(p.firstBlood, p.firstBloodAssist)],
          [t("extstats.firstTower"), flag(p.firstTower)],
        ]}
      />
      <section className="ext-group ext-runes">
        <h4 className="label">{t("extstats.runes")}</h4>
        {runes ? (
          <dl>
            <div className="ext-row">
              <dt>{style(p.primaryStyle)}</dt>
              <dd>
                <RuneList ids={p.perks.slice(0, 4)} catalog={catalog} />
              </dd>
            </div>
            <div className="ext-row">
              <dt>{style(p.secondaryStyle)}</dt>
              <dd>
                <RuneList ids={p.perks.slice(4, 6)} catalog={catalog} />
              </dd>
            </div>
            {p.statShards.length > 0 && (
              <div className="ext-row">
                <dt>{t("extstats.shards")}</dt>
                <dd>
                  <RuneList ids={p.statShards} catalog={catalog} />
                </dd>
              </div>
            )}
          </dl>
        ) : (
          <p className="mono">{UNKNOWN}</p>
        )}
      </section>
    </div>
  );
}
