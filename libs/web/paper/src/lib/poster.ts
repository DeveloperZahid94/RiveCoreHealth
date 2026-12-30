import type { RxColor } from '@rivecore/contracts';
import { PAPER } from './pdf';
import { FACE, font, RX_COLORS, Sheet } from './rx-paper';

/** A page for the wall of a clinic: its code opens the clinic's website (docs 5.13). */
export interface Poster {
  color: RxColor;
  clinic: string;
  logo: Blob | null;
  headline: string;
  text: string;
  /** What to do, in three short steps. */
  steps: string[];
  /** The whole address, as it is in the code. */
  address: string;
}

const { width: WIDTH, height: HEIGHT } = PAPER, CARD = 316, QUIET = 4, DARK = '#000000';

/** The squares of the code, without its white edge. `Q`: it can still be read when a quarter of it is dirty or scratched. */
export async function codeOf(address: string): Promise<{ size: number; dark: (row: number, column: number) => boolean }> {
  const { create } = await import('qrcode');
  const { size, data } = create(address, { errorCorrectionLevel: 'Q' }).modules;
  return { size, dark: (row, column) => !!data[row * size + column] };
}

/** The code alone, for the clinic's own cards and signs. Whole dots for each square, so every edge is sharp. */
export async function drawCode(address: string, least = 1200): Promise<HTMLCanvasElement> {
  const { size, dark } = await codeOf(address), dot = Math.ceil(least / (size + 2 * QUIET));
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = dot * (size + 2 * QUIET);
  const pen = canvas.getContext('2d') as CanvasRenderingContext2D;
  pen.fillStyle = '#ffffff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = DARK;
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (dark(r, c)) pen.fillRect((c + QUIET) * dot, (r + QUIET) * dot, dot, dot);
  return canvas;
}

/** One A4 page. `dots`: per inch. */
export async function drawPoster(p: Poster, dots = 200): Promise<HTMLCanvasElement> {
  await Promise.all([400, 600, 700].map((w) => document.fonts.load(font(12, w, FACE), JSON.stringify(p)))).catch(() => undefined); // else the device's own letters
  const [code, logo] = await Promise.all([drawCode(p.address), p.logo ? createImageBitmap(p.logo).catch(() => null) : null]);
  const c = RX_COLORS[p.color], s = new Sheet(dots / 72, () => ({ left: 48, right: WIDTH - 48, top: 40, bottom: HEIGHT }));
  s.turn();

  // The colour ends in a soft curve behind the code.
  const back = s.pen.createLinearGradient(0, 0, WIDTH, 470);
  back.addColorStop(0, c.deep); back.addColorStop(1, c.main);
  s.path(`M0 0H${WIDTH}V430Q${WIDTH / 2} 520 0 430Z`, back);
  s.pen.globalAlpha = 0.16;
  s.fill(c.glow, WIDTH - 150, -110, 260, 260, 130);
  s.fill(c.glow, -120, 190, 220, 220, 110);
  s.pen.globalAlpha = 1;

  // Long words get smaller letters, so that the code always keeps its place.
  const words = (headline: number) => {
    if (logo) {
      const w = Math.min(150, (logo.width * 48) / logo.height) + 24;
      s.fill('#ffffff', (WIDTH - w) / 2, s.y, w, 64, 14);
      s.picture(logo, (WIDTH - w) / 2 + 12, s.y + 8, w - 24, 48, true);
      s.y += 74;
    }
    s.text(p.clinic, Math.min(20, headline), { weight: 600, color: '#ffffff', align: 'center' });
    s.y += 6;
    s.text(p.headline, headline, { weight: 700, color: '#ffffff', align: 'center' });
    if (p.text) { s.y += 4; s.text(p.text, Math.min(14, headline), { color: '#ffffff', align: 'center' }); }
  };
  const cardTop = 306, free = cardTop - 24 - 32;
  let size = 42;
  while (size > 10 && s.height(() => words(size)) > free) size--;
  s.y = 32 + Math.max(0, (free - s.height(() => words(size))) / 2);
  words(size);

  const left = (WIDTH - CARD) / 2;
  s.pen.shadowColor = 'rgb(23 33 43 / 0.28)'; s.pen.shadowBlur = 24 * (dots / 72); s.pen.shadowOffsetY = 8 * (dots / 72);
  s.fill('#ffffff', left, cardTop, CARD, CARD, 24);
  s.pen.shadowColor = 'transparent';
  s.pen.imageSmoothingEnabled = false;
  s.pen.drawImage(code, left + 8, cardTop + 8, CARD - 16, CARD - 16);

  const third = (WIDTH - 72) / p.steps.length, top = cardTop + CARD + 28;
  p.steps.forEach((step, i) => {
    const x = 36 + i * third;
    s.fill(c.main, x + third / 2 - 15, top, 30, 30, 15);
    s.put(String(i + 1), 15, top + 7.5, { weight: 700, color: '#ffffff', x, right: x + third, align: 'center' });
    s.y = top + 38;
    s.text(step, 13, { weight: 600, x: x + 8, right: x + third - 8, align: 'center' });
  });

  // For people who cannot scan.
  const address = p.address.replace(/^https?:\/\//, '');
  let small = 15;
  s.pen.font = font(small, 700, FACE);
  while (small > 7 && s.pen.measureText(address).width > WIDTH - 130) s.pen.font = font(--small, 700, FACE);
  const w = s.pen.measureText(address).width + 44;
  s.fill(c.soft, (WIDTH - w) / 2, 774, w, 34, 17);
  s.put(address, small, 791 - small * 0.52, { weight: 700, color: c.deep, x: 0, right: WIDTH, align: 'center' });
  return s.pages[0];
}
