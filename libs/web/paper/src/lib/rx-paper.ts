import type { RxColor, RxDesign } from '@rivecore/contracts';
import { ARCHES, isUpper, type Numbering, toothLabel } from '@rivecore/domain';
import { toothDrawing, type ToothMark } from '@rivecore/ui';
import { PAPER } from './pdf';

/** What stands on a prescription, with every label already in the reader's language. */
export interface RxPaper {
  design: RxDesign;
  color: RxColor;
  title: string;
  /** A label and its value. */
  facts: [string, string][];
  /** Across the page, in red: "Cancelled". */
  warning?: string | null;
  medicines: { name: string; how: string; notes: string[] }[];
  head: { clinic: string; legalName: string | null; branch: string; address: string | null; phone: string | null; practitioner: string; registrationNo: string | null; note: string | null };
  note: string | null;
  logo: Blob | null;
  signature: Blob | null;
  words: { medicines: string; teeth: string; plan: string; treatment: string; tooth: string; price: string; total: string; done: string; layers: Record<'finding' | 'there' | 'planned' | 'today', string> };
  teeth: { numbering: Numbering; marks: ReadonlyMap<number, readonly ToothMark[]>; list: { label: string; name: string; notes: string }[] } | null;
  plans: { name: string; items: { name: string; tooth: string; price: string; done: boolean }[]; total: string | null }[];
}

interface Colors { main: string; deep: string; soft: string; pale: string; glow: string }
/** Each main colour is dark enough for white letters on it, and to be read on white (4.5:1). */
export const RX_COLORS: Record<RxColor, Colors> = {
  teal: { main: '#0f766e', deep: '#0b4f4a', soft: '#d8f0ec', pale: '#f1faf8', glow: '#2dd4bf' },
  ocean: { main: '#1d5fa8', deep: '#123b6d', soft: '#dbe9f9', pale: '#f3f8fd', glow: '#60b4ff' },
  violet: { main: '#6d3fc0', deep: '#432478', soft: '#e9e0f9', pale: '#f8f5fd', glow: '#b794f6' },
  rose: { main: '#b03060', deep: '#74193c', soft: '#fbe0e9', pale: '#fdf5f8', glow: '#f78fb3' },
  forest: { main: '#3f6f1f', deep: '#294a13', soft: '#e2efd6', pale: '#f6faf2', glow: '#a3d977' },
  gold: { main: '#8a5a14', deep: '#1f2a3a', soft: '#f5e8d0', pale: '#fcf8f0', glow: '#e0b064' },
};

const { width: WIDTH, height: HEIGHT } = PAPER, INK = '#17212b', SOFT = '#4d5b67', LINE = '#d5dce2', RED = '#b42318';
const MARK = { finding: '#c0281c', there: '#1e4fa8', planned: '#a15c07', today: '#177a3c' };
export const FACE = "'Inter Variable', system-ui, 'Segoe UI', sans-serif";
const SERIF = "Georgia, 'Times New Roman', serif";
export const font = (size: number, weight = 400, face = FACE) => `${weight} ${size}px ${face}`;

interface Box { left: number; right: number; top: number; bottom: number }
interface TextStyle { weight?: number; color?: string; x?: number; right?: number; face?: string; align?: 'left' | 'center' | 'right' }

/** The pages, drawn from the top down. A design paints each new page and says where its text may stand. */
export class Sheet {
  readonly pages: HTMLCanvasElement[] = [];
  y = 0;
  box: Box = { left: 48, right: WIDTH - 48, top: 48, bottom: HEIGHT - 48 };
  pen!: CanvasRenderingContext2D;
  /** Only measuring: nothing is painted and no page is turned. */
  private dry = false;
  constructor(private readonly scale: number, private readonly paint: (s: Sheet, page: number) => Box) {}

