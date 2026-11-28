// Attribute table: sort, search, per-column filters, select, zoom, spreadsheet
// edit mode (keyboard navigation, type-to-edit, Delete → NULL, copy / paste
// blocks from Excel), bulk "set value", find & replace, field tools (rename,
// convert type, trim, case, fill empty, delete), field calculator, statistics,
// change highlighting with undo / redo, CSV copy / export.
import { map, state, fitBBox } from './map.js';
import { $, h, bus, toast, fmt, autoType, runTask, setKids, download, slug, toCSV } from './util.js';
import { openModal, field, select, btn, text, table, prompt, confirmBox } from './ui.js';
import { getLayer, fieldsOf, setSelection, clearSelection, snapshot, updateVector, undo, redo, nextFid } from './layers.js';
import { compileFeatureExpr } from './expr.js';
import { exportVector } from './io.js';
import { computeStats, histogram } from './raster.js';
import { chartBox, histogramChart, chartExport } from './charts.js';
import { openQueryBuilder } from './analysis.js';
import { whenAttached } from './rs.js';

const view = { layerId: null, sort: null, dir: 1, q: '', onlySel: false, limit: 300, edit: false, cell: null, filters: {}, showFilters: false };
const edited = new Set(); // `${layerId}|${fid}|${field}` changed in this session
const key = (l, fid, k) => `${l.id}|${fid}|${k}`;

export function openAttributeTable(layerId) {
  const l = getLayer(layerId || state.activeLayerId);
  if (!l || l.kind !== 'vector') return toast('Select a vector layer to open its attribute table.', 'warn');
  if (view.layerId !== l.id) Object.assign(view, { layerId: l.id, sort: null, q: '', onlySel: false, limit: 300, cell: null, filters: {} });
  $('#attr-drawer').hidden = false;
  document.body.classList.add('attr-open');
  render();
  setTimeout(() => map.resize(), 50);
}
export function closeAttributeTable() {
  $('#attr-drawer').hidden = true;
  document.body.classList.remove('attr-open');
  view.layerId = null;
  setTimeout(() => map.resize(), 50);
}
const isOpen = () => !$('#attr-drawer').hidden && getLayer(view.layerId);
bus.on('selection', () => isOpen() && render());
bus.on('data', (l) => isOpen() && l.id === view.layerId && render());
bus.on('removed', (l) => l.id === view.layerId && closeAttributeTable());

// ------------------------------------------------------------------ filtering
function matchFilter(v, f) {
  const s = f.trim();
  if (!s) return true;
  if (/^!?null$/i.test(s)) return s.startsWith('!') ? v != null && v !== '' : v == null || v === '';
  const m = s.match(/^(>=|<=|!=|>|<|=)\s*(.*)$/);
  if (m) {
    const [, op, rhs] = m;
    const n = Number(rhs), num = typeof v === 'number' && rhs !== '' && Number.isFinite(n);
    const a = num ? v : String(v ?? '').toLowerCase(), b = num ? n : rhs.toLowerCase();
    return op === '=' ? a === b : op === '!=' ? a !== b : op === '>' ? a > b : op === '<' ? a < b : op === '>=' ? a >= b : a <= b;
  }
  return v != null && String(v).toLowerCase().includes(s.toLowerCase());
}
function rowsOf(l) {
  let feats = l.geojson.features;
  const sel = state.selection.layerId === l.id ? state.selection.ids : new Set();
  if (view.onlySel) feats = feats.filter((f) => sel.has(f.properties._fid));
  if (view.q) {
    const q = view.q.toLowerCase();
    feats = feats.filter((f) => Object.values(f.properties).some((v) => v != null && String(v).toLowerCase().includes(q)));
  }
  const fl = Object.entries(view.filters).filter(([, v]) => v && v.trim());
  if (fl.length) feats = feats.filter((f) => fl.every(([k, v]) => matchFilter(f.properties[k], v)));
  if (view.sort) {
    const k = view.sort, d = view.dir;
    feats = feats.slice().sort((a, b) => {
      const x = a.properties[k], y = b.properties[k];
      if (x == null) return 1; if (y == null) return -1;
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * d;
    });
  }
  return feats;
}

