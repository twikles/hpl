import type { TierGrade } from "../../generated/TierGrade";

/** Grade en écusson hexagonal (la forme des blasons HPL) ; la lettre reste du texte. */
export default function Grade({ grade }: { grade: TierGrade }) {
  return <span className={`tl-grade g-${grade.toLowerCase()}`}>{grade}</span>;
}
