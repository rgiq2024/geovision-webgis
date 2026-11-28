// Layer properties: symbology (single / categorized / graduated, RGB / single
// band / classes), labels, statistics and metadata.
import { state } from './map.js';
import { COMPOSITES, RAMPS, ROLE_LABEL } from './config.js';
import { h, bus, toast, fmt, runTask, setKids } from './util.js';
import { openPanel, openModal, field, select, btn, row, section, num, text, table } from './ui.js';
import {
  getLayer, fieldsOf, applyStyle, applyLabels, applyOpacity, buildClasses, refreshRaster, zoomToLayer, duplicateLayer, removeLayer, legendItems, swatch, LABEL_FONTS, symbolSize,
} from './layers.js';
import { CATEGORY_COLORS } from './config.js';
import { symbolPicker, symbolDataURL, symbolById, isMilitary, ensureMil, PATTERNS } from './symbols.js';
import { POINT_ANIMS, LINE_ANIMS, defaultAnim } from './animate.js';
import { pickFile, readFileAs } from './util.js';
import { computeStats, histogram, sampledPercentiles, gridBBoxLL, rampCSS } from './raster.js';
import { setComposite } from './stac.js';
import { exportDialog } from './io.js';
import { openAttributeTable } from './attr.js';
import { chartBox, histogramChart } from './charts.js';
import { whenAttached, pxLabel } from './rs.js';

const rampOptions = Object.keys(RAMPS).map((r) => ({ value: r, label: r }));
const color = (value, on) => h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(value) ? value : '#888888', oninput: (e) => on(e.target.value) });
const slider = (value, min, max, step, on) => {
  const out = h('output', { class: 'mono small' }, String(value));
  return h('span', { class: 'slider' }, h('input', { type: 'range', min, max, step, value, oninput: (e) => { out.textContent = e.target.value; on(+e.target.value); } }), out);
};

export function openProperties(layerId, tab = 'style') {
  const l = getLayer(layerId || state.activeLayerId);
  if (!l) return toast('Select a layer first.', 'warn');
  state.activeLayerId = l.id;
  const body = h('div');
  const tabs = l.kind === 'vector' ? ['style', 'labels', 'metadata'] : l.kind === 'raster' ? ['style', 'statistics', 'metadata'] : ['style', 'metadata'];
  const draw = () => {
    setKids(body, 
      h('div', { class: 'seg', role: 'tablist' }, tabs.map((t) => h('button', { type: 'button', class: t === tab ? 'active' : '', role: 'tab', 'aria-selected': String(t === tab), onclick: () => { tab = t; draw(); } }, t[0].toUpperCase() + t.slice(1)))),
      section('Layer',
        field('Name', text(l.name, { onchange: (e) => { l.name = e.target.value.trim() || l.name; bus.emit('layers'); } })),
        field('Opacity', slider(l.opacity, 0, 1, 0.05, (v) => { l.opacity = v; applyOpacity(l); bus.emit('layers'); }))),
      tab === 'style' ? (l.kind === 'vector' ? vectorStyle(l, draw) : l.kind === 'raster' ? rasterStyle(l, draw) : h('p', { class: 'hint' }, 'Tile services are rendered by the provider; only opacity and visibility can be changed.')) : null,
      tab === 'labels' ? labels(l) : null,
      tab === 'statistics' ? rasterStats(l) : null,
      tab === 'metadata' ? metadata(l) : null,
      section('Actions', h('div', { class: 'row wrap' },
        btn('Zoom to layer', () => zoomToLayer(l), 'btn small'),
        l.kind === 'vector' ? btn('Attribute table', () => openAttributeTable(l.id), 'btn small') : null,
        l.kind === 'vector' || l.kind === 'raster' ? btn('Export…', () => exportDialog(l.id), 'btn small') : null,
        l.kind === 'vector' || l.kind === 'raster' ? btn('Duplicate', () => duplicateLayer(l), 'btn small') : null,
        btn('Remove', () => { removeLayer(l); setKids(body, h('p', { class: 'empty pad' }, 'Layer removed.')); }, 'btn small danger'))));
  };
  draw();
  openPanel(`Properties · ${l.name}`, body);
}

