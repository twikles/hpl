import { Fragment, type ReactNode } from "react";

/** Des faits courts côte à côte, séparés par l'espace ; les absents ne laissent pas de trou. */
export default function Facts({ of }: { of: readonly ReactNode[] }) {
  return (
    <span className="facts">
      {of.filter((x) => x !== null && x !== undefined && x !== false && x !== "").map((x, i) => (
        <Fragment key={i}>
          {i > 0 && " "}
          <span>{x}</span>
        </Fragment>
      ))}
    </span>
  );
}
