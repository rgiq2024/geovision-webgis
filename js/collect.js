// Field data collection: design mobile forms in GeoVision, share them as a link
// or QR code, collect with GeoVision Collect (collect.html) on any phone, and
// watch the records arrive live on the map.
// Destinations: Google Sheets (free; a small Apps Script web app in the
// organiser's own Google account), any webhook URL, or offline (records are
// exported from the phone as GeoJSON / CSV and imported here).
import { map, state } from './map.js';
import { APP } from './config.js';
import { h, bus, toast, runTask, setKids, fmt, download, slug, pickFile, readFileAs, uid } from './util.js';
import { field, select, btn, row, num, text, confirmBox, openModal } from './ui.js';
import { addVectorLayer, getLayer, updateVector, zoomToLayer, applyStyle } from './layers.js';
import { encodeForm, FIELD_TYPES, visible } from './formcodec.js';
import { shareDialog, publicBase, ensureQR, qrDataURL } from './qr.js';

const FKEY = 'gv-forms';
const C = { forms: [], cur: null, tab: 'questions', sel: null, shell: null, frame: null, ready: false };
const live = new Map(); // form id → { timer, layerId, last, count, error, interval }
const rnd = (n = 24) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 56]).join('');
function loadForms() { try { C.forms = JSON.parse(localStorage.getItem(FKEY) || '[]'); } catch { C.forms = []; } }
function saveForms() { try { localStorage.setItem(FKEY, JSON.stringify(C.forms)); } catch { toast('Forms could not be saved in this browser (storage full?).', 'warn'); } }
const form = () => C.forms.find((f) => f.id === C.cur) || null;
const keyOf = (label, used) => { let k = slug(label || 'field').replace(/-/g, '_').slice(0, 30) || 'field'; if (/^\d/.test(k)) k = `f_${k}`; let n = k, i = 2; while (used.has(n)) n = `${k}_${i++}`; return n; };

// ------------------------------------------------------------------ templates
const F = (label, type, extra = {}) => ({ label, type, ...extra });
const TEMPLATES = [
  { id: 'blank', name: 'Blank form', geom: 'point', desc: '', fields: [F('Name', 'text', { req: true }), F('Notes', 'textarea')] },
  { id: 'survey', name: 'Field survey (points + photo)', geom: 'point', desc: 'Record a site with a category, condition and photo.', fields: [F('Site name', 'text', { req: true }), F('Category', 'select', { opts: ['Building', 'Road', 'Water point', 'Vegetation', 'Other'], req: true }), F('Condition', 'select', { opts: ['Good', 'Fair', 'Poor'] }), F('Photo', 'photo'), F('Notes', 'textarea')] },
  { id: 'damage', name: 'Damage assessment', geom: 'point', color: '#b3261e', desc: 'Rapid damage assessment after an event.', fields: [F('Structure type', 'select', { opts: ['House', 'Apartment', 'School', 'Hospital', 'Shop', 'Road / bridge', 'Other'], req: true }), F('Damage level', 'select', { opts: ['None', 'Minor', 'Major', 'Destroyed'], req: true }), F('Occupied', 'yesno'), F('People affected', 'integer', { min: 0, show: { k: 'occupied', op: '=', v: 'Yes' } }), F('Needs', 'multiselect', { opts: ['Shelter', 'Water', 'Food', 'Medical', 'Power'] }), F('Photo', 'photo', { req: true }), F('Notes', 'textarea')] },
  { id: 'trees', name: 'Tree inventory', geom: 'point', color: '#2e7d32', desc: 'One record per tree.', fields: [F('Species', 'select', { opts: ['Date palm', 'Ghaf', 'Neem', 'Acacia', 'Other'], req: true }), F('Other species', 'text', { show: { k: 'species', op: '=', v: 'Other' } }), F('Height (m)', 'number', { min: 0, max: 80 }), F('Trunk diameter (cm)', 'number', { min: 0, max: 400 }), F('Health', 'rating'), F('Photo', 'photo')] },
  { id: 'assets', name: 'Asset inspection', geom: 'point', color: '#1f7ae0', desc: 'Inspect assets (poles, valves, signs…).', fields: [F('Asset ID', 'text', { req: true }), F('Asset type', 'select', { opts: ['Pole', 'Valve', 'Sign', 'Manhole', 'Camera', 'Other'] }), F('Status', 'select', { opts: ['Operational', 'Needs repair', 'Out of service'], req: true }), F('Inspection date', 'date', { def: 'now' }), F('Photo', 'photo'), F('Comments', 'textarea')] },
  { id: 'route', name: 'Road / route survey (line)', geom: 'line', color: '#e8590c', desc: 'Walk or drive along a road and add GPS vertices.', fields: [F('Road name', 'text'), F('Surface', 'select', { opts: ['Asphalt', 'Gravel', 'Sand', 'Concrete'] }), F('Condition', 'rating'), F('Notes', 'textarea')] },
  { id: 'area', name: 'Area mapping (polygon)', geom: 'polygon', color: '#6d4c9b', desc: 'Map parcels, fields or zones.', fields: [F('Land use', 'select', { opts: ['Residential', 'Commercial', 'Agriculture', 'Industrial', 'Open space'], req: true }), F('Owner / reference', 'text'), F('Notes', 'textarea')] },
];
function newForm(t) {
  const used = new Set();
  const c = map.getCenter();
  return {
    id: `form_${Date.now().toString(36)}`, v: 1, title: t.id === 'blank' ? 'New survey' : t.name.replace(/ \(.+\)$/, ''), desc: t.desc || '', color: t.color || '#1f7ae0',
    geom: t.geom || 'point', loc: 'both', minAcc: 15, basemap: 'streets', collector: true, center: [+c.lng.toFixed(5), +c.lat.toFixed(5)], zoom: Math.round(map.getZoom()),
    dest: { type: 'none', url: '', token: rnd(12), readKey: rnd(24) },
    fields: t.fields.map((f) => { const k = keyOf(f.label, used); used.add(k); return { ...JSON.parse(JSON.stringify(f)), k }; }),
    created: new Date().toISOString(),
  };
}
/** The form as it travels to phones (no read key!). */
function publicForm(f) {
  const { readKey, ...dest } = f.dest || {}; void readKey;
  return { ...f, dest: dest.type === 'none' ? { type: 'none' } : dest, created: undefined };
}
export async function formLink(f, base = publicBase()) { return `${base}collect.html#f=${await encodeForm(publicForm(f))}`; }