// ------------------------------------------------------------------ vector symbology
/** Colour input with a "None" (no colour) toggle. */
function colorNone(value, isNone, onColor, onNone) {
  const inp = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(value) ? value : '#888888', disabled: !!isNone, oninput: (e) => onColor(e.target.value) });
  return h('span', { class: `color-none ${isNone ? 'is-none' : ''}` }, inp,
    h('label', { class: 'none-chip', title: 'No colour (transparent)' }, h('input', { type: 'checkbox', checked: !!isNone, onchange: (e) => { inp.disabled = e.target.checked; e.target.closest('.color-none').classList.toggle('is-none', e.target.checked); onNone(e.target.checked); } }), 'None'));
}
const randColor = () => `#${[0, 1, 2].map(() => Math.round(40 + Math.random() * 190).toString(16).padStart(2, '0')).join('')}`;
function symThumb(id, color, s) {
  const u = id ? symbolDataURL(id, { fill: isMilitary(id) && s.milColors !== false ? 'auto' : color, stroke: s.stroke, S: 36, custom: s.customIcon }) : null;
  return u ? h('img', { src: u, alt: '' }) : h('span', { class: 'sym-dot', style: { background: color } });
}
function pickSymbol(l, current, onPick, color) {
  const close = openModal('Choose a symbol', symbolPicker(h, current, (id) => { close(); onPick(id); }, { fill: color, onCustom: () => { close(); uploadIcon(l); } }), { wide: true });
}
async function uploadIcon(l) {
  const [f] = await pickFile('image/png,image/svg+xml,image/jpeg,image/webp');
  if (!f) return;
  if (f.size > 400000) return toast('Icon files must be smaller than 400 KB.', 'warn');
  l.style.customIcon = await readFileAs(f, 'dataurl');
  l.style.symbol = 'custom';
  applyStyle(l); bus.emit('layers'); openProperties(l.id, 'style');
}

