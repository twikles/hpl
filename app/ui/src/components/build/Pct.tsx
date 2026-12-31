import NumberFlow from "@number-flow/react";
import { LOCALE } from "../../i18n";

const FORMAT = { style: "percent", maximumFractionDigits: 0 } as const;

/** Un pourcentage entier dont les chiffres défilent quand il change. Rien ne bouge si Windows coupe les animations. */
export default function Pct({ ratio }: { ratio: number }) {
  return <NumberFlow value={ratio} locales={LOCALE} format={FORMAT} />;
}
