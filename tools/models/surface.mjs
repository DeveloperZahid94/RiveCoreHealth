/** Shapes described as distances ("how far is this point from the skin"), and the skin of such a shape as a mesh of squares. */
export const mix = (a, b, t) => a + (b - a) * t;
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
/** Two shapes grown together, with a soft seam of width k. */
export const join = (a, b, k) => { const h = clamp(0.5 + (0.5 * (b - a)) / k); return mix(b, a, h) - k * h * (1 - h); };
/** a without b. */
export const cut = (a, b, k) => -join(-a, b, k);
export const box = ([x, y, z], [w, h, d], r) => {
  const q = [Math.abs(x) - w + r, Math.abs(y) - h + r, Math.abs(z) - d + r];
  return Math.hypot(...q.map((v) => Math.max(v, 0))) + Math.min(Math.max(...q), 0) - r;
};
/** A stick from a to b that gets thinner. */
export const cone = (p, a, b, ra, rb) => {
  const ab = b.map((v, i) => v - a[i]), ap = p.map((v, i) => v - a[i]);
  const t = clamp(ab.reduce((s, v, i) => s + v * ap[i], 0) / ab.reduce((s, v) => s + v * v, 0));
  return Math.hypot(...ap.map((v, i) => v - ab[i] * t)) - mix(ra, rb, t);
};

const gradient = (f, p, e = 1e-3) => {
  const g = [0, 1, 2].map((i) => { const a = [...p], b = [...p]; a[i] += e; b[i] -= e; return f(a) - f(b); }), l = Math.hypot(...g) || 1;
  return { n: g.map((v) => v / l), slope: l / (2 * e) };
};
/** Naive surface nets: one point in each cell the skin passes through, one square for each edge it crosses. */
export function skin(f, min, max, cell, relax = 4) {
  const n = min.map((v, i) => Math.ceil((max[i] - v) / cell) + 1), at = (i, j, k) => i + n[0] * (j + n[1] * k);
  const grid = new Float32Array(n[0] * n[1] * n[2]);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) grid[at(i, j, k)] = f([min[0] + i * cell, min[1] + j * cell, min[2] + k * cell]);
  const points = [], id = new Int32Array(grid.length).fill(-1);
  for (let k = 0; k < n[2] - 1; k++) for (let j = 0; j < n[1] - 1; j++) for (let i = 0; i < n[0] - 1; i++) {
    let s = [0, 0, 0], c = 0;
    for (let e = 0; e < 12; e++) {
      const axis = e >> 2, u = e & 1, v = (e >> 1) & 1, a = [0, 0, 0];
      a[(axis + 1) % 3] = u; a[(axis + 2) % 3] = v;
      const b = [...a]; b[axis] = 1;
      const da = grid[at(i + a[0], j + a[1], k + a[2])], db = grid[at(i + b[0], j + b[1], k + b[2])];
      if (da < 0 === db < 0) continue;
      a[axis] = da / (da - db);
      s = s.map((x, q) => x + a[q]); c++;
    }
    if (!c) continue;
    id[at(i, j, k)] = points.length;
    points.push([min[0] + (i + s[0] / c) * cell, min[1] + (j + s[1] / c) * cell, min[2] + (k + s[2] / c) * cell]);
  }
  const quads = [];
  for (let k = 1; k < n[2] - 1; k++) for (let j = 1; j < n[1] - 1; j++) for (let i = 1; i < n[0] - 1; i++) for (let axis = 0; axis < 3; axis++) {
    const o = [i, j, k], far = [...o]; far[axis]++;
    const a = grid[at(...o)] < 0, b = grid[at(...far)] < 0;
    if (a === b) continue;
    const u = (axis + 1) % 3, v = (axis + 2) % 3, q = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([du, dv]) => { const c = [...o]; c[u] -= du; c[v] -= dv; return id[at(...c)]; });
    if (q.includes(-1)) continue;
    quads.push(a ? q : q.reverse());
  }
  // Even out the squares, then put each point back on the skin.
  const near = points.map(() => new Set());
  for (const q of quads) q.forEach((a, i) => { near[a].add(q[(i + 1) % 4]); near[q[(i + 1) % 4]].add(a); });
  for (let r = 0; r <= relax; r++) {
    if (r) { const old = points.map((p) => [...p]); points.forEach((p, i) => near[i].size && p.forEach((_, a) => (p[a] = mix(p[a], [...near[i]].reduce((s, m) => s + old[m][a], 0) / near[i].size, 0.5)))); }
    for (const p of points) for (let s = 0; s < 2; s++) { const { n: g, slope } = gradient(f, p), d = f(p) / Math.max(slope, 0.3); p.forEach((_, a) => (p[a] -= g[a] * d)); }
  }
  return { positions: points.flat(), normals: points.flatMap((p) => gradient(f, p).n), indices: quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]) };
}