function vectorStyle(l, redraw) {
  const s = l.style;
  s.anim ??= defaultAnim();
  const upd = () => { applyStyle(l); bus.emit('layers'); };
  const fields = fieldsOf(l);
  const numFields = fields.filter((f) => l.geojson.features.some((x) => typeof x.properties[f] === 'number'));
  const classify = () => runTask('Classify', async () => { buildClasses(l); upd(); redraw(); });
  const hasPoly = l.meta.geometryTypes.some((t) => t.includes('Polygon'));
  const hasPoint = l.meta.geometryTypes.some((t) => t.includes('Point'));
  const hasLine = l.meta.geometryTypes.some((t) => t.includes('Line'));
  const counts = (() => {
    if (s.mode !== 'categorized' || !s.field) return null;
    const m = new Map(); for (const f of l.geojson.features) { const k = String(f.properties[s.field]); m.set(k, (m.get(k) || 0) + 1); } return m;
  })();
  let dragIdx = null;
  const classRow = (c, i) => {
    const rowEl = h('div', {
      class: 'class-row', draggable: 'true',
      ondragstart: (e) => { dragIdx = i; e.dataTransfer.effectAllowed = 'move'; rowEl.classList.add('dragging'); },
      ondragend: () => rowEl.classList.remove('dragging'),
      ondragover: (e) => { e.preventDefault(); rowEl.classList.add('drop'); },
      ondragleave: () => rowEl.classList.remove('drop'),
      ondrop: (e) => { e.preventDefault(); if (dragIdx == null || dragIdx === i) return; const [m] = s.classes.splice(dragIdx, 1); s.classes.splice(i, 0, m); dragIdx = null; upd(); redraw(); },
    },
    h('span', { class: 'drag-grip', title: 'Drag to reorder', 'aria-hidden': 'true' }, '⋮⋮'),
    h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : '#888888', 'aria-label': 'Class colour', oninput: (e) => { c.color = e.target.value; upd(); } }),
    hasPoint && s.symbol ? h('button', { type: 'button', class: 'sym-btn', title: 'Symbol for this class', onclick: () => pickSymbol(l, c.symbol || s.symbol, (id) => { c.symbol = id || undefined; upd(); redraw(); }, c.color) }, symThumb(c.symbol || s.symbol, c.color, s)) : null,
    s.mode === 'categorized'
      ? h('input', { type: 'text', class: 'mini cls-val', value: String(c.value), title: 'Value matched in the field', 'aria-label': 'Class value', onchange: (e) => { const old = c.label === String(c.value); c.value = e.target.value; if (old) c.label = c.value; upd(); redraw(); } })
      : h('input', { type: 'number', class: 'mini cls-val', step: 'any', value: +(+c.min).toPrecision(6), title: 'Lower bound (≥)', 'aria-label': 'Class lower bound', onchange: (e) => { c.min = +e.target.value; c.label = `${+c.min.toPrecision(4)} – ${+(+c.max).toPrecision(4)}`; upd(); redraw(); } }),
    h('input', { type: 'text', class: 'mini', value: c.label ?? String(c.value), 'aria-label': 'Legend label', title: 'Legend label', onchange: (e) => { c.label = e.target.value; bus.emit('layers'); } }),
    counts ? h('small', { class: 'mono muted cls-n', title: 'Features' }, String(counts.get(String(c.value)) || 0)) : null,
    h('button', { type: 'button', class: 'icon-btn small', 'aria-label': 'Remove class', title: 'Remove class', onclick: () => { s.classes.splice(i, 1); upd(); redraw(); } }, '✕'));
    return rowEl;
  };
  const addClass = () => {
    if (s.mode === 'categorized') {
      const used = new Set(s.classes.map((c) => String(c.value)));
      const v = [...new Set(l.geojson.features.map((f) => String(f.properties[s.field])))].find((x) => !used.has(x)) ?? 'new value';
      s.classes.push({ value: v, label: v, color: randColor() });
    } else {
      const last = s.classes.at(-1) || { min: 0, max: 1 };
      s.classes.push({ min: +last.max, max: +last.max + (last.max - last.min || 1), label: `${+(+last.max).toPrecision(4)} +`, color: randColor() });
    }
    upd(); redraw();
  };
  return h('div', null,
    section('Symbology',
      h('div', { class: 'seg seg-3' }, [['single', 'Single'], ['categorized', 'Categories'], ['graduated', 'Graduated']].map(([v, lab]) => h('button', { type: 'button', class: s.mode === v ? 'active' : '', onclick: () => {
        s.mode = v;
        if (v !== 'single') {
          const cand = v === 'graduated' ? numFields : fields;
          if (!cand.includes(s.field)) s.field = cand[0] || '';
          if (!s.field) { toast(v === 'graduated' ? 'This layer has no numeric field.' : 'This layer has no fields.', 'warn'); s.mode = 'single'; }
          else { try { buildClasses(l); } catch (e) { toast(e.message, 'error'); s.mode = 'single'; } }
        }
        upd(); redraw();
      } }, lab))),
      s.mode === 'single' ? field(hasPoly || hasPoint ? 'Fill colour' : 'Line colour', colorNone(s.color, hasLine && !hasPoly && !hasPoint ? false : s.fillNone, (v) => { s.color = v; upd(); }, (v) => { s.fillNone = v; upd(); })) : [
        row(field('Field', select(s.mode === 'graduated' ? numFields : fields, s.field, (v) => { s.field = v; classify(); })),
          s.mode === 'graduated' ? field('Classes', num(s.nClasses, { min: 2, max: 12, onchange: (e) => { s.nClasses = +e.target.value; classify(); } })) : null),
        s.mode === 'graduated' ? field('Method', select([{ value: 'quantile', label: 'Quantile' }, { value: 'equal', label: 'Equal interval' }], s.method, (v) => { s.method = v; classify(); })) : null,
        s.mode === 'graduated' ? field('Colour ramp', h('div', null, select(rampOptions, s.ramp, (v) => { s.ramp = v; classify(); }), h('span', { class: 'ramp-swatch wide', style: { background: rampCSS(s.ramp) } }))) : null,
        h('div', { class: 'class-head' }, h('span', null, ''), h('span', null, 'Col'), hasPoint && s.symbol ? h('span', { class: 'h-sym' }, 'Sym') : null, h('span', { class: 'h-val' }, s.mode === 'categorized' ? 'Value' : 'From ≥'), h('span', { class: 'h-lab' }, 'Legend label'), counts ? h('span', { class: 'h-n' }, 'n') : null, h('span', { class: 'h-x' }, '')),
        h('div', { class: 'class-list' }, s.classes.map(classRow)),
        h('div', { class: 'row wrap class-tools' },
          btn('+ Add class', addClass, 'btn tiny'),
          btn('Reclassify', classify, 'btn tiny', { title: 'Rebuild the classes from the data' }),
          btn('Random colours', () => { s.classes.forEach((c) => { c.color = randColor(); }); upd(); redraw(); }, 'btn tiny'),
          btn('Palette', () => { s.classes.forEach((c, i) => { c.color = CATEGORY_COLORS[i % CATEGORY_COLORS.length]; }); upd(); redraw(); }, 'btn tiny'),
          btn('Reverse', () => { s.classes.reverse(); upd(); redraw(); }, 'btn tiny', { title: 'Reverse the legend order' }),
          s.mode === 'categorized' ? btn('Sort A→Z', () => { s.classes.sort((a, b) => String(a.label).localeCompare(String(b.label), undefined, { numeric: true })); upd(); redraw(); }, 'btn tiny') : null),
        h('p', { class: 'hint' }, 'Drag ⋮⋮ to reorder the legend, edit values and labels, ✕ removes a class (its features use the “other” colour).'),
        field('Other / no value', colorNone(s.otherColor, false, (v) => { s.otherColor = v; upd(); }, () => {})),
      ]),
    hasPoint ? section('Point symbol',
      h('div', { class: 'sym-current' },
        h('button', { type: 'button', class: 'sym-btn big', title: 'Choose symbol', onclick: () => pickSymbol(l, s.symbol, (id) => { s.symbol = id; if (isMilitary(id)) ensureMil().then(() => { upd(); redraw(); }); upd(); redraw(); }, s.color) }, symThumb(s.symbol, s.color, s)),
        h('div', null, h('b', null, s.symbol ? (s.symbol === 'custom' ? 'Custom icon' : symbolById(s.symbol)?.name || s.symbol) : 'Circle'), h('div', { class: 'row wrap' },
          btn('Change symbol…', () => pickSymbol(l, s.symbol, (id) => { s.symbol = id; upd(); redraw(); }, s.color), 'btn tiny primary'),
          btn('Upload icon…', () => uploadIcon(l), 'btn tiny'),
          s.symbol ? btn('Use circle', () => { s.symbol = ''; upd(); redraw(); }, 'btn tiny') : null))),
      s.symbol ? [
        field('Symbol size (px)', slider(symbolSize(s), 8, 72, 1, (v) => { s.symbolSize = v; upd(); })),
        row(field('Rotation (°)', num(+s.rotate || 0, { step: 5, onchange: (e) => { s.rotate = +e.target.value; upd(); } })),
          field('Rotate by field', select([{ value: '', label: '(none)' }, ...numFields], s.rotField || '', (v) => { s.rotField = v; upd(); }))),
        isMilitary(s.symbol) || s.classes.some((c) => isMilitary(c.symbol)) ? h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: s.milColors !== false, onchange: (e) => { s.milColors = e.target.checked; upd(); redraw(); } }), 'Standard affiliation colours (friendly blue, hostile red…)') : null,
        h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: s.symbolOverlap !== false, onchange: (e) => { s.symbolOverlap = e.target.checked; upd(); } }), 'Show all symbols (allow overlap)'),
      ] : field('Point radius (px)', slider(s.radius, 1, 24, 0.5, (v) => { s.radius = v; upd(); }))) : null,
    hasPoly ? section('Fill',
      field('Fill opacity', slider(s.fillOpacity, 0, 1, 0.05, (v) => { s.fillOpacity = v; upd(); })),
      row(field('Fill style', select(PATTERNS, s.pattern || 'solid', (v) => { s.pattern = v; upd(); redraw(); })),
        s.pattern && s.pattern !== 'solid' ? field('Pattern background', colorNone(s.patternBg && s.patternBg !== 'none' ? s.patternBg : '#ffffff', !s.patternBg || s.patternBg === 'none', (v) => { s.patternBg = v; upd(); }, (v) => { s.patternBg = v ? 'none' : '#ffffff'; upd(); })) : null)) : null,
    section(hasPoly || hasPoint ? 'Outline & lines' : 'Line',
      row(field(hasPoly || hasPoint ? 'Outline colour' : 'Casing / outline', colorNone(s.stroke, s.strokeNone, (v) => { s.stroke = v; upd(); }, (v) => { s.strokeNone = v; upd(); })),
        field('Line style', select([{ value: 'solid', label: 'Solid ———' }, { value: 'dash', label: 'Dashed – – –' }, { value: 'longdash', label: 'Long dash —  —' }, { value: 'dot', label: 'Dotted · · ·' }, { value: 'dashdot', label: 'Dash-dot –·–·' }], s.dash || 'solid', (v) => { s.dash = v; upd(); }))),
      field('Line / outline width (px)', slider(s.width, 0, 14, 0.2, (v) => { s.width = v; upd(); })),
      hasPoint && !s.symbol ? field('Point outline width (px)', slider(s.pointStroke ?? 1, 0, 6, 0.25, (v) => { s.pointStroke = v; upd(); })) : null),
    animSection(l, s, upd, redraw, { hasPoint, hasLine, hasPoly }),
    legendPreview(l));
}

