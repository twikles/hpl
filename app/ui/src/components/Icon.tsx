// Jeu d'icônes HPL, dessiné pour l'application, couleur du texte : silhouettes pleines pour le
// menu et les titres, trait 1,75 à bouts arrondis pour les commandes. Toujours décoratives : le libellé est porté par l'élément qui les contient.
import type { ReactNode } from "react";

const ICONS = {
  back: <path d="M19 12H5M11 6l-6 6 6 6" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  chevronDown: <path d="M6 9l6 6 6-6" />,
  chevronRight: <path d="M9 6l6 6-6 6" />,
  pencil: <path d="M4.500 19.500l1-4L16.200 4.800a1.800 1.800 0 0 1 2.500 0l.500.500a1.800 1.800 0 0 1 0 2.500L8.500 18.500zM14 7l3 3" />,
  download: <path d="M12 4v11M7 10.500l5 5 5-5M5 20h14" />,
  check: <path d="M5 12.500l4.500 4.500L19 7" />,
  forward: <path d="M5 12h14M13 6l6 6-6 6" />,
  history: <path d="M4 12a8 8 0 1 0 2.500-5.800M4 4v4h4M12 8v4.500l3 2" />,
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
  alert: <path d="M12 4.500L2.800 20h18.400zM12 10.500v4M12 17.300v.200" />,
  sliders: <path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1M15 4.500v5M9 9.500v5M17 14.500v5" />,
  sortAsc: <path d="M4 7h5M4 12h8M4 17h11M18 19V5M15 8l3-3 3 3" />,
  sortDesc: <path d="M4 7h11M4 12h8M4 17h5M18 5v14M15 16l3 3 3-3" />,
  picture: <path d="M4 5h16v14H4zM4 16l4.500-4.500 3.500 3.500 2.500-2.500L20 17M15.500 9h.010" />,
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

/** Menu et titres de page : silhouettes pleines, dans un carré 20×20 (de 2 à 22). */
const SOLID = {
  // Deux colonnes et un axe : le comparateur.
  compare: <path d="M11 2.500h2v19h-2zM2.500 6h6.500v3.500H2.500zM4.500 11.500H9V15H4.500zM15 6h4.500v3.500H15zM15 11.500h6.500V15H15z" />,
  // Fiole : le Data Studio.
  studio: <path d="M8 2.500h8v2h-1v5.200l5.400 8.800a2 2 0 0 1-1.700 3H5.300a2 2 0 0 1-1.700-3L9 9.700V4.500H8zM11 4.500v5.800L9 13.500h6l-2-3.200V4.500z" />,
  collection: (
    <>
      <path d="M7 2.200h12a2.800 2.800 0 0 1 2.800 2.800v12h-2V5a.800.800 0 0 0-.800-.800H7z" />
      <path fillRule="evenodd" d="M4.200 6h11.600a2 2 0 0 1 2 2v11.800a2 2 0 0 1-2 2H4.200a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM10 8.800l1.500 3.100 3.400.500-2.450 2.400.600 3.400L10 16.600l-3.050 1.600.600-3.400L5.100 12.400l3.400-.500z" />
    </>
  ),
  dashboard: <path d="M12 2.300l10.200 8.800-1.300 1.500-1.400-1.200v10.100a.500.500 0 0 1-.500.500h-4.800v-6.500h-4.400V22H5a.500.500 0 0 1-.500-.500V11.400l-1.400 1.200-1.300-1.500z" />,
  tierlist: (
    <>
      <rect x="2.500" y="10.500" width="5.200" height="11" rx="1.300" />
      <rect x="9.400" y="2.500" width="5.200" height="19" rx="1.300" />
      <rect x="16.300" y="7" width="5.200" height="14.500" rx="1.300" />
    </>
  ),
  trophy: (
    <path
      fillRule="evenodd"
      d="M6.500 2.500h11v1.800h4.300v3.200a5 5 0 0 1-4.800 5 5.600 5.600 0 0 1-3.600 3v3h2.800a1 1 0 0 1 1 1v2.300H6.800v-2.300a1 1 0 0 1 1-1h2.800v-3a5.600 5.600 0 0 1-3.600-3 5 5 0 0 1-4.800-5V4.300h4.300zM4.300 6.500v1a3 3 0 0 0 2.200 2.900V6.500zM17.500 6.500v3.900a3 3 0 0 0 2.200-2.900v-1z"
    />
  ),
  eye: (
    <>
      <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z" />
      <circle cx="12" cy="12" r="2.6" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  versus: (
    <>
      <circle cx="6.5" cy="12" r="4.300" />
      <circle cx="17.500" cy="12" r="4.300" />
      <path d="M13.400 2.600h2.200L10.600 21.400H8.400z" />
    </>
  ),
  swords: (
    <>
      {[undefined, "matrix(-1 0 0 1 24 0)"].map((flip) => (
        <path key={flip ?? "left"} transform={flip} d="M2.500 2.500h3l12.200 12.200-3 3L2.500 5.500zM19 11.600l1.600 1.600-7.400 7.400-1.600-1.600zM16.300 17.700l1.400-1.400 3.500 3.500a1 1 0 0 1-1.400 1.400z" />
      ))}
    </>
  ),
  scout: (
    <>
      <circle cx="8" cy="8" r="3.700" />
      <circle cx="17" cy="9.200" r="2.900" />
      <path d="M1.500 20a6.500 6.500 0 0 1 13 0zM16.300 20h6.200a5.500 5.500 0 0 0-7.700-5.050A8 8 0 0 1 16.300 20z" />
    </>
  ),
  live: (
    <>
      <circle cx="12" cy="12" r="2.800" />
      {[undefined, "matrix(-1 0 0 1 24 0)"].map((flip) => (
        <path key={flip ?? "left"} transform={flip} d="M7.400 7.400l1.420 1.420a4.500 4.500 0 0 0 0 6.360L7.400 16.600a6.500 6.500 0 0 1 0-9.200zM4.930 4.930l1.410 1.410a8 8 0 0 0 0 11.320l-1.410 1.410a10 10 0 0 1 0-14.140z" />
      ))}
    </>
  ),
  recap: (
    <path
      fillRule="evenodd"
      d="M9 2h6a1 1 0 0 1 1 1v1h2.500A1.500 1.500 0 0 1 20 5.500v15a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 20.500v-15A1.500 1.500 0 0 1 5.500 4H8V3a1 1 0 0 1 1-1zM9.500 4.500V6h5V4.500zM7.300 13.800l1.700-1.700 2 2 4.400-4.600 1.700 1.700-6.100 6.300z"
    />
  ),
  player: (
    <>
      <circle cx="12" cy="7.200" r="5" />
      <path d="M3 21.500c0-4.800 3.900-7.700 9-7.700s9 2.900 9 7.700z" />
    </>
  ),
  history: <path fillRule="evenodd" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM10.900 6h2.200v5.400l3.900 2.300-1.100 1.900-5-3z" />,
  settings: <path fillRule="evenodd" d="M10.16 4.63L10.44 2.12L13.56 2.12L13.84 4.63L15.91 5.49L17.88 3.91L20.09 6.12L18.51 8.09L19.37 10.16L21.88 10.44L21.88 13.56L19.37 13.84L18.51 15.91L20.09 17.88L17.88 20.09L15.91 18.51L13.84 19.37L13.56 21.88L10.44 21.88L10.16 19.37L8.09 18.51L6.12 20.09L3.91 17.88L5.49 15.91L4.63 13.84L2.12 13.56L2.12 10.44L4.63 10.16L5.49 8.09L3.91 6.12L6.12 3.91L8.09 5.49zM12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8z" />,
  help: <path fillRule="evenodd" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM10.900 16.200h2.200v2.200h-2.200zM8.200 9.600a3.800 3.800 0 1 1 5.600 3.350c-.500.300-.700.600-.700 1.150v.700h-2.200v-.900c0-1.200.600-2.100 1.700-2.750a1.600 1.600 0 1 0-2.200-1.550z" />,
  champion: <path fillRule="evenodd" d="M12 2a9 9 0 0 1 9 9v11h-6.200v-3.500H9.200V22H3V11a9 9 0 0 1 9-9zM6.500 10v2.800h4.2V18h2.600v-5.2h4.2V10z" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICONS | keyof typeof SOLID;

export default function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  const solid = name in SOLID;
  return (
    <svg
      className={className ? `icon-svg ${className}` : "icon-svg"}
      viewBox={solid ? "2 2 20 20" : "0 0 24 24"}
      width={size}
      height={size}
      fill={solid ? "currentColor" : "none"}
      stroke={solid ? "none" : "currentColor"}
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {{ ...ICONS, ...SOLID }[name]}
    </svg>
  );
}
