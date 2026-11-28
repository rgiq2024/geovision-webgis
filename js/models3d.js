// External 3D models on the map (glTF / GLB / OBJ) rendered with three.js
// inside a MapLibre custom layer, georeferenced by longitude / latitude,
// altitude, heading, scale (or real-world size) — place at the map centre,
// pick on the map, or type coordinates.
import { LIBS } from './config.js';
import { map, state } from './map.js';
import { h, bus, toast, runTask, pickFile, readFileAs, fmt, loadScript, uid } from './util.js';
import { field, select, btn, num, row } from './ui.js';
import { drawOpts } from './draw.js';

/* global THREE */
export const MODELS = [];
const LAYER_ID = 'ov-models3d';
let layerAdded = false, picking = null;

async function ensureThree(obj = false) {
  await loadScript(LIBS.three);
  await loadScript(LIBS.gltf);
  if (obj) await loadScript(LIBS.gltf.replace('GLTFLoader.js', 'OBJLoader.js'));
}

// ------------------------------------------------------------------ custom layer
const customLayer = {
  id: LAYER_ID, type: 'custom', renderingMode: '3d',
  onAdd(m, gl) {
    this.camera = new THREE.Camera();
    this.scene = new THREE.Scene();
    this.renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
    this.renderer.autoClear = false;
    const amb = new THREE.AmbientLight(0xffffff, 0.75);
    const sun = new THREE.DirectionalLight(0xffffff, 0.85); sun.position.set(0.4, 1, 0.6);
    const fill = new THREE.DirectionalLight(0xffffff, 0.35); fill.position.set(-0.6, 0.4, -0.5);
    this.lights = [amb, sun, fill];
  },
  render(gl, matrix) {
    const P = new THREE.Matrix4().fromArray(matrix);
    const now = performance.now() / 1000;
    let anySpin = false;
    for (const m of MODELS) for (const sp of (m.visible && m.object?.userData?.spin) || []) { sp.o.rotation[sp.axis] = now * sp.speed; anySpin = true; }
    for (const m of MODELS) {
      if (!m.visible || !m.object) continue;
      const mc = maplibregl.MercatorCoordinate.fromLngLat(m.lngLat, m.alt || 0);
      const s = mc.meterInMercatorCoordinateUnits() * m.scale;
      const l = new THREE.Matrix4().makeTranslation(mc.x, mc.y, mc.z)
        .scale(new THREE.Vector3(s, -s, s))
        .multiply(new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1, 0, 0), Math.PI / 2))
        .multiply(new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(0, 1, 0), (-m.heading * Math.PI) / 180));
      this.scene.children.length = 0;
      this.scene.add(...this.lights, m.object);
      this.camera.projectionMatrix = P.clone().multiply(l);
      this.renderer.resetState();
      this.renderer.render(this.scene, this.camera);
    }
    if (anySpin && spinning) map.triggerRepaint();
  },
};
function ensureLayer() {
  if (!map.getLayer(LAYER_ID)) { map.addLayer(customLayer); layerAdded = true; }
  map.triggerRepaint();
}

