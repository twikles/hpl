/** Une petite carte à coller ailleurs (Discord…), dessinée sans dépendance. */
export interface ImageCard {
  title: string;
  subtitle?: string;
  /** Portrait (Data Dragon) ; omis s'il ne se charge pas. */
  image?: string;
  rows: [label: string, value: string][];
}

const WIDTH = 640;
const PAD = 28;
const HEAD = 112;
const ROW = 34;
const PORTRAIT = 64;
const IMAGE_WAIT_MS = 2_000;

/** `crossOrigin` : sans accord du serveur d'images, l'image échoue au lieu de rendre le canevas illisible. */
const load = (src: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = setTimeout(() => resolve(null), IMAGE_WAIT_MS);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });

export async function renderCard(card: ImageCard): Promise<Blob> {
  const portrait = card.image ? await load(card.image) : null;
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEAD + card.rows.length * ROW + PAD * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  // Les couleurs du thème affiché.
  const css = getComputedStyle(document.documentElement);
  const color = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const text = color("--text", "#e8e6ef");
  const muted = color("--muted", "#928ea0");
  const accent = color("--acc", "#a9b4ff");
  const family = color("--ui", "monospace");
  const font = (size: number, weight = 500) => `${weight} ${size}px ${family}`;

  ctx.fillStyle = color("--page", "#111114");
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 6, canvas.height);

  let x = PAD;
  if (portrait) {
    ctx.drawImage(portrait, PAD, PAD, PORTRAIT, PORTRAIT);
    x += PORTRAIT + 16;
  }
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillStyle = text;
  ctx.font = font(28, 800);
  ctx.fillText(card.title, x, PAD + 30, WIDTH - x - PAD);
  if (card.subtitle) {
    ctx.fillStyle = muted;
    ctx.font = font(15);
    ctx.fillText(card.subtitle, x, PAD + 56, WIDTH - x - PAD);
  }
  card.rows.forEach(([label, value], i) => {
    const y = HEAD + PAD + i * ROW + 6;
    ctx.fillStyle = muted;
    ctx.font = font(15);
    ctx.textAlign = "left";
    ctx.fillText(label, PAD, y, 150);
    ctx.fillStyle = text;
    ctx.font = font(16, 700);
    ctx.fillText(value, PAD + 165, y, WIDTH - PAD * 2 - 165);
  });
  ctx.fillStyle = accent;
  ctx.font = font(13, 800);
  ctx.textAlign = "right";
  ctx.fillText("HPL", WIDTH - PAD, canvas.height - 12);

  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("png"))), "image/png"));
}

/** La promesse est passée telle quelle : le presse-papiers exige le clic encore « frais ». */
export const copyCard = (card: ImageCard) => navigator.clipboard.write([new ClipboardItem({ "image/png": renderCard(card) })]);