function animSection(l, s, upd, redraw, { hasPoint, hasLine, hasPoly }) {
  const a = s.anim;
  const on = (a.point && a.point !== 'none') || (a.line && a.line !== 'none');
  return section('Animation',
    h('p', { class: 'hint' }, 'Animated symbols draw attention: pulsing alerts, sonar rings around assets, traffic flowing along roads or a light travelling along a route.'),
    hasPoint ? field('Point animation', select(POINT_ANIMS.filter((o) => o.value !== 'spin' || s.symbol), a.point || 'none', (v) => { a.point = v; upd(); redraw(); })) : null,
    hasLine || hasPoly ? field(hasLine ? 'Line animation' : 'Outline animation', select(LINE_ANIMS, a.line || 'none', (v) => { a.line = v; upd(); redraw(); })) : null,
    on ? [
      row(field('Speed', slider(+a.speed || 1, 0.2, 4, 0.1, (v) => { a.speed = v; })), field('Size', slider(+a.size || 1, 0.4, 3, 0.1, (v) => { a.size = v; upd(); }))),
      row(field('Animation colour', colorNone(a.color || '#ffffff', !a.color, (v) => { a.color = v; upd(); }, (v) => { a.color = v ? '' : '#ffffff'; upd(); redraw(); }), 'Tick “None” to use the layer colours (white dashes for flow).'),
        h('div', null, a.line && a.line !== 'none' ? h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: !!a.reverse, onchange: (e) => { a.reverse = e.target.checked; } }), 'Reverse direction') : null,
          hasPoly && a.line && a.line !== 'none' ? h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: a.outline !== false, onchange: (e) => { a.outline = e.target.checked; upd(); } }), 'Animate polygon outlines') : null)),
    ] : null);
}

