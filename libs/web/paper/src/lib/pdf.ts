// A4 in points.
export const PAPER = { width: 595, height: 842 } as const;
const { width: WIDTH, height: HEIGHT } = PAPER;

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

/** Drawn pages as one file. The file holds pictures of them: so every script the device can show is right, and no font can leave a letter out. */
export async function pdfOf(pages: readonly HTMLCanvasElement[], title: string): Promise<Blob> {
  const pictures = await Promise.all(pages.map((p) => new Promise<Blob>((done, fail) => p.toBlob((b) => (b ? done(b) : fail(new Error('The file could not be made.'))), 'image/jpeg', 0.92))));
  return new Blob(toPdf(await Promise.all(pictures.map(async (b, i) => ({ bytes: new Uint8Array(await b.arrayBuffer()), width: pages[i].width, height: pages[i].height }))), title), { type: 'application/pdf' });
}