// ------------------------------------------------------------------ value parsing
function parseValue(l, k, raw) {
  if (raw === '' || raw == null) return { v: null };
  const t = l.meta.fieldTypes?.[k];
  if (t === 'string') return { v: String(raw) };
  const v = autoType(String(raw));
  if (t === 'number' && typeof v !== 'number') return { err: `“${k}” is numeric; “${raw}” is not a number.` };
  if (t === 'boolean' && typeof v !== 'boolean') return { v: /^(1|yes|y|true)$/i.test(raw) };
  return { v };
}
function setValues(l, changes, label = 'Edit') {
  // changes: [{f, k, v}]
  const real = changes.filter((c) => c.f.properties[c.k] !== c.v);
  if (!real.length) return 0;
  snapshot(l);
  for (const c of real) { c.f.properties[c.k] = c.v; edited.add(key(l, c.f.properties._fid, c.k)); }
  updateVector(l);
  if (real.length > 1) toast(`${label}: ${real.length} value(s) changed.`, 'ok');
  return real.length;
}

// ------------------------------------------------------------------ render
let shownRows = [];
function render() {
  const l = getLayer(view.layerId);
  const el = $('#attr-drawer');
  const fields = fieldsOf(l);
  const sel = state.selection.layerId === l.id ? state.selection.ids : new Set();
  const feats = rowsOf(l);
  const shown = feats.slice(0, view.limit);
  shownRows = shown;
  const search = h('input', { type: 'search', placeholder: 'Search values…', value: view.q, 'aria-label': 'Search attribute values' });
  search.addEventListener('input', debounceRender((v) => { view.q = v; }));
  const selectedFeats = () => l.geojson.features.filter((f) => sel.has(f.properties._fid));
  const nEdited = [...edited].filter((x) => x.startsWith(`${l.id}|`)).length;

  const head = h('tr', null,
    h('th', { class: 'rowhead' }, '#'),
    fields.map((f) => h('th', { class: view.cell?.k === f ? 'col-on' : '' },
      h('button', { class: 'th-sort', type: 'button', title: `Sort by ${f}`, onclick: () => { view.dir = view.sort === f ? -view.dir : 1; view.sort = f; render(); } },
        f, h('small', { class: 'th-type' }, ` ${typeTag(l, f)}`), view.sort === f ? (view.dir > 0 ? ' ▲' : ' ▼') : ''),
      h('button', { class: 'th-menu', type: 'button', 'aria-label': `Field ${f} options`, onclick: (e) => fieldMenu(e, l, f) }, '⋮'))));
  const filterRow = view.showFilters ? h('tr', { class: 'filter-row' }, h('th', { class: 'rowhead', title: 'Filters: text = contains; also >, <, >=, <=, =, !=, null, !null' }, '⚲'),
    fields.map((f) => h('th', null, h('input', { type: 'text', class: 'col-filter', value: view.filters[f] || '', placeholder: 'filter', 'data-col': f, 'aria-label': `Filter ${f}`,
      oninput: debounceRender((v) => { view.filters[f] = v; }, f) })))) : null;
  const body = h('tbody', null, shown.map((f, ri) => {
    const id = f.properties._fid;
    return h('tr', { class: sel.has(id) ? 'sel' : '', 'data-ri': ri, onclick: (e) => { if (e.target.closest('input') || (view.edit && e.target.closest('td:not(.rowhead)'))) return; setSelection(l.id, [id], e.ctrlKey || e.metaKey || e.shiftKey); } },
      h('td', { class: 'rowhead' }, h('button', { class: 'link-btn', type: 'button', title: 'Zoom to feature', onclick: (e) => { e.stopPropagation(); zoomFeature(f); setSelection(l.id, [id]); } }, String(id))),
      fields.map((k) => {
        const on = view.cell && view.cell.fid === id && view.cell.k === k;
        return h('td', {
          class: `${edited.has(key(l, id, k)) ? 'edited' : ''} ${on ? 'cell-on' : ''}`, 'data-k': k, 'data-fid': id,
          onclick: () => { if (view.edit) { view.cell = { fid: id, k }; markActive(); } },
          ondblclick: (e) => { view.cell = { fid: id, k }; editCell(e.currentTarget, l, f, k); },
          title: view.edit ? 'Type to edit · F2 / double-click · Delete = NULL · Ctrl+V pastes from Excel' : 'Double-click to edit',
        }, fmtCell(f.properties[k]));
      }));
  }));
  setKids(el,
    h('div', { class: 'attr-head' },
      h('div', { class: 'attr-title' }, h('b', null, l.name), h('small', { class: 'muted' }, ` ${fmt(l.geojson.features.length, 0)} features · ${fmt(sel.size, 0)} selected${feats.length !== l.geojson.features.length ? ` · ${fmt(feats.length, 0)} shown` : ''}${nEdited ? ` · ${nEdited} edited` : ''}`)),
      search,
      h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: view.onlySel, onchange: (e) => { view.onlySel = e.target.checked; render(); } }), 'Selected only'),
      h('button', { type: 'button', class: `btn small ${view.showFilters ? 'primary' : ''}`, title: 'Show column filters', onclick: () => { view.showFilters = !view.showFilters; if (!view.showFilters) view.filters = {}; render(); } }, '⚲ Filters'),
      h('button', { type: 'button', class: `btn small ${view.edit ? 'primary' : ''}`, title: 'Spreadsheet edit mode', onclick: () => { view.edit = !view.edit; if (view.edit && !view.cell && shown[0] && fields[0]) view.cell = { fid: shown[0].properties._fid, k: fields[0] }; render(); if (view.edit) focusGrid(); } }, view.edit ? '✎ Editing' : '✎ Edit'),
      h('div', { class: 'attr-actions' },
        btn('↶', () => undo(), 'btn small', { title: 'Undo (Ctrl+Z)' }), btn('↷', () => redo(), 'btn small', { title: 'Redo (Ctrl+Y)' }),
        btn('Zoom to selection', () => { const s = selectedFeats(); if (!s.length) return toast('Nothing selected.', 'info'); fitBBox(turf.bbox({ type: 'FeatureCollection', features: s })); }, 'btn small'),
        btn('Select all', () => setSelection(l.id, feats.map((f) => f.properties._fid)), 'btn small'),
        btn('Invert', () => setSelection(l.id, l.geojson.features.map((f) => f.properties._fid).filter((i) => !sel.has(i))), 'btn small'),
        btn('Clear', clearSelection, 'btn small'),
        btn('Query…', () => openQueryBuilder(l.id), 'btn small'),
        btn('+ Field', () => addField(l), 'btn small'),
        btn('Calculate…', () => fieldCalculator(l), 'btn small'),
        btn('Set value…', () => bulkSet(l, sel, feats), 'btn small', { title: 'Set one value for the selected (or filtered) rows' }),
        btn('Find & replace…', () => findReplace(l, feats), 'btn small'),
        moreMenuBtn(l, sel, feats, fields),
        btn('✕', closeAttributeTable, 'icon-btn', { 'aria-label': 'Close attribute table' }))),
    h('div', { class: `attr-scroll ${view.edit ? 'editing' : ''}`, tabindex: '0' },
      fields.length ? h('table', { class: 'data-table attr' }, h('thead', null, head, filterRow), body) : h('p', { class: 'empty pad' }, 'This layer has no attribute fields yet. Use “+ Field” to add one.'),
      feats.length > view.limit ? btn(`Show more (${fmt(feats.length - view.limit, 0)} remaining)`, () => { view.limit += 500; render(); }, 'btn small wide') : null),
    view.edit ? h('div', { class: 'attr-foot small muted' }, '✎ Edit mode — arrows / Tab / Enter move · type or F2 to edit · Delete → NULL · Ctrl+C / Ctrl+V copy & paste blocks (e.g. from Excel) · Ctrl+Z undo · edited cells are highlighted') : null);
  const s2 = el.querySelector('input[type=search]');
  if (document.activeElement?.dataset?.attrSearch || view.q) { s2.focus(); s2.setSelectionRange(s2.value.length, s2.value.length); }
  s2.dataset.attrSearch = '1';
  if (pendingFilterFocus) { const fi = el.querySelector(`.col-filter[data-col="${CSS.escape(pendingFilterFocus)}"]`); if (fi) { fi.focus(); fi.setSelectionRange(fi.value.length, fi.value.length); } pendingFilterFocus = null; }
  if (view.edit && !el.contains(document.activeElement)) focusGrid();
}
let pendingFilterFocus = null;
function debounceRender(set, filterCol) {
  let t;
  return (e) => { clearTimeout(t); const v = e.target.value; t = setTimeout(() => { set(v); if (filterCol) pendingFilterFocus = filterCol; render(); }, 220); };
}
const typeTag = (l, f) => ({ number: '123', string: 'abc', boolean: 'y/n', object: '{}' }[l.meta.fieldTypes?.[f]] || '');
const fmtCell = (v) => (v == null ? h('span', { class: 'null' }, 'NULL') : typeof v === 'number' ? fmt(v, 6) : typeof v === 'object' ? JSON.stringify(v) : String(v));
function focusGrid() { const g = $('#attr-drawer .attr-scroll'); g?.focus({ preventScroll: true }); markActive(); }
function markActive() {
  const el = $('#attr-drawer');
  el.querySelectorAll('td.cell-on').forEach((td) => td.classList.remove('cell-on'));
  if (!view.cell) return;
  const td = el.querySelector(`td[data-fid="${view.cell.fid}"][data-k="${CSS.escape(view.cell.k)}"]`);
  if (td) { td.classList.add('cell-on'); td.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
}

function zoomFeature(f) {
  const b = turf.bbox(f);
  fitBBox(b, { maxZoom: 16 });
}

// ------------------------------------------------------------------ keyboard / clipboard (edit mode)
document.addEventListener('keydown', (e) => {
  if (!isOpen() || !view.edit || !view.cell) return;
  const el = $('#attr-drawer');
  if (!el.contains(document.activeElement) || /input|textarea|select/i.test(document.activeElement.tagName)) return;
  const l = getLayer(view.layerId), fields = fieldsOf(l);
  const ri = shownRows.findIndex((f) => f.properties._fid === view.cell.fid), ci = fields.indexOf(view.cell.k);
  const move = (dr, dc) => {
    const r = Math.max(0, Math.min(shownRows.length - 1, ri + dr)), c = Math.max(0, Math.min(fields.length - 1, ci + dc));
    view.cell = { fid: shownRows[r].properties._fid, k: fields[c] }; markActive();
  };
  const td = () => el.querySelector('td.cell-on');
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === 'ArrowDown') { e.preventDefault(); move(1, 0); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1, 0); }
  else if (e.key === 'ArrowRight' || (e.key === 'Tab' && !e.shiftKey)) { e.preventDefault(); move(0, 1); }
  else if (e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey)) { e.preventDefault(); move(0, -1); }
  else if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); if (td()) editCell(td(), l, shownRows[ri], view.cell.k); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); setValues(l, [{ f: shownRows[ri], k: view.cell.k, v: null }]); }
  else if (mod && e.key.toLowerCase() === 'c') { e.preventDefault(); const v = shownRows[ri].properties[view.cell.k]; navigator.clipboard?.writeText(v == null ? '' : String(v)).catch(() => {}); toast('Cell copied.', 'info', { timeout: 1200 }); }
  else if (!mod && !e.altKey && e.key.length === 1) { e.preventDefault(); if (td()) editCell(td(), l, shownRows[ri], view.cell.k, e.key); }
});
document.addEventListener('paste', (e) => {
  if (!isOpen() || !view.edit || !view.cell) return;
  const el = $('#attr-drawer');
  if (!el.contains(document.activeElement) || /input|textarea/i.test(document.activeElement.tagName)) return;
  const txt = e.clipboardData?.getData('text/plain');
  if (!txt) return;
  e.preventDefault();
  pasteBlock(txt);
});
function pasteBlock(txt) {
  const l = getLayer(view.layerId), fields = fieldsOf(l);
  const rows = txt.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((r) => r.split('\t'));
  const r0 = shownRows.findIndex((f) => f.properties._fid === view.cell.fid), c0 = fields.indexOf(view.cell.k);
  const changes = [], errs = [];
  rows.forEach((cols, i) => cols.forEach((raw, j) => {
    const f = shownRows[r0 + i], k = fields[c0 + j];
    if (!f || !k) return;
    const p = parseValue(l, k, raw.trim());
    if (p.err) errs.push(p.err); else changes.push({ f, k, v: p.v });
  }));
  const n = setValues(l, changes, 'Paste');
  if (n === 1) toast('1 value pasted.', 'ok');
  if (errs.length) toast(`${errs.length} value(s) skipped: ${errs[0]}`, 'warn');
}