const ANCHORS = [['top-left', '↖'], ['top', '↑'], ['top-right', '↗'], ['left', '←'], ['center', '•'], ['right', '→'], ['bottom-left', '↙'], ['bottom', '↓'], ['bottom-right', '↘']];
const LABEL_PRESETS = [
  ['Classic', { font: 'Open Sans', weight: 'Semibold', italic: false, color: '#1b2830', halo: '#ffffff', haloNone: false, haloWidth: 1.4, bg: '', bgBorder: '', transform: 'none', letterSpacing: 0 }],
  ['Bold caps', { font: 'Metropolis', weight: 'Bold', italic: false, color: '#13222b', halo: '#ffffff', haloNone: false, haloWidth: 2, bg: '', bgBorder: '', transform: 'uppercase', letterSpacing: 0.08 }],
  ['White on dark', { font: 'Open Sans', weight: 'Bold', italic: false, color: '#ffffff', haloNone: true, bg: '#13222b', bgBorder: '', transform: 'none', letterSpacing: 0 }],
  ['Callout box', { font: 'Open Sans', weight: 'Regular', italic: false, color: '#13222b', haloNone: true, bg: '#fff8d6', bgBorder: '#a66300', transform: 'none', letterSpacing: 0 }],
  ['Water (italic blue)', { font: 'Open Sans', weight: 'Regular', italic: true, color: '#1f5f99', halo: '#ffffff', haloNone: false, haloWidth: 1.2, bg: '', bgBorder: '', transform: 'none', letterSpacing: 0.05 }],
  ['On imagery', { font: 'Metropolis', weight: 'Semi Bold', italic: false, color: '#ffffff', halo: '#000000', haloNone: false, haloWidth: 1.6, haloBlur: 0.5, bg: '', bgBorder: '', transform: 'none', letterSpacing: 0 }],
];