// ------------------------------------------------------------------ Apps Script (Google Sheets receiver)
export function appsScript(f) {
  return `// GeoVision Collect — Google Sheets receiver for the form "${(f.title || '').replace(/"/g, "'")}"
// Created with ${APP.name} by ${APP.creator}. Paste into Extensions → Apps Script, then Deploy → New deployment → Web app.
const READ_KEY = '${f.dest.readKey}';     // GeoVision uses this key to read the records (keep it private)
const SUBMIT_TOKEN = '${f.dest.token}';   // must match the form link (blocks random posts)
const SHEET_NAME = '${(f.title || 'Records').replace(/[^\w -]/g, '').slice(0, 60) || 'Records'}';
const PHOTO_FOLDER = 'GeoVision Collect photos';

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const d = JSON.parse(e.postData.contents);
    if (SUBMIT_TOKEN && d.token !== SUBMIT_TOKEN) return out_({ ok: false, error: 'wrong form token' });
    const sh = sheet_();
    if (sh.getLastRow() > 1 && sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(String(d.id)).matchEntireCell(true).findNext()) return out_({ ok: true, duplicate: true });
    const row = { _id: d.id, _time: d.ts, _collector: d.collector || '', _longitude: d.lon, _latitude: d.lat, _accuracy_m: d.acc, _method: d.method || '', _geometry: d.geometry ? JSON.stringify(d.geometry) : '' };
    Object.keys(d.props || {}).forEach(function (k) { row[k] = d.props[k]; });
    Object.keys(d.photos || {}).forEach(function (k) { row[k] = (d.photos[k] || []).map(function (u, i) { return savePhoto_(u, d.id + '_' + k + '_' + (i + 1)); }).join(' '); });
    let head = sh.getLastRow() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0] : [];
    const missing = Object.keys(row).filter(function (k) { return head.indexOf(k) < 0; });
    if (missing.length) { sh.getRange(1, head.length + 1, 1, missing.length).setValues([missing]).setFontWeight('bold'); head = head.concat(missing); sh.setFrozenRows(1); }
    const r = sh.getLastRow() + 1, vals = head.map(function (k) { return row[k] === undefined || row[k] === null ? '' : String(row[k]); });
    sh.getRange(r, 1, 1, vals.length).setNumberFormat('@').setValues([vals]);
    return out_({ ok: true });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  } finally { lock.releaseLock(); }
}

function doGet(e) {
  if ((e.parameter.key || '') !== READ_KEY) return out_({ ok: false, error: 'wrong read key' });
  const v = sheet_().getDataRange().getValues();
  const head = v.shift() || [];
  const since = e.parameter.since || '';
  const rows = v.map(function (r) { const o = {}; head.forEach(function (h, i) { o[h] = r[i] instanceof Date ? r[i].toISOString() : r[i]; }); return o; })
    .filter(function (o) { return o._id && (!since || String(o._time) > since); });
  return out_({ ok: true, count: rows.length, rows: rows });
}

function sheet_() { const ss = SpreadsheetApp.getActiveSpreadsheet(); return ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME); }
function savePhoto_(dataUrl, name) {
  const m = /^data:(image\\/\\w+);base64,(.+)$/.exec(dataUrl || '');
  if (!m) return '';
  const it = DriveApp.getFoldersByName(PHOTO_FOLDER);
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder(PHOTO_FOLDER);
  const file = folder.createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name + '.jpg'));
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return 'https://drive.google.com/uc?export=view&id=' + file.getId();
}
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
`;
}

