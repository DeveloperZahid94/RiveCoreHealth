import { toPdf } from './prescription-pdf';

describe('toPdf', () => {
  it('writes a table that points at every object, and a title in any script', () => {
    const bytes = new Uint8Array([255, 216, 200, 0, 255, 217]);
    const text = toPdf([{ bytes, width: 2, height: 3 }, { bytes, width: 2, height: 3 }], 'Rx 1 é').map((p) => (typeof p === 'string' ? p : String.fromCharCode(...p))).join('');
    const starts = [...text.matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(starts).toHaveLength(9);
    starts.forEach((at, i) => expect(text.slice(at).startsWith(`${i + 1} 0 obj`)).toBe(true));
    expect(text.slice(Number(/startxref\n(\d+)/.exec(text)?.[1])).startsWith('xref')).toBe(true);
    expect(text).toContain('/Title <FEFF005200780020003100200' + '0e9>');
    expect(text).toContain('/Count 2 /Kids [4 0 R 7 0 R]');
  });
});