function labels(l) {
  const lb = l.label;
  const upd = () => applyLabels(l);
  const fields = fieldsOf(l);
  const numFields = fields.filter((f) => l.geojson.features.some((x) => typeof x.properties[f] === 'number'));
  const body = h('div');
  const n = (key, attrs, def = 0) => num(lb[key] ?? def, { ...attrs, oninput: (e) => { lb[key] = e.target.value === '' ? '' : +e.target.value; upd(); } });
  const draw = () => {
    const fam = LABEL_FONTS[lb.font] ? lb.font : 'Open Sans';
    const isLine = lb.placement === 'line' || lb.placement === 'line-center';
    setKids(body,
      section('Label text',
        field('Label field', select([{ value: '', label: '(no labels)' }, ...fields], lb.field, (v) => { lb.field = v; upd(); draw(); })),
        lb.field ? [
          row(field('Second field', select([{ value: '', label: '(none)' }, ...fields], lb.field2 || '', (v) => { lb.field2 = v; upd(); draw(); })),
            lb.field2 ? field('Separator', text(lb.sep ?? ' ', { placeholder: 'space, " · ", "\\n"…', oninput: (e) => { lb.sep = e.target.value.replace(/\\n/g, '\n'); upd(); } })) : null),
          row(field('Prefix', text(lb.prefix || '', { placeholder: 'e.g. Pop: ', oninput: (e) => { lb.prefix = e.target.value; upd(); } })),
            field('Suffix', text(lb.suffix || '', { placeholder: 'e.g.  km²', oninput: (e) => { lb.suffix = e.target.value; upd(); } }))),
          row(field('Number decimals', select([{ value: '', label: 'As stored' }, ...[0, 1, 2, 3, 4].map((d) => ({ value: String(d), label: String(d) }))], lb.decimals == null ? '' : String(lb.decimals), (v) => { lb.decimals = v; upd(); })),
            field('Case', select([{ value: 'none', label: 'As is' }, { value: 'uppercase', label: 'UPPERCASE' }, { value: 'lowercase', label: 'lowercase' }], lb.transform || 'none', (v) => { lb.transform = v; upd(); }))),
          h('div', { class: 'preset-row' }, h('span', { class: 'small muted' }, 'Presets:'), LABEL_PRESETS.map(([name, p]) => btn(name, () => { Object.assign(lb, p); upd(); draw(); }, 'chip-btn'))),
        ] : h('p', { class: 'hint' }, 'Choose a field to label the features. For expression labels, compute a field with the field calculator first.')),
      lb.field ? section('Font',
        row(field('Font', select(Object.keys(LABEL_FONTS), fam, (v) => { lb.font = v; if (!LABEL_FONTS[v].weights.includes(lb.weight)) lb.weight = 'Regular'; upd(); draw(); })),
          field('Weight', select(LABEL_FONTS[fam].weights, LABEL_FONTS[fam].weights.includes(lb.weight) ? lb.weight : (lb.bold ? 'Bold' : 'Regular'), (v) => { lb.weight = v; upd(); }))),
        h('div', { class: 'row wrap' },
          h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: !!lb.italic, onchange: (e) => { lb.italic = e.target.checked; upd(); } }), h('i', null, 'Italic')),
          h('span', { class: 'font-preview', style: { fontWeight: /Bold|Black/.test(lb.weight) ? 700 : /Semi|Medium/.test(lb.weight) ? 600 : /Light|Thin/.test(lb.weight) ? 300 : 400, fontStyle: lb.italic ? 'italic' : 'normal', color: lb.colorNone ? 'transparent' : lb.color, textShadow: lb.haloNone ? 'none' : `0 0 2px ${lb.halo || '#fff'}, 0 0 2px ${lb.halo || '#fff'}`, background: lb.bg || 'transparent', textTransform: lb.transform || 'none', letterSpacing: `${lb.letterSpacing || 0}em` } }, 'Sample label')),
        row(field('Size (px)', n('size', { min: 6, max: 72, step: 1 }, 12)), field('Opacity', slider(lb.opacity ?? 1, 0, 1, 0.05, (v) => { lb.opacity = v; upd(); }))),
        field('Text colour', colorNone(lb.color, lb.colorNone, (v) => { lb.color = v; upd(); }, (v) => { lb.colorNone = v; upd(); })),
        row(field('Letter spacing (em)', n('letterSpacing', { step: 0.02, min: -0.2, max: 1 })), field('Line height', n('lineHeight', { step: 0.1, min: 0.8, max: 3 }, 1.2))),
        row(field('Wrap width (em)', n('maxWidth', { step: 1, min: 2, max: 60 }, 10)), field('Justify', select([{ value: 'center', label: 'Centre' }, { value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }, { value: 'auto', label: 'Auto' }], lb.justify || 'center', (v) => { lb.justify = v; upd(); })))) : null,
      lb.field ? section('Halo & background',
        field('Halo colour', colorNone(lb.halo || '#ffffff', lb.haloNone || !lb.halo, (v) => { lb.halo = v; lb.haloNone = false; upd(); }, (v) => { lb.haloNone = v; if (!v && !lb.halo) lb.halo = '#ffffff'; upd(); })),
        row(field('Halo width (px)', n('haloWidth', { step: 0.2, min: 0, max: 8 }, 1.4)), field('Halo blur (px)', n('haloBlur', { step: 0.2, min: 0, max: 6 }))),
        row(field('Background box', colorNone(lb.bg || '#ffffff', !lb.bg, (v) => { lb.bg = v; upd(); }, (v) => { lb.bg = v ? '' : '#ffffff'; upd(); })),
          field('Box border', colorNone(lb.bgBorder || '#1b2830', !lb.bgBorder, (v) => { lb.bgBorder = v; upd(); }, (v) => { lb.bgBorder = v ? '' : '#1b2830'; upd(); }))),
        lb.bg || lb.bgBorder ? field('Box corner radius', slider(+lb.bgRadius || 4, 0, 7, 1, (v) => { lb.bgRadius = v; upd(); })) : null) : null,
      lb.field ? section('Placement',
        field('Placement', h('div', { class: 'seg seg-3' }, [['point', 'Around point / centre'], ['line', 'Along lines'], ['line-center', 'Line centre']].map(([v, lab]) => h('button', { type: 'button', class: (lb.placement || 'point') === v ? 'active' : '', onclick: () => { lb.placement = v; upd(); draw(); } }, lab)))),
        !isLine ? field('Anchor (label position relative to the feature)', h('div', { class: 'anchor-grid' }, ANCHORS.map(([v, ic]) => h('button', { type: 'button', class: (lb.anchor || 'center') === v ? 'active' : '', title: v, onclick: () => { lb.anchor = v; upd(); draw(); } }, ic)))) : null,
        row(field('Offset X (em)', n('offsetX', { step: 0.2 })), field('Offset Y (em)', num(lb.offsetY ?? lb.offset ?? 0, { step: 0.2, oninput: (e) => { lb.offsetY = +e.target.value; upd(); } }))),
        !isLine ? row(field('Rotation (°)', n('rotate', { step: 5 })), field('Rotate by field', select([{ value: '', label: '(none)' }, ...numFields], lb.rotField || '', (v) => { lb.rotField = v; upd(); }))) : null,
        isLine ? row(field('Repeat every (px)', n('spacing', { step: 10, min: 40 }, 250)), field('Max bend angle (°)', n('maxAngle', { step: 5, min: 10, max: 180 }, 45))) : null,
        isLine ? h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: lb.keepUpright !== false, onchange: (e) => { lb.keepUpright = e.target.checked; upd(); } }), 'Keep text upright') : null,
        h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: !!lb.overlap, onchange: (e) => { lb.overlap = e.target.checked; upd(); } }), 'Allow overlapping labels'),
        h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: !!lb.ignorePlacement, onchange: (e) => { lb.ignorePlacement = e.target.checked; upd(); } }), 'Never hide other labels behind these'),
        row(field('Collision padding (px)', n('padding', { step: 1, min: 0, max: 40 }, 2)), field('Priority field (higher first)', select([{ value: '', label: '(none)' }, ...numFields], lb.priorityField || '', (v) => { lb.priorityField = v; upd(); }))),
        row(field('Show from zoom', n('minzoom', { step: 1, min: 0, max: 24 })), field('Hide after zoom', n('maxzoom', { step: 1, min: 0, max: 24 }, 24)))) : null);
  };
  draw();
  return body;
}

