// AI model registry: the built-in detector, models deployed with the site
// (models/models.json) and models imported into this browser (IndexedDB).
// Reads Ultralytics ONNX metadata (class names, input size, task) so an
// exported model can be used without typing anything. Activating a model makes
// it the detector for Imagery → Object detection and AI pre-annotation.
import { DETECT_MODEL } from './config.js';
import { h, bus, toast, runTask, setKids, fmt, pickFile, readFileAs, download, slug } from './util.js';
import { openPanel, field, btn, section, helpBlock, confirmBox, text, num, row } from './ui.js';

const DB = 'gv-models', STORE = 'models', ACTIVE_KEY = 'gv-active-model';
const BUILTIN = { id: 'builtin', origin: 'built-in', ...DETECT_MODEL, task: 'obb', description: 'Ultralytics YOLO11n-OBB trained on DOTA v1 (aerial imagery). AGPL-3.0.' };
let site = null; // models listed in models/models.json
let browserList = null;

// ------------------------------------------------------------------ IndexedDB
function idb() {
  return new Promise((res, rej) => {
    if (!window.indexedDB) return rej(new Error('IndexedDB is not available in this browser (private mode?).'));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const db = await idb();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode), s = t.objectStore(STORE);
    const out = fn(s);
    t.oncomplete = () => res(out?.result ?? out);
    t.onerror = () => rej(t.error);
  });
}
const dbAll = () => tx('readonly', (s) => s.getAll());
const dbGet = (id) => tx('readonly', (s) => s.get(id));
const dbPut = (m) => tx('readwrite', (s) => s.put(m));
const dbDel = (id) => tx('readwrite', (s) => s.delete(id));

