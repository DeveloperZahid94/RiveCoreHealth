/* SHA-256 of a file of any size, piece by piece: the browser's own digest needs the whole file in memory. */
const K = new Uint32Array(64), START = new Uint32Array(8);
for (let n = 2, i = 0; i < 64; n++) {
  let prime = true;
  for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
  if (!prime) continue;
  if (i < 8) START[i] = fraction(n ** (1 / 2));
  K[i++] = fraction(n ** (1 / 3));
}
function fraction(x: number): number {
  return ((x - Math.floor(x)) * 0x1_0000_0000) >>> 0;
}

export async function sha256(file: Blob, progress: (part: number) => void = () => undefined): Promise<string> {
  const h = START.slice(), w = new Uint32Array(64), PIECE = 4 * 1024 * 1024;
  const block = (bytes: DataView, at: number) => {
    for (let i = 0; i < 16; i++) w[i] = bytes.getUint32(at + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      w[i] = w[i - 16] + w[i - 7] + (((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3)) + (((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10));
    }
    let [a, b, c, d, e, f, g, x] = h;
    for (let i = 0; i < 64; i++) {
      const t = (x + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const s = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      x = g; g = f; f = e; e = (d + t) | 0; d = c; c = b; b = a; a = (t + s) | 0;
    }
    [a, b, c, d, e, f, g, x].forEach((v, i) => (h[i] += v));
  };
  const whole = Math.floor(file.size / 64) * 64;
  for (let at = 0; at < whole; at += PIECE) {
    const bytes = new DataView(await file.slice(at, Math.min(at + PIECE, whole)).arrayBuffer());
    for (let i = 0; i < bytes.byteLength; i += 64) block(bytes, i);
    progress(at / file.size);
  }
  const rest = new Uint8Array(await file.slice(whole).arrayBuffer()), end = new Uint8Array(rest.length < 56 ? 64 : 128), view = new DataView(end.buffer);
  end.set(rest);
  end[rest.length] = 0x80;
  view.setUint32(end.length - 8, Math.floor(file.size / 0x2000_0000));
  view.setUint32(end.length - 4, (file.size * 8) >>> 0);
  for (let i = 0; i < end.length; i += 64) block(view, i);
  return [...h].map((v) => v.toString(16).padStart(8, '0')).join('');
}
