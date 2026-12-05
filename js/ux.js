// Modern / interactive UI layer (v2.2): welcome launcher, quick-actions dock,
// feature hover tooltips and appearance settings (accent colour, density,
// motion). Purely additive: everything degrades to the classic UI.
import { APP } from './config.js';
import { map, state } from './map.js';
import { h, bus, setKids } from './util.js';
import { openModal, runCommand, commands } from './ui.js';
import { svg, P } from './icons.js';
import { drawOpts } from './draw.js';
import { maxMegapixels, setMaxMegapixels } from './raster.js';

const KEY = 'gv-ui';
const ui = { accent: '', density: 'comfortable', motion: true, hover: true, dock: true, welcome: true };
try { Object.assign(ui, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* defaults */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(ui)); } catch { /* private mode */ } };
const ACCENTS = ['#1f7ae0', '#0e6fbd', '#0f8a78', '#6a4bd6', '#d1495b', '#e07a1f', '#2f9e44', '#1d4ed8', '#b5179e'];

// ------------------------------------------------------------------ appearance
function mix(hex, other, t) {
  const p = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
  const a = p(hex), b = p(other);
  return `#${a.map((v, i) => Math.round(v * (1 - t) + b[i] * t).toString(16).padStart(2, '0')).join('')}`;
}
export function applyAppearance() {
  const r = document.documentElement;
  const dark = r.dataset.theme === 'dark';
  if (/^#[0-9a-f]{6}$/i.test(ui.accent)) {
    const acc = dark ? mix(ui.accent, '#ffffff', 0.28) : ui.accent;
    r.style.setProperty('--accent', acc);
    r.style.setProperty('--accent-soft', dark ? mix(ui.accent, '#0b1b30', 0.72) : mix(ui.accent, '#ffffff', 0.88));
    const lum = parseInt(acc.slice(1, 3), 16) * 0.299 + parseInt(acc.slice(3, 5), 16) * 0.587 + parseInt(acc.slice(5, 7), 16) * 0.114;
    r.style.setProperty('--accent-ink', lum > 150 ? '#0b1317' : '#ffffff');
  } else ['--accent', '--accent-soft', '--accent-ink'].forEach((v) => r.style.removeProperty(v));
  document.body.classList.toggle('compact', ui.density === 'compact');
  document.body.classList.toggle('no-motion', !ui.motion);
  dockEl && (dockEl.hidden = !ui.dock);
}
bus.on('theme', () => applyAppearance());
export function openAppearance() {
  const body = h('div', { class: 'ap-dialog' });
  const draw = () => setKids(body,
    h('h3', null, 'Accent colour'),
    h('div', { class: 'ap-swatches' },
      h('button', { type: 'button', class: `ap-sw default ${!ui.accent ? 'on' : ''}`, title: 'Default', onclick: () => { ui.accent = ''; save(); applyAppearance(); draw(); } }, 'A'),
      ACCENTS.map((c) => h('button', { type: 'button', class: `ap-sw ${ui.accent === c ? 'on' : ''}`, style: { background: c }, title: c, 'aria-label': `Accent ${c}`, onclick: () => { ui.accent = c; save(); applyAppearance(); draw(); } })),
      h('label', { class: 'ap-custom', title: 'Custom colour' }, h('input', { type: 'color', value: ui.accent || '#1f7ae0', oninput: (e) => { ui.accent = e.target.value; save(); applyAppearance(); } }))),
    h('h3', null, 'Layout'),
    h('div', { class: 'seg' }, [['comfortable', 'Comfortable'], ['compact', 'Compact']].map(([v, l]) => h('button', { type: 'button', class: ui.density === v ? 'active' : '', onclick: () => { ui.density = v; save(); applyAppearance(); draw(); } }, l))),
    ...[['motion', 'Animations & transitions'], ['hover', 'Feature tooltips on hover'], ['dock', 'Quick-actions dock on the map'], ['welcome', 'Show the welcome launcher at start-up']].map(([k, l]) =>
      h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: !!ui[k], onchange: (e) => { ui[k] = e.target.checked; save(); applyAppearance(); } }), h('span', { class: 'switch-track' }), l)),
    h('h3', null, 'Raster detail (satellite / drone images, NDVI & indices)'),
    h('div', { class: 'seg' }, [[4, '4 Mpx · fast'], [16, '16 Mpx'], [36, '36 Mpx'], [64, '64 Mpx · max']].map(([v, l]) => h('button', { type: 'button', class: maxMegapixels() === v ? 'active' : '', onclick: () => { setMaxMegapixels(v); draw(); } }, l))),
    h('p', { class: 'hint' }, 'Images and index results keep their original pixel size up to this many megapixels per band (16 Mpx ≈ 40 × 40 km of Sentinel-2 at 10 m, or 200 × 200 m of 5 cm drone imagery). Larger areas are reduced and the result says so. High values need more memory.'),
    h('p', { class: 'hint' }, 'Dark / light theme: the moon button in the top bar. Settings are kept in this browser.'));
  draw();
  openModal('Appearance', body);
}

