// Jeu d'icônes HPL, dessiné pour l'application : grille 24, trait 1,75, bouts arrondis,
// couleur du texte. Toujours décoratives : le libellé est porté par l'élément qui les contient.
import type { ReactNode } from "react";

const ICONS = {
  dashboard: (
    <>
      <rect x="3" y="3" width="8" height="10" rx="2" />
      <rect x="13" y="3" width="8" height="6" rx="2" />
      <rect x="13" y="11" width="8" height="10" rx="2" />
      <rect x="3" y="15" width="8" height="6" rx="2" />
    </>
  ),
  tierlist: (
    <>
      <rect x="3" y="4" width="4" height="4" rx="1" />
      <rect x="3" y="10" width="4" height="4" rx="1" />
      <rect x="3" y="16" width="4" height="4" rx="1" />
      <path d="M11 6h10M11 12h7M11 18h4" />
    </>
  ),
  trophy: <path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H4.5v1A3.5 3.5 0 0 0 8 10.5M16 6h3.5v1a3.5 3.5 0 0 1-3.5 3.5M12 13v4M9.5 17h5v3h-5zM7.5 20h9" />,
  swords: <path d="M4 4h3l10 10M4 4v3l10 10M20 4h-3L7 14M20 4v3L10 17M13 18l5-5M15.500 15.5L20 20M6 13l5 5M8.5 15.5L4 20" />,
  live: (
    <>
      <circle cx="12" cy="12" r="2.5" fill="currentColor" />
      <path d="M8 8a5.700 5.700 0 0 0 0 8M16 8a5.700 5.700 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14" />
    </>
  ),
  recap: (
    <>
      <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
      <rect x="9" y="3" width="6" height="4" rx="1" />
      <path d="M8.5 14l2.500 2.500 4.500-5" />
    </>
  ),
  player: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 3.6-6.500 8-6.500s8 2.500 8 6.500" />
    </>
  ),
  history: <path d="M4 12a8 8 0 1 0 2.600-5.900L4 8.500M4 4v4.500h4.500M12 8v4.500l3 2" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="6.500" />
      <circle cx="12" cy="12" r="2.500" />
      <path d="M12 2.500v3M12 18.500v3M2.500 12h3M18.500 12h3M5.300 5.300l2.100 2.100M16.600 16.600l2.100 2.100M5.300 18.700l2.100-2.100M16.600 7.400l2.100-2.100" />
    </>
  ),
  champion: <path d="M5 21v-9a7 7 0 0 1 14 0v9h-4.500v-6h-5v6zM12 5V2.500M9 11h6" />,
  back: <path d="M19 12H5M11 6l-6 6 6 6" />,
  forward: <path d="M5 12h14M13 6l6 6-6 6" />,
  reload: <path d="M19.500 9.500A8 8 0 1 0 20 12M20 4v6h-6" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M20.500 20.500l-4.600-4.600" />
    </>
  ),
  collapse: <path d="M12 6l-6 6 6 6M18 6l-6 6 6 6" />,
  expand: <path d="M6 6l6 6-6 6M12 6l6 6-6 6" />,
  more: <path d="M7 6l5 5 5-5M7 13l5 5 5-5" />,
  watch: (
    <>
      <path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  open: <path d="M7 17L17 7M8 7h9v9" />,
  // Voies : des symboles de jeu à nous, sans rapport avec les pictogrammes officiels.
  allRoles: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="1.500" />
      <rect x="13" y="4" width="7" height="7" rx="1.500" />
      <rect x="4" y="13" width="7" height="7" rx="1.500" />
      <rect x="13" y="13" width="7" height="7" rx="1.500" />
    </>
  ),
  top: <path d="M12 3l8 3v6c0 4.500-3.200 7.700-8 9-4.800-1.300-8-4.500-8-9V6z" />,
  jungle: <path d="M5 19C4 10 10 4 20 4c0 10-6 16-15 15zM4 20l10-10" />,
  mid: <path d="M13 3L5 14h6l-1 7 8-11h-6z" />,
  adc: (
    <>
      <circle cx="12" cy="12" r="7" />
      <path d="M12 2v5M12 17v5M2 12h5M17 12h5" />
    </>
  ),
  support: <path d="M12 20s-8-4.700-8-10.500A4.300 4.300 0 0 1 12 7a4.300 4.300 0 0 1 8 2.500C20 15.300 12 20 12 20z" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICONS;

export default function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={className ? `icon-svg ${className}` : "icon-svg"}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICONS[name]}
    </svg>
  );
}
