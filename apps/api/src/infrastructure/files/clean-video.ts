import { AppError } from '../../common/errors';

/**
 * Checks an MP4 or MOV by its content and takes out what a phone writes into it besides the film:
 * the place, the device, the time, and tracks that are neither picture nor sound (some cameras keep
 * their path there). The film itself is not touched, so nothing has to be encoded again. Works in
 * the buffer it is given: nothing changes its place.
 */
interface Box { type: string; /** Where its content starts and ends. */ from: number; to: number; at: number }

const refused = (why: string) => new AppError(400, 'file_type', why);
const broken = () => new AppError(400, 'file_unreadable', 'This video could not be read. Try saving it again as MP4.');
/** What today's browsers play. */
const PLAYS = ['avc1', 'avc3', 'av01', 'vp09'], NEW = ['hvc1', 'hev1', 'dvh1', 'dvhe'];
const PRIVATE = ['udta', 'meta', 'uuid'], INSIDE = ['trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf'];

function boxes(b: Buffer, from: number, to: number): Box[] {
  const all: Box[] = [];
  for (let at = from; at + 8 <= to; ) {
    let size = b.readUInt32BE(at), head = 8;
    if (size === 1) {
      if (at + 16 > to) throw broken();
      size = Number(b.readBigUInt64BE(at + 8)); head = 16;
    } else if (size === 0) {
      if (from === 0) size = to - at; // the last one, up to the end of the file
      else break; // QuickTime ends a list with four zeros
    }
    if (size < head || at + size > to) throw broken();
    all.push({ type: b.toString('latin1', at + 4, at + 8), at, from: at + head, to: at + size });
    if (all.length > 20_000) throw broken();
    at += size;
  }
  return all;
}
const blank = (b: Buffer, x: Box) => { b.write('free', x.at + 4, 'latin1'); b.fill(0, x.from, x.to); };
const find = (b: Buffer, x: Box | undefined, ...path: string[]): Box | undefined => path.reduce<Box | undefined>((at, type) => at && boxes(b, at.from, at.to).find((y) => y.type === type), x);
/** A list of `width` bytes each, after its length at `at`; never longer than its box. */
const rows = (b: Buffer, x: Box, at: number, width: number) => {
  const n = b.readUInt32BE(at);
  if (at + 4 + n * width > x.to) throw broken();
  return Array.from({ length: n }, (_, i) => at + 4 + i * width);
};

/** Overwrites everything a track holds in the file. */
function wipe(b: Buffer, trak: Box): void {
  const stbl = find(b, trak, 'mdia', 'minf', 'stbl');
  const [sizes, chunks, small, large] = ['stsz', 'stsc', 'stco', 'co64'].map((t) => find(b, stbl, t));
  if (!stbl || (!small && !large)) return;
  if (!sizes || !chunks) throw broken();
  const same = b.readUInt32BE(sizes.from + 4), count = b.readUInt32BE(sizes.from + 8), each = same ? [] : rows(b, sizes, sizes.from + 8, 4);
  const runs = rows(b, chunks, chunks.from + 4, 12).map((r) => ({ first: b.readUInt32BE(r), samples: b.readUInt32BE(r + 4) }));
  const starts = small ? rows(b, small, small.from + 4, 4).map((r) => b.readUInt32BE(r)) : large ? rows(b, large, large.from + 4, 8).map((r) => Number(b.readBigUInt64BE(r))) : [];
  let sample = 0, run = 0;
  starts.forEach((start, i) => {
    while (run + 1 < runs.length && runs[run + 1].first <= i + 1) run++;
    const last = Math.min(count, sample + (runs[run]?.samples ?? 0));
    let end = start;
    if (same) end += same * (last - sample);
    else for (let s = sample; s < last; s++) end += b.readUInt32BE(each[s]);
    if (end > b.length) throw broken();
    b.fill(0, start, end);
    sample = last;
  });
}
/** When it was filmed: two times, after version and flags. */
const forget = (b: Buffer, x: Box) => b.fill(0, x.from + 4, Math.min(x.to, x.from + 4 + (b[x.from] === 1 ? 16 : 8)));

function clean(b: Buffer, parent: Box): void {
  for (const x of boxes(b, parent.from, parent.to)) {
    if (PRIVATE.includes(x.type)) blank(b, x);
    else if (['mvhd', 'tkhd', 'mdhd'].includes(x.type)) forget(b, x);
    else if (INSIDE.includes(x.type)) clean(b, x);
  }
}

export function cleanVideo(b: Buffer): Buffer {
  if (b.length < 16 || b.toString('latin1', 4, 8) !== 'ftyp') throw refused('Use an MP4 or MOV video');
  try {
    const all = boxes(b, 0, b.length), movie = all.find((x) => x.type === 'moov');
    if (!movie || !all.some((x) => x.type === 'mdat')) throw broken();
    if (all.some((x) => x.type === 'moof')) throw refused('This video is made for streaming. Save it again as a normal MP4.');
    let film = false;
    for (const trak of boxes(b, movie.from, movie.to).filter((x) => x.type === 'trak')) {
      const hdlr = find(b, trak, 'mdia', 'hdlr'), kind = hdlr ? b.toString('latin1', hdlr.from + 8, hdlr.from + 12) : '';
      if (kind === 'soun') continue;
      if (kind !== 'vide') { wipe(b, trak); blank(b, trak); continue; }
      const stsd = find(b, trak, 'mdia', 'minf', 'stbl', 'stsd'), codec = stsd ? b.toString('latin1', stsd.from + 12, stsd.from + 16) : '';
      if (NEW.includes(codec)) throw refused('Not every phone can play this video (HEVC). Save it as H.264. On an iPhone: Settings, Camera, Formats, Most Compatible.');
      if (!PLAYS.includes(codec)) throw refused('Browsers cannot play this video. Save it as MP4 with H.264.');
      film = true;
    }
    if (!film) throw refused('There is no picture in this video');
    clean(b, movie);
    for (const x of all) if (!['ftyp', 'moov', 'mdat'].includes(x.type)) blank(b, x);
    return b;
  } catch (e) {
    if (e instanceof RangeError) throw broken(); // a length that points outside the file
    throw e;
  }
}
