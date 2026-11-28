// Report Builder: every report element is a section card that can be
// switched on/off, edited and dragged to a new position; a live preview shows
// the result. Output: standalone HTML (download) or browser print → PDF.
import { map, state } from './map.js';
import { APP } from './config.js';
import { h, runTask, download, slug, fmt, escapeHtml, toast, uid, pickFile, readFileAs, setKids } from './util.js';
import { btn, text, openModal, field, select, num, row } from './ui.js';
import { metadataRows } from './props.js';
import { getLayer, vectorLayers, fieldsOf, legendItems } from './layers.js';
import { CHART_TYPES, AGGS, chartData, buildOption, lightTheme, stat, SERIES, bestCategoryField } from './chartkit.js';
import { renderOverviewImage, renderLayoutImage } from './layout.js';
import { rampCSS } from './raster.js';
import { svg, P } from './icons.js';
import { ensureQR, qrDataURL, mapViewURL, publicBase } from './qr.js';

// ------------------------------------------------------------------ element types that can be added
const ELEMENTS = {
  mapsnap: { label: 'Map (current view)', icon: 'mapIcon' },
  overview: { label: 'Overview map', icon: 'overview' },
  layoutpage: { label: 'Map layout page', icon: 'layout' },
  graph: { label: 'Graph / chart', icon: 'chart' },
  infographic: { label: 'Infographic', icon: 'kpi' },
  image: { label: 'Image', icon: 'image' },
  table: { label: 'Attribute table', icon: 'table' },
  legend: { label: 'Legend', icon: 'legend' },
  custom: { label: 'Text', icon: 'text' },
  divider: { label: 'Divider', icon: 'divider' },
  pagebreak: { label: 'Page break', icon: 'file' },
  qr: { label: 'QR code', icon: 'qr' },
};
const ICON_COLORS = SERIES.light;
const INFO_ICONS = ['kpi', 'globe', 'leaf', 'drop', 'thermo', 'mountain', 'network', 'facility', 'point', 'polygon', 'area', 'ruler', 'results', 'alert', 'geofence', 'sat'];

const R = { title: '', author: '', sections: null, accent: '#1d5fa8', dragging: null };

// ------------------------------------------------------------------ section model
function sectionDefs() {
  const list = [
    { key: 'cover', label: 'Title & author', icon: '▤' },
    { key: 'summary', label: 'Summary', icon: '¶', text: '' },
    { key: 'map', label: 'Map snapshot', icon: '▦', caption: '' },
    { key: 'study', label: 'Study area', icon: '◎' },
    { key: 'layers', label: 'Layers & data sources', icon: '≡' },
    ...state.results.map((r) => ({ key: `res:${r.id}`, label: r.title, icon: '∑', resultId: r.id })),
    { key: 'history', label: 'Processing history', icon: '↺' },
    { key: 'methods', label: 'Methods & limitations', icon: 'ⓘ' },
  ];
  return list.map((s) => ({ id: uid('sec'), on: true, ...s }));
}
function syncSections() {
  if (!R.sections) { R.sections = sectionDefs(); return; }
  // add new results, drop results that were removed
  const have = new Set(R.sections.map((s) => s.key));
  for (const r of state.results) {
    const key = `res:${r.id}`;
    if (!have.has(key)) {
      const at = R.sections.findIndex((s) => s.key === 'history');
      R.sections.splice(at < 0 ? R.sections.length : at, 0, { id: uid('sec'), on: true, key, label: r.title, icon: '∑', resultId: r.id });
    }
  }
  R.sections = R.sections.filter((s) => !s.resultId || state.results.some((r) => r.id === s.resultId));
}

// ------------------------------------------------------------------ rendering helpers
const chartCache = new Map();
function chartPNG(key, option, w = 760, hh = 320) {
  if (chartCache.has(key)) return chartCache.get(key);
  const div = h('div', { style: { position: 'fixed', left: '-9999px', top: 0, width: `${w}px`, height: `${hh}px` } });
  document.body.append(div);
  const c = echarts.init(div, null, { renderer: 'canvas' });
  c.setOption({ animation: false, backgroundColor: '#ffffff', textStyle: { fontFamily: 'Arial' }, grid: { left: 60, right: 20, top: 40, bottom: 50 }, tooltip: {}, ...option });
  const url = c.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#ffffff' });
  c.dispose(); div.remove();
  chartCache.set(key, url);
  return url;
}
function histOption(r) {
  const hi = r.hist;
  return { title: { text: `Histogram · ${r.title}`, textStyle: { fontSize: 13 } }, xAxis: { type: 'category', data: hi.edges.map((e) => +(e + hi.width / 2).toPrecision(3)) }, yAxis: { type: 'value', name: 'Pixels' }, series: [{ type: 'bar', data: hi.counts, itemStyle: { color: R.accent } }] };
}
const esc = (v) => escapeHtml(v == null ? '—' : typeof v === 'number' ? fmt(v, 4) : String(v));
const tbl = (head, rows) => `<table><thead><tr>${head.map((x) => `<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

