// Autosave: keeps rolling snapshots of the whole project (layers, styles,
// story, timeline, layout, dashboard…) in this browser's IndexedDB, so work
// survives a closed tab or a crash. Snapshots never leave the browser.
import { state } from './map.js';
import { h, bus, toast, runTask, fmt, download, slug, setKids } from './util.js';
import { openModal, table, btn, field, select } from './ui.js';
import { serializeProject, loadProject } from './project.js';

const DB = 'geovision', STORE = 'autosave', CFG_KEY = 'gv-autosave';
const cfg = { on: true, interval: 60, keep: 10, withValues: false };
try { Object.assign(cfg, JSON.parse(localStorage.getItem(CFG_KEY) || '{}')); } catch { /* defaults */ }
const saveCfg = () => { try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch { /* private mode */ } };

let dbp = null, dirty = false, timer = 0, lastSaved = null, saving = false, chip = null, suspended = false, lastHash = '', interacted = false;

function db() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    if (!window.indexedDB) return rej(new Error('IndexedDB is not available (private mode?)'));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
const tx = async (mode, fn) => {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out?.result ?? out);
    t.onerror = () => rej(t.error);
  });
};
export async function listSnapshots() {
  const all = await tx('readonly', (s) => s.getAll());
  return (all || []).sort((a, b) => b.id - a.id);
}
async function prune() {
  const all = await listSnapshots();
  const old = all.slice(Math.max(1, cfg.keep));
  if (old.length) await tx('readwrite', (s) => old.forEach((o) => s.delete(o.id)));
}

/** Save a snapshot now. */
export async function saveNow(reason = 'auto') {
  if (saving) return;
  saving = true;
  setChip('saving');
  try {
    const p = serializeProject({ includeRasterValues: cfg.withValues });
    const json = JSON.stringify(p);
    const hash = `${json.length}:${hashStr(json.replace(/"saved":"[^"]*"/, ''))}`;
    if (reason === 'auto' && hash === lastHash) { dirty = false; setChip('ok'); return; } // nothing changed since the last snapshot
    lastHash = hash;
    await tx('readwrite', (s) => s.add({ saved: p.saved, name: state.project.name, layers: state.layers.length, size: json.length, reason, json }));
    await prune();
    dirty = false;
    lastSaved = new Date();
    setChip('ok');
  } catch (e) {
    setChip('err', e.message);
    if (reason !== 'auto') toast(`Autosave failed: ${e.message}`, 'error');
  } finally { saving = false; }
}
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i += 7) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(36); }
function markDirty() {
  if (suspended || !interacted) return; // start-up loading (demo data, restores) is not user work
  dirty = true;
  if (!cfg.on) return setChip('off');
  setChip('dirty');
  clearTimeout(timer);
  timer = setTimeout(() => { if (dirty && cfg.on) saveNow(); }, 4000);
}
['layers', 'data', 'style', 'history', 'basemap', 'bookmarks', 'story', 'timeline', 'dashboard', 'layout', 'geofences', 'results', 'models', 'models-change'].forEach((ev) => bus.on(ev, markDirty));
setInterval(() => { if (cfg.on && dirty && !saving) saveNow(); }, Math.max(15, cfg.interval) * 1000);

// ------------------------------------------------------------------ status chip
function setChip(st, msg) {
  if (!chip) return;
  chip.dataset.state = st;
  const t = lastSaved ? lastSaved.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  chip.querySelector('span').textContent = st === 'saving' ? 'Saving…' : st === 'off' ? 'Autosave off' : st === 'err' ? 'Autosave error' : st === 'dirty' ? 'Unsaved changes' : t ? `Saved ${t}` : 'Autosave on';
  chip.title = st === 'err' ? `Autosave failed: ${msg}` : 'Autosave — click for history and settings';
}
export function initAutosave() {
  const st = document.getElementById('st-status');
  chip = h('button', { type: 'button', class: 'st-save', onclick: openAutosave }, h('i'), h('span', null, ''));
  st?.before(chip);
  setChip(cfg.on ? 'ok' : 'off');
  // changes only count once the user has interacted with the page (boot / demo loading is ignored)
  const arm = () => { interacted = true; document.removeEventListener('pointerdown', arm, true); document.removeEventListener('keydown', arm, true); };
  setTimeout(() => { document.addEventListener('pointerdown', arm, true); document.addEventListener('keydown', arm, true); }, 2500);
  window.addEventListener('beforeunload', () => { if (cfg.on && dirty) saveNow('unload'); });
  // offer the newest snapshot at start-up
  setTimeout(async () => {
    try {
      const [last] = await listSnapshots();
      if (last && last.layers > 0) {
        toast(`Autosaved work from ${new Date(last.saved).toLocaleString()} (“${last.name}”, ${last.layers} layers) is available.`, 'info', {
          timeout: 15000, action: { label: 'Restore', run: () => restore(last) },
        });
      }
    } catch { /* IndexedDB unavailable */ }
  }, 1500);
}
export function setAutosave(on) { cfg.on = on; saveCfg(); setChip(on ? 'ok' : 'off'); toast(`Autosave ${on ? 'on' : 'off'}.`, on ? 'ok' : 'info'); if (on && dirty) saveNow(); }
export const autosaveOn = () => cfg.on;