// ------------------------------------------------------------------ model handling
function normalise(obj) {
  // centre on X/Z, sit on the ground (y = 0) — glTF is y-up, metres
  const box = new THREE.Box3().setFromObject(obj);
  const c = box.getCenter(new THREE.Vector3());
  const g = new THREE.Group();
  obj.position.sub(new THREE.Vector3(c.x, box.min.y, c.z));
  g.add(obj);
  const sz = box.getSize(new THREE.Vector3());
  return { group: g, size: [sz.x, sz.y, sz.z] };
}
function setOpacity(m) {
  m.object?.traverse((o) => { if (o.material) for (const mat of [].concat(o.material)) { mat.transparent = m.opacity < 1; mat.opacity = m.opacity; } });
}
async function addModelFromBuffer(buf, name, kind, opts = {}) {
  await ensureThree(kind === 'obj');
  let obj;
  if (kind === 'obj') {
    obj = new THREE.OBJLoader().parse(typeof buf === 'string' ? buf : new TextDecoder().decode(buf));
    obj.traverse((o) => { if (o.isMesh) o.material = new THREE.MeshStandardMaterial({ color: 0xc9ccd1, roughness: 0.75, metalness: 0.05 }); });
  } else {
    obj = await new Promise((res, rej) => new THREE.GLTFLoader().parse(buf, '', (g) => res(g.scene), (e) => rej(new Error(`Could not read the model: ${e?.message || e}`))));
  }
  return register(obj, name, { ...opts, kind, buf });
}
function register(obj, name, opts = {}) {
  const { group, size } = normalise(obj);
  const c = map.getCenter();
  const m = {
    id: uid('m3d'), name, object: group, size, visible: true, opacity: 1,
    lngLat: opts.lngLat || [c.lng, c.lat], alt: opts.alt ?? 0, heading: opts.heading ?? 0, scale: opts.scale ?? 1,
    kind: opts.kind, src: opts.src || null, procedural: opts.procedural || null,
  };
  if (opts.buf && !m.src && opts.buf.byteLength < 15 * 1048576) m.src = { kind: opts.kind, b64: toB64(opts.buf) };
  MODELS.push(m);
  setOpacity(m);
  ensureLayer();
  bus.emit('models');
  return m;
}
const toB64 = (buf) => { const u8 = new Uint8Array(buf); let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = (b64) => { const bin = atob(b64); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return u8.buffer; };

/** Procedural sample models (no download needed). Metres, Y-up, front towards −Z (north at heading 0). */
export const SAMPLES = [
  { group: 'Buildings', items: [['house', 'House'], ['villa', 'Villa with pool'], ['office', 'Office block'], ['tower', 'Skyscraper'], ['warehouse', 'Factory / warehouse'], ['dome', 'Domed building'], ['hangar', 'Aircraft hangar']] },
  { group: 'Aircraft', items: [['aircraft', 'Airliner'], ['jet', 'Fighter jet'], ['helicopter', 'Helicopter (rotor animates)'], ['drone', 'Drone (rotors animate)']] },
  { group: 'Ships', items: [['ship', 'Container ship'], ['warship', 'Frigate'], ['boat', 'Yacht'], ['tug', 'Tugboat']] },
  { group: 'Vehicles', items: [['car', 'Car'], ['truck', 'Truck'], ['bus', 'Bus'], ['tank', 'Main battle tank'], ['train', 'Train (3 cars)']] },
  { group: 'Trees & nature', items: [['tree', 'Broadleaf tree'], ['pine', 'Pine tree'], ['palm', 'Palm tree'], ['bush', 'Bush'], ['rock', 'Rock']] },
  { group: 'Infrastructure', items: [['turbine', 'Wind turbine (animates)'], ['radar', 'Radar (animates)'], ['oiltank', 'Oil storage tank'], ['lighthouse', 'Lighthouse'], ['mast', 'Telecom mast'], ['streetlight', 'Street light'], ['container', 'Shipping container']] },
];
const SAMPLE_NAME = Object.fromEntries(SAMPLES.flatMap((g) => g.items));
let spinning = false;

async function sample(kind) {
  await ensureThree();
  const g = new THREE.Group();
  const spin = [];
  const mat = (c, r = 0.6, m = 0.15, extra = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m, ...extra });
  const add = (geo, material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, parent = g) => { const o = new THREE.Mesh(geo, material); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); parent.add(o); return o; };
  const box = (w, hh, d, c, x, y, z, parent) => add(new THREE.BoxGeometry(w, hh, d), typeof c === 'number' ? mat(c) : c, x, y, z, 0, 0, 0, parent);
  const cyl = (rt, rb, hh, c, x, y, z, seg = 16, parent) => add(new THREE.CylinderGeometry(rt, rb, hh, seg), typeof c === 'number' ? mat(c) : c, x, y, z, 0, 0, 0, parent);
  const roof = (w, hh, d, c, y) => { // gable roof, ridge along Z
    const sh = new THREE.Shape(); sh.moveTo(-w / 2, 0); sh.lineTo(w / 2, 0); sh.lineTo(0, hh); sh.closePath();
    const geo = new THREE.ExtrudeGeometry(sh, { depth: d, bevelEnabled: false }); geo.translate(0, 0, -d / 2);
    return add(geo, mat(c, 0.8, 0), 0, y, 0);
  };
  const windows = (w, hh, d, floors, y0, fh, c = 0x9fc6e6) => { for (let f = 0; f < floors; f++) { const y = y0 + f * fh + fh * 0.55; box(w + 0.15, fh * 0.42, d + 0.15, mat(c, 0.2, 0.6), 0, y, 0); } };
  const wheel = (r, wdt, x, y, z) => add(new THREE.CylinderGeometry(r, r, wdt, 16), mat(0x202326, 0.9, 0), x, y, z, 0, 0, Math.PI / 2);
  switch (kind) {
    case 'house':
      box(10, 5.5, 12, 0xe9dcc6, 0, 2.75, 0); roof(11.2, 3.6, 13, 0xa5462d, 5.5);
      box(1.2, 2.2, 0.2, 0x6b4426, 0, 1.1, -6.05); for (const x of [-3, 3]) box(1.6, 1.3, 0.2, 0x9fc6e6, x, 3.2, -6.05);
      box(1, 2.5, 1, 0x8a6e5a, 3, 8, 3); break;
    case 'villa':
      box(18, 4, 12, 0xf3efe7, 0, 2, 0); box(10, 3.6, 10, 0xf3efe7, 4, 5.8, 1); box(18.6, 0.4, 12.6, 0xcfc8bb, 0, 4.1, 0); box(10.6, 0.4, 10.6, 0xcfc8bb, 4, 7.7, 1);
      windows(18, 4, 12, 1, 0, 4); box(12, 0.3, 6, mat(0x37a6d9, 0.1, 0.2), -2, 0.15, -10); box(13, 0.2, 7, 0xe2dccc, -2, 0.05, -10); break;
    case 'office': {
      const H = 32; box(24, H, 18, 0xc8ced3, 0, H / 2, 0); windows(24, H, 18, 8, 0, 4, 0x6f9fc4); box(25, 0.8, 19, 0x9aa3aa, 0, H + 0.4, 0); box(6, 3, 5, 0x9aa3aa, 4, H + 2, 2); break;
    }
    case 'tower':
      box(40, 18, 30, 0xb9c2c9, 0, 9, 0); box(22, 100, 22, mat(0x6f8ea6, 0.35), 0, 68, 0);
      for (let y = 22; y < 118; y += 6) box(22.4, 0.6, 22.4, 0xdfe5ea, 0, y, 0);
      add(new THREE.ConeGeometry(3, 22, 12), mat(0xdfe5ea), 0, 129, 0); break;
    case 'warehouse':
      box(60, 12, 36, 0xb7bec4, 0, 6, 0); roof(62, 5, 38, 0x7d8a93, 12); cyl(1.6, 2.2, 30, 0x8e5b49, 22, 15, 12);
      for (let i = -2; i <= 2; i++) box(6, 7, 0.3, 0x5a6a75, i * 11, 3.5, -18.1); break;
    case 'dome':
      box(30, 12, 30, 0xf1e9d8, 0, 6, 0); add(new THREE.SphereGeometry(10, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), mat(0x3f8fb0, 0.35, 0.4), 0, 12, 0);
      add(new THREE.ConeGeometry(0.6, 4, 8), mat(0xd4af37, 0.3, 0.8), 0, 23.5, 0);
      for (const [x, z] of [[-13, -13], [13, -13], [-13, 13], [13, 13]]) { cyl(1.2, 1.4, 30, 0xf1e9d8, x, 15, z); add(new THREE.ConeGeometry(1.5, 4, 12), mat(0x3f8fb0), x, 32, z); }
      break;
    case 'hangar': {
      const geo = new THREE.CylinderGeometry(25, 25, 70, 32, 1, false, -Math.PI / 2, Math.PI); geo.rotateX(Math.PI / 2);
      add(geo, mat(0xa9b4bb, 0.5, 0.5, { side: THREE.DoubleSide }), 0, 0, 0); box(40, 18, 0.5, 0x5a6670, 0, 9, -35); break;
    }
    case 'aircraft': {
      const body = add(new THREE.CylinderGeometry(2, 2, 36, 20), mat(0xe8ecef), 0, 4, 0, Math.PI / 2);
      add(new THREE.ConeGeometry(2, 5, 20), mat(0xe8ecef), 0, 4, -20.5, -Math.PI / 2); void body;
      box(36, 0.6, 7, 0xc7cdd3, 0, 3.2, 0); box(12, 0.4, 3.5, 0xc7cdd3, 0, 4.5, 16); box(0.5, 7, 4, 0x2a78d6, 0, 8, 16);
      for (const x of [-8, 8]) add(new THREE.CylinderGeometry(1.2, 1.2, 4, 14), mat(0x8a969c), x, 2, -1.5, Math.PI / 2);
      break;
    }
    case 'jet': {
      const grey = mat(0x7d8790, 0.5, 0.3);
      add(new THREE.CylinderGeometry(0.9, 1.2, 14, 16), grey, 0, 2, 0, Math.PI / 2); add(new THREE.ConeGeometry(0.9, 4, 16), grey, 0, 2, -9, -Math.PI / 2);
      const wing = new THREE.Shape(); wing.moveTo(0, -3); wing.lineTo(6, 3); wing.lineTo(6, 4.5); wing.lineTo(0, 4.5); wing.lineTo(-6, 4.5); wing.lineTo(-6, 3); wing.closePath();
      const wg = new THREE.ExtrudeGeometry(wing, { depth: 0.25, bevelEnabled: false }); wg.rotateX(Math.PI / 2); add(wg, grey, 0, 2, 0);
      box(0.25, 3, 2.5, grey, -1.2, 3.8, 5.5); box(0.25, 3, 2.5, grey, 1.2, 3.8, 5.5);
      add(new THREE.SphereGeometry(0.8, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat(0x223344, 0.1, 0.8), 0, 2.7, -3.5); break;
    }
    case 'helicopter': {
      const c = mat(0x4f5d3a, 0.55, 0.2);
      add(new THREE.SphereGeometry(1.8, 20, 14), c, 0, 2.4, -1).scale.set(1, 0.9, 1.6); box(0.5, 0.6, 8, c, 0, 2.6, 5); box(0.2, 2, 1.2, c, 0, 3.4, 8.8);
      for (const x of [-1.2, 1.2]) box(0.15, 0.15, 5, 0x222222, x, 0.4, -1);
      cyl(0.2, 0.2, 1, 0x333333, 0, 4.2, -1);
      const rotor = new THREE.Group(); rotor.position.set(0, 4.7, -1); g.add(rotor);
      box(13, 0.08, 0.45, 0x222222, 0, 0, 0, rotor); box(0.45, 0.08, 13, 0x222222, 0, 0, 0, rotor);
      spin.push({ o: rotor, axis: 'y', speed: 14 }); break;
    }
    case 'drone': {
      box(0.5, 0.2, 0.5, 0x222831, 0, 0.6, 0);
      for (const [x, z] of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]]) {
        box(0.05, 0.05, 0.85, 0x222831, x / 2, 0.6, z / 2).rotation.y = Math.atan2(x, z);
        const r = new THREE.Group(); r.position.set(x, 0.72, z); g.add(r); box(0.5, 0.01, 0.05, 0xcccccc, 0, 0, 0, r); spin.push({ o: r, axis: 'y', speed: 30 });
      }
      break;
    }
    case 'ship': {
      const hull = mat(0x2d3f50, 0.7, 0.2);
      box(30, 12, 160, hull, 0, 6, 8); const bow = new THREE.Shape(); bow.moveTo(-15, 0); bow.lineTo(15, 0); bow.lineTo(0, -22); bow.closePath();
      const bg = new THREE.ExtrudeGeometry(bow, { depth: 12, bevelEnabled: false }); bg.rotateX(-Math.PI / 2); add(bg, hull, 0, 0, -72);
      box(30.2, 1.5, 160.2, 0xa83232, 0, 1, 8);
      const cols = [0xc0392b, 0x2980b9, 0x27ae60, 0xd68910, 0x7f8c8d, 0x8e44ad];
      for (let i = 0; i < 9; i++) for (let k = 0; k < 3; k++) box(26, 2.6, 13, cols[(i * 3 + k) % cols.length], 0, 13.3 + k * 2.7, -58 + i * 14);
      box(28, 14, 10, 0xeeeeee, 0, 19, 74); box(4, 8, 4, 0x333333, 0, 28, 80); break;
    }
    case 'warship': {
      const grey = mat(0x8d969d, 0.6, 0.3);
      box(16, 8, 110, grey, 0, 4, 5); add(new THREE.ConeGeometry(8, 20, 4, 1), grey, 0, 4, -59, -Math.PI / 2, Math.PI / 4).scale.set(1, 1, 0.5);
      box(12, 9, 30, grey, 0, 12.5, 10); box(8, 7, 12, grey, 0, 20, 4); cyl(0.5, 0.8, 16, 0x6d767c, 0, 31, 4, 8);
      cyl(2.2, 2.5, 2, grey, 0, 9, -30); add(new THREE.CylinderGeometry(0.3, 0.3, 7, 8), grey, 0, 9.5, -34, Math.PI / 2);
      box(10, 1, 14, 0x55606a, 0, 8.5, 45); break;
    }
    case 'boat': {
      const w = mat(0xffffff, 0.4, 0.1);
      box(4.4, 1.6, 13, w, 0, 0.8, 1); add(new THREE.ConeGeometry(2.2, 4, 4), w, 0, 0.8, -7.2, -Math.PI / 2, Math.PI / 4).scale.set(1, 1, 0.5);
      box(3.2, 1.6, 5, mat(0xf0f0f0), 0, 2.4, 2); box(3.3, 0.6, 5.1, mat(0x203040, 0.2, 0.5), 0, 2.8, 2); box(4.5, 0.3, 13.1, 0x274a6e, 0, 0.3, 1); break;
    }
    case 'tug': box(9, 3, 26, 0x2b2b2b, 0, 1.5, 0); box(9.2, 1, 26.2, 0xb93a32, 0, 0.5, 0); box(6, 4, 8, 0xf2f2f2, 0, 5, 2); box(5, 2.5, 5, 0xf2f2f2, 0, 8, 1); cyl(0.8, 0.8, 4, 0xd35400, 0, 9, 6); break;
    case 'car': {
      const body = mat(0xc0392b, 0.35, 0.5);
      box(1.8, 0.7, 4.5, body, 0, 0.65, 0); box(1.6, 0.6, 2.4, body, 0, 1.3, 0.2); box(1.62, 0.45, 2.2, mat(0x223344, 0.1, 0.6), 0, 1.32, 0.2);
      for (const x of [-0.9, 0.9]) for (const z of [-1.4, 1.4]) wheel(0.34, 0.25, x, 0.34, z); break;
    }
    case 'truck':
      box(2.5, 2.6, 2.4, 0xe6e6e6, 0, 1.9, -4.6); box(2.4, 0.9, 1.6, mat(0x223344, 0.1, 0.6), 0, 2.4, -5.4); box(2.5, 3, 8, 0x2e86c1, 0, 2.2, 1);
      for (const x of [-1.15, 1.15]) for (const z of [-4.6, -0.5, 1, 3.8]) wheel(0.5, 0.35, x, 0.5, z); break;
    case 'bus':
      box(2.55, 3, 12, 0xf1c40f, 0, 1.9, 0); box(2.6, 0.9, 11, mat(0x223344, 0.1, 0.6), 0, 2.4, 0.3);
      for (const x of [-1.2, 1.2]) for (const z of [-4, 4]) wheel(0.5, 0.3, x, 0.5, z); break;
    case 'tank': {
      const olive = mat(0x5b6b3a, 0.8, 0.2);
      box(3.6, 1.2, 7.8, olive, 0, 1.3, 0); for (const x of [-1.75, 1.75]) box(0.7, 1.1, 8.2, 0x2f2f2a, x, 0.6, 0);
      cyl(1.5, 1.7, 0.9, olive, 0, 2.35, 0.6, 12); add(new THREE.CylinderGeometry(0.12, 0.15, 5.5, 8), olive, 0, 2.4, -3, Math.PI / 2); break;
    }
    case 'train': for (let i = 0; i < 3; i++) { box(3, 3.6, 18, i ? 0xdfe6e9 : 0xc0392b, 0, 2.3, i * 19); box(3.05, 0.8, 16, mat(0x223344, 0.1, 0.6), 0, 2.9, i * 19); box(2.2, 0.5, 17, 0x333333, 0, 0.4, i * 19); } break;
    case 'tree': {
      cyl(0.35, 0.5, 5, mat(0x6b4f35, 0.9, 0), 0, 2.5, 0, 8);
      const leaf = mat(0x3f7f3a, 0.9, 0);
      for (const [x, y, z, r] of [[0, 6.5, 0, 2.8], [1.6, 5.6, 0.6, 2], [-1.5, 5.8, -0.4, 2.1], [0.3, 5.4, -1.6, 1.9], [-0.4, 7.6, 0.6, 1.8]]) add(new THREE.SphereGeometry(r, 14, 10), leaf, x, y, z);
      break;
    }
    case 'pine': cyl(0.25, 0.35, 3, mat(0x5b4330, 0.9, 0), 0, 1.5, 0, 8); for (const [y, r, hh] of [[3.5, 2.6, 4], [5.7, 2, 3.4], [7.6, 1.4, 2.8]]) add(new THREE.ConeGeometry(r, hh, 12), mat(0x2f5d3a, 0.9, 0), 0, y, 0); break;
    case 'palm': {
      for (let i = 0; i < 8; i++) cyl(0.28 - i * 0.012, 0.3 - i * 0.012, 1.2, mat(0x8b6d4a, 0.9, 0), i * 0.06, 0.6 + i * 1.15, 0, 8);
      for (let k = 0; k < 8; k++) { const f = add(new THREE.ConeGeometry(0.5, 4.5, 4), mat(0x3b8a3a, 0.8, 0), 0, 0, 0, 0, 0, 0); f.scale.set(1, 1, 0.15); const pv = new THREE.Group(); pv.position.set(0.5, 9.4, 0); pv.rotation.set(0, (k / 8) * Math.PI * 2, -1.1); g.remove(f); f.position.set(0, 2.2, 0); pv.add(f); g.add(pv); }
      break;
    }
    case 'bush': for (const [x, z, r] of [[0, 0, 1], [0.8, 0.3, 0.8], [-0.7, 0.2, 0.75], [0.1, -0.7, 0.7]]) add(new THREE.SphereGeometry(r, 12, 8), mat(0x4c8a3f, 0.9, 0), x, r * 0.8, z); break;
    case 'rock': add(new THREE.DodecahedronGeometry(2.2, 0), mat(0x8c8a84, 0.95, 0), 0, 1.4, 0).scale.set(1.3, 0.7, 1); break;
    case 'turbine': {
      cyl(1.2, 2.2, 80, 0xf2f2f2, 0, 40, 0, 20); box(2.4, 2.4, 6, 0xf2f2f2, 0, 81, 0.8);
      const hub = new THREE.Group(); hub.position.set(0, 81, -2.6); g.add(hub);
      add(new THREE.SphereGeometry(1.4, 12, 8), mat(0xffffff), 0, 0, 0, 0, 0, 0, hub);
      for (let k = 0; k < 3; k++) { const pv = new THREE.Group(); pv.rotation.z = (k / 3) * Math.PI * 2; hub.add(pv); box(1.6, 40, 0.4, 0xffffff, 0, 20, 0, pv); }
      spin.push({ o: hub, axis: 'z', speed: 1.2 }); break;
    }
    case 'radar': {
      cyl(1.2, 1.6, 12, 0xb8bec2, 0, 6, 0, 12); box(5, 1, 5, 0x8a9399, 0, 12.5, 0);
      const r = new THREE.Group(); r.position.set(0, 13, 0); g.add(r); box(9, 3, 0.4, 0xdde3e6, 0, 1.8, 0, r); cyl(0.3, 0.3, 1.5, 0x777777, 0, 0.5, 0, 8, r);
      spin.push({ o: r, axis: 'y', speed: 1.5 }); break;
    }
    case 'oiltank': cyl(20, 20, 16, 0xe5e8e8, 0, 8, 0, 40); cyl(20.2, 20.2, 0.8, 0xb7bdc0, 0, 16.2, 0, 40); for (let y = 2; y < 16; y += 3.5) cyl(20.1, 20.1, 0.3, 0xcfd4d6, 0, y, 0, 40); break;
    case 'lighthouse': cyl(2.4, 3.6, 28, 0xffffff, 0, 14, 0, 20); for (const y of [6, 16]) cyl(2.9, 3.2, 3, 0xc0392b, 0, y, 0, 20); cyl(2.2, 2.2, 3, mat(0xfff3a0, 0.2, 0.1, { emissive: 0xffe066, emissiveIntensity: 0.6 }), 0, 29.5, 0, 16); add(new THREE.ConeGeometry(2.8, 2.5, 16), mat(0x333333), 0, 32.2, 0); break;
    case 'mast': {
      for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + Math.PI / 4; box(0.25, 50, 0.25, 0xc23b22, Math.cos(a) * 1.2, 25, Math.sin(a) * 1.2); }
      for (let y = 4; y < 50; y += 4) box(2.6, 0.12, 2.6, (y / 4) % 2 ? 0xffffff : 0xc23b22, 0, y, 0);
      for (const a of [0, 2.1, 4.2]) box(0.6, 2.4, 0.2, 0xdddddd, Math.cos(a) * 1.6, 46, Math.sin(a) * 1.6); break;
    }
    case 'streetlight': cyl(0.1, 0.14, 8, 0x5f666b, 0, 4, 0, 8); box(0.12, 0.12, 2, 0x5f666b, 0, 8, -1); box(0.5, 0.15, 0.8, mat(0xfff6c8, 0.3, 0, { emissive: 0xfff2b0, emissiveIntensity: 0.8 }), 0, 7.85, -2); break;
    case 'container': box(2.44, 2.59, 12.19, 0x1f6fb2, 0, 1.3, 0); for (let z = -5.5; z <= 5.5; z += 0.6) box(2.5, 2.4, 0.08, 0x185a91, 0, 1.3, z); break;
    default: throw new Error(`Unknown sample model “${kind}”.`);
  }
  g.userData.spin = spin;
  const m = register(g, SAMPLE_NAME[kind] || kind, { procedural: kind, kind: 'procedural' });
  if (spin.length) spinning = true;
  return m;
}

