import { tip } from "../../ui/Tips";

/** Une précision gardée à portée sans occuper l'écran : un « ? » dont le texte sort en info-bulle. */
export default function Info({ text }: { text: string }) {
  return (
    <span className="tl-help" {...tip(text)} aria-label={text} role="img" tabIndex={0}>
      ?
    </span>
  );
}