// ------------------------------------------------------------------ welcome launcher
const TILES = [
  ['stac-search', 'Explore satellite imagery', 'Search Sentinel-2 & Landsat, load scenes, compute indices', 'sat'],
  ['ais', 'Ships moving — live AIS', 'Live Baltic traffic, global feed via your relay, AIS file playback', 'ship'],
  ['politics', 'Political map of India', '543 Lok Sabha & 4,100 assembly seats, MPs, MLAs, results, compare & dashboard', 'vote'],
  ['railway', 'Indian Railways, live by timetable', '14,484 trains moving on the map, station boards, routes, traffic network', 'train'],
  ['oam', 'Open drone & aerial imagery', 'OpenAerialMap (HOT): 2–20 cm images → map, compare, detect, RGB indices', 'drone'],
  ['story-builder', 'Create a story map', 'Narrative + maps + media, published as one web page', 'story'],
  ['compare', 'Compare layers', 'Swipe, side-by-side or spyglass between two dates or datasets', 'compare'],
  ['timeline', 'Imagery timeline', 'Play historical imagery (2002 → today) with cross-fades', 'timeline'],
  ['detect', 'Detect aircraft & ships', 'AI object detection on Esri / Wayback / your imagery, with change reports', 'detect'],
  ['clip-imagery', 'Clip imagery to an area', 'Esri World Imagery / Wayback / any layer → masked raster for your AOI or polygons', 'clip'],
  ['georef', 'Georeference an image', 'Scanned maps, drone photos — control points or corners', 'georef'],
  ['toolbox', 'Geoprocessing toolbox', 'Hot spots, density, interpolation, contours and 25+ tools', 'gear2'],
  ['layout', 'Design a print map', 'Charts, symbols, animated markers and graticules → PDF / PNG / SVG', 'print'],
  ['collect', 'Collect field data on phones', 'Design a form, share it as a link / QR code, see records live on the map', 'phone'],
  ['share-map', 'Share a map with a QR code', 'Link + QR for the map view, stories, reports, dashboards and layouts', 'qr'],
  ['training', 'Train your own detector', 'Annotate imagery, export YOLO data + Colab kit, import & deploy the model', 'tag'],
  ['favourites', 'Your favourite tools', 'Star (☆) tools to pin them to the toolbar and ★ menu', 'star'],
  ['open-project', 'Open a project', 'Continue a saved .gvproj.json project', 'folder'],
];
// Esri World Imagery tiles behind the hero (Dubai coast, z15) — hidden if offline
const HERO_TILES = [[21401, 14020], [21402, 14020], [21403, 14020], [21401, 14021], [21402, 14021], [21403, 14021]];
const CAPS = [['sat', 'Satellite imagery'], ['drone', 'Drone & aerial'], ['detect', 'AI detection'], ['phone', 'Field data'], ['buffer', 'Spatial analysis'], ['story', 'Story maps']];
export function openWelcome() {
  let close = () => {};
  const go = (id) => { close(); setTimeout(() => runCommand(id), 60); };
  const body = h('div', { class: 'wl' },
    h('div', { class: 'wl-hero' },
      h('div', { class: 'wl-hero-img', 'aria-hidden': 'true' }, HERO_TILES.map(([x, y]) => h('img', { src: `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/15/${y}/${x}`, alt: '', loading: 'eager', onerror: (e) => { e.target.style.visibility = 'hidden'; } }))),
      h('div', { class: 'wl-hero-text' },
        h('span', { class: 'wl-kicker' }, `${APP.name} ${APP.version.replace(/\.0$/, '')} · WebGIS & remote sensing`),
        h('h2', null, 'Map, measure and monitor the Earth — in your browser'),
        h('p', { class: 'wl-sub' }, APP.subtitle),
        h('p', { class: 'wl-by' }, `Created by ${APP.creator}, ${APP.creatorTitle}. Free, open and serverless — your data stays in your browser.`),
        h('div', { class: 'wl-cta' },
          h('button', { type: 'button', class: 'btn primary', onclick: () => close() }, 'Start mapping'),
          h('button', { type: 'button', class: 'btn ghost', onclick: () => { close(); import('./help.js').then((m) => m.startScreenTour()); } }, '▶ 2-minute tour'),
          h('button', { type: 'button', class: 'btn ghost', onclick: () => { close(); import('./help.js').then((m) => m.openHelp()); } }, 'Tutorials')),
        h('ul', { class: 'wl-caps' }, CAPS.map(([ic, label]) => h('li', null, h('span', { class: 'wl-cap-ic', html: svg(P[ic] || P.plus, 18) }), label))))),
    h('h3', { class: 'wl-h' }, 'What would you like to do?'),
    h('div', { class: 'wl-grid' }, TILES.filter(([id]) => commands.some((c) => c.id === id)).map(([id, t, d, ic], i) => h('button', { type: 'button', class: 'wl-tile', style: { '--i': i }, onclick: () => go(id) },
      h('span', { class: 'wl-ic', html: svg(P[ic] || P.plus, 22) }), h('b', null, t), h('small', null, d)))),
    h('div', { class: 'wl-new' }, h('b', null, 'New in 2.10: '), 'Ships tab (AIS) — live vessel movement in the Baltic (Digitraffic open data), worldwide through your own AISStream relay, and playback of AIS files (CSV, NMEA, GeoJSON) with trails, predicted paths, vessel cards, filters, statistics and exports. In 2.9: Railway tab — all 14,484 Indian Railways trains moving on the map by timetable (live IST clock or fast-forward), traffic-coloured rail network, train inspector with timetable, station departure boards, statistics and export to layers. In 2.8: a new look (night & signal theme, numbered workflow steps) · OpenAerialMap — search and add open drone / aerial imagery, read its pixels at full resolution, RGB vegetation indices (GLI, VARI, NGRDI, ExG, RGBVI) · NDVI and all indices keep the original image resolution (or the exact grid of the image on the map). In 2.7: Field data collection — design mobile forms (GPS, photos, conditions), share as link / QR code, phones work offline, records arrive live on the map via Google Sheets or a webhook · QR codes for map views, stories, reports, dashboards and print layouts · Annotation: circles, polygons (YOLO-seg), vertex editing, nudge, duplicate, brightness / contrast. In 2.6: AI training studio — annotate boxes / rotated boxes on map chips or pictures, AI pre-annotation, labels from vector layers, YOLO / COCO / GeoJSON export, Colab training kit · AI model manager — import ONNX (classes read from the file), evaluate (precision / recall / mAP), deploy to your site. Also in 2.5: Point symbols (shapes, transport, places, nature, 2525 / APP-6 military, your own icons) · animated symbols (pulse, ripple, glow, blink; flowing / comet / neon lines) · richer labels (fonts, weights, halo, background box, anchors, prefixes, zoom range) · editable, draggable legend classes and “no colour” fills · layout charts, symbols, animated markers, arrows, formatted graticules · Fishnet, grid lines, split by attribute, extract raster values, raster clip / mask · clip Esri Wayback / any imagery to an AOI · right-click coordinates (DD, DMS, UTM, MGRS…) · favourite tools · show / hide / remove layers in bulk · 30+ 3D sample models.'),
    h('div', { class: 'wl-foot' },
      h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: !ui.welcome, onchange: (e) => { ui.welcome = !e.target.checked; save(); } }), 'Don\'t show at start-up'),
      h('span', { class: 'grow' }),
      h('button', { type: 'button', class: 'btn small', onclick: () => { close(); import('./help.js').then((m) => m.startScreenTour()); } }, '▶ Take the 2-minute tour'),
      h('button', { type: 'button', class: 'btn small primary', onclick: () => { close(); import('./help.js').then((m) => m.openHelp()); } }, 'Step-by-step tutorials'),
      h('span', { class: 'small muted' }, 'F1 = help · Ctrl K = search tools')));
  close = openModal('', body, { wide: true });
  document.querySelector('.modal-wrap:last-child .modal')?.classList.add('welcome');
}