  turn(): void {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(WIDTH * this.scale);
    canvas.height = Math.round(HEIGHT * this.scale);
    this.pen = canvas.getContext('2d') as CanvasRenderingContext2D;
    this.pen.scale(this.scale, this.scale);
    this.pen.textBaseline = 'top';
    this.pages.push(canvas);
    this.fill('#ffffff', 0, 0, WIDTH, HEIGHT);
    this.box = this.paint(this, this.pages.length - 1);
    this.y = this.box.top;
  }
  /** How high something will be. */
  height(work: () => void): number {
    const y = this.y, was = this.dry;
    this.dry = true;
    work();
    const height = this.y - y;
    this.y = y; this.dry = was;
    return height;
  }
  /** Makes sure that `height` fits, on a new page if it must. */
  room(height: number): void {
    if (!this.dry && this.y + height > this.box.bottom && this.y > this.box.top) this.turn();
  }
  /** Keeps a part together, unless it is longer than a page. */
  part(work: () => void): void {
    this.room(Math.min(this.height(work), this.box.bottom - this.box.top));
    work();
  }
  fill(color: string | CanvasGradient, x: number, y: number, w: number, h: number, radius: number | number[] = 0): void {
    if (this.dry) return;
    this.pen.fillStyle = color;
    this.pen.beginPath();
    this.pen.roundRect(x, y, w, h, radius);
    this.pen.fill();
  }
  outline(color: string, x: number, y: number, w: number, h: number, radius = 0, thick = 0.75): void {
    if (this.dry) return;
    this.pen.strokeStyle = color;
    this.pen.lineWidth = thick;
    this.pen.beginPath();
    this.pen.roundRect(x, y, w, h, radius);
    this.pen.stroke();
  }
  path(d: string, color: string | CanvasGradient): void {
    if (this.dry) return;
    this.pen.fillStyle = color;
    this.pen.fill(new Path2D(d));
  }
  text(words: string, size: number, { weight = 400, color = INK, x = this.box.left, right = this.box.right, face = FACE, align = 'left' }: TextStyle = {}): void {
    for (const paragraph of words.split(/\r?\n/)) {
      for (const line of this.lines(paragraph, right - x, font(size, weight, face))) {
        if (!this.dry) {
          this.room(size * 1.42);
          this.put(line, size, this.y, { weight, color, x, right, face, align });
        }
        this.y += size * 1.42;
      }
    }
  }
  /** One line at a place, which moves nothing. */
  put(line: string, size: number, y: number, { weight = 400, color = INK, x = this.box.left, right = this.box.right, face = FACE, align = 'left' }: TextStyle = {}): void {
    if (this.dry) return;
    this.pen.font = font(size, weight, face);
    this.pen.fillStyle = color;
    const free = right - x - this.pen.measureText(line).width;
    this.pen.fillText(line, x + (align === 'center' ? free / 2 : align === 'right' ? free : 0), y);
  }
  private lines(words: string, width: number, face: string): string[] {
    this.pen.font = face;
    const lines = [''];
    for (const word of words.split(/\s+/).filter(Boolean)) {
      const longer = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${word}` : word;
      if (this.pen.measureText(longer).width <= width) { lines[lines.length - 1] = longer; continue; }
      if (lines[lines.length - 1]) lines.push('');
      // A word wider than the paper is broken: nothing on a prescription may be cut off.
      for (const letter of word) {
        if (this.pen.measureText(lines[lines.length - 1] + letter).width > width) lines.push('');
        lines[lines.length - 1] += letter;
      }
    }
    return lines;
  }
  picture(image: ImageBitmap, x: number, y: number, w: number, h: number, middle = false): number {
    const size = Math.min(w / image.width, h / image.height), width = image.width * size, height = image.height * size;
    if (!this.dry) this.pen.drawImage(image, x + (middle ? (w - width) / 2 : 0), y + (h - height) / 2, width, height);
    return width;
  }
}

interface Look {
  paint(s: Sheet, page: number, p: Ready): Box;
  /** Heading of a part. */
  heading(s: Sheet, words: string, c: Colors): void;
  /** Medicines and tables on tinted cards. */
  cards?: boolean;
  /** The facts already stand beside the text. */
  factsAside?: boolean;
  center?: boolean;
}
type Ready = RxPaper & { c: Colors; logoImage: ImageBitmap | null; signatureImage: ImageBitmap | null };

const lines = (p: Ready) => [p.head.branch === (p.head.legalName ?? p.head.clinic) ? null : p.head.branch, p.head.address?.replace(/\s*\r?\n\s*/g, ', '), p.head.phone].filter((l): l is string => !!l);
const fade = (s: Sheet, from: string, to: string, x: number, y: number, x2: number, y2: number) => {
  const g = s.pen.createLinearGradient(x, y, x2, y2);
  g.addColorStop(0, from); g.addColorStop(1, to);
  return g;
};
/** The clinic's name and address from `s.y` on. A logo stands on white, whatever is behind it. */
function clinic(s: Sheet, p: Ready, style: { x: number; right: number; color: string; soft: string; size?: number; tile?: boolean; face?: string; align?: 'center' }): void {
  let { x } = style;
  const top = s.y;
  if (p.logoImage && style.align) {
    s.picture(p.logoImage, x, s.y, style.right - x, 46, true);
    s.y += 54;
  } else if (p.logoImage) {
    const pad = style.tile ? 7 : 0, size = Math.min(104 / p.logoImage.width, 48 / p.logoImage.height), w = p.logoImage.width * size + 2 * pad;
    if (style.tile) s.fill('#ffffff', x, top, w, 62, 10);
    s.picture(p.logoImage, x + pad, top + pad, w - 2 * pad, 48);
    x += w + 16;
  }
  const { right, face, align } = style;
  s.text(p.head.legalName ?? p.head.clinic, style.size ?? 17, { weight: face ? 400 : 700, color: style.color, x, right, face, align });
  s.y += 3;
  for (const l of lines(p)) s.text(l, 9, { color: style.soft, x, right, align });
  if (p.logoImage && !align) s.y = Math.max(s.y, top + 62);
}
const heightOf = (s: Sheet, p: Ready, style: Parameters<typeof clinic>[2]) => s.height(() => clinic(s, p, style));
const plain = (s: Sheet, words: string, c: Colors) => { s.text(words, 12.5, { weight: 700, color: c.main }); s.y += 5; };
const pill = (s: Sheet, words: string, c: Colors) => {
  s.pen.font = font(9.5, 700);
  s.fill(c.main, s.box.left, s.y, s.pen.measureText(words).width + 24, 20, 10);
  s.put(words, 9.5, s.y + 5, { weight: 700, color: '#ffffff', x: s.box.left + 12 });
  s.y += 28;
};

const LOOKS: Record<RxDesign, Look> = {
  // White paper, one strong line.
  classic: {
    paint(s, page, p) {
      const box = { left: 48, right: WIDTH - 48, top: 48, bottom: HEIGHT - 54 };
      s.fill(p.c.main, 0, 0, WIDTH, 6);
      if (page) return box;
      s.y = 34;
      clinic(s, p, { x: box.left, right: box.right, color: p.c.deep, soft: SOFT });
      s.y += 12;
      s.fill(p.c.main, box.left, s.y, box.right - box.left, 2);
      return { ...box, top: s.y + 18 };
    },
    heading: plain,
  },
  // A deep header that ends in a wave, and one at the foot.
  wave: {
    paint(s, page, p) {
      const { c } = p, style = { x: 44, right: WIDTH - 90, color: '#ffffff', soft: 'rgba(255,255,255,0.86)', size: 19, tile: true };
      s.y = 28;
      const h = page ? 18 : 28 + heightOf(s, p, style) + 26;
      s.path(`M0 0H${WIDTH}V${h + 6}C${WIDTH * 0.75} ${h + 42} ${WIDTH * 0.42} ${h - 22} 0 ${h + 22}Z`, c.soft);
      s.path(`M0 0H${WIDTH}V${h - 6}C${WIDTH * 0.72} ${h + 30} ${WIDTH * 0.4} ${h - 28} 0 ${h + 8}Z`, fade(s, c.deep, c.main, 0, 0, WIDTH, h));
      s.path(`M0 ${HEIGHT}V${HEIGHT - 22}C${WIDTH * 0.3} ${HEIGHT - 48} ${WIDTH * 0.6} ${HEIGHT + 4} ${WIDTH} ${HEIGHT - 26}V${HEIGHT}Z`, fade(s, c.main, c.glow, 0, 0, WIDTH, 0));
      if (!page) {
        s.put('℞', 64, 22, { color: 'rgba(255,255,255,0.2)', x: WIDTH - 100, right: WIDTH - 32, align: 'right' });
        clinic(s, p, style);
      }
      return { left: 48, right: WIDTH - 48, top: h + 40, bottom: HEIGHT - 64 };
    },
    heading: pill,
  },
  // Clinic and patient in a coloured column; the medicine has the page.
  column: {
    factsAside: true,
    paint(s, page, p) {
      const { c } = p, wide = 172;
      s.fill(fade(s, c.deep, c.main, 0, 0, wide, HEIGHT), 0, 0, wide, HEIGHT);
      s.pen.globalAlpha = 0.14;
      for (const [x, y, r] of [[wide, HEIGHT - 60, 110], [10, HEIGHT - 10, 90]]) { s.pen.fillStyle = c.glow; s.pen.save(); s.pen.beginPath(); s.pen.rect(0, 0, wide, HEIGHT); s.pen.clip(); s.pen.beginPath(); s.pen.arc(x, y, r, 0, 7); s.pen.fill(); s.pen.restore(); }
      s.pen.globalAlpha = 1;
      const x = 24, right = wide - 18, soft = 'rgba(255,255,255,0.88)';
      s.y = 34;
      if (p.logoImage && !page) { s.fill('#ffffff', x, s.y, right - x, 64, 12); s.picture(p.logoImage, x + 8, s.y + 8, right - x - 16, 48, true); s.y += 78; }
      s.text(p.head.legalName ?? p.head.clinic, 14.5, { weight: 700, color: '#ffffff', x, right });
      if (!page) {
        s.y += 5;
        for (const l of lines(p)) { s.text(l, 8.5, { color: soft, x, right }); s.y += 2; }
        s.y += 14; s.fill('rgba(255,255,255,0.4)', x, s.y, 32, 1.5); s.y += 14;
        for (const [label, value] of p.facts) { s.text(label, 8, { color: soft, x, right }); s.text(value, 10, { weight: 600, color: '#ffffff', x, right }); s.y += 7; }
      }
      return { left: wide + 30, right: WIDTH - 36, top: 40, bottom: HEIGHT - 50 };
    },
    heading: plain,
  },
  // Two slanted bands in the corners.
  ribbon: {
    paint(s, page, p) {
      const { c } = p, h = page ? 40 : 128;
      s.path(`M${WIDTH} 0V${h}L${WIDTH - h * 1.9} 0Z`, c.soft);
      s.path(`M${WIDTH} 0V${h * 0.72}L${WIDTH - h * 1.37} 0Z`, fade(s, c.main, c.deep, WIDTH - h, 0, WIDTH, h));
      s.path(`M0 ${HEIGHT}V${HEIGHT - 62}L${118} ${HEIGHT}Z`, c.soft);
      s.path(`M0 ${HEIGHT}V${HEIGHT - 42}L${80} ${HEIGHT}Z`, c.main);
      if (page) return { left: 48, right: WIDTH - 48, top: 52, bottom: HEIGHT - 70 };
      s.put('℞', 30, 12, { weight: 700, color: '#ffffff', x: WIDTH - 60, right: WIDTH - 16, align: 'right' });
      s.y = 38;
      clinic(s, p, { x: 48, right: WIDTH - 200, color: c.deep, soft: SOFT, size: 20 });
      return { left: 48, right: WIDTH - 48, top: Math.max(s.y + 22, 132), bottom: HEIGHT - 70 };
    },
    heading(s, words, c) { s.fill(c.main, s.box.left, s.y + 1, 4, 15, 2); s.text(words, 12.5, { weight: 700, color: c.deep, x: s.box.left + 12 }); s.y += 6; },
  },
  // A thin double frame and letters with serifs, in the middle.
  elegant: {
    center: true,
    paint(s, page, p) {
      const { c } = p, box = { left: 62, right: WIDTH - 62, top: 56, bottom: HEIGHT - 66 };
      s.fill(c.pale, 0, 0, WIDTH, HEIGHT); s.fill('#ffffff', 22, 22, WIDTH - 44, HEIGHT - 44);
      s.outline(c.main, 22, 22, WIDTH - 44, HEIGHT - 44, 0, 1.4); s.outline(c.main, 28, 28, WIDTH - 56, HEIGHT - 56, 0, 0.5);
      if (page) return box;
      s.y = 52;
      clinic(s, p, { x: box.left, right: box.right, color: c.deep, soft: SOFT, size: 24, face: SERIF, align: 'center' });
      s.y += 12;
      s.fill(c.main, WIDTH / 2 - 90, s.y + 4, 78, 0.8); s.fill(c.main, WIDTH / 2 + 12, s.y + 4, 78, 0.8);
      s.path(`M${WIDTH / 2} ${s.y - 1}l5 5-5 5-5-5Z`, c.main);
      return { ...box, top: s.y + 24 };
    },
    heading(s, words, c) { s.text(words, 15, { color: c.main, face: SERIF }); s.fill(c.main, s.box.left, s.y + 1, 36, 0.8); s.y += 10; },
  },
  // Soft cards on a tinted page.
  fresh: {
    cards: true,
    paint(s, page, p) {
      const { c } = p, box = { left: 40, right: WIDTH - 40, top: 40, bottom: HEIGHT - 52 };
      s.fill(fade(s, c.pale, c.soft, 0, 0, WIDTH, HEIGHT), 0, 0, WIDTH, HEIGHT);
      s.pen.globalAlpha = 0.5;
      for (const [x, y, r] of [[WIDTH - 20, 30, 120], [WIDTH - 130, -30, 70]]) { s.pen.fillStyle = c.soft; s.pen.beginPath(); s.pen.arc(x, y, r, 0, 7); s.pen.fill(); }
      s.pen.globalAlpha = 1;
      if (page) return box;
      s.y = 50;
      const style = { x: 60, right: WIDTH - 60, color: c.deep, soft: SOFT, size: 18 }, h = heightOf(s, p, style);
      s.fill('#ffffff', box.left, 34, box.right - box.left, h + 32, 18);
      s.fill(c.main, box.left, 52, 5, h - 4, [0, 4, 4, 0]);
      clinic(s, p, style);
      return { ...box, top: 34 + h + 32 + 18 };
    },
    heading: pill,
  },
};

/** The arches as the dentist sees them, with what was found and what is planned. */
function teeth(s: Sheet, p: Ready): void {
  const t = p.teeth;
  if (!t) return;
  const marked = [...t.marks.keys()], primary = marked.some((n) => n > 50), adult = !primary || marked.some((n) => n < 50);
  const rows = [adult && ARCHES.adultUpper, primary && ARCHES.primaryUpper, primary && ARCHES.primaryLower, adult && ARCHES.adultLower].filter((r) => !!r);
  const { left, right } = s.box, cell = Math.min(32, (right - left) / 16), size = (cell - 3) / 40, high = 76 * size + 13, start = (left + right) / 2 - 8 * cell;
  s.room(rows.length * high + 44);
  for (const row of rows) {
    const top = s.y;
    row.forEach((tooth, i) => {
      const x = start + (i + (16 - row.length) / 2) * cell + 1.5, up = isUpper(tooth), { root, crown, gone, shapes } = toothDrawing(tooth, t.marks.get(tooth) ?? []), on = t.marks.has(tooth), { pen } = s;
      s.put(toothLabel(tooth, t.numbering), 7.5, up ? top + 76 * size + 2 : top, { weight: on ? 700 : 400, color: on ? p.c.deep : SOFT, x, right: x + 40 * size, align: 'center' });
      pen.save();
      pen.translate(x, up ? top : top + 76 * size + 11);
      pen.scale(size, up ? size : -size);
      pen.lineCap = pen.lineJoin = 'round';
      pen.globalAlpha = gone ? 0.35 : 1;
      pen.fillStyle = '#ffffff'; pen.strokeStyle = '#8c99a5'; pen.lineWidth = 1.2;
      for (const d of [root, crown]) { const path = new Path2D(d); pen.fill(path); pen.stroke(path); }
      pen.globalAlpha = 1;
      for (const { d, look, layer, finding } of shapes) {
        const path = new Path2D(d), ink = MARK[finding ? 'finding' : layer];
        pen.fillStyle = pen.strokeStyle = ink;
        pen.setLineDash(layer === 'planned' ? [3, 3.5] : []);
        pen.lineWidth = look === 'thick' ? 4 : look === 'stroke' || (look === 'area' && layer === 'planned') ? 2.5 : 1.3;
        if (look === 'area' && layer !== 'planned') pen.fill(path);
        pen.stroke(path);
      }
      pen.restore();
    });
    s.y += high + 2;
  }
  // What the colours mean, in words; the list below says it once more for each tooth.
  const kinds = (['finding', 'there', 'planned', 'today'] as const).filter((k) => [...t.marks.values()].flat().some((m) => (m.finding ? 'finding' : m.layer) === k));
  let x = left;
  s.y += 3;
  for (const k of kinds) {
    s.fill(MARK[k], x, s.y + 1.5, 7, 7, 3.5);
    s.put(p.words.layers[k], 8.5, s.y, { color: SOFT, x: x + 11 });
    s.pen.font = font(8.5);
    x += s.pen.measureText(p.words.layers[k]).width + 27;
  }
  s.y += 18;
  for (const l of t.list) {
    s.part(() => {
      const y = s.y;
      s.put(l.label, 9.5, y, { weight: 700, color: p.c.main });
      s.text(l.name, 9.5, { x: left + 30, right: left + 178 });
      const end = s.y;
      s.y = y;
      s.text(l.notes, 9.5, { weight: 600, x: left + 188 });
      s.y = Math.max(s.y, end) + 4;
      s.fill(LINE, left, s.y - 2, right - left, 0.5);
      s.y += 2;
    });
  }
}

function plan(s: Sheet, p: Ready, one: RxPaper['plans'][number]): void {
  const { left, right } = s.box, prices = one.total !== null, tooth = right - (prices ? 160 : 74), price = right - 82;
  s.room(74);
  if (one.name && one.name !== p.words.plan) { s.text(one.name, 10.5, { weight: 600 }); s.y += 4; }
  s.fill(p.c.main, left, s.y, right - left, 20, 5);
  s.put(p.words.treatment, 9, s.y + 5, { weight: 700, color: '#ffffff', x: left + 10 });
  s.put(p.words.tooth, 9, s.y + 5, { weight: 700, color: '#ffffff', x: tooth });
  if (prices) s.put(p.words.price, 9, s.y + 5, { weight: 700, color: '#ffffff', x: price, right: right - 10, align: 'right' });
  s.y += 24;
  one.items.forEach((i, n) => {
    const row = () => {
      s.y += 3;
      const y = s.y;
      s.text(i.done ? `${i.name} ✓ ${p.words.done}` : i.name, 9.5, { x: left + 10, right: tooth - 10 });
      s.put(i.tooth, 9.5, y, { x: tooth });
      if (prices) s.put(i.price, 9.5, y, { x: price, right: right - 10, align: 'right' });
      s.y += 3;
    };
    s.room(s.height(row));
    if (n % 2) s.fill(p.c.pale, left, s.y, right - left, s.height(row), 4);
    row();
  });
  if (one.total !== null) {
    s.fill(p.c.main, left, s.y + 2, right - left, 1);
    s.y += 9;
    s.put(p.words.total, 10.5, s.y, { weight: 700, x: left + 10 });
    s.put(one.total, 10.5, s.y, { weight: 700, color: p.c.deep, x: price - 60, right: right - 10, align: 'right' });
    s.y += 20;
  }
  s.y += 6;
}

/** Draws a prescription. `dots`: per inch; 200 for paper, less for a small picture of it. */
export async function drawRx(paper: RxPaper, dots = 200): Promise<HTMLCanvasElement[]> {
  await Promise.all([400, 600, 700].map((w) => document.fonts.load(font(12, w), JSON.stringify([paper.title, paper.facts, paper.medicines, paper.head])))).catch(() => undefined); // else the device's own letters
  const read = (b: Blob | null) => (b ? createImageBitmap(b).catch(() => null) : null);
  const [logoImage, signatureImage] = await Promise.all([read(paper.logo), read(paper.signature)]);
  const p: Ready = { ...paper, c: RX_COLORS[paper.color], logoImage, signatureImage }, { c } = p, look = LOOKS[paper.design];
  const s = new Sheet(dots / 72, (sheet, page) => look.paint(sheet, page, p));
  s.turn();

  s.text(p.title, look.center ? 17 : 19, { weight: look.center ? 400 : 700, color: c.deep, face: look.center ? SERIF : undefined, align: look.center ? 'center' : undefined });
  s.y += 8;
  if (p.warning) {
    const h = s.height(() => s.text(p.warning ?? '', 11, { weight: 700, x: s.box.left + 12, right: s.box.right - 12 }));
    s.outline(RED, s.box.left, s.y, s.box.right - s.box.left, h + 14, 6, 1.5);
    s.y += 7; s.text(p.warning, 11, { weight: 700, color: RED, x: s.box.left + 12, right: s.box.right - 12 }); s.y += 17;
  }
  if (!look.factsAside) {
    // Two facts beside each other, on a tint.
    const { left, right } = s.box, half = (right - left) / 2;
    const rows = () => {
      s.y += 10;
      for (let i = 0; i < p.facts.length; i += 2) {
        const y = s.y;
        let end = y;
        p.facts.slice(i, i + 2).forEach(([label, value], n, two) => {
          const x = left + 14 + n * half, r = two.length > 1 ? x + half - 26 : right - 14;
          s.y = y;
          s.text(label, 8, { color: SOFT, x, right: r }); s.text(value, 10.5, { weight: 600, x, right: r });
          end = Math.max(end, s.y);
        });
        s.y = end + 7;
      }
      s.y += 3;
    };
    s.fill(look.cards ? '#ffffff' : c.pale, left, s.y, right - left, s.height(rows), look.center ? 0 : 12);
    rows();
    s.y += 16;
  } else s.y += 6;

  look.heading(s, p.words.medicines, c);
  p.medicines.forEach((m, i) => {
    const { left, right } = s.box, x = left + (look.cards ? 44 : 32), edge = look.cards ? 12 : 0;
    const one = () => {
      s.y += edge;
      s.text(m.name, 12, { weight: 700, x, right: right - edge });
      if (m.how) s.text(m.how, 10.5, { x, right: right - edge });
      for (const n of m.notes) s.text(n, 9.5, { color: SOFT, x, right: right - edge });
      s.y += edge;
    };
    const h = s.height(one);
    s.room(Math.min(h, s.box.bottom - s.box.top));
    if (look.cards) s.fill('#ffffff', left, s.y, right - left, h, 12);
    s.fill(c.soft, left + edge, s.y + edge - 1, 21, 21, look.center ? 0 : 10.5);
    s.put(String(i + 1), 10, s.y + edge + 3.5, { weight: 700, color: c.deep, x: left + edge, right: left + edge + 21, align: 'center' });
    one();
    s.y += look.cards ? 8 : 11;
  });
  if (p.note) { s.part(() => { s.y += 2; s.text(p.note ?? '', 10.5); }); s.y += 8; }

  // Under the medicines, where the pharmacy looks for it; the teeth and the plan come after.
  s.part(() => {
    s.y += 2;
    const { left, right } = s.box, x = right - 190;
    if (p.signatureImage) s.picture(p.signatureImage, x, s.y, 170, 38);
    s.y += 40;
    s.fill(c.main, x, s.y, 190, 1);
    s.y += 6;
    s.text(p.head.practitioner, 11, { weight: 700, x });
    if (p.head.registrationNo) s.text(p.head.registrationNo, 9, { color: SOFT, x });
    if (p.head.note) { s.y += 10; s.text(p.head.note, 9, { color: SOFT, x: left }); }
  });

  if (p.teeth && p.teeth.list.length) {
    s.y += 6;
    s.room(200);
    look.heading(s, p.words.teeth, c);
    s.y += 2;
    teeth(s, p);
    s.y += 8;
  }
  if (p.plans.length) {
    s.y += 6;
    s.room(110);
    look.heading(s, p.words.plan, c);
    for (const one of p.plans) plan(s, p, one);
  }

  // "1 / 2", when there is more than one.
  if (s.pages.length > 1) s.pages.forEach((page, i) => {
    s.pen = page.getContext('2d') as CanvasRenderingContext2D;
    s.put(`${i + 1} / ${s.pages.length}`, 8.5, HEIGHT - 46, { color: SOFT, x: s.box.left, right: s.box.right, align: look.center ? 'center' : 'right' });
  });
  return s.pages;
}
