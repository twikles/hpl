/**
 * Thème clair : theme.css est réécrit avec ses couleurs converties, puis ses jetons
 * sont redéfinis. Même feuille, même cascade ; rien n'est chargé en thème sombre.
 */
export const LIGHT_TOKENS: Readonly<Record<string, string>> = {
  "--bg": "#f2f2f6",
  "--panel": "#ffffff",
  "--panel2": "#ececf2",
  "--line": "#dddde6",
  "--line2": "#c6c6d2",
  "--rose": "#a3394b",
  "--ok": "#416817",
  "--warn": "#7d4f03",
  "--bad": "#ae1421",
  "--mom-line": "#aab3e8",
  "--field-line": "#77738a",
  "--cell": "#ffffff",
  "--page": "#f8f8fa",
  "--win-bg": "#e5e9ff",
  "--win-line": "#b4bdf0",
  "--loss-bg": "#fbe8ec",
  "--loss-line": "#e3a7b4",
  "--text": "#1c1b22",
  "--text2": "#3d3b48",
  "--muted": "#575366",
  "--acc": "#3b47a8",
  "--acc-btn": "#4a55c9",
  "--tab-on": "#e1e4f8",
  "--tab-on-text": "#222a6b",
  "--row": "#ffffff",
  "--on-acc": "#ffffff",
  "--acc-06": "rgba(59, 71, 168, 0.07)",
  "--acc-12": "rgba(59, 71, 168, 0.12)",
  "--acc-20": "rgba(59, 71, 168, 0.2)",
  "--acc-35": "rgba(59, 71, 168, 0.35)",
  "--hi": "rgba(20, 20, 40, 0.03)",
  "--hi2": "rgba(20, 20, 40, 0.05)",
  "--bg-72": "rgba(242, 242, 246, 0.82)",
  "--panel-80": "rgba(255, 255, 255, 0.85)",
  "--shadow": "0 1px 2px rgba(20, 20, 40, 0.08), 0 10px 28px -14px rgba(20, 20, 40, 0.25)",
};

/** Zones posées sur une illustration : elles restent sombres, texte clair. */
const ART_BOXES = [".dhero", ".dspot", ".dmoment-big", ".recap-head", ".sx-card", ".pg-hero", ".pg-map-box", ".hc-art"];
/** Règles de ce qui vit dans ces zones sous un autre nom : laissées telles quelles aussi. */
const ON_ART = [...ART_BOXES, ".dtile", ".droles", ".dmoment-res", ".dmoment-time", ".dmoment-text", ".dmoment-line", ".sx-name", ".sx-tier"];
const onArt = (selector: string) => ON_ART.some((name) => selector.includes(name));

const COLOR = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g;

type Rgba = [number, number, number, number];

function parse(color: string): Rgba {
  if (color.startsWith("#")) {
    const hex = color.length <= 5 ? [...color.slice(1)].map((c) => c + c).join("") : color.slice(1);
    const at = (i: number) => parseInt(hex.slice(i, i + 2), 16);
    return [at(0), at(2), at(4), hex.length === 8 ? at(6) / 255 : 1];
  }
  const [r = 0, g = 0, b = 0, a = 1] = color.slice(color.indexOf("(") + 1, -1).split(/[,/\s]+/).filter(Boolean).map(Number);
  return [r, g, b, a];
}

function toHsl([r, g, b]: Rgba): [number, number, number] {
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const max = Math.max(x, y, z);
  const min = Math.min(x, y, z);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === x ? ((y - z) / d + 6) % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
  return [h * 60, s, l];
}