function resultHTML(r) {
  let s = `<h3>${esc(r.title)}</h3><p class="meta">${esc(r.kind)} · ${new Date(r.date).toLocaleString()}</p>`;
  if (r.notes?.length) s += `<ul>${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`;
  if (r.stats) {
    const st = r.stats, u = r.unit ? ` ${r.unit}` : '';
    s += tbl(['Statistic', 'Value'], [['Valid pixels', st.count], ['Minimum', `${fmt(st.min, 4)}${u}`], ['Maximum', `${fmt(st.max, 4)}${u}`], ['Mean', `${fmt(st.mean, 4)}${u}`], ['Median', `${fmt(st.median, 4)}${u}`], ['Std. deviation', fmt(st.std, 4)], ['Valid area (km²)', fmt(st.areaKm2, 3)]]);
  }
  if (r.summary) s += tbl(['Measure', 'Value'], r.summary);
  if (r.areas) s += tbl(['Class', 'Pixels', 'Area (km²)', '%'], r.areas.map((a) => [a.label, a.count, fmt(a.areaKm2, 3), fmt(a.pct, 1)]));
  if (r.accuracy) {
    const a = r.accuracy;
    s += `<p><b>Overall accuracy:</b> ${fmt(a.oa * 100, 1)}% · <b>Kappa:</b> ${fmt(a.kappa, 3)}</p>`;
    s += tbl(['Reference \\ Predicted', ...a.names, "Producer's"], [...a.matrix.map((rw, c) => [a.names[c], ...rw, `${fmt(a.producers[c] * 100, 1)}%`]), ["User's", ...a.users.map((u) => `${fmt(u * 100, 1)}%`), '']]);
  }
  if (r.table) s += (r.table.rows.length > 60 ? `<p class="meta">Table with ${r.table.rows.length} rows (first 60 shown).</p>` : '') + tbl(r.table.headers, r.table.rows.slice(0, 60));
  try {
    if (r.chart) s += `<img class="chart" alt="Chart" src="${chartPNG(`c${r.id}`, r.chart)}">`;
    else if (r.hist) s += `<img class="chart" alt="Histogram" src="${chartPNG(`h${r.id}${R.accent}`, histOption(r))}">`;
  } catch (e) { console.warn(e); }
  return s;
}

let mapSnap = null;
function snapshotMap() {
  try { mapSnap = map.getCanvas().toDataURL('image/jpeg', 0.88); } catch { mapSnap = null; toast('Map snapshot unavailable (cross-origin tiles).', 'warn'); }
}

function graphHTML(s) {
  const l = getLayer(s.cfg?.layer);
  if (!l) return '<p class="meta">Graph: layer no longer exists.</p>';
  const data = chartData(s.cfg, l.geojson.features);
  if (!data) return '<p class="meta">Graph: no data for these fields.</p>';
  const key = `g${s.id}:${JSON.stringify(s.cfg)}:${l.geojson.features.length}`;
  const img = chartPNG(key, lightTheme(() => buildOption({ ...s.cfg, title: '' }, data)), 760, s.cfg.type === 'bar' ? 380 : 320);
  return `${s.heading ? `<h2>${esc(s.heading)}</h2>` : ''}<figure style="margin:10px 0"><img class="chart" alt="${esc(s.heading || 'Chart')}" src="${img}">${s.caption ? `<figcaption>${esc(s.caption)}</figcaption>` : ''}</figure>${s.withTable ? tbl(data.table.headers, data.table.rows.slice(0, 30)) : ''}`;
}
function infographicHTML(s) {
  const head = s.heading ? `<h2>${esc(s.heading)}</h2>` : '';
  if (s.mode === 'share') {
    const r = state.results.find((x) => x.id === s.resultId);
    if (!r?.areas) return `${head}<p class="meta">Class-share infographic: result not found.</p>`;
    const tot = r.areas.reduce((a, b) => a + b.pct, 0) || 100;
    const seg = r.areas.filter((a) => a.pct > 0).map((a) => `<span style="width:${(100 * a.pct) / tot}%;background:${a.color}" title="${esc(a.label)} ${fmt(a.pct, 1)}%"></span>`).join('');
    const leg = r.areas.map((a) => `<li><i style="background:${a.color}"></i><b>${fmt(a.pct, 1)}%</b> ${esc(a.label)} <span class="meta">${fmt(a.areaKm2, 2)} km²</span></li>`).join('');
    return `${head}<div class="ig-share"><div class="ig-bar">${seg}</div><ul>${leg}</ul><p class="meta">${esc(r.title)}</p></div>`;
  }
  const tiles = (s.items || []).map((it) => `<div class="ig-tile"><div class="ig-ico" style="background:${it.color}1f;color:${it.color}">${svg(P[it.icon] || P.kpi, 22)}</div><div><div class="ig-val">${esc(it.value)}</div><div class="ig-lab">${esc(it.label)}</div>${it.sub ? `<div class="meta">${esc(it.sub)}</div>` : ''}</div></div>`).join('');
  return `${head}<div class="ig-tiles">${tiles}</div>`;
}
function tableHTML(s) {
  const l = getLayer(s.cfg?.layer);
  if (!l) return '<p class="meta">Table: layer no longer exists.</p>';
  const c = s.cfg, fields = (c.fields || []).filter((f) => fieldsOf(l).includes(f));
  let feats = l.geojson.features.slice();
  if (c.sort) feats.sort((a, b) => { const x = a.properties[c.sort], y = b.properties[c.sort]; const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), undefined, { numeric: true }); return c.desc ? -r : r; });
  feats = feats.slice(0, c.limit || 20);
  return `${s.heading ? `<h2>${esc(s.heading)}</h2>` : ''}${tbl(fields, feats.map((f) => fields.map((k) => f.properties[k])))}<p class="meta">${esc(l.name)} · ${feats.length} of ${l.geojson.features.length} features${c.sort ? ` · sorted by ${esc(c.sort)}` : ''}</p>`;
}
function legendHTML(s) {
  const rows = state.layers.filter((l) => l.visible).map((l) => {
    const items = legendItems(l).slice(0, 12).map((it) => (it.ramp
      ? `<li><span class="lg-ramp" style="background:${rampCSS(it.ramp)}"></span> ${fmt(it.min, 3)} … ${fmt(it.max, 3)} ${esc(it.unit || '')}</li>`
      : `<li><span class="lg-sw ${it.geom || 'poly'}" style="background:${it.geom === 'line' ? 'transparent' : it.color};border-color:${it.geom === 'line' ? it.color : it.stroke || '#555'}"></span> ${esc(it.label)}</li>`)).join('');
    return `<div class="lg-layer"><b>${esc(l.name)}</b><ul>${items}</ul></div>`;
  }).join('');
  return `<h2>${esc(s.heading || 'Legend')}</h2><div class="lg">${rows || '<p class="meta">No visible layers.</p>'}</div>`;
}

