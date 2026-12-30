import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanVideo } from './clean-video';

const box = (type: string, ...parts: Buffer[]) => { const inside = Buffer.concat(parts), head = Buffer.alloc(8); head.writeUInt32BE(inside.length + 8); head.write(type, 4, 'latin1'); return Buffer.concat([head, inside]); };
const ints = (...n: number[]) => { const b = Buffer.alloc(n.length * 4); n.forEach((x, i) => b.writeUInt32BE(x, i * 4)); return b; };
const text = (s: string) => Buffer.from(s, 'latin1');
const FTYP = box('ftyp', text('mp42'), ints(0)), PLACE = '+28.6139+077.2090/', PATH = 'GPS1GPS2GPS3';
/** One chunk with three samples of four bytes, at `at`. */
const track = (kind: string, codec: string, at: number, sizes = [4, 4, 4]) => box('trak', box('tkhd', ints(0, 777, 777, 1)), box('mdia', box('mdhd', ints(0, 777, 777, 1000)), box('hdlr', ints(0, 0), text(kind), ints(0, 0, 0)),
  box('minf', box('stbl', box('stsd', ints(0, 1), box(codec, ints(0, 0))), box('stsz', ints(0, 0, sizes.length, ...sizes)), box('stsc', ints(0, 1, 1, 3, 1)), box('stco', ints(0, 1, at))))));
const FILM = 'filmfilmfilm';
const film = (...tracks: Buffer[]) => Buffer.concat([FTYP, box('mdat', text(FILM + PATH)), box('moov', box('mvhd', ints(0, 777, 777, 1000)), ...tracks, box('udta', box('\xa9xyz', text(PLACE))), box('meta', text('iPhone of Maria'))), box('uuid', text('more'))]);
const START = FTYP.length + 8;

it('takes out the place, the device, the time and hidden tracks, and leaves the film', () => {
  const before = film(track('vide', 'avc1', START), track('meta', 'mebx', START + FILM.length)), size = before.length, after = cleanVideo(before), all = after.toString('latin1');
  expect(after.length).toBe(size);
  expect(all).toContain(FILM);
  for (const gone of [PLACE, PATH, 'Maria', 'udta', 'mebx', 'more']) expect(all).not.toContain(gone);
  expect(after.includes(ints(777))).toBe(false);
});

it('refuses what browsers cannot play and what is not a video', () => {
  const why = (b: Buffer) => { try { cleanVideo(b); return 'taken'; } catch (e) { return (e as { code?: string }).code + ': ' + (e as Error).message; } };
  expect(why(film(track('vide', 'hvc1', START)))).toContain('Most Compatible');
  expect(why(film(track('vide', 'apcn', START)))).toContain('file_type');
  expect(why(film(track('soun', 'mp4a', START)))).toContain('no picture');
  expect(why(text('<html>'.padEnd(40)))).toContain('file_type');
  expect(why(Buffer.concat([FTYP, box('mdat')]))).toContain('file_unreadable');
  // Lengths that point outside: refused, never a crash or an endless loop.
  expect(why(film(track('vide', 'avc1', START), track('meta', 'mebx', 9_999_999)))).toContain('file_unreadable');
  const cut = film(track('vide', 'avc1', START));
  expect(why(cut.subarray(0, cut.length - 30))).toContain('file_unreadable');
});

it('leaves a real film as it can be played', () => {
  const real = readFileSync(resolve(import.meta.dirname, '../../../../web-e2e/src/clip.mp4')), data = Buffer.from(real), after = cleanVideo(Buffer.from(real));
  const at = data.indexOf('mdat'), length = data.readUInt32BE(at - 4) - 8;
  expect(length).toBeGreaterThan(1000);
  expect(after.subarray(at + 4, at + 4 + length).equals(data.subarray(at + 4, at + 4 + length))).toBe(true);
  expect(after.length).toBe(data.length);
});