// ------------------------------------------------------------------ quick dock
let dockEl = null;
const DOCK = [
  ['story-builder', 'Story builder', 'story'], ['compare', 'Compare', 'compare'], ['timeline', 'Imagery timeline', 'timeline'],
  ['georef', 'Georeference', 'georef'], ['detect', 'Object detection', 'detect'], ['training', 'AI training studio', 'tag'], ['collect', 'Field data collection', 'phone'], ['politics', 'Political map', 'vote'], ['railway', 'Railway', 'train'], ['ais', 'Ships (AIS)', 'ship'], ['clip-imagery', 'Clip / mask imagery', 'clip'], ['sep'], ['measure-line', 'Measure', 'ruler'], ['terrain3d', '3D terrain (3)', 'cube'],
  ['map-image', 'Screenshot', 'camera'], ['basemap-manager', 'Basemaps', 'basemaps'], ['autosave', 'Autosave & history', 'autosave'],
];
function buildDock() {
  dockEl = h('div', { class: 'qdock', role: 'toolbar', 'aria-label': 'Quick actions', hidden: !ui.dock },
    DOCK.map(([id, label, ic]) => (id === 'sep' ? h('i', { class: 'qd-sep' }) : h('button', { type: 'button', class: 'qd-btn', 'data-tip': label, 'aria-label': label, onclick: () => runCommand(id), html: svg(P[ic] || P.plus, 19) }))));
  document.querySelector('.map-col').append(dockEl);
}