// ------------------------------------------------------------------ live data (polling the sheet / URL)
function rowsToFeatures(f, rows) {
  const numeric = new Set(f.fields.filter((x) => ['number', 'integer', 'rating'].includes(x.type)).map((x) => x.k));
  return rows.map((r) => {
    let g = null;
    try { g = r._geometry ? JSON.parse(r._geometry) : null; } catch { g = null; }
    if (!g && r._longitude !== '' && r._longitude != null && r._latitude !== '' && r._latitude != null) g = { type: 'Point', coordinates: [+r._longitude, +r._latitude] };
    const props = {};
    for (const [k, v] of Object.entries(r)) { if (k === '_geometry') continue; props[k] = numeric.has(k) && v !== '' && v != null && !Number.isNaN(+v) ? +v : v; }
    return g ? { type: 'Feature', properties: props, geometry: g } : null;
  }).filter(Boolean);
}
async function fetchRows(f, since = '') {
  if (f.dest.type === 'sheets') {
    const u = `${f.dest.url}${f.dest.url.includes('?') ? '&' : '?'}key=${encodeURIComponent(f.dest.readKey)}${since ? `&since=${encodeURIComponent(since)}` : ''}`;
    const r = await fetch(u, { cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || 'The sheet refused the request.');
    return j.rows || [];
  }
  if (f.dest.liveUrl) { // any JSON / GeoJSON endpoint
    const j = await (await fetch(f.dest.liveUrl, { cache: 'no-store' })).json();
    if (j.type === 'FeatureCollection') return j.features.map((ft) => ({ ...ft.properties, _geometry: JSON.stringify(ft.geometry) }));
    return Array.isArray(j) ? j : j.rows || [];
  }
  throw new Error('This form has no readable destination (use Google Sheets, or set a live data URL).');
}
function liveLayer(f) {
  const L = live.get(f.id);
  let l = L?.layerId && getLayer(L.layerId);
  if (!l) {
    l = addVectorLayer({ type: 'FeatureCollection', features: [] }, `Live: ${f.title}`, { source: `GeoVision Collect · ${f.title}`, kind: 'Live field data', liveForm: f.id });
    Object.assign(l.style, { color: f.color || '#e8590c', radius: 6, stroke: '#ffffff', width: f.geom === 'line' ? 3 : 1.5, fillOpacity: 0.3 });
    l.style.anim = { point: 'none', line: 'none', speed: 1 };
    applyStyle(l);
  }
  return l;
}
export async function pollOnce(f, { zoom = false } = {}) {
  const L = live.get(f.id) || { last: '', count: 0, ids: new Set() };
  live.set(f.id, L);
  const rows = await fetchRows(f, L.last);
  const fresh = rows.filter((r) => !L.ids.has(String(r._id ?? JSON.stringify(r))));
  const l = liveLayer(f);
  L.layerId = l.id;
  if (fresh.length) {
    for (const r of fresh) L.ids.add(String(r._id ?? JSON.stringify(r)));
    const feats = rowsToFeatures(f, fresh);
    const base = l.geojson.features.reduce((m, x) => Math.max(m, x.properties._fid || 0), 0);
    feats.forEach((ft, i) => { ft.properties._fid = base + i + 1; });
    l.geojson.features.push(...feats);
    updateVector(l);
    L.count = l.geojson.features.length;
    L.last = rows.map((r) => String(r._time || '')).sort().at(-1) || L.last;
    if (L.started) { toast(`${fresh.length} new record(s) in “${f.title}”.`, 'ok', { timeout: 4000 }); flashNew(l, feats); }
    if (zoom && l.meta.bbox) zoomToLayer(l);
  }
  L.started = true; L.error = ''; L.checked = new Date();
  bus.emit('live-data', f.id);
  return fresh.length;
}
function flashNew(l, feats) { // brief pulse on new records
  const prev = l.style.anim;
  l.style.anim = { point: 'ripple', line: 'pulse', speed: 1.4, size: 1.2 };
  applyStyle(l);
  setTimeout(() => { if (getLayer(l.id)) { l.style.anim = prev; applyStyle(l); } }, 6000);
  void feats;
}
export function startLive(f, interval = 15) {
  stopLive(f.id, true);
  const L = live.get(f.id) || { last: '', count: 0, ids: new Set() };
  L.interval = interval;
  live.set(f.id, L);
  const tick = () => pollOnce(f).catch((e) => { L.error = e.message; bus.emit('live-data', f.id); });
  pollOnce(f, { zoom: true }).catch((e) => { L.error = e.message; bus.emit('live-data', f.id); toast(`Live data: ${e.message}`, 'error'); });
  L.timer = setInterval(tick, Math.max(5, interval) * 1000);
}
export function stopLive(id, silent = false) { const L = live.get(id); if (L?.timer) { clearInterval(L.timer); L.timer = null; if (!silent) bus.emit('live-data', id); } }
async function importRecords(f) {
  const files = await pickFile('.geojson,.json,.csv', true);
  if (!files.length) return;
  return runTask('Import collected records', async () => {
    let n = 0;
    const l = liveLayer(f);
    live.set(f.id, { ...(live.get(f.id) || { last: '', ids: new Set() }), layerId: l.id });
    const L = live.get(f.id);
    for (const file of files) {
      const t = await readFileAs(file, 'text');
      let feats = [];
      if (/\.csv$/i.test(file.name)) {
        const [head, ...lines] = t.split(/\r?\n/).filter(Boolean).map(parseCSVLine);
        feats = lines.map((cells) => { const o = Object.fromEntries(head.map((k, i) => [k, cells[i]])); const g = o.longitude && o.latitude ? { type: 'Point', coordinates: [+o.longitude, +o.latitude] } : parseWKT(o.wkt); delete o.longitude; delete o.latitude; delete o.wkt; return g ? { type: 'Feature', properties: o, geometry: g } : null; }).filter(Boolean);
      } else { const j = JSON.parse(t); feats = j.type === 'FeatureCollection' ? j.features : []; }
      for (const ft of feats) {
        const id = String(ft.properties?._id ?? JSON.stringify(ft.geometry));
        if (L.ids.has(id)) continue;
        L.ids.add(id); l.geojson.features.push({ ...ft, properties: { ...ft.properties, _fid: l.geojson.features.length + 1 } }); n++;
      }
    }
    updateVector(l); zoomToLayer(l);
    toast(`${n} record(s) imported into “${l.name}” (duplicates skipped).`, 'ok');
    render();
  });
}
function parseWKT(w) { // POINT / LINESTRING / POLYGON written by the phone app
  const m = /^\s*(POINT|LINESTRING|POLYGON)\s*\(+([^()]+)\)+\s*$/i.exec(w || '');
  if (!m) return null;
  const cs = m[2].split(',').map((p) => p.trim().split(/\s+/).map(Number)).filter((c) => c.length >= 2 && c.every(Number.isFinite));
  const t = m[1].toUpperCase();
  if (t === 'POINT') return cs[0] ? { type: 'Point', coordinates: cs[0] } : null;
  if (t === 'LINESTRING') return cs.length >= 2 ? { type: 'LineString', coordinates: cs } : null;
  return cs.length >= 4 ? { type: 'Polygon', coordinates: [cs] } : null;
}
function parseCSVLine(line) { const out = []; let cur = '', q = false; for (let i = 0; i < line.length; i++) { const ch = line[i]; if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; }

// ------------------------------------------------------------------ designer UI
function changed(redraw = true) { saveForms(); sendPreview(); if (redraw) render(); }
let pvTimer = 0;
function sendPreview() { clearTimeout(pvTimer); pvTimer = setTimeout(() => { const f = form(); if (f && C.frame?.contentWindow && C.ready) C.frame.contentWindow.postMessage({ type: 'gv-form', form: publicForm(f) }, '*'); }, 150); }
function onMessage(e) {
  if (e.data?.type === 'gv-collect-ready') { C.ready = true; sendPreview(); }
  if (e.data?.type === 'gv-collect-preview-submit') toast('Preview submission is valid ✓ (nothing was sent).', 'ok');
}
function questionsTab(f) {
  const used = () => new Set(f.fields.map((x) => x.k));
  let dragI = null;
  const sel = f.fields.find((x) => x.k === C.sel);
  return h('div', { class: 'col-q' },
    h('div', { class: 'col-add' }, h('span', { class: 'small muted' }, 'Add question:'),
      FIELD_TYPES.map(([t, lab]) => btn(lab, () => { const k = keyOf(lab, used()); const nf = { k, label: t === 'note' ? 'Section' : lab, type: t, ...(t === 'select' || t === 'multiselect' ? { opts: ['Option 1', 'Option 2'] } : {}) }; f.fields.push(nf); C.sel = k; changed(); }, 'chip-btn'))),
    f.fields.length ? h('ol', { class: 'col-fields' }, f.fields.map((x, i) => h('li', {
      class: `${x.k === C.sel ? 'on' : ''} ${x.type === 'note' ? 'note' : ''}`, draggable: 'true',
      ondragstart: (e) => { dragI = i; e.dataTransfer.effectAllowed = 'move'; }, ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('drop'); }, ondragleave: (e) => e.currentTarget.classList.remove('drop'),
      ondrop: (e) => { e.preventDefault(); if (dragI == null || dragI === i) return; const [m] = f.fields.splice(dragI, 1); f.fields.splice(i, 0, m); dragI = null; changed(); },
      onclick: () => { C.sel = x.k === C.sel ? null : x.k; render(); },
    }, h('span', { class: 'drag-grip' }, '⋮⋮'), h('span', { class: 'col-ft' }, (FIELD_TYPES.find((t) => t[0] === x.type) || [0, x.type])[1]),
    h('b', null, x.label, x.req ? h('span', { class: 'req' }, ' *') : null), x.show?.k ? h('small', { class: 'muted' }, ` · if ${x.show.k} ${x.show.op || '='} ${x.show.v ?? ''}`) : null,
    h('span', { class: 'grow' }),
    h('button', { type: 'button', class: 'icon-btn small', title: 'Duplicate', onclick: (e) => { e.stopPropagation(); const c = { ...JSON.parse(JSON.stringify(x)), k: keyOf(x.label, used()) }; f.fields.splice(i + 1, 0, c); changed(); } }, '⧉'),
    h('button', { type: 'button', class: 'icon-btn small', title: 'Delete', onclick: (e) => { e.stopPropagation(); f.fields.splice(i, 1); if (C.sel === x.k) C.sel = null; changed(); } }, '✕')))) : h('p', { class: 'hint' }, 'No questions yet — add one above.'),
    sel ? fieldEditor(f, sel) : h('p', { class: 'hint' }, 'Click a question to edit it; drag ⋮⋮ to reorder. The phone preview on the right updates live.'));
}
function fieldEditor(f, x) {
  const up = () => changed(false);
  const optsTa = h('textarea', { rows: 4, oninput: (e) => { x.opts = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean); up(); } }); optsTa.value = (x.opts || []).join('\n');
  const others = f.fields.filter((y) => y !== x && y.type !== 'note' && y.type !== 'photo');
  const src = others.find((y) => y.k === x.show?.k);
  return h('div', { class: 'col-edit' },
    h('h4', null, 'Edit question'),
    row(field('Question', text(x.label, { oninput: (e) => { x.label = e.target.value; up(); }, onchange: () => render() })),
      field('Type', select(FIELD_TYPES.map(([v, l]) => ({ value: v, label: l })), x.type, (v) => { x.type = v; if ((v === 'select' || v === 'multiselect') && !x.opts?.length) x.opts = ['Option 1', 'Option 2']; changed(); }))),
    x.type !== 'note' ? row(field('Column name (key)', text(x.k, { onchange: (e) => { const n = slug(e.target.value).replace(/-/g, '_'); if (!n || f.fields.some((y) => y !== x && y.k === n)) { toast('Key must be unique.', 'warn'); e.target.value = x.k; return; } f.fields.forEach((y) => { if (y.show?.k === x.k) y.show.k = n; }); x.k = n; C.sel = n; changed(); } })),
      h('label', { class: 'check', style: { alignSelf: 'end' } }, h('input', { type: 'checkbox', checked: !!x.req, onchange: (e) => { x.req = e.target.checked; changed(); } }), 'Required')) : null,
    field(x.type === 'note' ? 'Text under the heading' : 'Hint (help text)', text(x.hint || '', { oninput: (e) => { x.hint = e.target.value; up(); } })),
    x.type === 'select' || x.type === 'multiselect' ? field('Choices (one per line)', optsTa) : null,
    x.type === 'number' || x.type === 'integer' ? row(field('Minimum', num(x.min ?? '', { onchange: (e) => { x.min = e.target.value === '' ? null : +e.target.value; up(); } })), field('Maximum', num(x.max ?? '', { onchange: (e) => { x.max = e.target.value === '' ? null : +e.target.value; up(); } }))) : null,
    x.type === 'photo' ? field('Photos allowed', select(['1', '2', '3'], String(x.max || 1), (v) => { x.max = +v; up(); })) : null,
    ['text', 'textarea', 'email', 'phone'].includes(x.type) ? field('Placeholder', text(x.placeholder || '', { oninput: (e) => { x.placeholder = e.target.value; up(); } })) : null,
    !['note', 'photo', 'multiselect', 'rating'].includes(x.type) ? field('Default value', ['date', 'time', 'datetime'].includes(x.type)
      ? select([{ value: '', label: '(empty)' }, { value: 'now', label: 'Now (when the form opens)' }], x.def || '', (v) => { x.def = v; up(); })
      : text(x.def ?? '', { oninput: (e) => { x.def = e.target.value; up(); } })) : null,
    h('div', { class: 'col-logic' }, h('b', { class: 'small' }, 'Show this question only if…'),
      row(select([{ value: '', label: '(always show)' }, ...others.map((y) => ({ value: y.k, label: y.label }))], x.show?.k || '', (v) => { x.show = v ? { k: v, op: '=', v: '' } : null; changed(); }),
        x.show?.k ? select([['=', 'is'], ['!=', 'is not'], ['>', '>'], ['<', '<'], ['filled', 'is answered'], ['empty', 'is empty']].map(([v, l]) => ({ value: v, label: l })), x.show.op || '=', (v) => { x.show.op = v; changed(); }) : null,
        x.show?.k && !['filled', 'empty'].includes(x.show.op) ? (src?.opts?.length || src?.type === 'yesno'
          ? select([{ value: '', label: '—' }, ...(src.type === 'yesno' ? ['Yes', 'No'] : src.opts)], x.show.v ?? '', (v) => { x.show.v = v; changed(); })
          : text(x.show.v ?? '', { placeholder: 'value', onchange: (e) => { x.show.v = e.target.value; changed(); } })) : null)));
}
function settingsTab(f) {
  const up = () => changed(false);
  return h('div', { class: 'col-set' },
    field('Form title', text(f.title, { oninput: (e) => { f.title = e.target.value; up(); }, onchange: () => render() })),
    field('Description / instructions for collectors', (() => { const t = h('textarea', { rows: 3, oninput: (e) => { f.desc = e.target.value; up(); } }); t.value = f.desc || ''; return t; })()),
    row(field('Colour', h('input', { type: 'color', value: f.color || '#1f7ae0', oninput: (e) => { f.color = e.target.value; up(); } })),
      field('Collect', select([{ value: 'point', label: 'Points' }, { value: 'line', label: 'Lines (routes)' }, { value: 'polygon', label: 'Areas (polygons)' }, { value: 'none', label: 'No location (questionnaire)' }], f.geom, (v) => { f.geom = v; changed(); }))),
    f.geom !== 'none' ? row(field('Location from', select([{ value: 'both', label: 'GPS, or tap on the map' }, { value: 'gps', label: 'GPS only' }, { value: 'map', label: 'Tap on the map only' }], f.loc, (v) => { f.loc = v; up(); })),
      field('Good GPS accuracy (m)', num(f.minAcc || 15, { min: 1, max: 500, onchange: (e) => { f.minAcc = +e.target.value || 15; up(); } }))) : null,
    f.geom !== 'none' ? row(field('Phone basemap', select([{ value: 'streets', label: 'Streets (OpenStreetMap)' }, { value: 'satellite', label: 'Satellite (Esri)' }], f.basemap || 'streets', (v) => { f.basemap = v; up(); })),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, `Start view: ${f.center ? `${f.center[1]}, ${f.center[0]} · z${f.zoom}` : 'world'}`), btn('Use current map view', () => { const c = map.getCenter(); f.center = [+c.lng.toFixed(5), +c.lat.toFixed(5)]; f.zoom = Math.round(map.getZoom()); changed(); }, 'btn small'))) : null,
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.collector !== false, onchange: (e) => { f.collector = e.target.checked; up(); } }), 'Ask for the collector’s name (remembered on the phone)'));
}
function destTab(f) {
  const d = f.dest;
  const up = () => changed(false);
  return h('div', { class: 'col-dest' },
    h('div', { class: 'seg seg-3' }, [['sheets', 'Google Sheets (live)'], ['webhook', 'Webhook / own server'], ['none', 'Offline (export files)']].map(([v, l]) => h('button', { type: 'button', class: d.type === v ? 'active' : '', onclick: () => { d.type = v; changed(); } }, l))),
    d.type === 'sheets' ? h('div', null,
      h('p', { class: 'hint' }, 'Records go straight into a Google Sheet in YOUR Google account (free). Photos are saved to your Google Drive. GeoVision then shows the records live on the map. One-time setup, about 3 minutes:'),
      h('ol', { class: 'col-steps' },
        h('li', null, 'Open ', h('a', { href: 'https://sheets.new', target: '_blank', rel: 'noopener' }, 'sheets.new'), ' to create an empty Google Sheet and give it a name.'),
        h('li', null, 'In the sheet: Extensions → Apps Script. Delete the sample code and paste the script below (', btn('Copy script', async () => { await navigator.clipboard.writeText(appsScript(f)).catch(() => {}); toast('Apps Script copied.', 'ok'); }, 'btn tiny primary'), ' ', btn('Download .gs', () => download(`${slug(f.title)}_receiver.gs`, appsScript(f), 'text/plain'), 'btn tiny'), '). Save (💾).'),
        h('li', null, 'Click Deploy → New deployment → ⚙ Web app. Execute as: ', h('b', null, 'Me'), '; Who has access: ', h('b', null, 'Anyone'), '. Deploy, authorise with your Google account (Advanced → Go to project → Allow).'),
        h('li', null, 'Copy the Web app URL (ends in /exec) and paste it here:')),
      field('Web app URL', text(d.url || '', { placeholder: 'https://script.google.com/macros/s/…/exec', onchange: (e) => { d.url = e.target.value.trim(); changed(); } })),
      h('div', { class: 'row wrap' },
        btn('Test connection', () => runTask('Test Google Sheet', async () => { if (!d.url) throw new Error('Paste the web app URL first.'); const rows = await fetchRows(f); toast(`Connected ✓ — ${rows.length} record(s) in the sheet.`, 'ok'); }), 'btn small'),
        btn('New keys', async () => { if (!(await confirmBox('New keys', 'Create a new read key and form token? You must paste the new script into Apps Script and redeploy, and share the new form link.'))) return; d.readKey = rnd(24); d.token = rnd(12); changed(); }, 'btn small')),
      h('details', null, h('summary', { class: 'small' }, 'Show the script'), h('pre', { class: 'code-pre' }, appsScript(f))),
      h('p', { class: 'hint' }, 'Security: the form link contains only the submit address and a form token. Reading the records needs the read key, which stays in this browser and in your script.'))
      : d.type === 'webhook' ? h('div', null,
        h('p', { class: 'hint' }, 'Each record is POSTed as JSON (text/plain) to your URL — e.g. your own API, Make / Zapier / n8n, Supabase Edge Function or Firebase. Body: { id, ts, collector, lon, lat, acc, geometry (GeoJSON), props {…}, photos {field: [dataURL]}, token }.'),
        field('Webhook URL', text(d.url || '', { placeholder: 'https://…', onchange: (e) => { d.url = e.target.value.trim(); up(); } })),
        field('Live data URL (optional, JSON or GeoJSON for the live map)', text(d.liveUrl || '', { placeholder: 'https://… returns a FeatureCollection or { rows: [] }', onchange: (e) => { d.liveUrl = e.target.value.trim(); up(); } })),
        field('Form token sent with each record', text(d.token || '', { onchange: (e) => { d.token = e.target.value.trim(); up(); } })))
        : h('div', null,
          h('p', { class: 'hint' }, 'No internet service needed. Records stay on each phone (also offline). Collectors open ☰ → “GeoJSON / CSV / Share file…” and send you the file (WhatsApp, e-mail, USB). Import the files in the “Live data” tab — duplicates are skipped automatically.')));
}
function shareTab(f) {
  const out = h('div', { class: 'col-share-qr' }, h('p', { class: 'hint' }, 'Creating link…'));
  formLink(f).then(async (link) => {
    await ensureQR();
    const big = link.length > 2300;
    setKids(out,
      h('img', { src: qrDataURL(link, { size: 520, logo: !big, caption: f.title }), alt: 'QR code of the form', class: 'qr-img' }),
      h('div', null,
        h('p', null, h('b', null, 'Scan with a phone camera'), ' or send the link — the form opens in the browser, no app store needed. Collectors can add it to their home screen to work offline.'),
        field('Form link', h('input', { type: 'text', readOnly: true, value: link, onfocus: (e) => e.target.select() })),
        h('div', { class: 'row wrap' },
          btn('Copy link', async () => { await navigator.clipboard.writeText(link).catch(() => {}); toast('Link copied.', 'ok'); }, 'btn small primary'),
          btn('Open ↗', () => window.open(link, '_blank', 'noopener'), 'btn small'),
          btn('QR code & poster…', () => shareDialog({ title: `Share “${f.title}”`, urlFor: (b) => link.replace(/^.*collect\.html/, `${b}collect.html`), name: f.title, qrCaption: f.title, note: 'Print the poster for field teams, or paste the link into WhatsApp / e-mail / SMS.' }), 'btn small')),
        f.dest.type === 'none' ? h('p', { class: 'callout small' }, 'This form has no online destination — records stay on the phones until collectors export them.') : !f.dest.url ? h('p', { class: 'callout small' }, 'Set the destination URL first (Destination tab), then share the link again.') : null,
        /\/\/(localhost|127\.)/.test(link) ? h('p', { class: 'callout small' }, 'This link points to your own computer. Publish GeoVision (GitHub Pages) and set its address with “QR code & poster…” so phones can open it.') : null,
        big ? h('p', { class: 'hint' }, `Long form (${link.length} characters) — the QR code is dense; print it large or share the link.`) : null,
        h('p', { class: 'hint' }, 'Changed the form later? Share the new link — older links keep the old version of the form.')));
  }).catch((e) => setKids(out, h('p', { class: 'callout small' }, e.message)));
  return out;
}
function liveTab(f) {
  const L = live.get(f.id);
  const l = L?.layerId && getLayer(L.layerId);
  const canRead = (f.dest.type === 'sheets' && f.dest.url) || f.dest.liveUrl;
  const latest = l ? l.geojson.features.slice(-12).reverse() : [];
  const lab = (k) => f.fields.find((x) => x.k === k)?.label || k;
  return h('div', { class: 'col-live' },
    h('div', { class: 'row wrap' },
      canRead ? (L?.timer
        ? btn('■ Stop live updates', () => { stopLive(f.id); render(); }, 'btn small danger')
        : btn('▶ Start live map', () => { startLive(f, live.get(f.id)?.interval || 15); render(); }, 'btn small primary')) : null,
      canRead ? field('Refresh every', select([5, 10, 15, 30, 60, 300].map((s) => ({ value: String(s), label: s < 60 ? `${s} s` : `${s / 60} min` })), String(L?.interval || 15), (v) => { const iv = +v; if (L?.timer) startLive(f, iv); else live.set(f.id, { ...(L || { last: '', ids: new Set() }), interval: iv }); })) : null,
      canRead ? btn('Refresh now', () => runTask('Refresh live data', async () => { const n = await pollOnce(f, { zoom: true }); toast(n ? `${n} new record(s).` : 'No new records.', 'info'); render(); }), 'btn small') : null,
      btn('Import files from phones…', () => importRecords(f), 'btn small'),
      l ? btn('Zoom to records', () => zoomToLayer(l), 'btn small') : null,
      l ? btn('Attribute table', () => import('./attr.js').then((a) => a.openAttributeTable(l.id)), 'btn small') : null),
    !canRead && f.dest.type !== 'none' ? h('p', { class: 'hint' }, 'Live map needs Google Sheets (or a live data URL for webhooks). You can always import exported files.') : null,
    L ? h('div', { class: 'col-kpis' },
      h('div', { class: 'od-kpi' }, h('b', null, String(l?.geojson.features.length ?? 0)), h('span', null, 'records')),
      h('div', { class: 'od-kpi' }, h('b', null, l ? String(new Set(l.geojson.features.map((x) => x.properties._collector).filter(Boolean)).size) : '0'), h('span', null, 'collectors')),
      h('div', { class: 'od-kpi' }, h('b', null, L.timer ? '● live' : 'paused'), h('span', null, L.checked ? `checked ${L.checked.toLocaleTimeString()}` : 'not checked yet')),
      L.error ? h('p', { class: 'callout small' }, `Last error: ${L.error}`) : null) : null,
    latest.length ? h('div', null, h('h4', null, 'Latest records'),
      h('ul', { class: 'col-feed' }, latest.map((ft) => h('li', { onclick: () => { const c = ft.geometry.type === 'Point' ? ft.geometry.coordinates : turf.centroid(ft).geometry.coordinates; map.flyTo({ center: c, zoom: Math.max(map.getZoom(), 16) }); } },
        h('i', { class: 'trn-dot', style: { background: f.color } }),
        h('div', null, h('b', null, String(ft.properties[f.fields.find((x) => x.type !== 'note' && x.type !== 'photo')?.k] ?? ft.properties._id ?? 'record')),
          h('small', { class: 'muted block' }, `${ft.properties._collector || '—'} · ${ft.properties._time ? new Date(ft.properties._time).toLocaleString() : ''}${ft.properties._accuracy_m ? ` · ±${ft.properties._accuracy_m} m` : ''}`),
          h('small', { class: 'muted block' }, Object.entries(ft.properties).filter(([k, v]) => !k.startsWith('_') && v !== '' && v != null && !/^https:\/\/drive/.test(String(v))).slice(0, 3).map(([k, v]) => `${lab(k)}: ${v}`).join(' · '))),
        Object.values(ft.properties).find((v) => /^https:\/\/drive\.google\.com\/uc/.test(String(v))) ? h('a', { href: String(Object.values(ft.properties).find((v) => /^https:\/\/drive/.test(String(v)))).split(' ')[0], target: '_blank', rel: 'noopener', onclick: (e) => e.stopPropagation() }, '📷') : null)))) : h('p', { class: 'hint' }, 'No records yet. Share the form, collect a test record on your phone, then start the live map.'));
}
let rendering = false;
function render() {
  if (!C.shell) return;
  if (rendering) { queueMicrotask(render); return; } // a blur → change handler fired while the DOM was being replaced
  rendering = true;
  try { renderNow(); } finally { rendering = false; }
}
function renderNow() {
  const f = form();
  setKids(C.ui.forms, select([...C.forms.map((x) => ({ value: x.id, label: x.title || x.id }))], C.cur || '', (v) => { C.cur = v; C.sel = null; render(); sendPreview(); }, { 'aria-label': 'Form', class: 'mini' }));
  if (!f) { setKids(C.ui.main, h('div', { class: 'col-empty' }, h('h3', null, 'Design a mobile data-collection form'), h('p', null, 'Choose a template to start:'), templatesGrid())); return; }
  const tabs = [['questions', `Questions (${f.fields.length})`], ['settings', 'Settings & location'], ['dest', 'Destination'], ['share', 'Share · link & QR'], ['live', 'Live data']];
  setKids(C.ui.main,
    h('div', { class: 'col-tabs', role: 'tablist' }, tabs.map(([id, l]) => h('button', { type: 'button', class: C.tab === id ? 'active' : '', role: 'tab', onclick: () => { C.tab = id; render(); } }, l))),
    h('div', { class: 'col-tab' }, C.tab === 'questions' ? questionsTab(f) : C.tab === 'settings' ? settingsTab(f) : C.tab === 'dest' ? destTab(f) : C.tab === 'share' ? shareTab(f) : liveTab(f)));
}
function templatesGrid() {
  return h('div', { class: 'col-templates' }, TEMPLATES.map((t) => h('button', { type: 'button', class: 'col-tpl', onclick: () => { const f = newForm(t); C.forms.push(f); C.cur = f.id; C.tab = 'questions'; C.sel = null; changed(); } },
    h('b', null, t.name), h('small', null, t.desc || 'Start from scratch'), h('span', { class: 'col-tpl-meta' }, `${t.geom === 'none' ? 'no map' : t.geom} · ${t.fields.length} questions`))));
}
function closeStudio() { C.shell?.remove(); C.shell = null; window.removeEventListener('message', onMessage); C.ready = false; }
export function openCollect(opts = {}) {
  loadForms();
  if (opts.formId) C.cur = opts.formId;
  if (!C.cur || !form()) C.cur = C.forms[0]?.id || null;
  if (opts.tab) C.tab = opts.tab;
  if (C.shell) { render(); return; }
  C.ui = { forms: h('span'), main: h('main', { class: 'col-main' }) };
  C.frame = h('iframe', { class: 'col-phone-frame', title: 'Phone preview', ...(window.GV_COLLECT_SRCDOC ? { srcdoc: window.GV_COLLECT_SRCDOC } : { src: 'collect.html?preview=1' }) });
  C.shell = h('div', { class: 'trn-shell col-shell', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Field data collection' },
    h('header', { class: 'trn-head' },
      h('div', { class: 'trn-brand' }, h('b', null, 'Field data collection'), h('small', { class: 'trn-stats' }, 'Design a form · share link / QR · collect on phones · live map')),
      h('span', { class: 'grow' }), C.ui.forms,
      btn('+ New form', () => { C.cur = null; render(); }, 'btn small primary'),
      btn('Duplicate', () => { const f = form(); if (!f) return; const c = { ...JSON.parse(JSON.stringify(f)), id: `form_${Date.now().toString(36)}`, title: `${f.title} (copy)` }; C.forms.push(c); C.cur = c.id; changed(); }, 'btn small'),
      btn('Delete', async () => { const f = form(); if (!f || !(await confirmBox('Delete form', `Delete “${f.title}”? Records already collected are not affected.`))) return; stopLive(f.id, true); C.forms = C.forms.filter((x) => x !== f); C.cur = C.forms[0]?.id || null; changed(); }, 'btn small'),
      h('button', { class: 'icon-btn', 'aria-label': 'Close data collection', onclick: closeStudio }, '✕')),
    h('div', { class: 'col-body' }, C.ui.main,
      h('aside', { class: 'col-preview', 'aria-label': 'Phone preview' }, h('div', { class: 'col-phone' }, h('div', { class: 'col-notch' }), C.frame), h('small', { class: 'muted' }, 'Live preview — try it: answers, conditions and validation work here.'))));
  document.body.append(C.shell);
  window.addEventListener('message', onMessage);
  if (!C.busOn) { C.busOn = true; bus.on('live-data', (id) => { if (C.shell && C.tab === 'live' && id === C.cur && !C.shell.contains(document.activeElement?.closest('select, input'))) render(); }); }
  C.frame.addEventListener('load', () => setTimeout(sendPreview, 200));
  render();
}
export { TEMPLATES, newForm, live as liveState, C as collectState, rowsToFeatures };
void fmt; void uid; void visible; void state;
