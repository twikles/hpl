import { useCountUp } from "../motion";

interface Props {
  value: number;
  format(n: number): string;
}

/**
 * Nombre qui compte jusqu'à sa valeur. Pendant l'animation, les lecteurs
 * d'écran n'entendent que la valeur finale.
 */
export default function AnimatedNumber({ value, format }: Props) {
  const shown = useCountUp(value);
  const final = format(value);
  const now = format(shown);
  if (now === final) return <>{final}</>;
  return (
    <>
      <span className="sr-only">{final}</span>
      <span aria-hidden="true">{now}</span>
    </>
  );
}