function editCell(td, l, f, k, initial = null) {
  const old = f.properties[k];
  const vals = [...new Set(l.geojson.features.map((x) => x.properties[k]).filter((v) => v != null && v !== ''))];
  const listId = `dl-${Math.random().toString(36).slice(2, 7)}`;
  const inp = h('input', { type: 'text', value: initial ?? (old == null ? '' : typeof old === 'object' ? JSON.stringify(old) : String(old)), class: 'cell-edit', 'aria-label': `Edit ${k}`, list: vals.length && vals.length <= 30 ? listId : null });
  setKids(td, inp, vals.length && vals.length <= 30 ? h('datalist', { id: listId }, vals.slice(0, 30).map((v) => h('option', { value: String(v) }))) : null);
  inp.focus();
  if (initial == null) inp.select(); else inp.setSelectionRange(inp.value.length, inp.value.length);
  let done = false;
  const commit = (save, moveDown = false) => {
    if (done) return;
    done = true;
    if (save) {
      const p = parseValue(l, k, inp.value);
      if (p.err) { toast(p.err, 'error'); render(); return; }
      if (p.v !== old) setValues(l, [{ f, k, v: p.v }]); else render();
    } else render();
    if (moveDown && view.edit) {
      const ri = shownRows.findIndex((x) => x.properties._fid === f.properties._fid);
      if (shownRows[ri + 1]) view.cell = { fid: shownRows[ri + 1].properties._fid, k };
      setTimeout(focusGrid, 0);
    } else if (view.edit) setTimeout(focusGrid, 0);
  };
  inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') commit(true, true); if (e.key === 'Escape') commit(false); if (e.key === 'Tab') { e.preventDefault(); commit(true); } });
  inp.addEventListener('blur', () => commit(true));
}

