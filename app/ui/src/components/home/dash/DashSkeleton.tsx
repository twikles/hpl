// Premier affichage : chaque bloc a déjà sa forme. Le message d'attente est dit
// une seule fois, dans l'en-tête.

const Fill = () => <span className="skel fill" />;
const many = (n: number) => Array.from({ length: n }, (_, i) => i);

export function TilesSkeleton() {
  return (
    <ul className="dtiles" aria-hidden="true">
      {many(8).map((i) => (
        <li key={i}>
          <Fill />
        </li>
      ))}
    </ul>
  );
}

/** Colonne de droite : parties, champions, voies. */
export function SideSkeleton() {
  return (
    <>
      <div className="dmatch-col" aria-hidden="true">
        <ul className="dmatches">
          {many(6).map((i) => (
            <li key={i}>
              <Fill />
            </li>
          ))}
        </ul>
      </div>
      <section className="dbox dperf" aria-hidden="true">
        <Fill />
      </section>
      <section className="dlanes-box" aria-hidden="true">
        <ul className="dlanes">
          {many(5).map((i) => (
            <li key={i}>
              <Fill />
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