function legendPreview(l) {
  return section('Legend', h('ul', { class: 'legend' }, legendItems(l).map((it) => h('li', null, swatch(it),
    it.ramp ? h('span', { class: 'mono small' }, `${fmt(it.min, 3)} … ${fmt(it.max, 3)} ${it.unit || ''}`) : h('span', null, it.label)))));
}

// ------------------------------------------------------------------ raster symbology
function rasterStyle(l, redraw) {
  const r = l.render;
  if (r.mode === 'image') return section('Rendering', h('p', { class: 'hint' }, 'This raster was restored from a project without pixel values, so it is displayed as a picture. Re-run the analysis or save projects with “include raster values” to restyle it.'));
  const keys = Object.keys(l.bands);
  const upd = () => { try { refreshRaster(l); bus.emit('layers'); } catch (e) { toast(e.message, 'error'); } };
  const toRGB = () => {
    const pick = (role, i) => (l.bands[role] ? role : keys[Math.min(i, keys.length - 1)]);
    const b = [pick('red', 0), pick('green', 1), pick('blue', 2)];
    const st = b.map((k) => sampledPercentiles(l.bands[k]));
    l.render = { mode: 'rgb', r: b[0], g: b[1], b: b[2], min: st.map((x) => x[0]), max: st.map((x) => x[1]), gamma: 1 };
  };
  const toSingle = () => { const band = r.band || keys[0]; const [lo, hi] = sampledPercentiles(l.bands[band]); l.render = { mode: 'single', band, ramp: 'viridis', min: lo, max: hi, invert: false }; };
  const modeSel = field('Render type', select([
    ...(keys.length >= 3 || l.source?.type === 'stac' ? [{ value: 'rgb', label: 'Multiband colour (RGB)' }] : []),
    { value: 'single', label: 'Single band pseudocolour' },
    ...(r.mode === 'classes' ? [{ value: 'classes', label: 'Paletted / classes' }] : [])], r.mode, (v) => {
    if (v === r.mode) return;
    if (v === 'rgb') toRGB(); else if (v === 'single') toSingle();
    upd(); redraw();
  }));
  if (r.mode === 'rgb') {
    const ch = ['r', 'g', 'b'];
    const stretch = (lo, hi) => { ch.forEach((c, i) => { const q = sampledPercentiles(l.bands[r[c]], lo, hi); r.min[i] = q[0]; r.max[i] = q[1]; }); upd(); redraw(); };
    return section('Rendering', modeSel,
      l.source?.type === 'stac' ? field('Band combination', select([{ value: '', label: 'Custom…' }, ...COMPOSITES.map((c) => ({ value: c.id, label: `${c.name} (${c.bands.map((b) => ROLE_LABEL[b] || b).join(' / ')})` }))],
        COMPOSITES.find((c) => c.bands.join() === [r.r, r.g, r.b].join())?.id || '', async (v) => {
          if (!v) return;
          await setComposite(l, COMPOSITES.find((c) => c.id === v).bands);
          l.meta.composite = COMPOSITES.find((c) => c.id === v).name; redraw();
        }), 'Missing bands are read from the source scene on the same grid.') : null,
      ch.map((c, i) => row(
        field(['Red', 'Green', 'Blue'][i], select(l.source?.type === 'stac' ? [...new Set([...keys, 'blue', 'green', 'red', 'nir', 'swir1', 'swir2'])] : keys, r[c], async (v) => {
          if (!l.bands[v]) { const next = ch.map((x) => (x === c ? v : r[x])); await setComposite(l, next); redraw(); return; }
          r[c] = v; const q = sampledPercentiles(l.bands[v]); r.min[i] = q[0]; r.max[i] = q[1]; upd(); redraw();
        })),
        field('Min', num(+r.min[i].toPrecision(5), { class: 'mini', onchange: (e) => { r.min[i] = +e.target.value; upd(); } })),
        field('Max', num(+r.max[i].toPrecision(5), { class: 'mini', onchange: (e) => { r.max[i] = +e.target.value; upd(); } })))),
      row(btn('Stretch 2–98 %', () => stretch(0.02, 0.98), 'btn small'), btn('Min–max', () => stretch(0, 1), 'btn small'), btn('Stretch 5–95 %', () => stretch(0.05, 0.95), 'btn small')),
      field('Gamma', slider(r.gamma || 1, 0.3, 3, 0.05, (v) => { r.gamma = v; upd(); })));
  }
  if (r.mode === 'single') {
    return section('Rendering', modeSel,
      field('Band', select(keys, r.band, (v) => { r.band = v; const q = sampledPercentiles(l.bands[v]); r.min = q[0]; r.max = q[1]; upd(); redraw(); })),
      field('Colour ramp', h('div', null, select(rampOptions, r.ramp, (v) => { r.ramp = v; upd(); redraw(); }), h('span', { class: 'ramp-swatch wide', style: { background: rampCSS(r.ramp), transform: r.invert ? 'scaleX(-1)' : '' } }))),
      row(field('Min', num(+Number(r.min).toPrecision(6), { onchange: (e) => { r.min = +e.target.value; upd(); } })), field('Max', num(+Number(r.max).toPrecision(6), { onchange: (e) => { r.max = +e.target.value; upd(); } }))),
      row(btn('Stretch 2–98 %', () => { const q = sampledPercentiles(l.bands[r.band]); r.min = q[0]; r.max = q[1]; upd(); redraw(); }, 'btn small'),
        btn('Min–max', () => { const q = sampledPercentiles(l.bands[r.band], 0, 1); r.min = q[0]; r.max = q[1]; upd(); redraw(); }, 'btn small')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!r.invert, onchange: (e) => { r.invert = e.target.checked; upd(); redraw(); } }), 'Invert ramp'),
      legendPreview(l));
  }
  return section('Rendering', modeSel,
    h('div', { class: 'class-list' }, r.classes.map((c) => h('div', { class: 'class-row' },
      color(c[3], (v) => { c[3] = v; upd(); }),
      text(c[2], { class: 'mini', 'aria-label': 'Class label', onchange: (e) => { c[2] = e.target.value; bus.emit('layers'); } }),
      h('small', { class: 'mono muted' }, `${Math.abs(c[0]) > 1e11 ? '−∞' : fmt(c[0], 3)} … ${Math.abs(c[1]) > 1e11 ? '+∞' : fmt(c[1], 3)}`)))),
    h('p', { class: 'hint' }, 'Rename classes (e.g. k-means clusters → “Water”) and change their colours here.'));
}

