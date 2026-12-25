import type { CSSProperties } from "react";
import { completeSkillPath } from "../format";
import { t } from "../i18n";
import type { Ability } from "../generated/Ability";
import type { Skill } from "../generated/Skill";
import Pic from "./Pic";

interface Props {
  prefix: Skill[];
  maxOrder: [Skill, Skill, Skill];
  /** Sorts du champion : leur icône ouvre chaque ligne. */
  kit?: readonly Ability[];
}

const KEYS: Skill[] = ["Q", "W", "E", "R"];

export default function SkillGrid({ prefix, maxOrder, kit = [] }: Props) {
  const path = completeSkillPath(prefix, maxOrder);
  return (
    <div>
      <div className="skills-head">
        <span className="label">{t("build.skills")}</span>
        <span className="skills-order">{maxOrder.join(" › ")}</span>
      </div>
      <div className="skills" role="img" aria-label={t("skills.aria", { path: path.join(" ") })}>
        {KEYS.map((k) => (
          <div className="skill-row" key={k}>
            <span>
              <SkillIcon ability={kit.find((a) => a.key === k)} />
              {k}
            </span>
            {path.map((s, i) => (
              <div
                key={i}
                className={s === k ? (k === "R" ? "cell on r" : "cell on") : "cell"}
                style={s === k ? ({ "--i": i } as CSSProperties) : undefined}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function SkillIcon({ ability }: { ability: Ability | undefined }) {
  return <Pic src={ability?.image} title={ability?.name} />;
}