// ------------------------------------------------------------------ bulk tools
function targetRows(l, sel, feats) {
  if (sel.size) return { rows: l.geojson.features.filter((f) => sel.has(f.properties._fid)), label: `${sel.size} selected feature(s)` };
  return { rows: feats, label: feats.length === l.geojson.features.length ? `all ${feats.length} features` : `${feats.length} filtered feature(s)` };
}
function bulkSet(l, sel, feats) {
  const fields = fieldsOf(l);
  if (!fields.length) return toast('Add a field first.', 'info');
  const { rows, label } = targetRows(l, sel, feats);
  let k = view.cell?.k || fields[0];
  const val = text('', { placeholder: 'value (empty = NULL)' });
  openModal('Set value', h('div', null, field('Field', select(fields, k, (v) => { k = v; })), field('New value', val),
    h('p', { class: 'hint' }, `Applies to ${label}. Undo with Ctrl+Z.`)), {
    actions: [{ label: 'Cancel', run: (c) => c() }, { label: 'Apply', primary: true, run: (c) => {
      const p = parseValue(l, k, val.value);
      if (p.err) return toast(p.err, 'error');
      c(); const n = setValues(l, rows.map((f) => ({ f, k, v: p.v })), 'Set value');
      if (!n) toast('No values changed.', 'info');
    } }],
  });
}
function findReplace(l, feats) {
  const fields = fieldsOf(l);
  let k = '';
  const find = text('', { placeholder: 'find' }), rep = text('', { placeholder: 'replace with' });
  const opts = { regex: false, cs: false, whole: false, onlyShown: feats.length !== l.geojson.features.length };
  const info = h('p', { class: 'hint' }, '');
  const build = () => {
    if (!find.value) return null;
    try {
      const src = opts.regex ? find.value : find.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(opts.whole ? `^(?:${src})$` : src, opts.cs ? 'g' : 'gi');
    } catch (e) { info.textContent = `Invalid pattern: ${e.message}`; return null; }
  };
  const scan = () => {
    const re = build(); if (!re) { if (!find.value) info.textContent = ''; return []; }
    const rows = opts.onlyShown ? feats : l.geojson.features, out = [];
    for (const f of rows) for (const fld of k ? [k] : fields) {
      const v = f.properties[fld];
      if (v == null || typeof v === 'object') continue;
      const s = String(v); re.lastIndex = 0;
      if (re.test(s)) { re.lastIndex = 0; const p = parseValue(l, fld, s.replace(re, rep.value)); if (!p.err) out.push({ f, k: fld, v: p.v }); }
    }
    info.textContent = `${out.length} cell(s) will change.`;
    return out;
  };
  [find, rep].forEach((i) => i.addEventListener('input', scan));
  const ck = (name, lab) => h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: opts[name], onchange: (e) => { opts[name] = e.target.checked; scan(); } }), lab);
  openModal('Find & replace', h('div', null,
    field('In field', select([{ value: '', label: 'All fields' }, ...fields], k, (v) => { k = v; scan(); })),
    field('Find', find), field('Replace with', rep),
    h('div', { class: 'row wrap' }, ck('cs', 'Match case'), ck('whole', 'Whole cell'), ck('regex', 'Regular expression'), ck('onlyShown', 'Only rows currently shown')), info), {
    actions: [{ label: 'Cancel', run: (c) => c() }, { label: 'Replace all', primary: true, run: (c) => { const ch = scan(); if (!ch.length) return toast('Nothing to replace.', 'info'); c(); setValues(l, ch, 'Replace'); } }],
  });
  setTimeout(() => find.focus(), 50);
}
function moreMenuBtn(l, sel, feats, fields) {
  return h('button', { type: 'button', class: 'btn small', 'aria-label': 'More table actions', onclick: (e) => {
    e.stopPropagation();
    document.querySelector('.ctx-menu')?.remove();
    const r = e.currentTarget.getBoundingClientRect();
    const close = () => { m.remove(); document.removeEventListener('click', close); };
    const it = (label, fn, cls = 'menu-item') => btn(label, () => { close(); fn(); }, cls);
    const m = h('div', { class: 'ctx-menu', role: 'menu', style: { left: `${Math.min(r.left, innerWidth - 230)}px`, top: `${r.bottom + 2}px` } },
      it('Copy rows as table (Excel)', () => copyRows(l, sel, feats, fields)),
      it('Export shown rows (CSV)', () => download(`${slug(l.name)}_table.csv`, toCSV([fields, ...feats.map((f) => fields.map((k) => f.properties[k]))]), 'text/csv')),
      it('Export selected features…', () => { if (!sel.size) return toast('Nothing selected.', 'info'); exportVector(l, 'geojson', true); }),
      it('Duplicate selected features', () => {
        if (!sel.size) return toast('Select features to duplicate.', 'info');
        snapshot(l);
        let id = nextFid(l);
        const add = l.geojson.features.filter((f) => sel.has(f.properties._fid)).map((f) => ({ ...JSON.parse(JSON.stringify(f)), properties: { ...f.properties, _fid: id++ } }));
        l.geojson.features.push(...add); updateVector(l); setSelection(l.id, add.map((f) => f.properties._fid));
        toast(`${add.length} feature(s) duplicated (same geometry — move or edit them).`, 'ok');
      }),
      it('Clear edit highlights', () => { for (const x of [...edited]) if (x.startsWith(`${l.id}|`)) edited.delete(x); render(); }),
      it('Delete selected features', async () => {
        if (!sel.size) return toast('Nothing selected.', 'info');
        if (!(await confirmBox('Delete features', `Delete ${sel.size} selected feature(s) from “${l.name}”? You can undo with Ctrl+Z.`))) return;
        snapshot(l);
        l.geojson.features = l.geojson.features.filter((f) => !sel.has(f.properties._fid));
        clearSelection();
        updateVector(l);
      }, 'menu-item danger'));
    document.body.append(m);
    setTimeout(() => document.addEventListener('click', close), 0);
  } }, 'More ▾');
}
function copyRows(l, sel, feats, fields) {
  const rows = sel.size ? l.geojson.features.filter((f) => sel.has(f.properties._fid)) : feats;
  const tsv = [fields.join('\t'), ...rows.map((f) => fields.map((k) => { const v = f.properties[k]; return v == null ? '' : String(v).replace(/[\t\n]/g, ' '); }).join('\t'))].join('\n');
  navigator.clipboard?.writeText(tsv).then(() => toast(`${rows.length} row(s) copied — paste into Excel or Sheets.`, 'ok')).catch(() => download(`${slug(l.name)}.tsv`, tsv, 'text/tab-separated-values'));
}