/** Copies of a model on every point of a layer (heading / scale from fields; random variation for trees). */
export async function placeOnPoints(kind, layer, { headingField = '', scaleField = '', jitter = true, max = 300 } = {}) {
  const pts = layer.geojson.features.filter((f) => f.geometry?.type === 'Point').slice(0, max);
  if (!pts.length) throw new Error('The layer has no point features.');
  const base = await sample(kind);
  MODELS.splice(MODELS.indexOf(base), 1);
  const natural = /tree|pine|palm|bush|rock/.test(kind);
  for (const [i, f] of pts.entries()) {
    const obj = base.object.clone(true);
    obj.userData.spin = (base.object.userData.spin || []).length ? collectSpin(obj, base.object) : [];
    const hd = headingField ? +f.properties[headingField] || 0 : natural && jitter ? Math.random() * 360 : 0;
    const sc = scaleField ? +f.properties[scaleField] || 1 : natural && jitter ? 0.75 + Math.random() * 0.5 : 1;
    registerPlaced(obj, `${SAMPLE_NAME[kind] || kind} ${i + 1}`, { lngLat: f.geometry.coordinates.slice(0, 2), heading: hd, scale: sc, procedural: kind, group: layer.name });
  }
  bus.emit('models');
  return pts.length;
}
function collectSpin(clone, orig) {
  const map0 = new Map(); const a = []; const b = [];
  orig.traverse((o) => a.push(o)); clone.traverse((o) => b.push(o));
  a.forEach((o, i) => map0.set(o, b[i]));
  return orig.userData.spin.map((s) => ({ ...s, o: map0.get(s.o) })).filter((s) => s.o);
}
function registerPlaced(obj, name, opts) {
  const m = { id: uid('m3d'), name, object: obj, size: [0, 0, 0], visible: true, opacity: 1, lngLat: opts.lngLat, alt: 0, heading: opts.heading, scale: opts.scale, kind: 'procedural', src: null, procedural: opts.procedural, group: opts.group };
  const bb = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3()); m.size = [bb.x, bb.y, bb.z];
  if (obj.userData.spin?.length) spinning = true;
  MODELS.push(m);
  ensureLayer();
  return m;
}

