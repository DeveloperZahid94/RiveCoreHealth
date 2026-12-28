/** Writes a small binary glTF: positions and normals quantised (KHR_mesh_quantization), shared meshes placed by nodes. */
export function toGlb(meshes, nodes) {
  const parts = [], views = [], accessors = [];
  let length = 0;
  const add = (array, view, accessor) => {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength), pad = Buffer.alloc((4 - (bytes.length % 4)) % 4);
    views.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, ...view });
    accessors.push({ bufferView: views.length - 1, ...accessor });
    parts.push(bytes, pad);
    length += bytes.length + pad.length;
    return accessors.length - 1;
  };
  const placed = {};
  const built = Object.entries(meshes).map(([name, m]) => {
    const n = m.positions.length / 3, size = Math.max(...m.positions.map(Math.abs));
    placed[name] = size;
    const position = new Int16Array(n * 4), min = [1, 1, 1], max = [-1, -1, -1];
    m.positions.forEach((v, i) => {
      const q = Math.round((v / size) * 32767), a = i % 3;
      position[Math.floor(i / 3) * 4 + a] = q;
      min[a] = Math.min(min[a], q / 32767); max[a] = Math.max(max[a], q / 32767);
    });
    const raw = (list) => list.map((v) => Math.round(v * 32767));
    const primitive = { attributes: { POSITION: add(position, { byteStride: 8, target: 34962 }, { componentType: 5122, normalized: true, count: n, type: 'VEC3', min: raw(min), max: raw(max) }) } };
    if (m.normals) {
      const normal = new Int8Array(n * 4);
      m.normals.forEach((v, i) => (normal[Math.floor(i / 3) * 4 + (i % 3)] = Math.round(v * 127)));
      primitive.attributes.NORMAL = add(normal, { byteStride: 4, target: 34962 }, { componentType: 5120, normalized: true, count: n, type: 'VEC3' });
    }
    primitive.indices = add(n > 65535 ? new Uint32Array(m.indices) : new Uint16Array(m.indices), { target: 34963 }, { componentType: n > 65535 ? 5125 : 5123, count: m.indices.length, type: 'SCALAR' });
    return { name, primitives: [primitive] };
  });
  const names = Object.keys(meshes);
  const json = {
    asset: { version: '2.0', generator: 'RiveCoreHealth tools/models' }, extensionsUsed: ['KHR_mesh_quantization'], extensionsRequired: ['KHR_mesh_quantization'], scene: 0, scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes: nodes.map(({ mesh, name = mesh, position = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1] }) => ({ name, mesh: names.indexOf(mesh), translation: position, rotation, scale: scale.map((s) => s * placed[mesh]) })),
    meshes: built, accessors, bufferViews: views, buffers: [{ byteLength: length }],
  };
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const chunk = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32LE(data.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, data]); };
  const body = Buffer.concat([chunk(0x4e4f534a, text), chunk(0x004e4942, Buffer.concat(parts))]);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(body.length + 12, 8);
  return Buffer.concat([head, body]);
}