// ------------------------------------------------------------------ hover tooltips
let tip = null, pending = false, lastEv = null;
function hover() {
  pending = false;
  const e = lastEv;
  if (!e || !ui.hover || drawOpts.captureClick || document.body.classList.contains('sketching')) { tip.hidden = true; return; }
  const ids = [];
  for (const l of state.layers) if (l.kind === 'vector' && l.visible) for (const s of ['fill', 'line', 'circle', 'extrude']) if (map.getLayer(`${l.id}-${s}`)) ids.push(`${l.id}-${s}`);
  const f = ids.length ? map.queryRenderedFeatures(e.point, { layers: ids })[0] : null;
  if (!f) { tip.hidden = true; map.getCanvas().style.cursor = map.getCanvas().style.cursor === 'pointer' ? '' : map.getCanvas().style.cursor; return; }
  const l = state.layers.find((x) => f.layer.id.startsWith(`${x.id}-`));
  const p = f.properties || {};
  const nameKey = l?.label?.field || Object.keys(p).find((k) => /^(name|title|label|road_name|city)$/i.test(k));
  const keys = Object.keys(p).filter((k) => k !== '_fid' && k !== nameKey).slice(0, 3);
  setKids(tip,
    h('small', null, l?.name || ''),
    nameKey ? h('b', null, String(p[nameKey])) : null,
    ...keys.map((k) => h('div', null, h('span', null, k), ` ${typeof p[k] === 'number' ? (+p[k]).toLocaleString(undefined, { maximumFractionDigits: 3 }) : String(p[k]).slice(0, 40)}`)));
  const r = map.getContainer().getBoundingClientRect();
  tip.style.left = `${Math.min(e.point.x + 14, r.width - 220)}px`;
  tip.style.top = `${Math.max(4, e.point.y + 14)}px`;
  tip.hidden = false;
  if (!map.getCanvas().style.cursor) map.getCanvas().style.cursor = 'pointer';
}
function initHover() {
  tip = h('div', { class: 'hover-tip', hidden: true, role: 'tooltip' });
  map.getContainer().append(tip);
  map.on('mousemove', (e) => { lastEv = e; if (!pending) { pending = true; requestAnimationFrame(hover); } });
  map.on('mouseout', () => { tip.hidden = true; });
  map.on('movestart', () => { tip.hidden = true; });
}

export function initUX() {
  buildDock();
  applyAppearance();
  initHover();
  if (ui.welcome && !new URLSearchParams(location.search).has('nowelcome')) setTimeout(openWelcome, 700);
}