// ------------------------------------------------------------------ UI (3D tab card)
export function modelsCard(card, refresh) {
  const sel = MODELS.find((m) => m.id === modelsCard.active) || MODELS.at(-1);
  if (sel) modelsCard.active = sel.id;
  const upd = () => { map.triggerRepaint(); bus.emit('models-change'); };
  const ctrl = (m) => [
    row(field('Longitude', num(+m.lngLat[0].toFixed(7), { step: 0.00001, onchange: (e) => { m.lngLat[0] = +e.target.value; upd(); } })),
      field('Latitude', num(+m.lngLat[1].toFixed(7), { step: 0.00001, onchange: (e) => { m.lngLat[1] = +e.target.value; upd(); } }))),
    row(field('Altitude (m)', num(m.alt, { step: 1, onchange: (e) => { m.alt = +e.target.value || 0; upd(); } })),
      field('Heading (°)', num(m.heading, { step: 1, onchange: (e) => { m.heading = +e.target.value || 0; upd(); refresh(); } }))),
    field('Heading', h('input', { type: 'range', min: '0', max: '359', value: String(m.heading), oninput: (e) => { m.heading = +e.target.value; upd(); } })),
    row(field('Scale ×', num(+m.scale.toFixed(4), { step: 0.1, min: 0.0001, onchange: (e) => { m.scale = Math.max(1e-4, +e.target.value || 1); upd(); refresh(); } })),
      field('Real length (m)', num(+(Math.max(m.size[0], m.size[2]) * m.scale).toFixed(2), { min: 0.01, step: 'any', title: 'Longest horizontal side in metres — sets the scale', onchange: (e) => { const t = +e.target.value; if (t > 0) { m.scale = t / Math.max(m.size[0], m.size[2], 1e-9); upd(); refresh(); } } }))),
    field('Opacity', h('input', { type: 'range', min: '0.1', max: '1', step: '0.05', value: String(m.opacity), oninput: (e) => { m.opacity = +e.target.value; setOpacity(m); upd(); } })),
    h('div', { class: 'row wrap' },
      btn('Place at map centre', () => { const c = map.getCenter(); m.lngLat = [c.lng, c.lat]; upd(); refresh(); }, 'btn tiny'),
      btn(picking === m ? 'Click the map…' : 'Pick on map', () => {
        picking = m; map.getCanvas().style.cursor = 'crosshair';
        drawOpts.captureClick = (e) => { m.lngLat = [e.lngLat.lng, e.lngLat.lat]; picking = null; drawOpts.captureClick = null; map.getCanvas().style.cursor = ''; upd(); refresh(); toast(`“${m.name}” placed.`, 'ok'); };
        refresh();
      }, `btn tiny ${picking === m ? 'primary' : ''}`),
      btn('Nudge ↑', () => nudge(m, 0, 2), 'btn tiny'), btn('↓', () => nudge(m, 0, -2), 'btn tiny'), btn('←', () => nudge(m, -2, 0), 'btn tiny'), btn('→', () => nudge(m, 2, 0), 'btn tiny')),
    h('div', { class: 'row wrap' },
      btn('Fly to model', () => map.flyTo({ center: m.lngLat, zoom: Math.min(19, Math.max(15, 22 - Math.log2(Math.max(10, Math.max(...m.size) * m.scale)))), pitch: 62, bearing: map.getBearing() || -30, duration: 1400 }), 'btn tiny primary'),
      btn(m.visible ? 'Hide' : 'Show', () => { m.visible = !m.visible; upd(); refresh(); }, 'btn tiny'),
      btn('Remove', () => { MODELS.splice(MODELS.indexOf(m), 1); upd(); bus.emit('models'); refresh(); }, 'btn tiny')),
    h('p', { class: 'hint' }, `Model size ${m.size.map((v) => fmt(v * m.scale, 1)).join(' × ')} m (W × H × D). Models are expected in metres, Y-up (glTF standard); use “Real length” if yours uses other units.`)];
  return card('3D models', 'glTF · GLB · OBJ — georeferenced',
    h('div', { class: 'row wrap' },
      btn('Import model…', () => importModel().then(refresh), 'btn small primary'),
      btn(modelsCard.gallery ? 'Hide samples' : '+ Sample models', () => { modelsCard.gallery = !modelsCard.gallery; refresh(); }, 'btn small')),
    modelsCard.gallery ? sampleGallery(refresh) : null,
    MODELS.length > 1 ? h('div', { class: 'row wrap' }, h('small', { class: 'muted' }, `${MODELS.length} models`), btn('Remove all', () => { MODELS.length = 0; upd(); bus.emit('models'); refresh(); }, 'btn tiny danger')) : null,
    MODELS.length ? h('ul', { class: 'list3d' }, MODELS.slice(-60).map((m) => h('li', { class: m.id === sel?.id ? 'on' : '' },
      h('button', { type: 'button', class: 'link-btn ellipsis', onclick: () => { modelsCard.active = m.id; refresh(); } }, m.name),
      h('small', { class: 'muted' }, `${m.lngLat[1].toFixed(5)}, ${m.lngLat[0].toFixed(5)}`)))) : h('p', { class: 'hint' }, 'Import a .glb / .gltf (self-contained) or .obj model, or add a sample. It appears at the map centre; then set its position, height above ground, heading and scale. Tilt the map to see it in 3D.'),
    sel ? h('div', { class: 'm3d-ctrl' }, h('b', null, sel.name), ...ctrl(sel)) : null);
}
function sampleGallery(refresh) {
  const pts = state.layers.filter((l) => l.kind === 'vector' && l.meta.geometryTypes.some((t) => t === 'Point'));
  const opt = { kind: 'tree', layer: pts[0]?.id || '', hf: '' };
  const addOne = (k) => runTask('Add sample model', async () => { const m = await sample(k); modelsCard.active = m.id; if (map.getPitch() < 40) map.easeTo({ pitch: 60, duration: 700 }); refresh(); });
  return h('div', { class: 'm3d-gallery' },
    SAMPLES.map((g) => h('div', { class: 'm3d-group' }, h('div', { class: 'tiny muted' }, g.group),
      h('div', { class: 'm3d-chips' }, g.items.map(([k, name]) => btn(name, () => addOne(k), 'chip-btn', { title: `Add ${name} at the map centre` }))))),
    pts.length ? h('div', { class: 'm3d-place' }, h('b', { class: 'small' }, 'Place copies on a point layer'),
      row(field('Model', select(SAMPLES.flatMap((g) => g.items.map(([v, label]) => ({ value: v, label, group: g.group }))), opt.kind, (v) => { opt.kind = v; })),
        field('Points', select(pts.map((l) => ({ value: l.id, label: `${l.name} (${l.meta.featureCount})` })), opt.layer, (v) => { opt.layer = v; }))),
      btn('Place on all points (max 300)', () => runTask('Place 3D models', async () => { const n = await placeOnPoints(opt.kind, state.layers.find((l) => l.id === opt.layer)); toast(`${n} models placed — tilt the map to see them.`, 'ok'); if (map.getPitch() < 40) map.easeTo({ pitch: 55, duration: 700 }); refresh(); }), 'btn tiny primary')) : h('p', { class: 'hint' }, 'Tip: with a point layer (e.g. tree survey) you can place a model on every point.'));
}
function nudge(m, dx, dy) {
  const k = 111320 * Math.cos((m.lngLat[1] * Math.PI) / 180);
  m.lngLat = [m.lngLat[0] + dx / k, m.lngLat[1] + dy / 111320];
  map.triggerRepaint();
}
export async function importModel() {
  const [f] = await pickFile('.glb,.gltf,.obj');
  if (!f) return;
  return runTask(`Import ${f.name}`, async () => {
    const kind = /\.obj$/i.test(f.name) ? 'obj' : /\.gltf$/i.test(f.name) ? 'gltf' : 'glb';
    const buf = await readFileAs(f, 'buffer');
    if (buf.byteLength > 150 * 1048576) throw new Error('Model larger than 150 MB — simplify it first.');
    const m = await addModelFromBuffer(buf, f.name.replace(/\.\w+$/, ''), kind);
    modelsCard.active = m.id;
    if (map.getPitch() < 40) map.easeTo({ pitch: 60, duration: 700 });
    toast(`“${m.name}” placed at the map centre (${m.size.map((v) => fmt(v, 1)).join(' × ')} m). Adjust position, heading and scale in the 3D tab.`, 'ok', { timeout: 8000 });
    return m;
  });
}

// ------------------------------------------------------------------ persistence
export const modelsState = () => MODELS.map((m) => ({ name: m.name, lngLat: m.lngLat, alt: m.alt, heading: m.heading, scale: m.scale, opacity: m.opacity, visible: m.visible, src: m.src, procedural: m.procedural }));
export async function restoreModels(list) {
  MODELS.length = 0;
  for (const s of list || []) {
    try {
      let m;
      if (s.procedural) m = await sample(s.procedural);
      else if (s.src?.b64) m = await addModelFromBuffer(fromB64(s.src.b64), s.name, s.src.kind);
      else continue;
      Object.assign(m, { name: s.name, lngLat: s.lngLat, alt: s.alt, heading: s.heading, scale: s.scale, opacity: s.opacity ?? 1, visible: s.visible !== false });
      setOpacity(m);
    } catch (e) { toast(`3D model “${s.name}” could not be restored: ${e.message}`, 'warn'); }
  }
  map.triggerRepaint();
  bus.emit('models');
}
// keep the custom layer when the style is rebuilt (e.g. basemap change keeps layers, but be safe)
bus.on('basemap', () => { if (layerAdded && MODELS.length && !map.getLayer(LAYER_ID)) map.addLayer(customLayer); });
export { sample as addSampleModel };
