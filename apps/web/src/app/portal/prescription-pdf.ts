import type { PortalPrescriptionDetail } from '@rivecore/contracts';

/** What stands on the paper, with every label already in the patient's language. */
export interface RxPaper {
  title: string;
  /** Under the title: a label and its value. */ facts: [string, string][];
  medicines: { name: string; how: string; notes: string[] }[];
  head: PortalPrescriptionDetail['head'];
  note: string | null;
  logo: Blob | null;
}

// A4 in points, drawn at 200 dots an inch. Paper is white with dark ink, whatever the look of the website.
const WIDTH = 595, HEIGHT = 842, EDGE = 48, SCALE = 200 / 72, INK = '#17212b', SOFT = '#4d5b67', LINE = '#c9d2da';
const FACE = "'Inter Variable', system-ui, 'Segoe UI', sans-serif";
const font = (size: number, weight = 400) => `${weight} ${size}px ${FACE}`;

/** The pages, drawn from the top down. */
class Sheet {
  readonly pages: HTMLCanvasElement[] = [];
  y = EDGE;
  pen!: CanvasRenderingContext2D;
  constructor() {
    this.turn();
  }
  private turn(): void {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(WIDTH * SCALE);
    canvas.height = Math.round(HEIGHT * SCALE);
    this.pen = canvas.getContext('2d') as CanvasRenderingContext2D;
    this.pen.scale(SCALE, SCALE);
    this.pen.fillStyle = '#ffffff';
    this.pen.fillRect(0, 0, WIDTH, HEIGHT);
    this.pen.textBaseline = 'top';
    this.pages.push(canvas);
    this.y = EDGE;
  }
  /** Makes sure that `height` fits, on a new page if it must. */
  room(height: number): void {
    if (this.y + height > HEIGHT - EDGE) this.turn();
  }
  rule(color = LINE, thick = 0.75): void {
    this.pen.fillStyle = color;
    this.pen.fillRect(EDGE, this.y, WIDTH - 2 * EDGE, thick);
    this.y += 14;
  }
  text(words: string, size: number, { weight = 400, color = INK, x = EDGE }: { weight?: number; color?: string; x?: number } = {}): void {
    for (const paragraph of words.split(/\r?\n/)) {
      for (const line of this.lines(paragraph, WIDTH - EDGE - x, font(size, weight))) {
        this.room(size * 1.45);
        this.pen.font = font(size, weight); // a new page forgets it
        this.pen.fillStyle = color;
        this.pen.fillText(line, x, this.y);
        this.y += size * 1.45;
      }
    }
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
}

/**
 * A prescription as a PDF file. The browser draws the page and the file holds the picture of it: so the name of a patient or
 * medicine is right in every script the phone can show, and no font can leave a letter out. The same words are on the screen as text.
 */
export async function prescriptionPdf(paper: RxPaper): Promise<Blob> {
  await Promise.all([400, 600, 700].map((w) => document.fonts.load(font(12, w), JSON.stringify(paper)))).catch(() => undefined); // else the phone's own letters
  const s = new Sheet(), h = paper.head, logo = paper.logo && (await createImageBitmap(paper.logo).catch(() => null));

  let x = EDGE;
  const top = s.y;
  if (logo) {
    const size = Math.min(110 / logo.width, 54 / logo.height);
    s.pen.drawImage(logo, EDGE, top, logo.width * size, logo.height * size);
    x += logo.width * size + 16;
  }
  s.text(h.legalName ?? h.clinic, 15, { weight: 700, x });
  for (const line of [h.branch, h.address, h.phone]) if (line) s.text(line, 9.5, { color: SOFT, x });
  s.y = Math.max(s.y, top + (logo ? 58 : 0)) + 10;
  s.rule(INK, 1.5);

  s.text(paper.title, 18, { weight: 700 });
  s.y += 6;
  for (const [label, value] of paper.facts) {
    s.room(16);
    s.pen.font = font(10);
    s.pen.fillStyle = SOFT;
    s.pen.fillText(label, EDGE, s.y);
    s.text(value, 10, { weight: 600, x: EDGE + 110 });
  }
  s.y += 12;
  s.rule();

  for (const [i, m] of paper.medicines.entries()) {
    s.room(60); // a name does not stand alone at the foot of a page
    s.pen.font = font(12, 700);
    s.pen.fillStyle = INK;
    s.pen.fillText(`${i + 1}.`, EDGE, s.y);
    s.text(m.name, 12, { weight: 700, x: EDGE + 24 });
    if (m.how) s.text(m.how, 11, { x: EDGE + 24 });
    for (const n of m.notes) s.text(n, 10, { color: SOFT, x: EDGE + 24 });
    s.y += 10;
  }
  if (paper.note) { s.rule(); s.text(paper.note, 10.5); s.y += 8; }
  s.room(70);
  s.y += 6;
  s.rule();
  s.text(h.practitioner, 11, { weight: 700 });
  if (h.registrationNo) s.text(h.registrationNo, 9.5, { color: SOFT });
  if (h.note) { s.y += 6; s.text(h.note, 9, { color: SOFT }); }

  const pictures = await Promise.all(s.pages.map((p) => new Promise<Blob>((done, fail) => p.toBlob((b) => (b ? done(b) : fail(new Error('The file could not be made.'))), 'image/jpeg', 0.9))));
  return new Blob(toPdf(await Promise.all(pictures.map(async (b, i) => ({ bytes: new Uint8Array(await b.arrayBuffer()), width: s.pages[i].width, height: s.pages[i].height }))), paper.title), { type: 'application/pdf' });
}

type Part = string | Uint8Array<ArrayBuffer>;
interface Picture { bytes: Uint8Array<ArrayBuffer>; width: number; height: number }
/** The smallest PDF there is: one picture that fills each page. */
export function toPdf(pictures: Picture[], title: string): Part[] {
  const parts: Part[] = [], starts: number[] = [];
  let at = 0;
  const add = (part: Part) => { parts.push(part); at += part.length; }; // every string here is plain ASCII: one letter, one byte
  const object = (body: string, stream?: Uint8Array<ArrayBuffer>) => {
    starts.push(at);
    add(`${starts.length} 0 obj\n${body}\n`);
    if (stream) { add('stream\n'); add(stream); add('\nendstream\n'); }
    add('endobj\n');
  };
  const name = ['FEFF', ...[...title].flatMap((c) => c.split('')).map((c) => c.charCodeAt(0).toString(16).padStart(4, '0'))].join('');
  add('%PDF-1.4\n');
  object('<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /DisplayDocTitle true >> >>');
  object(`<< /Type /Pages /Count ${pictures.length} /Kids [${pictures.map((_, i) => `${4 + i * 3} 0 R`).join(' ')}] >>`);
  object(`<< /Title <${name}> /Producer (RiveCoreHealth) >>`);
  for (const [i, p] of pictures.entries()) {
    const draw = new TextEncoder().encode(`q ${WIDTH} 0 0 ${HEIGHT} 0 0 cm /P Do Q`);
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${WIDTH} ${HEIGHT}] /Contents ${5 + i * 3} 0 R /Resources << /XObject << /P ${6 + i * 3} 0 R >> >> >>`);
    object(`<< /Length ${draw.length} >>`, draw);
    object(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>`, p.bytes);
  }
  const table = at;
  add(`xref\n0 ${starts.length + 1}\n0000000000 65535 f \n${starts.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${starts.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${table}\n%%EOF\n`);
  return parts;
}