function sectionHTML(s) {
  const b = map.getBounds();
  switch (s.key) {
    case 'cover': return `<header class="cover"><div class="kicker">${esc(APP.name)} · Analysis report</div><h1>${esc(R.title)}</h1><p class="meta">${R.author ? `${esc(R.author)} · ` : ''}${new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}</p></header>`;
    case 'summary': return s.text ? `<h2>Summary</h2><p>${esc(s.text).replace(/\n/g, '<br>')}</p>` : '<h2>Summary</h2><p class="meta">(Add a summary in the section card.)</p>';
    case 'map': return `<h2>Map</h2>${mapSnap ? `<figure><img class="map" alt="Map" src="${mapSnap}">${s.caption ? `<figcaption>${esc(s.caption)}</figcaption>` : ''}</figure>` : '<p class="meta">Map snapshot unavailable.</p>'}`;
    case 'study': return `<h2>Study area</h2><p>Map extent (WGS84): W ${b.getWest().toFixed(5)}, S ${b.getSouth().toFixed(5)}, E ${b.getEast().toFixed(5)}, N ${b.getNorth().toFixed(5)}.${state.aoi ? ` Area of interest: ${fmt(turf.area(state.aoi) / 1e6, 3)} km².` : ''} Map projection: Web Mercator (EPSG:3857).</p>`;
    case 'layers': return state.layers.length ? `<h2>Layers and data sources</h2>${state.layers.map((l) => `<details open><summary><b>${esc(l.name)}</b> (${esc(l.kind)}${l.visible ? '' : ', hidden'})</summary>${tbl(['Property', 'Value'], metadataRows(l))}</details>`).join('')}` : '';
    case 'history': return state.history.length ? `<h2>Processing history</h2>${tbl(['Date', 'Tool', 'Input', 'Parameters', 'Output'], state.history.slice().reverse().map((x) => [new Date(x.date).toLocaleString(), x.tool, x.input, x.params ? Object.entries(x.params).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join('; ') : '', x.output]))}` : '';
    case 'methods': return '<h2>Methods and limitations</h2><p>Spectral indices were computed from surface-reflectance Cloud-Optimized GeoTIFFs on each image\'s native projected grid (resampled to the reported pixel size). Statistics exclude NoData, clouds and cloud shadows where masking was enabled. Areas of raster results use projected pixel sizes (UTM); vector areas are geodesic. Results are for information and should be validated with ground truth.</p>';
    case 'custom': return `${s.heading ? `<h2>${esc(s.heading)}</h2>` : ''}<p>${esc(s.text || '').replace(/\n/g, '<br>')}</p>`;
    case 'mapsnap': case 'overview': case 'layoutpage': case 'image': case 'qr':
      return s.img ? `${s.heading ? `<h2>${esc(s.heading)}</h2>` : ''}<figure style="width:${s.width || 100}%;margin:10px auto"><img class="map" alt="${esc(s.caption || s.label)}" src="${s.img}" style="width:100%">${s.caption ? `<figcaption>${esc(s.caption)}</figcaption>` : ''}</figure>` : `<p class="meta">${esc(s.label)}: image not available.</p>`;
    case 'graph': return graphHTML(s);
    case 'infographic': return infographicHTML(s);
    case 'table': return tableHTML(s);
    case 'legend': return legendHTML(s);
    case 'divider': return '<hr class="divider">';
    case 'pagebreak': return '<div class="pagebreak"><span>page break</span></div>';
    default: {
      const r = state.results.find((x) => x.id === s.resultId);
      return r ? `<section class="res">${resultHTML(r)}</section>` : '';
    }
  }
}
function buildHTML() {
  const css = `body{font:14px/1.55 Arial,Helvetica,sans-serif;color:#1b2830;max-width:900px;margin:24px auto;padding:0 18px}
h1{font-size:28px;margin:4px 0}h2{font-size:18px;border-bottom:2px solid ${R.accent};padding-bottom:4px;margin-top:30px}h3{font-size:15px;margin:18px 0 4px}
.cover{border-left:6px solid ${R.accent};padding:6px 0 6px 16px;margin-bottom:10px}.kicker{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:${R.accent};font-weight:700}
.meta{color:#51626c;font-size:12px}table{border-collapse:collapse;width:100%;margin:8px 0;font-size:12px}th,td{border:1px solid #d3dbdd;padding:4px 6px;text-align:left}th{background:#eef2f1}
img.map,img.chart{max-width:100%;border:1px solid #d3dbdd;margin:8px 0}figure{margin:0}figcaption{font-size:12px;color:#51626c}details{margin:6px 0}section.res{break-inside:avoid}
footer{margin-top:34px;padding-top:10px;border-top:1px solid #d3dbdd;font-size:11px;color:#51626c;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
hr.divider{border:0;border-top:2px solid ${R.accent};opacity:.35;margin:26px 0}.pagebreak{break-after:page;border-top:1px dashed #9fb0b8;margin:24px 0;text-align:center}.pagebreak span{position:relative;top:-9px;background:#fff;padding:0 8px;font-size:10px;color:#9fb0b8}
.ig-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:12px 0}.ig-tile{display:flex;gap:12px;align-items:center;padding:14px;border:1px solid #dde4e7;border-radius:12px;background:#fafbfb;break-inside:avoid}
.ig-ico{width:44px;height:44px;border-radius:12px;display:grid;place-items:center;flex:none}.ig-val{font-size:24px;font-weight:700;line-height:1.1}.ig-lab{font-size:12.5px;color:#51626c;font-weight:600}
.ig-share{margin:12px 0}.ig-bar{display:flex;height:26px;border-radius:8px;overflow:hidden;gap:2px;background:#fff}.ig-bar span{display:block;height:100%}.ig-share ul{list-style:none;padding:0;margin:10px 0;display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:4px 16px;font-size:12.5px}.ig-share li i{display:inline-block;width:11px;height:11px;border-radius:3px;margin-right:6px;vertical-align:middle}
.lg{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px 20px}.lg ul{list-style:none;padding:0;margin:4px 0 0;font-size:12.5px}.lg li{display:flex;align-items:center;gap:7px;margin:2px 0}.lg-sw{width:16px;height:11px;border:1px solid;border-radius:2px;display:inline-block}.lg-sw.point{width:11px;border-radius:50%}.lg-sw.line{height:0;border-width:2px 0 0}.lg-ramp{width:90px;height:10px;border-radius:3px;display:inline-block}
@media print{body{margin:0}h2{break-after:avoid}.pagebreak{border:0}.pagebreak span{display:none}}`;
  const body = R.sections.filter((s) => s.on).map(sectionHTML).filter(Boolean).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(R.title)}</title><style>${css}</style></head><body>${body}