function fieldMenu(e, l, f) {
  e.stopPropagation();
  document.querySelector('.ctx-menu')?.remove();
  const r = e.currentTarget.getBoundingClientRect();
  const close = () => { m.remove(); document.removeEventListener('click', close); };
  const it = (label, fn, cls = 'menu-item') => btn(label, () => { close(); fn(); }, cls);
  const transform = (label, fn) => it(label, () => {
    const ch = l.geojson.features.filter((x) => typeof x.properties[f] === 'string').map((x) => ({ f: x, k: f, v: fn(x.properties[f]) }));
    if (!setValues(l, ch, label)) toast('No values changed.', 'info');
  });
  const m = h('div', { class: 'ctx-menu', role: 'menu', style: { left: `${Math.min(r.left, innerWidth - 230)}px`, top: `${r.bottom + 2}px` } },
    it('Statistics', () => fieldStats(l, f)),
    it('Calculate…', () => fieldCalculator(l, f)),
    it('Filter this column', () => { view.showFilters = true; pendingFilterFocus = f; render(); }),
    h('div', { class: 'menu-sep' }),
    it('Rename…', async () => {
      const n = (await prompt('Rename field', 'New name', f))?.trim();
      if (!n || n === f) return;
      if (fieldsOf(l).includes(n)) return toast(`Field “${n}” already exists.`, 'error');
      snapshot(l);
      for (const x of l.geojson.features) { x.properties[n] = x.properties[f]; delete x.properties[f]; }
      if (l.style.field === f) l.style.field = n;
      if (l.label.field === f) l.label.field = n;
      updateVector(l);
    }),
    it('Convert to number', () => {
      let bad = 0;
      const ch = l.geojson.features.map((x) => { const v = x.properties[f]; if (v == null || v === '') return { f: x, k: f, v: null }; const n = Number(String(v).replace(/,/g, '').trim()); if (!Number.isFinite(n)) { bad++; return { f: x, k: f, v: null }; } return { f: x, k: f, v: n }; });
      setValues(l, ch, 'Convert'); l.meta.fieldTypes[f] = 'number';
      if (bad) toast(`${bad} value(s) were not numbers and became NULL (Ctrl+Z to undo).`, 'warn');
    }),
    it('Convert to text', () => { setValues(l, l.geojson.features.map((x) => ({ f: x, k: f, v: x.properties[f] == null ? null : String(x.properties[f]) })), 'Convert'); l.meta.fieldTypes[f] = 'string'; }),
    transform('Trim spaces', (s) => s.trim().replace(/\s+/g, ' ')),
    transform('UPPER CASE', (s) => s.toUpperCase()),
    transform('lower case', (s) => s.toLowerCase()),
    transform('Title Case', (s) => s.toLowerCase().replace(/\b\p{L}/gu, (c) => c.toUpperCase())),
    it('Fill empty with…', async () => {
      const v = await prompt(`Fill NULL / empty in “${f}”`, 'Value', '');
      if (v == null) return;
      const p = parseValue(l, f, v); if (p.err) return toast(p.err, 'error');
      const n = setValues(l, l.geojson.features.filter((x) => x.properties[f] == null || x.properties[f] === '').map((x) => ({ f: x, k: f, v: p.v })), 'Fill');
      if (!n) toast('No empty values.', 'info');
    }),
    h('div', { class: 'menu-sep' }),
    it('Delete field', async () => {
      if (!(await confirmBox('Delete field', `Delete field “${f}” from all ${l.geojson.features.length} features?`))) return;
      snapshot(l);
      for (const x of l.geojson.features) delete x.properties[f];
      updateVector(l);
    }, 'menu-item danger'));
  document.body.append(m);
  setTimeout(() => document.addEventListener('click', close), 0);
}

