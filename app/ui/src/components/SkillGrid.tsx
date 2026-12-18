import type { CSSProperties } from "react";
import { completeSkillPath } from "../format";
import type { Skill } from "../generated/Skill";

interface Props {
  prefix: Skill[];
  maxOrder: [Skill, Skill, Skill];
}

const KEYS: Skill[] = ["Q", "W", "E", "R"];

export default function SkillGrid({ prefix, maxOrder }: Props) {
  const path = completeSkillPath(prefix, maxOrder);
  return (
    <div>
      <div className="skills-head">
        <span className="label">Compétences</span>
        <span className="skills-order">{maxOrder.join(" › ")}</span>
      </div>
      <div className="skills" role="img" aria-label={`Ordre des compétences, niveaux 1 à 18 : ${path.join(" ")}`}>
        {KEYS.map((k) => (
          <div className="skill-row" key={k}>
            <span>{k}</span>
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
