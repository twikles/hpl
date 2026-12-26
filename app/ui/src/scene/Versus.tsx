import type { ReactNode, Ref } from "react";
import Art from "../components/home/dash/Art";

export interface VersusSide {
  /** `null` : rien de choisi. */
  art: string | null;
  name: string;
  /** Sous le nom : voie, rang… */
  sub?: ReactNode;
  /** La moitié entière ouvre le choix du champion. */
  pick?: { ref: Ref<HTMLButtonElement>; label: string; onClick(): void };
}

/** Deux champions face à face, sur toute la largeur : la tête des écrans qui comparent. */
export default function Versus({ sides, children }: { sides: readonly [VersusSide, VersusSide]; children?: ReactNode }) {
  return (
    <div className="vs">
      {sides.map((s, i) => (
        <div key={i} className={s.art ? "vs-side" : "vs-side empty"}>
          {s.art ? (
            <Art key={s.art} src={s.art} />
          ) : (
            <span className="vs-plus" aria-hidden="true">
              +
            </span>
          )}
          {s.pick && <button ref={s.pick.ref} type="button" className="vs-pick" aria-label={s.pick.label} aria-haspopup="dialog" onClick={s.pick.onClick} />}
          <div className="vs-name">
            <strong aria-hidden={s.pick ? true : undefined}>{s.name}</strong>
            {s.sub}
          </div>
        </div>
      ))}
      {children && <div className="vs-mid">{children}</div>}
    </div>
  );
}