async function addField(l) {
  const name = h('input', { type: 'text', placeholder: 'e.g. class' });
  let type = 'string';
  openModal('Add field', h('div', null, field('Name', name), field('Type', select([{ value: 'string', label: 'Text' }, { value: 'number', label: 'Number' }], type, (v) => { type = v; })),
    h('p', { class: 'hint' }, 'The field is created empty (NULL). Fill it by double-clicking cells or with the field calculator.')), {
    actions: [{ label: 'Cancel', run: (c) => c() }, { label: 'Add', primary: true, run: (c) => {
      const n = name.value.trim();
      if (!/^[A-Za-z_][\w]*$/.test(n)) return toast('Use letters, digits and _ only; start with a letter.', 'error');
      if (fieldsOf(l).includes(n)) return toast(`Field “${n}” already exists.`, 'error');
      snapshot(l);
      for (const f of l.geojson.features) f.properties[n] = null;
      updateVector(l);
      l.meta.fieldTypes[n] = type;
      c();
    } }],
  });
}

export function fieldCalculator(l, target) {
  const fields = fieldsOf(l);
  const sel = state.selection.layerId === l.id ? state.selection.ids : new Set();
  let out = target || '', isNew = !target, onlySel = false;
  const newName = h('input', { type: 'text', value: target ? '' : 'calc', placeholder: 'new field name' });
  const ta = h('textarea', { rows: 3, class: 'mono', spellcheck: 'false', placeholder: 'e.g. population / ($area / 1000000)' });
  const prev = h('div', { class: 'small mono muted' });
  const ins = (s) => { const p = ta.selectionStart ?? ta.value.length; ta.value = ta.value.slice(0, p) + s + ta.value.slice(p); ta.focus(); preview(); };
  const preview = () => {
    try {
      const { fn } = compileFeatureExpr(ta.value, fields);
      prev.textContent = `Preview: ${l.geojson.features.slice(0, 4).map((f) => fmtPrev(fn(f))).join(' · ')}`;
    } catch (e) { prev.textContent = ta.value ? `⚠ ${e.message}` : ''; }
  };
  ta.addEventListener('input', preview);
  const targetSel = select([{ value: '', label: '— new field —' }, ...fields], out, (v) => { out = v; isNew = !v; newName.hidden = !isNew; });
  newName.hidden = !isNew;
  openModal(`Field calculator · ${l.name}`, h('div', null,
    field('Output field', h('div', { class: 'row' }, targetSel, newName)),
    field('Expression', ta),
    h('div', { class: 'chips' }, fields.map((f) => btn(f, () => ins(/^[A-Za-z_]\w*$/.test(f) ? f : `"${f}"`), 'chip')),
      ['$area', '$perimeter', '$length', '$x', '$y', '$id'].map((f) => btn(f, () => ins(f), 'chip op')),
      ['+', '-', '*', '/', 'if(,,)', 'round(,2)', 'concat(,)', 'upper()'].map((f) => btn(f, () => ins(f), 'chip op'))),
    prev,
    sel.size ? h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (e) => { onlySel = e.target.checked; } }), `Only the ${sel.size} selected feature(s)`) : null,
    h('p', { class: 'hint' }, '$area and $perimeter are geodesic (m², m). Strings in single quotes, field names with spaces in double quotes.')), {
    wide: true,
    actions: [{ label: 'Cancel', run: (c) => c() }, { label: 'Calculate', primary: true, run: (c) => runTask('Field calculator', async () => {
      const name = isNew ? newName.value.trim() : out;
      if (!name) throw new Error('Enter an output field name.');
      if (isNew && fieldsOf(l).includes(name)) throw new Error(`Field “${name}” already exists — choose it as the output instead.`);
      const { fn } = compileFeatureExpr(ta.value, fields);
      snapshot(l);
      let n = 0, errs = 0;
      for (const f of l.geojson.features) {
        if (onlySel && !sel.has(f.properties._fid)) { if (isNew) f.properties[name] = null; continue; }
        try { let v = fn(f); if (typeof v === 'boolean') v = +v; if (typeof v === 'number' && !Number.isFinite(v)) v = null; f.properties[name] = v; n++; } catch { f.properties[name] = null; errs++; }
      }
      updateVector(l);
      c();
      toast(`“${name}” calculated for ${n} feature(s)${errs ? `, ${errs} error(s) set to NULL` : ''}.`, errs ? 'warn' : 'ok');
    }) }],
  });
}
const fmtPrev = (v) => (v == null ? 'NULL' : typeof v === 'number' ? fmt(v, 4) : String(v));

