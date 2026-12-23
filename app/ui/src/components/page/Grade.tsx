import type { TierGrade } from "../../generated/TierGrade";

/** Grade en écusson, le même partout ; la lettre reste du texte. */
export default function Grade({ grade }: { grade: TierGrade }) {
  return <span className={`tl-grade g-${grade.toLowerCase().replace("+", "plus")}`}>{grade}</span>;
}