function write(h: number, s: number, l: number, a: number): string {
  const k = (n: number) => (n + h / 30) % 12;
  const f = (n: number) => Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
  const [r, g, b] = [f(0), f(8), f(4)];
  if (a < 1) return `rgba(${r}, ${g}, ${b}, ${a})`;
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** Saturation à partir de laquelle une couleur « dit » quelque chose (rouge, or, vert…). */
const VIVID = 0.45;

/** Texte et traits : ce qui était clair devient sombre, la teinte reste. */
function ink(color: string): string {
  const [h, s, l] = toHsl(parse(color));
  const a = parse(color)[3];
  if (l < 0.45) return color;
  // Jaunes et verts paraissent plus clairs qu'ils ne sont : plus sombres encore.
  const top = h > 35 && h < 200 ? 0.25 : 0.38;
  return s >= VIVID ? write(h, s, Math.min(l, top), a) : write(h, s, Math.max(0.12, 1 - l), a);
}

/** Fonds et bordures : les surfaces sombres s'éclaircissent. */
function surface(color: string): string {
  const [h, s, l] = toHsl(parse(color));
  const a = parse(color)[3];
  // Voile clair translucide : il devient un voile sombre.
  if (a < 1 && l > 0.6 && s < VIVID) return write(h, s, 1 - l, a);
  if (l >= 0.4) return color;
  return write(h, s, 1 - l * 0.6, a);
}

/** Fond coloré qui reste : le texte posé dessus garde sa couleur. */
const keepsInk = (body: string) =>
  [...body.matchAll(/background(?:-color)?:([^;]+)/g)].some(([, value]) =>
    (value!.match(COLOR) ?? []).some((c) => {
      const rgba = parse(c);
      const [, s, l] = toHsl(rgba);
      return rgba[3] >= 0.9 && s >= VIVID && l >= 0.3;
    }),
  );

function rule(body: string): string {
  const keep = keepsInk(body);
  return body.replace(/(^|;)(\s*)([-a-z0-9]+)(\s*:)([^;]*)/g, (all, start: string, space: string, prop: string, colon: string, value: string) => {
    // Les ombres restent ; les masques ne sont pas des couleurs affichées.
    if (/shadow|mask|filter/.test(prop)) return all;
    const convert = /^(background|border|outline)/.test(prop) ? surface : keep ? null : ink;
    return convert ? start + space + prop + colon + value.replace(COLOR, convert) : all;
  });
}

/** Réécrit les couleurs des règles d'une feuille (blocs `@media` compris). */
export function lighten(css: string): string {
  let out = "";
  let at = 0;
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  while (at < source.length) {
    const open = source.indexOf("{", at);
    if (open < 0) break;
    let depth = 1;
    let end = open + 1;
    for (; end < source.length && depth > 0; end += 1) depth += source[end] === "{" ? 1 : source[end] === "}" ? -1 : 0;
    const head = source.slice(at, open);
    const body = source.slice(open + 1, end - 1);
    const selector = head.trim();
    const next = selector.startsWith("@media") || selector.startsWith("@container") || selector.startsWith("@supports") ? lighten(body) : selector.startsWith("@") || selector === ":root" || onArt(selector) ? body : rule(body);
    out += `${head}{${next}}`;
    at = end;
  }
  return out + source.slice(at);
}

const declare = (tokens: Iterable<readonly [string, string]>) => [...tokens].map(([name, value]) => `${name}: ${value};`).join(" ");

export function lightSheet(css: string): string {
  const dark = /:root\s*\{([^}]*)\}/.exec(css.replace(/\/\*[\s\S]*?\*\//g, ""))?.[1] ?? "";
  const art = ART_BOXES.join(", ");
  return `${lighten(css)}
:root { ${declare(Object.entries(LIGHT_TOKENS))} color-scheme: light; }
:is(${art}) {${dark} color: var(--text); color-scheme: dark; }
img.role-pos { filter: grayscale(1) brightness(0.3); }
[aria-pressed="true"] img.role-pos { filter: grayscale(1) brightness(1.7); }
:is(.cp-roles, .sx-roles) [aria-pressed="true"] img.role-pos { filter: grayscale(1) brightness(0.3); }
:is(${art}) img.role-pos { filter: grayscale(1) brightness(1.5); }
:is(${art}) [aria-pressed="true"] img.role-pos { filter: grayscale(1) brightness(0.3); }`;
}
