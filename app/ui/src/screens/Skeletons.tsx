// Chargements à la forme de la page : mêmes boîtes et hauteurs que le contenu,
// pour que rien ne saute à l'arrivée. L'état est annoncé par le texte caché.
import Skel from "../components/Skeleton";

const Status = ({ label }: { label: string }) => (
  <p className="sr-only" role="status">
    {label}
  </p>
);

function Lines({ rows, height }: { rows: number; height: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skel-line" style={{ height }}>
          <Skel w={20} />
          <Skel w={height - 12} h={height - 14} />
          <Skel w="22%" />
          <Skel w="10%" style={{ marginLeft: "auto" }} />
          <Skel w="10%" />
          <Skel w="10%" />
        </div>
      ))}
    </>
  );
}

export function TierSkeleton({ label }: { label: string }) {
  return (
    <div className="tl-box skel-shape">
      <Status label={label} />
      <div className="skel-head">
        <Skel w="100%" h={10} />
      </div>
      <Lines rows={10} height={48} />
    </div>
  );
}

/** `bar` : la barre de filtres n'est pas encore là, on garde sa place. */
export function LadderSkeleton({ label, bar }: { label: string; bar: boolean }) {
  return (
    <div className="skel-shape">
      <Status label={label} />
      {bar && <Skel h={34} r={8} />}
      <div className="skel-podium">
        <Skel h={244} r={8} />
        <Skel h={244} r={8} />
        <Skel h={244} r={8} />
      </div>
      <div className="tl-box">
        <Lines rows={8} height={46} />
      </div>
    </div>
  );
}

export function ChampionSkeleton({ label }: { label: string }) {
  return (
    <div className="skel-shape skel-champion">
      <Status label={label} />
      <Skel h={50} r={8} />
      <Skel h={83} r={8} />
      <Skel h={333} r={8} />
      <Skel h={305} r={8} />
    </div>
  );
}

export function LiveSkeleton({ label }: { label: string }) {
  return (
    <div className="live-teams skel-shape">
      <Status label={label} />
      {["blue", "red"].map((side) => (
        <section key={side} className={`card live-team ${side}`} aria-hidden="true">
          <Skel w={110} />
          <ul className="live-list">
            {Array.from({ length: 5 }, (_, i) => (
              <li key={i} className="live-player">
                <Skel w={36} h={36} r={8} />
                <Skel w="40%" />
                <Skel w="20%" style={{ marginLeft: "auto" }} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