export function fieldStats(l, f) {
  const vals = l.geojson.features.map((x) => x.properties[f]);
  const nums = vals.filter((v) => typeof v === 'number' && Number.isFinite(v));
  const nulls = vals.filter((v) => v == null || v === '').length;
  let content;
  if (nums.length && nums.length >= (vals.length - nulls) * 0.8) {
    const arr = Float32Array.from(nums);
    const st = computeStats(arr);
    const sum = nums.reduce((a, b) => a + b, 0);
    const cb = chartBox(200), exp = h('div');
    const hist = histogram(arr, st.min, st.max === st.min ? st.min + 1 : st.max, 20);
    whenAttached(cb, () => { const c = histogramChart(cb, hist, { title: `Distribution of ${f}`, xName: f }); setKids(exp, chartExport(c, `${f} histogram`)); });
    content = h('div', null, table(['Statistic', 'Value'], [['Count', nums.length], ['NULL / empty', nulls], ['Minimum', fmt(st.min, 6)], ['Maximum', fmt(st.max, 6)], ['Mean', fmt(sum / nums.length, 6)], ['Median', fmt(st.median, 6)], ['Sum', fmt(sum, 6)], ['Std. deviation', fmt(st.std, 6)], ['Range', fmt(st.max - st.min, 6)]]), cb, exp);
  } else {
    const freq = new Map();
    for (const v of vals) if (v != null && v !== '') freq.set(String(v), (freq.get(String(v)) || 0) + 1);
    const top = [...freq].sort((a, b) => b[1] - a[1]);
    content = h('div', null, h('p', null, `${freq.size} unique value(s), ${nulls} NULL/empty.`),
      table(['Value', 'Count', '%'], top.slice(0, 50).map(([v, c]) => [v, c, `${fmt((100 * c) / vals.length, 1)}%`])));
  }
  openModal(`Field statistics · ${f}`, content, { wide: true });
}