function rasterStats(l) {
  if (l.render.mode === 'image') return section('Statistics', h('p', { class: 'hint' }, 'No pixel values available for this layer.'));
  const band = l.render.band || l.render.r || Object.keys(l.bands)[0];
  const arr = l.bands[band];
  const st = computeStats(arr, l.grid);
  const cb = chartBox(190);
  whenAttached(cb, () => histogramChart(cb, histogram(arr, st.p2, st.p98 > st.p2 ? st.p98 : st.p2 + 1e-6, 40), { title: `Histogram (${band}, 2–98 %)`, xName: band }));
  return section(`Statistics · band “${band}”`,
    table(['Statistic', 'Value'], [['Valid pixels', fmt(st.count, 0)], ['NoData', fmt(st.nodataCount, 0)], ['Min', fmt(st.min, 5)], ['Max', fmt(st.max, 5)], ['Mean', fmt(st.mean, 5)], ['Median', fmt(st.median, 5)], ['Std. dev.', fmt(st.std, 5)], ['Valid area', `${fmt(st.areaKm2, 3)} km²`]]),
    cb);
}

// ------------------------------------------------------------------ metadata
export function metadataRows(l) {
  const m = { ...l.meta };
  const rows = [['Layer type', l.kind]];
  if (l.kind === 'raster') {
    rows.push(['CRS', l.grid.crs], ['Size', `${l.grid.width} × ${l.grid.height} px`], ['Pixel size', pxLabel(l.grid)],
      ['Extent (native CRS)', l.grid.bbox.map((v) => v.toFixed(2)).join(', ')], ['Extent (WGS84)', gridBBoxLL(l.grid).map((v) => v.toFixed(5)).join(', ')],
      ['Bands', Object.keys(l.bands).join(', ')], ['NoData', 'NaN internally; −9999 in GeoTIFF export']);
    delete m.crs; delete m.width; delete m.height; delete m.bands;
  }
  if (l.kind === 'vector') {
    rows.push(['Features', m.featureCount], ['Geometry', (m.geometryTypes || []).join(', ')], ['Fields', (m.fields || []).join(', ') || '—'], ['Bounding box', (m.bbox || []).map((v) => v.toFixed(5)).join(', ')]);
    for (const k of ['featureCount', 'geometryTypes', 'fields', 'fieldTypes', 'bbox', 'isSketch']) delete m[k];
  }
  for (const [k, v] of Object.entries(m)) if (v != null && v !== '') rows.push([k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()), typeof v === 'object' ? JSON.stringify(v) : String(v)]);
  if (l.added) rows.push(['Added', new Date(l.added).toLocaleString()]);
  return rows;
}
function metadata(l) {
  return section('Metadata', table(['Property', 'Value'], metadataRows(l).map(([k, v]) => [k, h('span', { class: 'wrap-any' }, v)])));
}
