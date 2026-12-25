import { useRef } from "react";

/** La dernière valeur reste affichée le temps que la suivante arrive (changement de filtre). */
export function useKept<T>(value: T | undefined, loading: boolean): T | undefined {
  const last = useRef<T>(undefined);
  if (value !== undefined) last.current = value;
  else if (!loading) last.current = undefined;
  return last.current;
}
