/**
 * Makes the 3D models of the clinics' websites: node tools/models/make-models.mjs
 * They are our own, so no licence is needed. An artist's model can take the place of a file if its meshes keep these names
 * (tooth.glb: tooth; smile.glb: lips, gum, dark, teeth*).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { toGlb } from './glb.mjs';
import { box, clamp, cone, cut, join, mix, skin } from './surface.mjs';

const out = new URL('../../apps/web/public/c/site/', import.meta.url);
mkdirSync(out, { recursive: true });
const save = (name, glb) => { writeFileSync(new URL(name, out), glb); console.log(name, Math.round(glb.length / 1024), 'KB'); };

// ---- A molar: crown with four cusps, three grooves, four roots that part and close again. Height about 3.4.
const STEPS = 20;
const ROOTS = [[-1, 1, 1.8], [1, 1, 1.7], [-1, -1, 1.68], [1, -1, 1.82]].map(([sx, sz, len]) => {
  const curve = (t, a, b, c) => (1 - t) ** 2 * a + 2 * t * (1 - t) * b + t * t * c, steps = Array.from({ length: STEPS + 1 }, (_, i) => i / STEPS);
  return { at: steps.map((t) => [sx * curve(t, 0.38, 0.68, 0.47), curve(t, 0.2, -0.75, -len), sz * curve(t, 0.32, 0.54, 0.38)]), thick: steps.map((t) => 0.41 - 0.2 * t - 0.14 * t ** 3) };
});
export function molar([x, y, z]) {
  const t = clamp((y + 0.15) / 1.35), w = mix(0.7, 1, Math.sin(t * Math.PI * 0.62)); // narrow at the neck, widest above the middle
  let d = box([x / w, y - 0.62, z / w], [1.0, 0.78, 0.86], 0.42) * 0.8;
  for (const [cx, cz, h] of [[-0.5, 0.42, 1.3], [0.5, 0.42, 1.24], [-0.5, -0.42, 1.36], [0.5, -0.42, 1.28]]) d = join(d, Math.hypot(x - cx, (y - h + 0.28) * 0.95, z - cz) - 0.37, 0.22);
  d = cut(d, cone([x, y, z], [-0.6, 1.5, 0.02], [0.6, 1.5, -0.02], 0.13, 0.13), 0.22);
  d = cut(d, cone([x, y, z], [0.03, 1.52, -0.8], [-0.03, 1.52, 0.8], 0.12, 0.12), 0.22);
  d = cut(d, cone([x, y, z], [0, 1.35, 1.02], [0, 0.55, 1.04], 0.1, 0.03), 0.25);
  d = cut(d, cone([x, y, z], [0, 1.35, -1.02], [0, 0.55, -1.04], 0.1, 0.03), 0.25);
  let roots = 9;
  for (const { at, thick } of ROOTS) for (let i = 0; i < STEPS; i++) roots = Math.min(roots, cone([x, y, z], at[i], at[i + 1], thick[i], thick[i + 1]));
  return join(d, roots, 0.3);
}
const range = [[-1.4, -2.1, -1.3], [1.4, 1.75, 1.3]];
save('tooth.glb', toGlb({ tooth: skin(molar, ...range, 0.056, 6) }, [{ mesh: 'tooth' }]));

// ---- An implant: a crown on a post with a thread.
const crownOnly = ([x, y, z]) => cut(molar([x, y, z]), y + 0.02, 0.1);
const screw = ([x, y, z]) => {
  const r = Math.hypot(x, z), turn = Math.atan2(z, x) / (2 * Math.PI), t = clamp((-0.55 - y) / 1.5), ridge = Math.abs((((y * 5.2 - turn) % 1) + 1) % 1 - 0.5) * 2;
  return Math.max(r - (mix(0.36, 0.2, t) - 0.075 * ridge * (y < -0.5 ? 1 : 0)), Math.abs(y + 1.2) - 0.85) * 0.6;
};
const post = ([x, y, z]) => Math.max(Math.hypot(x, z) - mix(0.24, 0.33, clamp((y + 0.4) / 0.6)), Math.abs(y + 0.12) - 0.3);
save('implant.glb', toGlb({ crown: skin(crownOnly, [-1.4, -0.3, -1.3], [1.4, 1.75, 1.3], 0.075), screw: skin((p) => join(screw(p), post(p), 0.04), [-0.6, -2.2, -0.6], [0.6, 0.4, 0.6], 0.035, 1) }, [{ mesh: 'crown', position: [0, 0.2, 0] }, { mesh: 'screw', position: [0, 0.1, 0] }]));

// ---- A smile. Lips are drawn as two bands between curves; the teeth stand on an arch behind them.
const W = 1.85, face = (x) => -0.2 * x * x;
const arc = (u, p) => Math.pow(Math.max(0, 1 - u * u), p);
const lip = (inner, outer, thick, fold) => {
  const N = 200, M = 16, positions = [], indices = [];
  for (let i = 0; i <= N; i++) {
    const u = Math.sin(((i / N) * 2 - 1) * Math.PI * 0.5) , full = arc(u, 0.42);
    for (let j = 0; j <= M; j++) {
      const v = j / M, a = inner(u), b = outer(u), x = u * W * (1 + 0.02 * v);
      const round = Math.sin(Math.PI * Math.pow(v, 0.8)), roll = v < 0.2 ? Math.pow(1 - v / 0.2, 2) : 0;
      positions.push(x, mix(a, b, v) , face(x) + full * (thick * Math.pow(round, 0.75) - 0.1 * roll) + full * fold(u, v));
      if (i < N && j < M) { const p = i * (M + 1) + j, q = p + M + 1; indices.push(p, q, p + 1, p + 1, q, q + 1); }
    }
  }
  return { positions, indices };
};
const normals = (m, flip) => {
  const n = new Array(m.positions.length).fill(0), p = (i) => m.positions.slice(i * 3, i * 3 + 3);
  if (flip) for (let i = 0; i < m.indices.length; i += 3) [m.indices[i], m.indices[i + 1]] = [m.indices[i + 1], m.indices[i]];
  for (let i = 0; i < m.indices.length; i += 3) {
    const [a, b, c] = m.indices.slice(i, i + 3), [A, B, C] = [p(a), p(b), p(c)], u = B.map((v, k) => v - A[k]), v = C.map((x, k) => x - A[k]);
    const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const q of [a, b, c]) f.forEach((x, k) => (n[q * 3 + k] += x));
  }
  for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; }
  return { ...m, normals: n };
};
const bump = (u, at, w) => Math.exp(-(((u - at) / w) ** 2));
const crease = (u, v) => 0.0075 * Math.sin(u * 120 + Math.sin(u * 31) * 3 + v * 2) * Math.sin(Math.PI * v);
const upIn = (u) => 0.1 * arc(u, 0.9) - 0.16 * arc(u, 2), upOut = (u) => 0.1 * arc(u, 0.9) + 0.3 * arc(u, 0.75) + 0.045 * (bump(u, 0.15, 0.1) + bump(u, -0.15, 0.1)) - 0.035 * bump(u, 0, 0.07);
const lowIn = (u) => -0.74 * arc(u, 1.0), lowOut = (u) => -0.74 * arc(u, 1.0) - 0.46 * arc(u, 0.7);
const upper = normals(lip(upIn, upOut, 0.2, crease), false), lower = normals(lip(lowIn, lowOut, 0.27, crease), true);
const joined = { positions: [...upper.positions, ...lower.positions], normals: [...upper.normals, ...lower.normals], indices: [...upper.indices, ...lower.indices.map((i) => i + upper.positions.length / 3)] };

// One shape for each kind of tooth, seen from the front: width 1, height 1, thinner towards the edge.
const front = (edge, round, point, neck = 0.82) => ([x, y, z]) => {
  const t = clamp(y + 0.5), w = mix(edge, neck, Math.pow(t, 1.4)), depth = mix(0.13, 0.4, Math.pow(t, 0.8));
  // Rounder below than above, and the face is curved like a shield.
  const corner = mix(round, 0.2, t), tip = point * Math.abs(x) * (1 - t), sx = x / w;
  return (box([sx, y - tip * 0.5, 0], [0.5, 0.5, 1], corner) > 0 ? Math.hypot(Math.max(box([sx, y - tip * 0.5, 0], [0.5, 0.5, 1], corner), 0), Math.max(Math.abs(z + 0.35 * x * x) - depth, 0)) : Math.max(box([sx, y - tip * 0.5, 0], [0.5, 0.5, 1], corner), Math.abs(z + 0.35 * x * x) - depth)) * 0.7 - 0.045;
};
const shape = (f) => skin(f, [-0.75, -0.75, -0.7], [0.75, 0.75, 0.7], 0.064, 3);
const teeth = { teethA: shape(front(0.98, 0.16, 0.02)), teethB: shape(front(0.94, 0.24, 0.12)), teethC: shape(front(0.94, 0.3, 0.55)), teethD: shape(front(0.96, 0.3, 0.25)) };
const place = (row) => {
  const nodes = [];
  for (const side of [-1, 1]) {
    let along = row.gap;
    for (const [mesh, w, h, dy = 0] of row.teeth) {
      along += w / 2;
      // Walk along the arch, so that the teeth at the side turn away.
      let x = 0; for (let s = 0; s < along; s += 0.01) x += 0.01 / Math.hypot(1, 2 * row.bend * x);
      const angle = Math.atan(2 * row.bend * x), y = row.y + row.rise * x * x + dy;
      nodes.push({ mesh, name: `${row.name}${side < 0 ? 'L' : 'R'}${nodes.length}`, position: [side * x, y, row.z - row.bend * x * x], rotation: row.up ? [0, Math.sin((side * angle) / 2), 0, Math.cos((side * angle) / 2)] : [Math.cos((side * angle) / 2), 0, -Math.sin((side * angle) / 2), 0].map((v) => v), scale: [side * w * 0.93, h * 0.92, 0.42] });
      along += w / 2;
    }
  }
  return nodes;
};
const uppers = place({ name: 'teethUp', up: true, gap: 0, bend: 0.27, rise: 0.05, y: -0.17, z: -0.04, teeth: [['teethA', 0.35, 0.56], ['teethB', 0.305, 0.52, 0.02], ['teethC', 0.32, 0.55, 0.005], ['teethD', 0.29, 0.49, 0.015], ['teethD', 0.28, 0.42, 0]] });
const lowers = place({ name: 'teethLow', up: false, gap: 0, bend: 0.3, rise: 0.12, y: -0.6, z: -0.2, teeth: [['teethA', 0.235, 0.46], ['teethB', 0.255, 0.46], ['teethC', 0.29, 0.48], ['teethD', 0.28, 0.44], ['teethD', 0.26, 0.36, -0.02]] });
// The gum: a band that ends in small arches, one for each tooth. And the dark behind.
const band = (top, bottom, z, bulge, half = 1.62) => {
  const N = 200, M = 8, positions = [], indices = [];
  for (let i = 0; i <= N; i++) for (let j = 0; j <= M; j++) {
    const x = ((i / N) * 2 - 1) * half, v = j / M;
    positions.push(x, mix(top(x), Math.min(top(x), bottom(x)), v), z(x) + bulge * Math.sin(Math.PI * v));
    if (i < N && j < M) { const p = i * (M + 1) + j, q = p + M + 1; indices.push(p, p + 1, q, p + 1, q + 1, q); }
  }
  return normals({ positions, indices }, false);
};
const arches = (nodes) => (x) => { let best = 9, at = 0, w = 1; for (const n of nodes) { const d = Math.abs(x - n.position[0]); if (d < best) { best = d; at = n.position[1] + n.scale[1] * 0.4; w = Math.abs(n.scale[0]) * Math.cos(Math.atan(0.54 * x)); } } return at - 0.1 * Math.pow(clamp((best / w) * 2), 2.2); };
const gum = band((x) => upIn(x / W) + 0.09, arches(uppers), (x) => 0.045 - 0.27 * x * x, 0.05, 1.45);
const dark = band((x) => upIn(x / W) + 0.03, (x) => lowIn(x / W) - 0.04, (x) => -0.42 - 0.08 * x * x, 0, 1.845);
save('smile.glb', toGlb({ lips: joined, gum, dark, ...teeth }, [{ mesh: 'lips' }, { mesh: 'gum' }, { mesh: 'dark' }, ...uppers, ...lowers]));

// ---- The cut through the two roots at the side, as a picture: how deep inside the tooth each point is (0 outside, 255 at 0.5).
const CUT = -0.5, PW = 192, PH = 288, inside = new Uint8Array(PW * PH), px = 2.6 / PW, py = 3.9 / PH;
const flat = (i, j) => molar([CUT, 1.75 - (j + 0.5) * py, (i + 0.5) * px - 1.3]);
for (let j = 0; j < PH; j++) for (let i = 0; i < PW; i++) inside[j * PW + i] = flat(i, j) < 0 ? 1 : 0;
const rim = [];
for (let j = 1; j < PH - 1; j++) for (let i = 1; i < PW - 1; i++) if (!inside[j * PW + i] && (inside[j * PW + i - 1] || inside[j * PW + i + 1] || inside[(j - 1) * PW + i] || inside[(j + 1) * PW + i])) rim.push([i, j]);
const depth = new Uint8Array(PW * PH);
for (let j = 0; j < PH; j++) for (let i = 0; i < PW; i++) if (inside[j * PW + i]) depth[j * PW + i] = Math.min(255, Math.round((Math.min(...rim.map(([a, b]) => Math.hypot((a - i) * px, (b - j) * py))) / 0.5) * 255));
await sharp(depth, { raw: { width: PW, height: PH, channels: 1 } }).png({ compressionLevel: 9 }).toFile(fileURLToPath(new URL('section.png', out)));