async function restore(snap) {
  await runTask('Restore autosave', async () => {
    suspended = true;
    try { await loadProject(JSON.parse(snap.json)); } finally { setTimeout(() => { suspended = false; }, 1500); }
  });
}

// ------------------------------------------------------------------ dialog
export async function openAutosave() {
  const body = h('div', { class: 'as-dialog' });
  const draw = async () => {
    let snaps = [];
    try { snaps = await listSnapshots(); } catch (e) { setKids(body, h('p', { class: 'hint' }, `Autosave storage is unavailable: ${e.message}`)); return; }
    const total = snaps.reduce((s, x) => s + x.size, 0);
    const onCb = h('input', { type: 'checkbox', checked: cfg.on, onchange: (e) => { setAutosave(e.target.checked); } });
    const valsCb = h('input', { type: 'checkbox', checked: cfg.withValues, onchange: (e) => { cfg.withValues = e.target.checked; saveCfg(); } });
    const keep = select([5, 10, 20, 40].map((v) => ({ value: String(v), label: `${v} snapshots` })), String(cfg.keep), (v) => { cfg.keep = +v; saveCfg(); prune(); });
    const intv = select([[15, '15 s'], [30, '30 s'], [60, '1 min'], [300, '5 min']].map(([v, l]) => ({ value: String(v), label: l })), String(cfg.interval), (v) => { cfg.interval = +v; saveCfg(); });
    setKids(body,
      h('div', { class: 'as-top' },
        h('label', { class: 'switch' }, onCb, h('span', { class: 'switch-track' }), h('b', null, 'Autosave')),
        h('span', { class: 'hint' }, lastSaved ? `Last saved ${lastSaved.toLocaleTimeString()}` : 'Saves a few seconds after each change.')),
      h('div', { class: 'row' }, field('Keep', keep), field('Also save every', intv)),
      h('label', { class: 'check small' }, valsCb, 'Include raster pixel values (lets restored rasters be analysed; uses more storage)'),
      h('h3', { class: 'as-h' }, `Snapshots (${snaps.length}, ${fmt(total / 1048576, 1)} MB in this browser)`),
      snaps.length ? table(['Saved', 'Project', 'Layers', 'Size', ''], snaps.map((s) => [
        new Date(s.saved).toLocaleString(), s.name, String(s.layers), `${fmt(s.size / 1024, 0)} KB`,
        h('span', { class: 'row' },
          btn('Restore', () => { close(); restore(s); }, 'link-btn'),
          btn('Download', () => download(`${slug(s.name)}-${s.saved.slice(0, 16).replace(/[:T]/g, '-')}.gvproj.json`, s.json, 'application/json'), 'link-btn'),
          btn('Delete', async () => { await tx('readwrite', (st) => st.delete(s.id)); draw(); }, 'link-btn'))])) : h('p', { class: 'hint' }, 'No snapshots yet.'),
      h('div', { class: 'row wrap' },
        btn('Save snapshot now', async () => { await saveNow('manual'); toast('Snapshot saved.', 'ok'); draw(); }, 'btn primary small'),
        btn('Delete all snapshots', async () => { await tx('readwrite', (st) => st.clear()); draw(); }, 'btn small')),
      h('p', { class: 'hint' }, 'Snapshots stay in this browser only (IndexedDB). Use Project → Save project to keep a file you can share or open elsewhere.'));
  };
  const close = openModal('Autosave & version history', body, { wide: true });
  draw();
}