<footer><span>Generated with ${esc(APP.name)} ${esc(APP.version)} · ${new Date().toLocaleString()}</span><span>${esc(APP.name)} created by ${esc(APP.creator)}, ${esc(APP.creatorTitle)}</span></footer></body></html>`;
}

// ------------------------------------------------------------------ builder UI
export function openReport() {
  if (!R.title) R.title = `${state.project.name === 'Untitled project' ? 'GIS' : state.project.name} — Analysis report`;
  if (!R.author) R.author = state.project.author || `${APP.creator}, ${APP.creatorTitle}`;
  syncSections();
  snapshotMap();
  document.querySelector('.rep-shell')?.remove();
  const frame = h('iframe', { class: 'rep-frame', title: 'Report preview' });
  const list = h('ol', { class: 'rep-list', 'aria-label': 'Report sections (drag to reorder)' });
  let t = 0;
  const preview = () => { clearTimeout(t); t = setTimeout(() => { frame.srcdoc = buildHTML(); }, 250); };
  const close = () => { shell.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape' && !/input|textarea/i.test(document.activeElement?.tagName)) close(); };

  const labelOf = (s) => (s.key === 'custom' ? (s.heading || 'Custom text') : ELEMENTS[s.key] && s.key !== 'custom' ? `${ELEMENTS[s.key].label}${s.heading ? ` · ${s.heading}` : ''}` : s.label);
  function drawLabel(s) { const el = list.querySelector(`[data-sid="${s.id}"]`); if (el) el.textContent = labelOf(s); }
  function insert(sec) {
    R.sections.push({ id: uid('sec'), on: true, ...sec });
    drawList(); preview();
    setTimeout(() => list.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 30);
  }
  async function captureMap(s) { try { s.img = map.getCanvas().toDataURL('image/jpeg', 0.9); } catch { toast('Map snapshot unavailable (cross-origin tiles).', 'warn'); } }
  async function addElement(type) {
    const base = { key: type, label: ELEMENTS[type].label, icon: '' };
    if (type === 'mapsnap') { const s = { ...base, width: 100 }; await captureMap(s); insert(s); }
    else if (type === 'overview') await runTask('Overview map', async () => { insert({ ...base, heading: 'Location', width: 50, offset: -5, img: await renderOverviewImage(420, 280, -5) }); });
    else if (type === 'layoutpage') await runTask('Map layout page', async () => { const r = await renderLayoutImage(110); insert({ ...base, width: 100, img: r.url, caption: `Map layout (${r.paper})` }); });
    else if (type === 'image') { const [f] = await pickFile('image/*'); if (!f) return; insert({ ...base, width: 75, img: await readFileAs(f, 'dataurl'), caption: f.name.replace(/\.[^.]+$/, '') }); }
    else if (type === 'graph') { const s = { ...base, id: uid('sec'), cfg: null }; graphDialog(s, true); }
    else if (type === 'infographic') { const s = { ...base, id: uid('sec'), mode: 'tiles', items: [], heading: 'Key figures' }; infographicDialog(s, true); }
    else if (type === 'table') { const s = { ...base, id: uid('sec'), cfg: null }; tableDialog(s, true); }
    else if (type === 'custom') insert({ key: 'custom', label: 'Custom text', icon: '✎', heading: 'Discussion', text: '' });
    else if (type === 'qr') await runTask('QR code', async () => { await ensureQR(); const url = mapViewURL(publicBase()); insert({ ...base, width: 25, url, img: qrDataURL(url, { size: 600 }), caption: 'Scan to open the interactive map' }); });
    else insert(base);
  }
  function commit(s, isNew) { if (isNew) insert({ on: true, ...s }); else { chartCache.clear(); drawList(); preview(); } }

  // --- graph
  function graphDialog(s, isNew = false) {
    const vl = vectorLayers();
    if (!vl.length) return toast('Add a vector layer first.', 'warn');
    const c = { layer: (vl.find((l) => l.id === state.activeLayerId) || vl[0]).id, type: 'column', x: '', y: '', agg: 'count', groupBy: '', topN: 10, sort: 'value-desc', ...(s.cfg || {}) };
    const body = h('div');
    const prev = h('div', { class: 'rep-graph-prev' });
    const draw = () => {
      const l = getLayer(c.layer) || vl[0]; c.layer = l.id;
      const fields = fieldsOf(l), nums = fields.filter((f) => l.geojson.features.some((x) => typeof x.properties[f] === 'number'));
      const needs = CHART_TYPES.find((t) => t.value === c.type).needs;
      if (needs === 'category' && !fields.includes(c.x)) c.x = bestCategoryField(l);
      if (needs !== 'category' && !nums.includes(c.x)) c.x = nums[0];
      if ((needs === 'xy' || c.agg !== 'count') && !nums.includes(c.y)) c.y = nums.find((f) => f !== c.x) || nums[0];
      setKids(body, 
        field('Layer', select(vl.map((x) => ({ value: x.id, label: x.name })), c.layer, (v) => { c.layer = v; c.x = ''; draw(); })),
        field('Chart type', select(CHART_TYPES.map((t) => ({ value: t.value, label: t.label })), c.type, (v) => { c.type = v; draw(); })),
        needs === 'category' ? [row(field('Category', select(fields, c.x, (v) => { c.x = v; upd(); })), field('Value', select(AGGS, c.agg, (v) => { c.agg = v; draw(); })), c.agg !== 'count' ? field('of', select(nums, c.y, (v) => { c.y = v; upd(); })) : null),
          row(field('Series', select([{ value: '', label: '(none)' }, ...fields.filter((f) => f !== c.x)], c.groupBy, (v) => { c.groupBy = v; upd(); })), field('Top N', num(c.topN, { min: 2, max: 40, onchange: (e) => { c.topN = +e.target.value; upd(); } })))] : null,
        needs === 'numeric' ? field('Field', select(nums, c.x, (v) => { c.x = v; upd(); })) : null,
        needs === 'xy' ? row(field('X', select(nums, c.x, (v) => { c.x = v; upd(); })), field('Y', select(nums, c.y, (v) => { c.y = v; upd(); }))) : null,
        prev);
      upd();
    };
    const upd = () => {
      const l = getLayer(c.layer), d = chartData(c, l.geojson.features);
      setKids(prev, d ? h('img', { src: chartPNG(`prev:${JSON.stringify(c)}`, lightTheme(() => buildOption({ ...c, title: '' }, d)), 640, 260), alt: 'Chart preview' }) : h('p', { class: 'muted small' }, 'No data for these fields.'));
    };
    draw();
    openModal(isNew ? 'Add graph to report' : 'Edit graph', body, { wide: true, actions: [{ label: 'Cancel', run: (x) => x() }, { label: isNew ? 'Add graph' : 'Apply', primary: true, run: (x) => {
      s.cfg = { ...c }; if (!s.heading) s.heading = `${c.type === 'histogram' ? `Distribution of ${c.x}` : c.type === 'scatter' ? `${c.y} vs ${c.x}` : c.type === 'box' ? `${c.x}` : `${c.agg === 'count' ? 'Features' : `${c.agg} of ${c.y}`} by ${c.x}`}`;
      x(); commit(s, isNew);
    } }] });
  }
  // --- infographic
  function infographicDialog(s, isNew = false) {
    const st = { mode: s.mode || 'tiles', items: JSON.parse(JSON.stringify(s.items || [])), resultId: s.resultId, heading: s.heading || 'Key figures' };
    const body = h('div');
    const withAreas = state.results.filter((r) => r.areas?.length);
    const draw = () => {
      setKids(body, 
        field('Heading', text(st.heading, { oninput: (e) => { st.heading = e.target.value; } })),
        h('div', { class: 'seg' }, [['tiles', 'KPI tiles'], ['share', 'Class share bar']].map(([v, lab]) => h('button', { type: 'button', class: st.mode === v ? 'active' : '', onclick: () => { st.mode = v; draw(); } }, lab))),
        st.mode === 'share'
          ? (withAreas.length ? field('From analysis result', select(withAreas.map((r) => ({ value: r.id, label: r.title })), st.resultId ?? withAreas[0].id, (v) => { st.resultId = +v; })) : h('p', { class: 'callout small' }, 'Run an analysis that produces class areas first (Spectral Index Lab with classes, classification, reclassify, VHI).'))
          : [h('div', { class: 'ig-edit' }, st.items.map((it, i) => h('div', { class: 'ig-edit-row' },
            select(INFO_ICONS.map((k) => ({ value: k, label: k })), it.icon, (v) => { it.icon = v; }, { class: 'mini', 'aria-label': 'Icon' }),
            text(it.value, { placeholder: 'Value', class: 'mini', oninput: (e) => { it.value = e.target.value; } }),
            text(it.label, { placeholder: 'Label', oninput: (e) => { it.label = e.target.value; } }),
            text(it.sub || '', { placeholder: 'Note', oninput: (e) => { it.sub = e.target.value; } }),
            select(ICON_COLORS.map((c, k) => ({ value: c, label: `colour ${k + 1}` })), it.color, (v) => { it.color = v; }, { class: 'mini', 'aria-label': 'Colour' }),
            btn('✕', () => { st.items.splice(i, 1); draw(); }, 'icon-btn small', { 'aria-label': 'Remove tile' })))),
          h('div', { class: 'row wrap' },
            btn('+ Tile', () => { st.items.push({ icon: 'kpi', value: '0', label: 'Metric', sub: '', color: ICON_COLORS[st.items.length % ICON_COLORS.length] }); draw(); }, 'btn small'),
            btn('Auto-fill from a layer…', () => autoFill(), 'btn small'))]);
    };
    const autoFill = () => {
      const vl = vectorLayers();
      if (!vl.length) return toast('No vector layers.', 'warn');
      let lid = (vl.find((l) => l.id === state.activeLayerId) || vl[0]).id, fld = '';
      const b2 = h('div');
      const d2 = () => { const l = getLayer(lid); const nums = fieldsOf(l).filter((f) => l.geojson.features.some((x) => typeof x.properties[f] === 'number')); if (!nums.includes(fld)) fld = nums[0] || ''; setKids(b2, field('Layer', select(vl.map((x) => ({ value: x.id, label: x.name })), lid, (v) => { lid = v; d2(); })), field('Numeric field', select([{ value: '', label: '(count only)' }, ...nums], fld, (v) => { fld = v; }))); };
      d2();
      openModal('Auto-fill infographic', b2, { actions: [{ label: 'Cancel', run: (x) => x() }, { label: 'Fill tiles', primary: true, run: (x) => {
        const l = getLayer(lid), vals = fld ? l.geojson.features.map((f) => +f.properties[fld]) : [];
        const f1 = (v) => (Number.isFinite(v) ? v.toLocaleString(undefined, { maximumFractionDigits: Math.abs(v) < 100 ? 2 : 0 }) : '—');
        st.items = [{ icon: 'point', value: f1(l.geojson.features.length), label: 'Features', sub: l.name, color: ICON_COLORS[0] }];
        if (fld) st.items.push({ icon: 'results', value: f1(stat(vals, 'sum')), label: `Total ${fld}`, sub: '', color: ICON_COLORS[1] }, { icon: 'kpi', value: f1(stat(vals, 'mean')), label: `Average ${fld}`, sub: '', color: ICON_COLORS[2] }, { icon: 'mountain', value: f1(stat(vals, 'max')), label: `Maximum ${fld}`, sub: '', color: ICON_COLORS[3] });
        x(); draw();
      } }] });
    };
    if (!st.items.length && st.mode === 'tiles') st.items.push({ icon: 'kpi', value: String(state.layers.length), label: 'Layers analysed', sub: '', color: ICON_COLORS[0] }, { icon: 'results', value: String(state.results.length), label: 'Analysis results', sub: '', color: ICON_COLORS[1] });
    draw();
    openModal(isNew ? 'Add infographic' : 'Edit infographic', body, { wide: true, actions: [{ label: 'Cancel', run: (x) => x() }, { label: isNew ? 'Add infographic' : 'Apply', primary: true, run: (x) => {
      Object.assign(s, { mode: st.mode, items: st.items, heading: st.heading, resultId: st.mode === 'share' ? (st.resultId ?? withAreas[0]?.id) : null });
      x(); commit(s, isNew);
    } }] });
  }
  // --- table
  function tableDialog(s, isNew = false) {
    const vl = vectorLayers();
    if (!vl.length) return toast('Add a vector layer first.', 'warn');
    const c = { layer: (vl.find((l) => l.id === state.activeLayerId) || vl[0]).id, fields: [], sort: '', desc: true, limit: 15, ...(s.cfg || {}) };
    const body = h('div');
    const draw = () => {
      const l = getLayer(c.layer) || vl[0]; c.layer = l.id;
      const fields = fieldsOf(l);
      c.fields = c.fields.filter((f) => fields.includes(f));
      if (!c.fields.length) c.fields = fields.slice(0, 5);
      setKids(body, 
        field('Layer', select(vl.map((x) => ({ value: x.id, label: x.name })), c.layer, (v) => { c.layer = v; c.fields = []; draw(); })),
        field('Columns', h('div', { class: 'db-fieldpick' }, fields.map((f) => h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: c.fields.includes(f), onchange: (e) => { c.fields = e.target.checked ? [...c.fields, f] : c.fields.filter((x) => x !== f); } }), f)))),
        row(field('Sort by', select([{ value: '', label: '(none)' }, ...fields], c.sort, (v) => { c.sort = v; })), field('Order', select([{ value: '1', label: 'Descending' }, { value: '', label: 'Ascending' }], c.desc ? '1' : '', (v) => { c.desc = !!v; })), field('Rows', num(c.limit, { min: 1, max: 500, onchange: (e) => { c.limit = +e.target.value; } }))));
    };
    draw();
    openModal(isNew ? 'Add attribute table' : 'Edit table', body, { wide: true, actions: [{ label: 'Cancel', run: (x) => x() }, { label: isNew ? 'Add table' : 'Apply', primary: true, run: (x) => {
      s.cfg = { ...c }; if (!s.heading) s.heading = getLayer(c.layer).name; x(); commit(s, isNew);
    } }] });
  }

  function move(from, to) {
    if (to < 0 || to >= R.sections.length || from === to) return;
    const [s] = R.sections.splice(from, 1);
    R.sections.splice(to, 0, s);
    drawList(); preview();
  }
  function drawList() {
    setKids(list, ...R.sections.map((s, i) => {
      const li = h('li', {
        class: `rep-item ${s.on ? '' : 'off'}`, draggable: 'true', 'data-i': i,
        ondragstart: (e) => { R.dragging = i; li.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); },
        ondragend: () => { R.dragging = null; li.classList.remove('dragging'); },
        ondragover: (e) => { e.preventDefault(); const r = li.getBoundingClientRect(); li.classList.toggle('drop-before', e.clientY < r.top + r.height / 2); li.classList.toggle('drop-after', e.clientY >= r.top + r.height / 2); },
        ondragleave: () => li.classList.remove('drop-before', 'drop-after'),
        ondrop: (e) => {
          e.preventDefault();
          const after = li.classList.contains('drop-after');
          li.classList.remove('drop-before', 'drop-after');
          const from = R.dragging;
          if (from == null) return;
          let to = i + (after ? 1 : 0);
          if (from < to) to--;
          move(from, to);
        },
      },
      h('span', { class: 'rep-grip', 'aria-hidden': 'true' }, '⋮⋮'),
      h('input', { type: 'checkbox', checked: s.on, 'aria-label': `Include ${s.label}`, onchange: (e) => { s.on = e.target.checked; li.classList.toggle('off', !s.on); preview(); } }),
      h('span', { class: 'rep-icon', html: ELEMENTS[s.key] ? svg(P[ELEMENTS[s.key].icon], 13) : escapeHtml(s.icon || '•') }),
      h('span', { class: 'rep-label ellipsis', title: s.label, 'data-sid': s.id }, labelOf(s)),
      h('span', { class: 'rep-move' },
        btn('▲', () => move(i, i - 1), 'icon-btn small', { 'aria-label': 'Move up', disabled: i === 0 }),
        btn('▼', () => move(i, i + 1), 'icon-btn small', { 'aria-label': 'Move down', disabled: i === R.sections.length - 1 }),
        s.key === 'custom' ? btn('✕', () => { R.sections.splice(i, 1); drawList(); preview(); }, 'icon-btn small', { 'aria-label': 'Delete section' }) : null),
      editor(s));
      return li;
    }));
  }
  function editor(s) {
    const widthSel = () => select([100, 75, 50].map((v) => ({ value: v, label: `${v}% width` })), s.width || 100, (v) => { s.width = +v; preview(); }, { class: 'mini', 'aria-label': 'Width' });
    const cap = (ph = 'Caption (optional)') => text(s.caption || '', { placeholder: ph, oninput: (e) => { s.caption = e.target.value; preview(); } });
    const heading = () => text(s.heading || '', { placeholder: 'Heading (optional)', oninput: (e) => { s.heading = e.target.value; drawLabel(s); preview(); } });
    if (s.key === 'mapsnap') return h('div', { class: 'rep-edit' }, heading(), cap(), h('div', { class: 'row wrap' }, widthSel(), btn('↻ Retake from current map', () => captureMap(s).then(() => preview()), 'btn tiny')));
    if (s.key === 'overview') return h('div', { class: 'rep-edit' }, heading(), cap(), h('div', { class: 'row wrap' }, widthSel(), btn('↻ Re-render', () => runTask('Overview map', async () => { s.img = await renderOverviewImage(420, 280, s.offset || -5); preview(); }), 'btn tiny'),
      select([-3, -4, -5, -6, -8].map((v) => ({ value: v, label: `zoom out ${-v}` })), s.offset || -5, (v) => { s.offset = +v; }, { class: 'mini', 'aria-label': 'Overview zoom' })));
    if (s.key === 'layoutpage') return h('div', { class: 'rep-edit' }, heading(), cap(), h('div', { class: 'row wrap' }, widthSel(), btn('↻ Re-render layout', () => runTask('Map layout page', async () => { const r = await renderLayoutImage(110); s.img = r.url; preview(); }), 'btn tiny')));
    if (s.key === 'qr') return h('div', { class: 'rep-edit' }, heading(), cap(), text(s.url || '', { placeholder: 'Link encoded in the QR code', onchange: (e) => { s.url = e.target.value.trim(); ensureQR().then(() => { s.img = qrDataURL(s.url || mapViewURL(publicBase()), { size: 600 }); preview(); }); } }), h('div', { class: 'row wrap' }, widthSel(), btn('Use map view link', () => ensureQR().then(() => { s.url = mapViewURL(publicBase()); s.img = qrDataURL(s.url, { size: 600 }); drawList(); preview(); }), 'btn tiny')));
    if (s.key === 'image') return h('div', { class: 'rep-edit' }, heading(), cap(), h('div', { class: 'row wrap' }, widthSel(), btn('Replace image…', async () => { const [f] = await pickFile('image/*'); if (f) { s.img = await readFileAs(f, 'dataurl'); preview(); } }, 'btn tiny')));
    if (s.key === 'graph') return h('div', { class: 'rep-edit' }, heading(), cap(), h('div', { class: 'row wrap' }, btn('Edit chart…', () => graphDialog(s), 'btn tiny'),
      h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: !!s.withTable, onchange: (e) => { s.withTable = e.target.checked; preview(); } }), 'data table')));
    if (s.key === 'infographic') return h('div', { class: 'rep-edit' }, heading(), btn('Edit infographic…', () => infographicDialog(s), 'btn tiny'));
    if (s.key === 'table') return h('div', { class: 'rep-edit' }, heading(), btn('Edit table…', () => tableDialog(s), 'btn tiny'));
    if (s.key === 'legend') return h('div', { class: 'rep-edit' }, text(s.heading || '', { placeholder: 'Legend', oninput: (e) => { s.heading = e.target.value; preview(); } }));
    if (s.key === 'divider' || s.key === 'pagebreak') return null;
    if (!['map', 'summary', 'custom'].includes(s.key)) return null;
    if (s.key === 'map') return h('div', { class: 'rep-edit' }, text(s.caption || '', { placeholder: 'Figure caption (optional)', oninput: (e) => { s.caption = e.target.value; preview(); } }),
      btn('↻ Retake snapshot', () => { snapshotMap(); preview(); }, 'btn tiny'));
    const ta = h('textarea', { rows: 3, placeholder: s.key === 'summary' ? 'Purpose, study area, key findings…' : 'Section text…', oninput: (e) => { s.text = e.target.value; preview(); } });
    ta.value = s.text || '';
    return h('div', { class: 'rep-edit' }, s.key === 'custom' ? text(s.heading || '', { placeholder: 'Heading', oninput: (e) => { s.heading = e.target.value; preview(); } }) : null, ta);
  }

  const shell = h('div', { class: 'rep-shell', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Report builder' },
    h('header', { class: 'lay-head' },
      h('div', { class: 'lay-brand' }, h('b', null, 'Report Builder'), h('span', { class: 'lay-size' }, `${state.results.length} result(s) · ${state.layers.length} layer(s)`)),
      h('span', { class: 'grow' }),
      btn('Download HTML', () => runTask('Report', async () => { download(`${slug(R.title)}.html`, buildHTML(), 'text/html'); }), 'btn small'),
      btn('Print / Save PDF', () => runTask('Report', async () => {
        const w = window.open('', '_blank');
        if (!w) throw new Error('Pop-up blocked. Allow pop-ups for this site, or use Download HTML and print that file.');
        w.document.write(buildHTML()); w.document.close();
        setTimeout(() => w.print(), 600);
      }), 'btn primary small'),
      h('button', { class: 'icon-btn', 'aria-label': 'Close report builder', onclick: close }, '✕')),
    h('div', { class: 'rep-body' },
      h('aside', { class: 'rep-side' },
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Report title'), text(R.title, { oninput: (e) => { R.title = e.target.value; preview(); } })),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Author'), text(R.author, { oninput: (e) => { R.author = e.target.value; preview(); } })),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Accent colour'), h('input', { type: 'color', value: R.accent, oninput: (e) => { R.accent = e.target.value; preview(); } })),
        h('div', { class: 'rep-list-head' }, h('b', null, 'Sections'), h('small', { class: 'muted' }, 'drag ⋮⋮ to reorder')),
        list,
        h('div', { class: 'rep-list-head' }, h('b', null, 'Add element'), h('small', { class: 'muted' }, 'added at the end — then drag')),
        h('div', { class: 'rep-add' }, Object.entries(ELEMENTS).map(([k, m]) => h('button', { type: 'button', class: 'rep-add-btn', onclick: () => addElement(k), html: `${svg(P[m.icon], 18)}<span>${m.label}</span>` }))),
        h('div', { class: 'row wrap' },
          btn('Reset to default sections', () => { R.sections = sectionDefs(); drawList(); preview(); }, 'btn small'))),
      h('div', { class: 'rep-preview' }, frame)));
  document.body.append(shell);
  document.addEventListener('keydown', onKey);
  drawList();
  preview();
}