// ------------------------------------------------------------------ ONNX metadata (minimal protobuf reader)
/** Reads ModelProto.metadata_props (field 14) and producer info without loading the graph. */
export function onnxMetadata(buf) {
  const u8 = new Uint8Array(buf);
  let p = 0;
  const varint = () => { let r = 0, s = 0, b; do { b = u8[p++]; r += (b & 0x7f) * 2 ** s; s += 7; } while (b & 0x80 && p < u8.length); return r; };
  const str = (a, b) => new TextDecoder().decode(u8.subarray(a, b));
  const meta = {}, info = {};
  while (p < u8.length) {
    const tag = varint(), f = Math.floor(tag / 8), wt = tag & 7;
    if (wt === 0) { const v = varint(); if (f === 1) info.irVersion = v; continue; }
    if (wt === 1) { p += 8; continue; }
    if (wt === 5) { p += 4; continue; }
    if (wt !== 2) break;
    const len = varint(), end = p + len;
    if (f === 2) info.producer = str(p, end);
    else if (f === 3) info.producerVersion = str(p, end);
    else if (f === 14) { // StringStringEntryProto { 1: key, 2: value }
      let k = '', v = '';
      const save = p;
      while (p < end) { const t2 = varint(), l2 = varint(); if (t2 >> 3 === 1) k = str(p, p + l2); else if (t2 >> 3 === 2) v = str(p, p + l2); p += l2; }
      p = save;
      if (k) meta[k] = v;
    }
    p = end;
  }
  const names = [];
  if (meta.names) for (const m of meta.names.matchAll(/(\d+)\s*:\s*(['"])(.*?)\2/g)) names[+m[1]] = m[3];
  const imgsz = (meta.imgsz || '').match(/\d+/g)?.map(Number) || [];
  return { meta, info, classes: names.filter((x) => x != null), input: imgsz[0] || null, task: meta.task || null, stride: +meta.stride || null, description: meta.description || '' };
}

// ------------------------------------------------------------------ registry
export async function loadSiteModels() {
  if (site) return site;
  try {
    const r = await fetch('models/models.json', { cache: 'no-store' });
    const j = r.ok ? await r.json() : { models: [] };
    site = (j.models || []).filter((m) => m.url && m.url !== DETECT_MODEL.url).map((m, i) => ({ id: `site:${m.id || i}`, origin: 'site', input: 640, task: 'detect', ...m }));
  } catch { site = []; }
  return site;
}
export async function listModels() {
  const s = await loadSiteModels();
  try { browserList = (await dbAll()).map(({ buf, ...m }) => ({ ...m, origin: 'browser', size: buf?.byteLength || m.size })); } catch { browserList = []; }
  return [BUILTIN, ...s, ...browserList];
}
export const activeModelId = () => { try { return localStorage.getItem(ACTIVE_KEY) || 'builtin'; } catch { return 'builtin'; } };
/** Resolve a model to { model: {name,url?,classes,input,task}, buf? } for the detector. */
export async function resolveModel(id = activeModelId()) {
  if (id === 'builtin') return { model: { ...DETECT_MODEL }, buf: null, id };
  if (id.startsWith('site:')) {
    const m = (await loadSiteModels()).find((x) => x.id === id);
    if (!m) return { model: { ...DETECT_MODEL }, buf: null, id: 'builtin' };
    return { model: { name: m.name, url: m.url, classes: m.classes, input: m.input || 640, obb: m.task === 'obb' }, buf: null, id };
  }
  const m = await dbGet(id).catch(() => null);
  if (!m) return { model: { ...DETECT_MODEL }, buf: null, id: 'builtin' };
  return { model: { name: m.name, classes: m.classes, input: m.input || 640, obb: m.task === 'obb' }, buf: m.buf, id };
}
export async function activateModel(id) {
  const r = await resolveModel(id);
  try { localStorage.setItem(ACTIVE_KEY, r.id); } catch { /* private mode */ }
  bus.emit('model-active', r);
  return r;
}
/** Import an ONNX file (and optionally a data.yaml / classes.txt) into this browser. */
export async function importModelFile(file, extra = {}) {
  const buf = await readFileAs(file, 'buffer');
  if (buf.byteLength > 300 * 1048576) throw new Error('Model larger than 300 MB.');
  const md = onnxMetadata(buf);
  const classes = extra.classes?.length ? extra.classes : md.classes;
  if (!classes.length) throw new Error('The model has no class names in its metadata. Add a data.yaml / classes.txt or type the class names.');
  const m = {
    id: `m${Date.now().toString(36)}`, name: extra.name || file.name.replace(/\.onnx$/i, ''), classes, input: extra.input || md.input || 640,
    task: extra.task || md.task || 'detect', description: md.description, producer: `${md.info.producer || ''} ${md.info.producerVersion || ''}`.trim(),
    size: buf.byteLength, added: new Date().toISOString(), file: file.name, buf,
  };
  await dbPut(m);
  return m;
}
export function parseClassFile(textIn) {
  const t = String(textIn);
  const yamlNames = t.match(/names\s*:\s*([\s\S]*)/);
  if (yamlNames) {
    const body = yamlNames[1];
    const inline = body.match(/^\s*\[([^\]]*)\]/);
    if (inline) return inline[1].split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
    const out = [];
    for (const m of body.matchAll(/^\s*(\d+)\s*:\s*['"]?([^'"\n]+?)['"]?\s*$/gm)) out[+m[1]] = m[2];
    if (out.length) return out.filter((x) => x != null);
    const list = [...body.matchAll(/^\s*-\s*['"]?([^'"\n]+?)['"]?\s*$/gm)].map((m) => m[1]);
    if (list.length) return list;
  }
  return t.split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean);
}

// ------------------------------------------------------------------ manager panel
let body = null;
async function render() {
  if (!body) return;
  const all = await listModels();
  const act = activeModelId();
  const pending = { classes: '', input: '', task: '' };
  setKids(body,
    helpBlock({ description: 'Your object-detection models. Import a YOLO (v8 / 11, detect or OBB) model exported to ONNX — class names, input size and task are read from the file. The active model is used by Imagery → Object detection and by AI pre-annotation in the Training studio.', limits: 'Models imported here are stored in this browser only. To make a model available to everyone who opens your site, deploy it (see “Deploy to site”).' }),
    section('Models',
      h('ul', { class: 'mdl-list' }, all.map((m) => h('li', { class: `mdl ${m.id === act ? 'on' : ''}` },
        h('div', { class: 'mdl-head' },
          h('label', { class: 'mdl-radio' }, h('input', { type: 'radio', name: 'mdl', checked: m.id === act, onchange: () => runTask('Activate model', async () => { await activateModel(m.id); toast(`“${m.name}” is now the active detector.`, 'ok'); render(); }) }), h('b', null, m.name)),
          h('span', { class: `mdl-origin o-${m.origin}` }, m.origin === 'browser' ? 'this browser' : m.origin === 'site' ? 'site' : 'built-in')),
        h('div', { class: 'mdl-meta small muted' }, `${(m.task || 'detect').toUpperCase()} · ${m.input || '?'} px · ${m.classes.length} classes${m.size ? ` · ${fmt(m.size / 1048576, 1)} MB` : ''}${m.added ? ` · added ${String(m.added).slice(0, 10)}` : ''}`),
        h('div', { class: 'mdl-classes' }, m.classes.slice(0, 18).map((c) => h('span', { class: 'mdl-cls' }, c)), m.classes.length > 18 ? h('span', { class: 'muted small' }, ` +${m.classes.length - 18}`) : null),
        h('div', { class: 'row wrap' },
          btn('Use for detection', () => runTask('Activate model', async () => { await activateModel(m.id); render(); bus.emit('open-detect', { mode: 'detect' }); }), 'btn tiny primary'),
          btn('Evaluate…', () => import('./train.js').then((t) => t.openTraining({ evaluate: m.id })), 'btn tiny', { title: 'Precision / recall / mAP on your annotated validation images' }),
          m.origin === 'browser' ? btn('Deploy to site…', () => deployDialog(m), 'btn tiny') : null,
          m.origin === 'browser' ? btn('Download', () => runTask('Download model', async () => { const r = await dbGet(m.id); download(`${slug(m.name)}.onnx`, new Blob([r.buf])); }), 'btn tiny') : null,
          m.origin === 'browser' ? btn('Rename', async () => { const r = await dbGet(m.id); const n = window.prompt('Model name', r.name); if (n) { r.name = n.trim() || r.name; await dbPut(r); render(); } }, 'btn tiny') : null,
          m.origin === 'browser' ? btn('Delete', async () => { if (!(await confirmBox('Delete model', `Delete “${m.name}” from this browser?`))) return; await dbDel(m.id); if (act === m.id) await activateModel('builtin'); render(); }, 'btn tiny danger') : null))))),
    section('Import a model',
      h('p', { class: 'hint' }, 'Choose an .onnx file exported with Ultralytics (yolo export … format=onnx). Optional: data.yaml / classes.txt, or type class names if the file has no metadata.'),
      field('Class names (only if not in the model)', text('', { placeholder: 'e.g. plane, ship, truck', oninput: (e) => { pending.classes = e.target.value; } })),
      row(field('Input size (only if not in the model)', num('', { min: 160, max: 2048, step: 32, placeholder: 'auto', oninput: (e) => { pending.input = +e.target.value || ''; } })),
        field('Task', h('select', { onchange: (e) => { pending.task = e.target.value; } }, h('option', { value: '' }, 'auto'), h('option', { value: 'detect' }, 'detect (boxes)'), h('option', { value: 'obb' }, 'obb (rotated boxes)')))),
      h('div', { class: 'row wrap' },
        btn('Import ONNX model…', () => importFlow(pending), 'btn small primary'),
        btn('Load classes from data.yaml / .txt…', async () => { const [f] = await pickFile('.yaml,.yml,.txt,.names'); if (!f) return; pending.classes = parseClassFile(await readFileAs(f, 'text')).join(', '); body.querySelector('input[placeholder^="e.g. plane"]').value = pending.classes; toast(`${pending.classes.split(',').length} class names loaded.`, 'ok'); }, 'btn small'))),
    section('Train your own',
      h('p', { class: 'hint' }, 'Annotate imagery in the Training studio, export a YOLO dataset with a ready-to-run training kit (Google Colab or your PC), then import the trained ONNX model here.'),
      btn('Open Training studio', () => import('./train.js').then((t) => t.openTraining()), 'btn small primary')));
}
async function importFlow(pending) {
  const [f] = await pickFile('.onnx');
  if (!f) return;
  return runTask(`Import ${f.name}`, async () => {
    const classes = pending.classes ? pending.classes.split(',').map((s) => s.trim()).filter(Boolean) : null;
    const m = await importModelFile(f, { classes, input: pending.input || null, task: pending.task || null });
    await activateModel(m.id);
    toast(`Imported “${m.name}” (${m.task}, ${m.input} px, ${m.classes.length} classes) and made it active.`, 'ok', { timeout: 7000 });
    render();
  });
}
function deployDialog(m) {
  const file = `${slug(m.name)}.onnx`;
  const entry = { id: slug(m.name), name: m.name, url: `models/${file}`, classes: m.classes, input: m.input, task: m.task, description: m.description || 'Custom model trained with GeoVision' };
  const close = () => {};
  void close;
  import('./ui.js').then(({ openModal }) => openModal('Deploy model to your site', h('div', { class: 'deploy' },
    h('p', null, 'Models imported in the browser are private to this browser. To let everyone who opens your GeoVision site use this model:'),
    h('ol', null,
      h('li', null, 'Download the model file and the updated ', h('code', null, 'models.json'), ' below.'),
      h('li', null, 'In your GitHub repository open the ', h('code', null, 'models'), ' folder → Add file → Upload files, and upload both (models.json replaces the old one). Files above 25 MB must be added with git / Git LFS.'),
      h('li', null, 'Commit. After the Pages build (≈1 minute) the model appears for every visitor under Imagery → AI models (origin “site”).')),
    h('div', { class: 'row wrap' },
      btn(`Download ${file}`, () => runTask('Download model', async () => { const r = await dbGet(m.id); download(file, new Blob([r.buf])); }), 'btn small primary'),
      btn('Download models.json', () => runTask('Build models.json', async () => {
        let cur = { models: [] };
        try { const r = await fetch('models/models.json', { cache: 'no-store' }); if (r.ok) cur = await r.json(); } catch { /* new file */ }
        cur.models = [...(cur.models || []).filter((x) => x.id !== entry.id), entry];
        download('models.json', JSON.stringify(cur, null, 2), 'application/json');
      }), 'btn small')),
    h('pre', { class: 'code-pre' }, JSON.stringify(entry, null, 2)),
    h('p', { class: 'hint' }, 'Licence: models trained with Ultralytics YOLO are AGPL-3.0 unless you hold an Ultralytics Enterprise licence — keep your repository public or use your own licence-compatible model.')), { wide: true }));
}
export function openModels() {
  body = h('div', { class: 'mdl-panel' });
  const mine = body;
  openPanel('AI models', body, { onClose: () => { if (body === mine) body = null; } });
  render().catch((e) => toast(e.message, 'error'));
}
bus.on('models-changed', () => render());
export { BUILTIN, dbGet as getStoredModel };
