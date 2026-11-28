// Story builder (StoryMaps-style): combine narrative text, images, media,
// charts and "map steps" that fly the map to saved views with chosen layers,
// then preview and publish the result as one self-contained scrollytelling
// HTML page that can be hosted anywhere (e.g. GitHub Pages).
import { APP, TERRAIN } from './config.js';
import { map, state, setBasemap, basemapById } from './map.js';
import { h, bus, toast, setKids, download, slug, escapeHtml, pickFile, readFileAs, uid, fmt, runTask } from './util.js';
import { openPanel, field, select, btn, text, num, row, section, confirmBox } from './ui.js';
import { getLayer, setVisible, vectorLayers, fieldsOf, legendItems } from './layers.js';
import { styleImages } from './symbols.js';
import { rampCSS } from './raster.js';
import { T } from './timeline.js';
import { versionsAt } from './wayback.js';
import { svg, P } from './icons.js';
import { chartData, buildOption, lightTheme, bestCategoryField, AGGS } from './chartkit.js';

export const S = { title: 'Untitled story', subtitle: '', author: '', theme: 'light', accent: '#1f7ae0', cover: null, coverStyle: 'image', align: 'left', layout: 'float', fontSize: 17, cardWidth: 'normal', cardStyle: 'solid', dots: true, music: null, sections: [] };
// Theme presets: colours, fonts (Google Fonts) and effects for the published page.
export const THEMES = {
  light: { label: 'Light', bg: '#ffffff', ink: '#1d2a31', ink2: '#56656d', card: 'rgba(255,255,255,.95)', line: '#e3e8ea' },
  dark: { label: 'Dark', bg: '#10171b', ink: '#e6eef1', ink2: '#9fb0b7', card: 'rgba(20,29,34,.92)', line: '#26343b' },
  glass: { label: 'Glass', bg: '#0c1116', ink: '#f1f5f9', ink2: '#a7b3bf', card: 'rgba(18,24,32,.5)', line: 'rgba(255,255,255,.14)', blur: 18, font: 'Inter', head: 'Inter' },
  magazine: { label: 'Magazine', bg: '#fbfaf7', ink: '#1a1a1a', ink2: '#5c5852', card: 'rgba(251,250,247,.97)', line: '#e7e2d8', font: 'Source Serif 4', head: 'Playfair Display', dropcap: true },
  minimal: { label: 'Minimal', bg: '#ffffff', ink: '#111111', ink2: '#666666', card: '#ffffff', line: '#e6e6e6', font: 'Inter', head: 'Inter', flat: true },
  ocean: { label: 'Ocean', bg: '#0b2236', ink: '#eaf4fb', ink2: '#a9c3d6', card: 'rgba(10,36,58,.9)', line: '#1c4161', font: 'Nunito Sans', head: 'Nunito Sans' },
  sunset: { label: 'Sunset', bg: '#fff6ef', ink: '#2d1b14', ink2: '#7a5446', card: 'rgba(255,248,242,.95)', line: '#f3d9c8', font: 'Nunito Sans', head: 'Poppins', cover: 'linear-gradient(135deg,#ff7e5f,#feb47b)' },
  forest: { label: 'Forest', bg: '#f2f5ef', ink: '#1f2d22', ink2: '#55665a', card: 'rgba(246,249,243,.96)', line: '#d8e2d4', font: 'Lato', head: 'Merriweather', cover: 'linear-gradient(135deg,#2f6b3f,#0f2a1a)' },
  paper: { label: 'Paper', bg: '#f7f2e8', ink: '#2d2620', ink2: '#6f6253', card: 'rgba(251,247,239,.95)', line: '#e4d9c6', font: 'Lora', head: 'Lora' },
  newsprint: { label: 'Newsprint', bg: '#f4f1ea', ink: '#111111', ink2: '#555555', card: '#fbf9f4', line: '#d9d3c7', font: 'Libre Franklin', head: 'Oswald', upper: true, flat: true },
  neon: { label: 'Neon night', bg: '#07070f', ink: '#ecebff', ink2: '#9d9bc4', card: 'rgba(14,14,30,.82)', line: 'rgba(160,140,255,.28)', font: 'Space Grotesk', head: 'Space Grotesk', glow: true, cover: 'linear-gradient(135deg,#2b1055,#7597de)' },
};
const TYPES = {
  map: { label: 'Map step', icon: 'mapIcon', hint: 'Narrative card over the map; the map flies to the captured view and shows the captured layers, with optional legend, north arrow, scale bar, markers and narration.' },
  swipe: { label: 'Map swipe', icon: 'compare', hint: 'Before/after swipe between two sets of layers on the map (e.g. 2003 vs 2024 imagery).' },
  history: { label: 'Historical imagery', icon: 'timeline', hint: 'A time slider with play button over the map: frames from the Imagery timeline, Esri Wayback versions at this place or your own image layers cross-fade.' },
  imgcompare: { label: 'Image compare', icon: 'compare', hint: 'Two pictures (before / after) with a draggable divider — photos, screenshots or maps.' },
  text: { label: 'Text', icon: 'text', hint: 'A full-width formatted text block.' },
  image: { label: 'Image', icon: 'image', hint: 'A photo or figure with caption.' },
  chart: { label: 'Chart', icon: 'chart', hint: 'A chart from a vector layer or from numbers you type.' },
  stats: { label: 'Key numbers', icon: 'kpi', hint: 'Big animated numbers (infographic) — one per line: value | label.' },
  embed: { label: 'Video / web', icon: 'play', hint: 'YouTube, Vimeo, MP4 or any embeddable web page.' },
  audio: { label: 'Audio', icon: 'play', hint: 'A sound clip, interview or narration with a player.' },
  quote: { label: 'Quote', icon: 'story', hint: 'A large pull quote.' },
};
let body = null, openId = null;
const changed = () => bus.emit('story');

// ------------------------------------------------------------------ capture helpers
const camera = () => { const c = map.getCenter(); return { center: [+c.lng.toFixed(6), +c.lat.toFixed(6)], zoom: +map.getZoom().toFixed(2), bearing: +map.getBearing().toFixed(1), pitch: +map.getPitch().toFixed(1) }; };
function thumb(w = 320, hgt = 190) {
  try {
    const src = map.getCanvas();
    const c = document.createElement('canvas');
    c.width = w; c.height = hgt;
    const s = Math.max(w / src.width, hgt / src.height);
    const dw = src.width * s, dh = src.height * s;
    c.getContext('2d').drawImage(src, (w - dw) / 2, (hgt - dh) / 2, dw, dh);
    return c.toDataURL('image/jpeg', 0.8);
  } catch { return null; }
}
function capture(sec) {
  sec.view = camera();
  sec.basemap = state.basemap;
  if (sec.type === 'swipe') {
    if (!sec.right?.length) sec.right = state.layers.filter((l) => l.visible).slice(0, 1).map((l) => l.id);
  } else sec.layers = state.layers.filter((l) => l.visible).map((l) => l.id);
  sec.thumb = thumb();
}
export function applySection(sec) {
  if (!sec.view) return;
  if (sec.basemap && sec.basemap !== state.basemap) setBasemap(sec.basemap);
  const want = new Set(sec.type === 'swipe' ? [...(sec.left || []), ...(sec.right || [])] : sec.layers || []);
  for (const l of state.layers) if (l.visible !== want.has(l.id)) setVisible(l, want.has(l.id));
  map.flyTo({ ...sec.view, duration: 1600, essential: true });
}
async function pickImage(maxDim = 1800) {
  const [f] = await pickFile('image/*');
  if (!f) return null;
  const url = await readFileAs(f, 'dataurl');
  return downscale(url, maxDim);
}
function downscale(url, maxDim) {
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, maxDim / Math.max(img.width, img.height));
      if (s === 1 && url.length < 1.5e6) return res(url);
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      res(c.toDataURL('image/jpeg', 0.86));
    };
    img.onerror = () => res(url);
    img.src = url;
  });
}

// ------------------------------------------------------------------ sections
function newSection(type) {
  const sec = { id: uid('ss'), type, title: '', text: '' };
  if (type === 'map') { sec.title = `Step ${S.sections.filter((s) => s.type === 'map').length + 1}`; sec.html = '<p>Describe what the reader sees on the map here.</p>'; capture(sec); sec.align = ''; sec.elements = { legend: true, north: true, scale: true }; sec.markers = []; sec.transition = 'fly'; sec.duration = 2.2; }
  if (type === 'swipe') {
    const ls = state.layers.filter((l) => l.kind === 'raster' || l.kind === 'tiles');
    const pool = ls.length >= 2 ? ls : state.layers;
    sec.title = 'Before and after'; sec.html = '<p>Drag the slider to compare.</p>';
    sec.left = pool[1] ? [pool[1].id] : []; sec.right = pool[0] ? [pool[0].id] : [];
    capture(sec);
  }
  if (type === 'history') {
    sec.title = 'Through the years'; sec.html = '<p>Press play or drag the time slider to watch the place change.</p>';
    capture(sec); sec.layers = []; sec.frames = framesFromTimeline(); sec.autoplay = true; sec.speed = 1.6;
  }
  if (type === 'imgcompare') { sec.title = 'Before and after'; sec.beforeLabel = 'Before'; sec.afterLabel = 'After'; }
  if (type === 'text') { sec.title = 'Section heading'; sec.html = '<p>Write your narrative here. Use the toolbar for <b>bold</b>, <i>italic</i>, headings, lists, links, colours and alignment.</p>'; }
  if (type === 'quote') { sec.text = 'A memorable sentence that sums up the story.'; sec.cite = ''; }
  if (type === 'stats') { sec.title = 'In numbers'; sec.text = '17 | aircraft on the apron\n2.4 km² | new construction\n+38 % | change since 2014'; }
  if (type === 'embed') { sec.url = ''; }
  if (type === 'audio') { sec.title = 'Listen'; sec.src = ''; }
  if (type === 'chart') {
    const l = vectorLayers().find((x) => x.id === state.activeLayerId) || vectorLayers()[0];
    sec.cfg = { source: l ? 'layer' : 'manual', layer: l?.id || '', type: 'column', x: l ? bestCategoryField(l) : '', agg: 'count', y: '', topN: 10, sort: 'value-desc', manual: '2014, 12\n2018, 15\n2022, 19\n2026, 17', seriesName: 'Value' };
    sec.title = 'In numbers';
  }
  return sec;
}
function framesFromTimeline() {
  return T.frames.map((f) => {
    if (f.type === 'tiles') return { label: f.label, date: f.date, tiles: f.tiles, maxzoom: f.maxzoom || 19 };
    const l = getLayer(f.layerId);
    if (l?.kind === 'raster' && l.url) return { label: f.label, date: f.date, image: l.url, coords: l.coords };
    if (l?.kind === 'tiles') return { label: f.label, date: f.date, tiles: l.tiles, maxzoom: 22 };
    return null;
  }).filter(Boolean);
}
function addSection(type, at = S.sections.length) {
  const sec = newSection(type);
  S.sections.splice(at, 0, sec);
  openId = sec.id;
  changed(); renderPanel();
  if (type === 'image') pickImage().then((u) => { if (u) { sec.image = u; changed(); renderPanel(); } });
}
export function storyFromBookmarks() {
  if (!state.bookmarks.length) return toast('No bookmarks yet — use Project → Bookmark current view first.', 'warn');
  const vis = state.layers.filter((l) => l.visible).map((l) => l.id);
  for (const b of state.bookmarks) S.sections.push({ id: uid('ss'), type: 'map', title: b.name, text: '', view: { center: [b.lng, b.lat], zoom: b.zoom, bearing: b.bearing || 0, pitch: b.pitch || 0 }, layers: vis, basemap: state.basemap, thumb: null });
  toast(`${state.bookmarks.length} map step(s) created from bookmarks.`, 'ok');
  changed(); openStoryBuilder();
}

// ------------------------------------------------------------------ markdown-lite
export function md(src = '') {
  const inline = (s) => escapeHtml(s)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const out = [];
  for (const block of String(src).replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n').filter((l) => l.trim());
    if (!lines.length) continue;
    if (lines.every((l) => /^\s*[-*•]\s+/.test(l))) out.push(`<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*•]\s+/, ''))}</li>`).join('')}</ul>`);
    else if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) out.push(`<ol>${lines.map((l) => `<li>${inline(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>`).join('')}</ol>`);
    else if (/^#{1,3}\s/.test(lines[0])) out.push(`<h3>${inline(lines[0].replace(/^#+\s*/, ''))}</h3>${lines.length > 1 ? `<p>${lines.slice(1).map(inline).join('<br>')}</p>` : ''}`);
    else out.push(`<p>${lines.map(inline).join('<br>')}</p>`);
  }
  return out.join('');
}
function embedURL(u) {
  const s = String(u || '').trim();
  let m = s.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([\w-]{6,})/);
  if (m) return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${m[1]}` };
  m = s.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (m) return { kind: 'iframe', src: `https://player.vimeo.com/video/${m[1]}` };
  if (/^https:\/\/.+\.(mp4|webm|ogg)(\?.*)?$/i.test(s)) return { kind: 'video', src: s };
  if (/^https:\/\//.test(s)) return { kind: 'iframe', src: s };
  return null;
}
function manualData(cfg) {
  const rows = String(cfg.manual || '').split(/\n/).map((l) => l.split(/[,;\t|:]/).map((x) => x.trim())).filter((r) => r.length >= 2 && r[0] && Number.isFinite(parseFloat(r[1])));
  if (!rows.length) return null;
  const name = cfg.seriesName || 'Value';
  return { categories: rows.map((r) => r[0]), series: [{ name, key: name, data: rows.map((r) => parseFloat(r[1])) }], table: { headers: ['Category', name], rows: rows.map((r) => [r[0], parseFloat(r[1])]) } };
}
function chartPNG(cfg) {
  let data = null;
  if (cfg?.source === 'manual') data = manualData(cfg);
  else { const l = getLayer(cfg?.layer); if (l) data = chartData(cfg, l.geojson.features); }
  if (!data) return null;
  const div = h('div', { style: { position: 'fixed', left: '-9999px', top: 0, width: '760px', height: '360px' } });
  document.body.append(div);
  try {
    const c = echarts.init(div, null, { renderer: 'canvas' });
    c.setOption({ animation: false, backgroundColor: '#ffffff', ...lightTheme(() => buildOption({ ...cfg, title: '' }, data)) });
    const url = c.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#ffffff' });
    c.dispose();
    return url;
  } catch { return null; } finally { div.remove(); }
}

// ------------------------------------------------------------------ rich text
const ALLOWED = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'H2', 'H3', 'H4', 'P', 'BR', 'UL', 'OL', 'LI', 'A', 'BLOCKQUOTE', 'SPAN', 'MARK', 'SUB', 'SUP', 'CODE', 'HR', 'DIV', 'FONT', 'SMALL', 'BIG']);
const STYLE_OK = /^(color|background-color|font-size|text-align|font-weight|font-style|text-decoration(-line)?)\s*:\s*[#\w\s(),.%-]+$/i;
/** Whitelist sanitiser for story text (keeps formatting, drops scripts / handlers / unknown tags). */
export function sanitize(html) {
  const doc = new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html');
  const walk = (n) => {
    for (const c of [...n.childNodes]) {
      if (c.nodeType === 3) continue;
      if (c.nodeType !== 1) { c.remove(); continue; }
      if (!ALLOWED.has(c.tagName)) {
        if (/^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|LINK|META|svg|SVG|TEMPLATE)$/.test(c.tagName)) c.remove();
        else { walk(c); c.replaceWith(...c.childNodes); }
        continue;
      }
      for (const a of [...c.attributes]) {
        const nm = a.name.toLowerCase();
        if (c.tagName === 'A' && nm === 'href' && /^(https?:|mailto:|#)/i.test(a.value.trim())) continue;
        if (nm === 'style') { const keep = a.value.split(';').map((s) => s.trim()).filter((s) => STYLE_OK.test(s) && !/url|expression/i.test(s)); if (keep.length) { c.setAttribute('style', keep.join(';')); continue; } }
        if (c.tagName === 'FONT' && (nm === 'color' || nm === 'size') && /^[#\w]+$/.test(a.value)) continue;
        c.removeAttribute(a.name);
      }
      if (c.tagName === 'A') { c.setAttribute('target', '_blank'); c.setAttribute('rel', 'noopener'); }
      walk(c);
    }
  };
  walk(doc.body.firstChild);
  return doc.body.firstChild.innerHTML;
}
const richHTML = (sec) => (sec.html != null ? sanitize(sec.html) : md(sec.text));
const RT_ICONS = {
  bold: '<path d="M7 5h6a3.5 3.5 0 010 7H7zM7 12h7a3.5 3.5 0 010 7H7z"/>', italic: '<path d="M10 5h8M6 19h8M14 5l-4 14"/>', underline: '<path d="M7 4v7a5 5 0 0010 0V4M5 20h14"/>', strike: '<path d="M4 12h16M16 6.5A4 4 0 0012 5c-2.5 0-4 1.3-4 3 0 4 8 2.5 8 7 0 1.8-1.7 3-4.2 3A5 5 0 017.5 16.5"/>',
  ul: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>', ol: '<path d="M10 6h10M10 12h10M10 18h10M4 5h1v3M3.5 12.5L5.5 11v3h-2M3.5 17h2l-2 2.5h2"/>',
  quote: '<path d="M6 17c-1.5 0-2.5-1-2.5-2.8C3.5 10.5 6 8 8.5 7M15 17c-1.5 0-2.5-1-2.5-2.8 0-3.7 2.5-6.2 5-7.2"/>', link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
  left: '<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>', center: '<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>', right: '<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>', clear: '<path d="M6 5h12M12 5l-4 14M15 15l5 5M20 15l-5 5"/>',
};
function richEditor(sec, { minH = 90 } = {}) {
  const ed = h('div', { class: 'rt-edit', contenteditable: 'true', spellcheck: 'true', style: { minHeight: `${minH}px` }, html: richHTML(sec), 'aria-label': 'Formatted text' });
  const save = () => { sec.html = sanitize(ed.innerHTML); changed(); };
  ed.addEventListener('input', save);
  ed.addEventListener('paste', (e) => { e.preventDefault(); const t = e.clipboardData.getData('text/html') || escapeHtml(e.clipboardData.getData('text/plain')).replace(/\n/g, '<br>'); document.execCommand('insertHTML', false, sanitize(t)); });
  const cmd = (c, v = null) => { ed.focus(); document.execCommand('styleWithCSS', false, true); document.execCommand(c, false, v); save(); };
  const b = (icon, title, fn) => h('button', { type: 'button', class: 'rt-btn', title, onmousedown: (e) => e.preventDefault(), onclick: fn, html: svg(RT_ICONS[icon], 15) });
  const block = select([{ value: 'P', label: 'Paragraph' }, { value: 'H2', label: 'Heading' }, { value: 'H3', label: 'Subheading' }, { value: 'BLOCKQUOTE', label: 'Quote' }], 'P', (v) => cmd('formatBlock', v), { class: 'rt-sel', title: 'Text style' });
  const size = select([{ value: '2', label: 'Small' }, { value: '3', label: 'Normal' }, { value: '5', label: 'Large' }, { value: '6', label: 'Huge' }], '3', (v) => cmd('fontSize', v), { class: 'rt-sel', title: 'Text size' });
  const color = h('label', { class: 'rt-color', title: 'Text colour' }, h('span', null, 'A'), h('input', { type: 'color', value: '#e8590c', onmousedown: () => {}, oninput: (e) => cmd('foreColor', e.target.value) }));
  const mark = h('label', { class: 'rt-color mark', title: 'Highlight' }, h('span', null, 'H'), h('input', { type: 'color', value: '#fff3a3', oninput: (e) => cmd('hiliteColor', e.target.value) }));
  const bar = h('div', { class: 'rt-bar' }, block, size,
    b('bold', 'Bold (Ctrl+B)', () => cmd('bold')), b('italic', 'Italic (Ctrl+I)', () => cmd('italic')), b('underline', 'Underline', () => cmd('underline')), b('strike', 'Strikethrough', () => cmd('strikeThrough')),
    color, mark, h('i', { class: 'rt-sep' }),
    b('ul', 'Bulleted list', () => cmd('insertUnorderedList')), b('ol', 'Numbered list', () => cmd('insertOrderedList')), b('quote', 'Quote block', () => cmd('formatBlock', 'BLOCKQUOTE')),
    b('link', 'Link', async () => { const sel = window.getSelection(); const range = sel.rangeCount ? sel.getRangeAt(0) : null; const u = window.prompt('Link address (https://…)', 'https://'); if (u && /^https?:\/\//.test(u)) { if (range) { sel.removeAllRanges(); sel.addRange(range); } cmd('createLink', u); } }),
    h('i', { class: 'rt-sep' }),
    b('left', 'Align left', () => cmd('justifyLeft')), b('center', 'Centre', () => cmd('justifyCenter')), b('right', 'Align right', () => cmd('justifyRight')),
    b('clear', 'Clear formatting', () => { cmd('removeFormat'); cmd('formatBlock', 'P'); }));
  return h('div', { class: 'rt' }, bar, ed);
}

// ------------------------------------------------------------------ builder panel
async function pickAudio() {
  const [f] = await pickFile('audio/*,.mp3,.m4a,.ogg,.wav');
  if (!f) return null;
  if (f.size > 12 * 1048576) toast('Large audio file — the published story will be big. Consider a link to a hosted MP3 instead.', 'warn');
  return { src: await readFileAs(f, 'dataurl'), name: f.name };
}
function captureBox(sec, extra = null) {
  const layerNames = (ids) => (ids || []).map((id) => getLayer(id)?.name).filter(Boolean).join(', ') || 'basemap only';
  return h('div', { class: 'sb-capture' },
    sec.thumb ? h('img', { src: sec.thumb, alt: 'Captured view' }) : h('div', { class: 'sb-nothumb' }, 'No preview'),
    h('div', null,
      h('small', { class: 'muted' }, sec.view ? `Zoom ${sec.view.zoom} · ${sec.view.center[1].toFixed(3)}, ${sec.view.center[0].toFixed(3)}${sec.view.pitch ? ` · tilt ${sec.view.pitch}°` : ''}` : 'No view captured'),
      sec.type !== 'swipe' ? h('small', { class: 'muted block' }, `Layers: ${layerNames(sec.layers)}`) : null,
      h('small', { class: 'muted block' }, `Basemap: ${basemapById(sec.basemap)?.name || '—'}`),
      h('div', { class: 'row wrap' },
        btn('Capture current map', () => { capture(sec); changed(); renderPanel(); toast('Map view, visible layers and basemap captured.', 'ok'); }, 'btn small primary'),
        btn('Show on map', () => applySection(sec), 'btn small')), extra));
}
function sectionEditor(sec) {
  const t = h('input', { type: 'text', value: sec.title || '', placeholder: 'Heading', oninput: (e) => { sec.title = e.target.value; const tt = e.target.closest('.sb-card')?.querySelector('.sb-title'); if (tt) tt.textContent = sec.title || TYPES[sec.type].label; changed(); } });
  const plain = (key, label, rows = 3, ph = '') => field(label, h('textarea', { rows, placeholder: ph, oninput: (e) => { sec[key] = e.target.value; changed(); } }, sec[key] || ''));
  const parts = [];
  if (sec.type !== 'quote') parts.push(field('Heading', t));
  if (['map', 'swipe', 'history', 'text'].includes(sec.type)) parts.push(field('Text', richEditor(sec, { minH: sec.type === 'text' ? 150 : 80 })));
  if (sec.type === 'quote') parts.push(plain('text', 'Quote', 3), field('Attribution', text(sec.cite || '', { oninput: (e) => { sec.cite = e.target.value; changed(); } })));
  if (['image', 'chart', 'embed', 'audio', 'imgcompare', 'stats'].includes(sec.type) && sec.type !== 'stats') parts.push(plain('text', 'Caption', 2, 'Optional caption (**bold**, *italic*, links)'));
  if (['text', 'quote', 'stats', 'chart', 'image', 'imgcompare', 'audio', 'embed'].includes(sec.type)) {
    parts.push(row(field('Background', h('div', { class: 'row' }, h('input', { type: 'color', value: sec.bg || '#ffffff', oninput: (e) => { sec.bg = e.target.value; changed(); } }), btn('Theme', () => { sec.bg = ''; changed(); renderPanel(); }, 'btn tiny'))),
      field('Align', select([{ value: '', label: 'Left' }, { value: 'center', label: 'Centre' }], sec.talign || '', (v) => { sec.talign = v; changed(); }))));
  }
  if (sec.type === 'map' || sec.type === 'swipe' || sec.type === 'history') {
    parts.push(captureBox(sec));
    parts.push(row(field('Card position', select([{ value: '', label: 'Story default' }, { value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }, { value: 'center', label: 'Centre' }], sec.align || '', (v) => { sec.align = v; changed(); })),
      field('Transition', select([{ value: 'fly', label: 'Fly' }, { value: 'ease', label: 'Glide' }, { value: 'jump', label: 'Cut' }], sec.transition || 'fly', (v) => { sec.transition = v; changed(); })),
      field('Seconds', num(sec.duration ?? 2.2, { min: 0.2, max: 10, step: 0.1, onchange: (e) => { sec.duration = +e.target.value || 2.2; changed(); } }))));
  }
  if (sec.type === 'map' || sec.type === 'history') {
    sec.elements = sec.elements || { legend: true, north: true, scale: true };
    sec.markers = sec.markers || [];
    const el = (k, lab) => h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: !!sec.elements[k], onchange: (e) => { sec.elements[k] = e.target.checked; changed(); } }), lab);
    parts.push(field('Map elements', h('div', { class: 'sb-els' }, el('legend', 'Legend'), el('north', 'North arrow'), el('scale', 'Scale bar'), el('inset', 'Locator inset'), el('orbit', 'Slow orbit'))));
    parts.push(field(`Markers (${sec.markers.length})`, h('div', { class: 'sb-markers' },
      sec.markers.map((m, k) => h('div', { class: 'row' },
        h('input', { type: 'color', value: m.color || '#e8590c', oninput: (e) => { m.color = e.target.value; changed(); } }),
        text(m.label || '', { placeholder: 'Label', oninput: (e) => { m.label = e.target.value; changed(); } }),
        btn('✕', () => { sec.markers.splice(k, 1); changed(); renderPanel(); }, 'icon-btn'))),
      btn('+ Marker at map centre', () => { const c = map.getCenter(); sec.markers.push({ lngLat: [+c.lng.toFixed(6), +c.lat.toFixed(6)], label: `Point ${sec.markers.length + 1}`, color: S.accent }); changed(); renderPanel(); }, 'btn tiny'))));
    parts.push(field('Narration (plays when this step is reached, after the reader turns sound on)', h('div', { class: 'row wrap' },
      sec.audio ? h('audio', { src: sec.audio.src, controls: true, class: 'sb-audio' }) : null,
      btn(sec.audio ? 'Replace audio…' : 'Add audio…', async () => { const a = await pickAudio(); if (a) { sec.audio = a; changed(); renderPanel(); } }, 'btn tiny'),
      sec.audio ? btn('Remove', () => { sec.audio = null; changed(); renderPanel(); }, 'btn tiny') : null)));
  }
  if (sec.type === 'swipe') {
    const pick = (key) => h('div', { class: 'sb-layers' }, state.layers.map((l) => h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: (sec[key] || []).includes(l.id), onchange: (e) => { sec[key] = e.target.checked ? [...(sec[key] || []), l.id] : (sec[key] || []).filter((x) => x !== l.id); changed(); } }), h('span', { class: 'ellipsis' }, l.name))));
    parts.push(row(field('Left side (before)', pick('left')), field('Right side (after)', pick('right'))));
  }
  if (sec.type === 'history') {
    sec.frames = sec.frames || [];
    parts.push(field(`Frames (${sec.frames.length})`, h('div', null,
      h('ol', { class: 'sb-frames' }, sec.frames.map((f, k) => h('li', null, h('b', null, f.date || '—'), h('span', { class: 'ellipsis' }, f.label), btn('✕', () => { sec.frames.splice(k, 1); changed(); renderPanel(); }, 'icon-btn')))),
      h('div', { class: 'row wrap' },
        btn(`Use Imagery timeline frames (${T.frames.length})`, () => { const f = framesFromTimeline(); if (!f.length) return toast('The Imagery timeline has no frames yet (Imagery → Imagery timeline).', 'info'); sec.frames = f; changed(); renderPanel(); }, 'btn tiny'),
        btn('Esri Wayback versions here', () => runTask('Find Wayback versions', async () => {
          const c = sec.view?.center || map.getCenter().toArray();
          const v = (await versionsAt(c[0], c[1], Math.max(12, Math.min(18, Math.round(sec.view?.zoom || 15))))).reverse();
          sec.frames = v.map((w) => ({ label: `Esri Wayback ${w.date}`, date: w.date, tiles: [w.url], maxzoom: 23 }));
          toast(`${v.length} imagery version(s) found.`, 'ok'); changed(); renderPanel();
        }), 'btn tiny')),
      row(h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: sec.autoplay !== false, onchange: (e) => { sec.autoplay = e.target.checked; changed(); } }), 'Play automatically'),
        field('Seconds per frame', num(sec.speed || 1.6, { min: 0.3, max: 10, step: 0.1, onchange: (e) => { sec.speed = +e.target.value || 1.6; changed(); } }))))));
  }
  if (sec.type === 'imgcompare') {
    const slot = (key, lab) => h('div', { class: 'sb-ic' },
      sec[key] ? h('img', { src: sec[key], alt: '' }) : h('div', { class: 'sb-nothumb' }, lab),
      text(sec[`${key}Label`] || lab, { oninput: (e) => { sec[`${key}Label`] = e.target.value; changed(); } }),
      h('div', { class: 'row wrap' }, btn('Upload…', async () => { const u = await pickImage(2000); if (u) { sec[key] = u; changed(); renderPanel(); } }, 'btn tiny'), btn('Map snapshot', () => { sec[key] = thumb(1600, 1000); changed(); renderPanel(); }, 'btn tiny')));
    parts.push(row(slot('before', 'Before'), slot('after', 'After')));
  }
  if (sec.type === 'image') {
    parts.push(h('div', { class: 'sb-capture' }, sec.image ? h('img', { src: sec.image, alt: '' }) : h('div', { class: 'sb-nothumb' }, 'No image'),
      h('div', { class: 'row wrap' },
        btn(sec.image ? 'Replace image…' : 'Upload image…', async () => { const u = await pickImage(); if (u) { sec.image = u; changed(); renderPanel(); } }, 'btn small primary'),
        btn('Use map snapshot', () => { sec.image = thumb(1600, 950); changed(); renderPanel(); }, 'btn small'),
        h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: !!sec.full, onchange: (e) => { sec.full = e.target.checked; changed(); } }), 'Full width'))));
  }
  if (sec.type === 'stats') parts.push(plain('text', 'Numbers (one per line: value | label)', 4, '17 | aircraft\n+38 % | change'));
  if (sec.type === 'audio') {
    parts.push(field('Audio', h('div', { class: 'row wrap' },
      sec.src ? h('audio', { src: sec.src, controls: true, class: 'sb-audio' }) : null,
      btn(sec.src ? 'Replace file…' : 'Upload file…', async () => { const a = await pickAudio(); if (a) { sec.src = a.src; sec.name = a.name; changed(); renderPanel(); } }, 'btn tiny primary'))),
    field('…or audio URL (https)', text(/^https:/.test(sec.src || '') ? sec.src : '', { placeholder: 'https://…/clip.mp3', onchange: (e) => { if (/^https:\/\//.test(e.target.value)) { sec.src = e.target.value; changed(); renderPanel(); } } })));
  }
  if (sec.type === 'embed') {
    const info = h('small', { class: 'hint' }, embedURL(sec.url) ? `Will embed: ${embedURL(sec.url).src}` : 'Paste a YouTube / Vimeo link, an .mp4 URL or any https page that allows embedding.');
    parts.splice(1, 0, field('Media URL', text(sec.url || '', { placeholder: 'https://www.youtube.com/watch?v=…', oninput: (e) => { sec.url = e.target.value; const em = embedURL(sec.url); info.textContent = em ? `Will embed: ${em.src}` : 'Not a valid https URL yet.'; changed(); } }), null), info);
  }
  if (sec.type === 'chart') {
    const c = sec.cfg;
    const vl = vectorLayers();
    const prev = h('div', { class: 'sb-chart' });
    const upd = () => { const u = chartPNG(c); setKids(prev, u ? h('img', { src: u, alt: 'Chart preview' }) : h('p', { class: 'hint' }, 'No data yet.')); changed(); };
    const types = select([{ value: 'column', label: 'Column' }, { value: 'bar', label: 'Bar' }, { value: 'line', label: 'Line' }, { value: 'area', label: 'Area' }, { value: 'pie', label: 'Pie' }, { value: 'donut', label: 'Donut' }], c.type, (v) => { c.type = v; upd(); });
    parts.push(h('div', { class: 'seg' }, [['layer', 'From a layer'], ['manual', 'Type numbers']].map(([v, lab]) => h('button', { type: 'button', class: (c.source || 'layer') === v ? 'active' : '', onclick: () => { c.source = v; renderPanel(); } }, lab))));
    if ((c.source || 'layer') === 'manual') {
      parts.push(row(field('Chart type', types), field('Series name', text(c.seriesName || 'Value', { oninput: (e) => { c.seriesName = e.target.value; upd(); } }))),
        field('Data (one per line: label, value)', h('textarea', { rows: 5, oninput: (e) => { c.manual = e.target.value; upd(); } }, c.manual || '')), prev);
    } else if (!vl.length) parts.push(h('p', { class: 'hint' }, 'Add a vector layer to chart, or type numbers instead.'));
    else {
      const l = getLayer(c.layer) || vl[0]; c.layer = l.id;
      const fields = fieldsOf(l), nums = fields.filter((f) => l.geojson.features.some((x) => typeof x.properties[f] === 'number'));
      if (!fields.includes(c.x)) c.x = bestCategoryField(l);
      parts.push(
        row(field('Layer', select(vl.map((x) => ({ value: x.id, label: x.name })), c.layer, (v) => { c.layer = v; c.x = ''; renderPanel(); })), field('Type', types)),
        row(field('Category', select(fields, c.x, (v) => { c.x = v; upd(); })), field('Value', select(AGGS, c.agg, (v) => { c.agg = v; if (v !== 'count' && !nums.includes(c.y)) c.y = nums[0] || ''; renderPanel(); })),
          c.agg !== 'count' ? field('of', select(nums, c.y, (v) => { c.y = v; upd(); })) : null),
        prev);
    }
    setTimeout(upd, 0);
  }
  return parts;
}
function card(sec, i) {
  const open = openId === sec.id;
  const T = TYPES[sec.type];
  const el = h('li', { class: `sb-card ${open ? 'open' : ''}`, draggable: 'true', 'data-id': sec.id },
    h('div', { class: 'sb-head', onclick: (e) => { if (e.target.closest('button')) return; openId = open ? null : sec.id; renderPanel(); } },
      h('span', { class: 'sb-grip', title: 'Drag to reorder', html: svg('<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>', 16) }),
      h('span', { class: `sb-type t-${sec.type}`, html: svg(P[T.icon] || P.plus, 15) }),
      h('span', { class: 'sb-idx' }, String(i + 1)),
      h('span', { class: 'sb-title ellipsis' }, sec.title || (sec.type === 'quote' ? `“${(sec.text || '').slice(0, 40)}”` : T.label)),
      sec.thumb || sec.image ? h('img', { class: 'sb-mini', src: sec.thumb || sec.image, alt: '' }) : null,
      h('span', { class: 'sb-tools' },
        h('button', { type: 'button', class: 'icon-btn', title: 'Move up', disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
        h('button', { type: 'button', class: 'icon-btn', title: 'Move down', disabled: i === S.sections.length - 1, onclick: () => move(i, 1) }, '↓'),
        h('button', { type: 'button', class: 'icon-btn', title: 'Duplicate', onclick: () => { const c = { ...JSON.parse(JSON.stringify(sec)), id: uid('ss') }; S.sections.splice(i + 1, 0, c); changed(); renderPanel(); }, html: svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/>', 14) }),
        h('button', { type: 'button', class: 'icon-btn', title: 'Delete', onclick: async () => { if (await confirmBox('Delete section', `Delete “${sec.title || T.label}”?`)) { S.sections.splice(i, 1); changed(); renderPanel(); } }, html: svg('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', 14) }))),
    open ? h('div', { class: 'sb-body' }, h('p', { class: 'hint' }, T.hint), sectionEditor(sec)) : null);
  el.addEventListener('dragstart', (e) => { if (e.target.closest('input,textarea,select')) { e.preventDefault(); return; } e.dataTransfer.setData('text/plain', sec.id); el.classList.add('dragging'); });
  el.addEventListener('dragend', () => el.classList.remove('dragging'));
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('over'); });
  el.addEventListener('dragleave', () => el.classList.remove('over'));
  el.addEventListener('drop', (e) => {
    e.preventDefault(); el.classList.remove('over');
    const from = S.sections.findIndex((s) => s.id === e.dataTransfer.getData('text/plain'));
    const to = S.sections.findIndex((s) => s.id === sec.id);
    if (from < 0 || from === to) return;
    const [m] = S.sections.splice(from, 1);
    S.sections.splice(to, 0, m);
    changed(); renderPanel();
  });
  return el;
}
function move(i, d) { const j = i + d; if (j < 0 || j >= S.sections.length) return; [S.sections[i], S.sections[j]] = [S.sections[j], S.sections[i]]; changed(); renderPanel(); }

function settings() {
  const themeCards = h('div', { class: 'sb-themes' }, Object.entries(THEMES).map(([id, th]) => h('button', {
    type: 'button', class: `sb-theme ${S.theme === id ? 'on' : ''}`, title: th.label,
    style: { '--tb': th.bg, '--tc': th.card, '--ti': th.ink, '--tl': th.line, '--tf': th.head ? `'${th.head}', serif` : 'inherit', '--tcov': th.cover || `linear-gradient(135deg, ${S.accent}, #0b1820)` },
    onclick: () => { S.theme = id; changed(); renderPanel(); },
  }, h('span', { class: 'sb-theme-cover' }), h('span', { class: 'sb-theme-card' }, h('b', null, 'Aa'), h('i'), h('i')), h('small', null, th.label))));
  const d = h('details', { class: 'sb-settings', open: !S.sections.length },
    h('summary', null, h('span', { html: svg(P.settings, 15) }), 'Story design, cover & sound'),
    field('Title', text(S.title, { oninput: (e) => { S.title = e.target.value; changed(); } })),
    field('Subtitle', text(S.subtitle, { oninput: (e) => { S.subtitle = e.target.value; changed(); } })),
    row(field('Author', text(S.author || state.project.author || '', { oninput: (e) => { S.author = e.target.value; changed(); } })),
      field('Accent', h('input', { type: 'color', value: S.accent, oninput: (e) => { S.accent = e.target.value; changed(); } }))),
    field('Theme', themeCards),
    row(field('Layout', select([{ value: 'float', label: 'Floating cards over map' }, { value: 'sidecar', label: 'Sidecar (text panel + map)' }, { value: 'sidecar-right', label: 'Sidecar, map on the left' }], S.layout || 'float', (v) => { S.layout = v; changed(); })),
      field('Cards on the', select([{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }, { value: 'center', label: 'Centre' }], S.align, (v) => { S.align = v; changed(); }))),
    row(field('Card style', select([{ value: 'solid', label: 'Solid' }, { value: 'glass', label: 'Frosted glass' }, { value: 'outline', label: 'Outline' }, { value: 'bare', label: 'Text only (shadowed)' }], S.cardStyle || 'solid', (v) => { S.cardStyle = v; changed(); })),
      field('Card width', select([{ value: 'narrow', label: 'Narrow' }, { value: 'normal', label: 'Normal' }, { value: 'wide', label: 'Wide' }], S.cardWidth || 'normal', (v) => { S.cardWidth = v; changed(); })),
      field('Text size', select([{ value: '15', label: 'Small' }, { value: '17', label: 'Normal' }, { value: '19', label: 'Large' }], String(S.fontSize || 17), (v) => { S.fontSize = +v; changed(); }))),
    row(field('Cover style', select([{ value: 'image', label: 'Full image' }, { value: 'split', label: 'Split (text + image)' }, { value: 'map', label: 'Live map behind title' }, { value: 'minimal', label: 'Minimal title' }], S.coverStyle || 'image', (v) => { S.coverStyle = v; changed(); })),
      h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: S.dots !== false, onchange: (e) => { S.dots = e.target.checked; changed(); } }), 'Section dots')),
    h('div', { class: 'sb-capture' }, S.cover ? h('img', { src: S.cover, alt: 'Cover' }) : h('div', { class: 'sb-nothumb' }, 'Cover: theme gradient / map'),
      h('div', { class: 'row wrap' },
        btn('Upload cover…', async () => { const u = await pickImage(2200); if (u) { S.cover = u; changed(); renderPanel(); } }, 'btn small'),
        btn('Use current map', () => { S.cover = thumb(1800, 1000); changed(); renderPanel(); }, 'btn small'),
        S.cover ? btn('Remove', () => { S.cover = null; changed(); renderPanel(); }, 'btn small') : null)),
    field('Background music (reader can switch it on)', h('div', { class: 'row wrap' },
      S.music ? h('span', { class: 'small ellipsis' }, `♪ ${S.music.name}`) : null,
      btn(S.music ? 'Replace…' : 'Add music…', async () => { const a = await pickAudio(); if (a) { S.music = a; changed(); renderPanel(); } }, 'btn tiny'),
      S.music ? btn('Remove', () => { S.music = null; changed(); renderPanel(); }, 'btn tiny') : null)));
  return d;
}
function renderPanel() {
  if (!body) return;
  const list = h('ol', { class: 'sb-list' }, S.sections.map(card));
  setKids(body,
    settings(),
    h('div', { class: 'sb-add' }, h('span', { class: 'small muted' }, 'Add'), Object.entries(TYPES).map(([t, m]) => h('button', { type: 'button', class: 'sb-add-btn', title: m.hint, onclick: () => addSection(t), html: `${svg(P[m.icon] || P.plus, 18)}<span>${m.label}</span>` }))),
    S.sections.length ? list : h('div', { class: 'sb-empty' },
      h('span', { html: svg(P.story, 40) }),
      h('p', null, h('b', null, 'Build a story map. '), 'Navigate the map to a place, switch on the layers you want, then add a ', h('b', null, 'Map step'), ' — it captures the view. Add text, images, video, charts and before/after swipes between steps.'),
      h('div', { class: 'row wrap' }, btn('+ First map step', () => addSection('map'), 'btn primary small'), state.bookmarks.length ? btn('Steps from bookmarks', storyFromBookmarks, 'btn small') : null)),
    h('div', { class: 'sb-foot' },
      btn('▶ Preview', previewStory, 'btn primary'),
      btn('Publish HTML', publishStory, 'btn'),
      btn('New story', async () => { if (!S.sections.length || await confirmBox('New story', 'Discard the current story?')) { Object.assign(S, { title: 'Untitled story', subtitle: '', cover: null, sections: [] }); changed(); renderPanel(); } }, 'btn')),
    h('p', { class: 'hint' }, `${S.sections.length} section(s) · saved with the project and by autosave.`));
}
export function openStoryBuilder() {
  body = h('div', { class: 'sb-panel' });
  const mine = body;
  renderPanel();
  openPanel('Story builder', body, { wide: true, onClose: () => { if (body === mine) body = null; } });
}
export function newStory() { Object.assign(S, { title: 'Untitled story', subtitle: '', cover: null, sections: [] }); changed(); openStoryBuilder(); }
bus.on('layers', () => { if (body && !document.activeElement?.closest?.('.sb-panel')) renderPanel(); });

// ------------------------------------------------------------------ HTML generation
function libSrc(name, cdn, local) {
  if (!local) return cdn;
  const el = [...document.querySelectorAll(name.endsWith('.css') ? 'link[href]' : 'script[src]')].find((x) => (x.src || x.href || '').includes(name));
  return el ? new URL(el.src || el.href, location.href).href : cdn;
}
function userStyle(usedIds) {
  const st = map.getStyle();
  const sources = {}, layers = [];
  for (const id of usedIds) {
    const l = getLayer(id);
    if (!l) continue;
    if (l.kind === 'vector') sources[id] = { type: 'geojson', data: l.geojson };
    else if (l.kind === 'raster') sources[id] = { type: 'image', url: l.url, coordinates: l.coords };
    else if (l.kind === 'tiles') sources[id] = { ...st.sources[id] };
    else if (l.kind === 'hillshade') sources[id] = { type: 'raster-dem', tiles: TERRAIN.tiles, encoding: TERRAIN.encoding, tileSize: 256, maxzoom: TERRAIN.maxzoom, attribution: TERRAIN.attribution };
  }
  for (const ly of st.layers) {
    const owner = usedIds.find((id) => ly.id.startsWith(`${id}-`) && !/-hl-/.test(ly.id));
    if (!owner || !sources[owner]) continue;
    const vis = ly.layout?.visibility;
    if (ly.id.endsWith('-label') && vis === 'none' && !getLayer(owner)?.label?.field) continue;
    layers.push({ ...ly, metadata: { owner }, layout: { ...(ly.layout || {}), visibility: 'none' } });
  }
  return { sources, layers };
}
function legendHTML(ids) {
  const out = [];
  for (const id of ids) {
    const l = getLayer(id);
    if (!l) continue;
    const items = legendItems(l).slice(0, 8);
    const rows = items.map((it) => {
      if (it.ramp) return `<div class="lg-i"><span class="lg-ramp" style="background:${rampCSS(it.ramp)}"></span><small>${escapeHtml(fmt(it.min, 2))} – ${escapeHtml(fmt(it.max, 2))} ${escapeHtml(it.unit || '')}</small></div>`;
      if (!it.color) return '';
      const sw = it.geom === 'line' ? `<span class="lg-sw line" style="background:${it.color}"></span>` : it.geom === 'point' ? `<span class="lg-sw pt" style="background:${it.color}"></span>` : `<span class="lg-sw" style="background:${it.color}"></span>`;
      return `<div class="lg-i">${sw}<small>${escapeHtml(it.label ?? '')}</small></div>`;
    }).join('');
    out.push(`<div class="lg-l"><b>${escapeHtml(l.name)}</b>${rows}</div>`);
  }
  return out.join('');
}
function fontLinks(th) {
  return [...new Set([th.font, th.head].filter(Boolean))].map((f) => `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${encodeURIComponent(f).replace(/%20/g, '+')}:wght@400;700&display=swap">`).join('\n');
}
function statsHTML(textIn) {
  return `<div class="stats">${String(textIn || '').split('\n').map((ln) => ln.split('|').map((x) => x.trim())).filter((r) => r[0]).map(([v, lab]) => {
    const m = String(v).match(/^([^\d-]*?)(-?\d[\d,.]*)(.*)$/);
    const val = m ? `${escapeHtml(m[1])}<span class="cnt" data-v="${escapeHtml(m[2].replace(/,/g, ''))}" data-dec="${(m[2].split('.')[1] || '').length}">${escapeHtml(m[2])}</span>${escapeHtml(m[3])}` : escapeHtml(v);
    return `<div class="stat"><b>${val}</b><span>${escapeHtml(lab || '')}</span></div>`;
  }).join('')}</div>`;
}
export function buildStoryHTML({ local = false } = {}) {
  const secs = S.sections;
  const th = THEMES[S.theme] || THEMES.light;
  const used = new Set();
  for (const s of secs) [...(s.layers || []), ...(s.left || []), ...(s.right || [])].forEach((id) => getLayer(id) && used.add(id));
  const usedIds = state.layers.map((l) => l.id).filter((id) => used.has(id)).reverse(); // bottom → top
  const bmIds = [...new Set(secs.filter((s) => s.view).map((s) => s.basemap || state.basemap).concat(state.basemap))];
  const style = { version: 8, glyphs: map.getStyle().glyphs, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#dde5e8' } }] };
  const bgs = {};
  bmIds.forEach((id, k) => {
    const bm = basemapById(id);
    if (!bm) return;
    bgs[id] = bm.background || (bm.tiles ? '#0b1317' : '#dde5e8');
    if (bm.tiles) { style.sources[`bm${k}`] = { type: 'raster', tiles: bm.tiles, tileSize: bm.tileSize || 256, maxzoom: bm.maxzoom || 19, attribution: bm.attribution }; style.layers.push({ id: `bm${k}`, type: 'raster', source: `bm${k}`, metadata: { basemap: id }, layout: { visibility: 'none' } }); }
    (bm.overlay || []).forEach((u, j) => { style.sources[`bm${k}r${j}`] = { type: 'raster', tiles: [u], tileSize: 256, maxzoom: bm.maxzoom || 19 }; style.layers.push({ id: `bm${k}r${j}`, type: 'raster', source: `bm${k}r${j}`, metadata: { basemap: id }, layout: { visibility: 'none' } }); });
  });
  // historical imagery frames sit above the basemap, below data layers
  secs.forEach((s, i) => {
    if (s.type !== 'history') return;
    (s.frames || []).forEach((f, k) => {
      const id = `h${i}_${k}`;
      if (f.tiles) style.sources[id] = { type: 'raster', tiles: f.tiles, tileSize: 256, maxzoom: f.maxzoom || 19, attribution: /Wayback/.test(f.label) ? 'Esri World Imagery Wayback' : '' };
      else if (f.image) style.sources[id] = { type: 'image', url: f.image, coordinates: f.coords };
      else return;
      style.layers.push({ id, type: 'raster', source: id, metadata: { hist: i }, layout: { visibility: 'none' }, paint: { 'raster-opacity': 0, 'raster-fade-duration': 0 } });
    });
  });
  const us = userStyle(usedIds);
  Object.assign(style.sources, us.sources);
  style.layers.push(...us.layers);
  const first = secs.find((s) => s.view);
  const coverStyle = S.coverStyle || 'image';
  const cover = coverStyle === 'map' || coverStyle === 'minimal' ? null : S.cover || (first ? null : thumb(1600, 900));
  const steps = [];
  const narr = [];
  const bgStyle = (s) => [s.bg ? `background:${s.bg}` : '', s.talign ? `text-align:${s.talign}` : ''].filter(Boolean).join(';');
  const blockOpen = (s, i, cls = '') => `<section class="block ${cls}" id="s${i}"${bgStyle(s) ? ` style="${bgStyle(s)}"` : ''}>`;
  const blocks = secs.map((s, i) => {
    const title = s.title ? `<h2>${escapeHtml(s.title)}</h2>` : '';
    const cap = s.text ? `<div class="cap">${md(s.text)}</div>` : '';
    if (s.type === 'map' || s.type === 'swipe' || s.type === 'history') {
      if (s.audio?.src) narr.push(`<audio id="nar${i}" preload="none" src="${s.audio.src}"></audio>`);
      steps.push({ i, type: s.type, view: s.view, layers: s.layers || [], left: s.left || [], right: s.right || [], basemap: s.basemap || state.basemap,
        legend: s.elements?.legend ? legendHTML([...(s.type === 'swipe' ? [...(s.right || []), ...(s.left || [])] : s.layers || [])].filter((id, k, a) => a.indexOf(id) === k)) : '',
        el: s.elements || {}, markers: s.markers || [], transition: s.transition || 'fly', duration: s.duration ?? 2.2, narration: !!s.audio?.src,
        frames: s.type === 'history' ? (s.frames || []).map((f, k) => ({ id: `h${i}_${k}`, label: f.label, date: f.date })) : null, autoplay: s.autoplay !== false, speed: s.speed || 1.6 });
      const badge = s.type === 'swipe' ? '<span class="badge">Swipe ↔</span>' : s.type === 'history' ? '<span class="badge">Time slider ⏵</span>' : '';
      return `<section class="step ${s.align || S.align}" data-step="${i}" id="s${i}"><div class="card">${badge}${title}<div class="rt">${richHTML(s)}</div></div></section>`;
    }
    if (s.type === 'text') return `${blockOpen(s, i)}<div class="inner rt">${title}${richHTML(s)}</div></section>`;
    if (s.type === 'quote') return `${blockOpen(s, i, 'quote')}<div class="inner"><blockquote>${md(s.text)}${s.cite ? `<cite>— ${escapeHtml(s.cite)}</cite>` : ''}</blockquote></div></section>`;
    if (s.type === 'image') return `${blockOpen(s, i)}<div class="inner ${s.full ? 'wide' : ''}">${title}${s.image ? `<figure><img src="${s.image}" alt="${escapeHtml(s.title || s.text || 'Image')}" loading="lazy">${s.text ? `<figcaption>${md(s.text)}</figcaption>` : ''}</figure>` : ''}</div></section>`;
    if (s.type === 'imgcompare') {
      if (!s.before || !s.after) return '';
      return `${blockOpen(s, i)}<div class="inner wide">${title}<figure class="ic" style="--pos:50%"><img src="${s.before}" alt="${escapeHtml(s.beforeLabel || 'Before')}"><div class="ic-after"><img src="${s.after}" alt="${escapeHtml(s.afterLabel || 'After')}"></div><span class="ic-tag l">${escapeHtml(s.beforeLabel || 'Before')}</span><span class="ic-tag r">${escapeHtml(s.afterLabel || 'After')}</span><div class="ic-h"><i>⇔</i></div><input type="range" min="0" max="100" value="50" aria-label="Move the divider"></figure>${cap}</div></section>`;
    }
    if (s.type === 'stats') return `${blockOpen(s, i, 'statsb')}<div class="inner wide">${title}${statsHTML(s.text)}</div></section>`;
    if (s.type === 'audio') return `${blockOpen(s, i)}<div class="inner">${title}${s.src ? `<div class="audio"><span class="audio-ic">♪</span><audio controls preload="metadata" src="${escapeHtml(s.src)}"></audio></div>` : ''}${cap}</div></section>`;
    if (s.type === 'embed') {
      const em = embedURL(s.url);
      const media = !em ? '' : em.kind === 'video' ? `<video src="${escapeHtml(em.src)}" controls playsinline></video>` : `<div class="frame"><iframe src="${escapeHtml(em.src)}" loading="lazy" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen title="${escapeHtml(s.title || 'Embedded media')}"></iframe></div>`;
      return `${blockOpen(s, i)}<div class="inner">${title}${media}${cap}</div></section>`;
    }
    if (s.type === 'chart') {
      const png = chartPNG(s.cfg);
      return `${blockOpen(s, i)}<div class="inner">${title}${png ? `<figure><img class="chart" src="${png}" alt="${escapeHtml(s.title || 'Chart')}"></figure>` : '<p><i>Chart data unavailable.</i></p>'}${cap}</div></section>`;
    }
    return '';
  }).join('\n');
  const data = { images: styleImages(style), style, steps, bgs, start: first?.view || { center: map.getCenter().toArray(), zoom: map.getZoom() }, startBasemap: first?.basemap || state.basemap, accent: S.accent, mapCover: coverStyle === 'map' };
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  const mlJS = libSrc('maplibre-gl', 'https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl.js', local);
  const mlCSS = libSrc('maplibre-gl.css', 'https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl.css', local);
  const nav = S.dots !== false ? secs.map((s, i) => `<a href="#s${i}" title="${escapeHtml(s.title || TYPES[s.type].label)}" data-i="${i}"></a>`).join('') : '';
  const hasSound = narr.length || S.music;
  const coverBg = cover ? `background-image:linear-gradient(180deg,rgba(0,0,0,.05),rgba(0,0,0,.7)),url('${cover}')` : coverStyle === 'image' || coverStyle === 'split' ? `background-image:${th.cover || `linear-gradient(135deg,${S.accent},#0b1820)`}` : '';
  const layoutCls = S.layout === 'sidecar' ? 'sidecar' : S.layout === 'sidecar-right' ? 'sidecar sidecar-right' : 'float';
  return `<!doctype html>
<html lang="en" data-theme="${escapeHtml(S.theme)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(S.title)}</title>
<meta name="description" content="${escapeHtml(S.subtitle || S.title)}">
<meta name="generator" content="${APP.name} ${APP.version} — created by ${APP.creator}, ${APP.creatorTitle}">
<link rel="stylesheet" href="${mlCSS}">
${fontLinks(th)}
<style>${storyCSS(th)}</style>
</head>
<body class="${layoutCls} card-${escapeHtml(S.cardStyle || 'solid')} cover-${coverStyle}">
<div id="map" aria-label="Story map"></div>
<div id="map2" aria-hidden="true"></div>
<div id="mapui" aria-hidden="false">
  <div class="north" id="north" title="North"><svg viewBox="0 0 24 24" width="30" height="30"><path d="M12 2l5 14-5-3-5 3z" fill="currentColor"/><text x="12" y="23" text-anchor="middle" font-size="7" font-weight="700" fill="currentColor">N</text></svg></div>
  <div class="legend" id="legend"></div>
  <div class="inset" id="inset"></div>
  <div class="hist" id="hist" hidden><div class="hist-date" id="histDate"></div><div class="hist-row"><button type="button" id="histPlay" aria-label="Play">▶</button><div class="hist-track"><input type="range" id="histRange" min="0" max="1" step="0.01" value="0" aria-label="Time"><div class="hist-ticks" id="histTicks"></div></div></div></div>
</div>
<div class="swipe-bar" id="swipe" hidden><span>⇔</span></div>
<header class="top"><span class="t">${escapeHtml(S.title)}</span><span class="grow"></span>${hasSound ? '<button type="button" id="sound" title="Narration and music">🔈 Sound off</button>' : ''}<button type="button" id="explore" title="Explore the map freely">Explore map</button><div class="progress"><i id="prog"></i></div></header>
<nav class="dots" aria-label="Sections">${nav}</nav>
<main id="story">
<section class="cover"${coverBg ? ` style="${coverBg}"` : ''}>
  ${coverStyle === 'split' && cover ? `<div class="cover-img" style="background-image:url('${cover}')"></div>` : ''}<div class="inner"><h1>${escapeHtml(S.title)}</h1>${S.subtitle ? `<p class="sub">${escapeHtml(S.subtitle)}</p>` : ''}${S.author ? `<p class="by">By ${escapeHtml(S.author)} · ${new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}</p>` : ''}<p class="scroll">Scroll to begin ↓</p></div>
</section>
${blocks}
<section class="block end"><div class="inner"><p class="credit">Story built with <b>${APP.name}</b> — created by ${APP.creator}, ${APP.creatorTitle}.</p></div></section>
</main>
${narr.join('\n')}
${S.music ? `<audio id="music" loop preload="none" src="${S.music.src}"></audio>` : ''}
<script type="application/json" id="gv-story">${json}</script>
<script src="${mlJS}"></script>
<script>(${storyRuntime.toString()})();</script>
</body>
</html>`;
}

/* The runtime below is serialised into the published page; it must only use browser globals. */
function storyRuntime() {
  const D = JSON.parse(document.getElementById('gv-story').textContent);
  const $ = (id) => document.getElementById(id);
  if (typeof maplibregl === 'undefined') { $('map').textContent = 'Map library could not be loaded (offline?).'; return; }
  const mk = (el, interactive) => {
    const m = new maplibregl.Map({ container: el, style: JSON.parse(JSON.stringify(D.style)), center: D.start.center, zoom: D.start.zoom, bearing: D.start.bearing || 0, pitch: D.start.pitch || 0, attributionControl: interactive ? { compact: true } : false, interactive: true, maxPitch: 85, fadeDuration: 0 });
    m.on('styleimagemissing', (e) => { const s = D.images && D.images[e.id]; if (!s) return; const img = new Image(); img.onload = () => { if (!m.hasImage(e.id)) m.addImage(e.id, img, s.opts); }; img.src = s.url; });
    return m;
  };
  const A = mk('map', true);
  A.addControl(new maplibregl.ScaleControl({ unit: 'metric', maxWidth: 140 }), 'bottom-left');
  let B = null, INSET = null, cur = -1, curStep = null, swipeOn = false, pos = 50, orbitRaf = 0, soundOn = false;
  const markers = [];
  function vis(m, ids, bm) {
    if (!m.isStyleLoaded()) { m.once('idle', () => vis(m, ids, bm)); return; }
    const want = new Set(ids);
    for (const l of m.getStyle().layers) {
      const md = l.metadata || {};
      if (md.owner) m.setLayoutProperty(l.id, 'visibility', want.has(md.owner) ? 'visible' : 'none');
      if (md.basemap) m.setLayoutProperty(l.id, 'visibility', md.basemap === bm ? 'visible' : 'none');
    }
    m.setPaintProperty('background', 'background-color', D.bgs[bm] || '#dde5e8');
  }
  A.on('load', () => { vis(A, D.mapCover && D.steps[0] ? D.steps[0].layers : (D.steps[0] && D.steps[0].layers) || [], D.startBasemap); });
  const north = $('north');
  A.on('move', () => {
    north.style.transform = `rotate(${-A.getBearing()}deg)`;
    const cam = { center: A.getCenter(), zoom: A.getZoom(), bearing: A.getBearing(), pitch: A.getPitch() };
    if (B && swipeOn) B.jumpTo(cam);
    if (INSET && document.body.classList.contains('ui-inset')) INSET.jumpTo({ center: cam.center, zoom: Math.max(0, cam.zoom - 6) });
  });
  // ---- swipe
  const m2 = $('map2'), bar = $('swipe');
  const mapRect = () => $('map').getBoundingClientRect();
  const clip = () => { const r = mapRect(); m2.style.clipPath = `inset(0 0 0 ${pos}%)`; bar.style.left = `${r.left + (pos / 100) * r.width}px`; };
  function swipe(on, st) {
    swipeOn = on;
    m2.classList.toggle('on', on); bar.hidden = !on;
    if (!on) return;
    if (!B) { B = mk('map2', false); B.on('load', () => vis(B, st.right, st.basemap)); } else vis(B, st.right, st.basemap);
    B.jumpTo({ center: A.getCenter(), zoom: A.getZoom(), bearing: A.getBearing(), pitch: A.getPitch() });
    clip();
  }
  addEventListener('resize', () => { if (swipeOn) clip(); });
  bar.addEventListener('pointerdown', (e) => {
    bar.setPointerCapture(e.pointerId);
    const mv = (ev) => { const r = mapRect(); pos = Math.max(0, Math.min(100, ((ev.clientX - r.left) / r.width) * 100)); clip(); };
    const up = () => { bar.removeEventListener('pointermove', mv); bar.removeEventListener('pointerup', up); };
    bar.addEventListener('pointermove', mv); bar.addEventListener('pointerup', up);
  });
  // ---- historical imagery player
  const H = { st: null, pos: 0, playing: false, raf: 0, last: 0 };
  const hist = $('hist'), hr = $('histRange'), hp = $('histPlay'), hd = $('histDate'), ht = $('histTicks');
  function histRender() {
    const fr = H.st.frames, n = fr.length; if (!n) return;
    const p = Math.max(0, Math.min(n - 1, H.pos)), i = Math.floor(p), j = Math.min(n - 1, i + 1);
    let f = p - i; f = Math.max(0, Math.min(1, (f - 0.35) / 0.65)); f = f * f * (3 - 2 * f);
    fr.forEach((x, k) => {
      const a = k === i ? 1 : k === j && j !== i ? f : 0;
      if (!A.getLayer(x.id)) return;
      A.setLayoutProperty(x.id, 'visibility', a > 0.001 || k === j || k === i + 2 ? 'visible' : 'none');
      A.setPaintProperty(x.id, 'raster-opacity', a);
    });
    const c = fr[f < 0.5 ? i : j];
    hd.textContent = c.date || c.label;
    if (document.activeElement !== hr) hr.value = String(p);
    hr.style.setProperty('--p', `${n > 1 ? (p / (n - 1)) * 100 : 0}%`);
    [...ht.children].forEach((t, k) => t.classList.toggle('on', k === (f < 0.5 ? i : j)));
    hp.textContent = H.playing ? '❚❚' : '▶';
  }
  function histTick(t) {
    if (!H.playing) return;
    const dt = H.last ? (t - H.last) / 1000 : 0; H.last = t;
    H.pos += dt / (H.st.speed || 1.6);
    if (H.pos >= H.st.frames.length - 1 + 0.8) H.pos = 0;
    histRender();
    H.raf = requestAnimationFrame(histTick);
  }
  function histPlay(on) { H.playing = on; H.last = 0; cancelAnimationFrame(H.raf); if (on) H.raf = requestAnimationFrame(histTick); histRender(); }
  function histStart(st) {
    H.st = st; H.pos = 0;
    const n = st.frames.length;
    hr.max = String(Math.max(0, n - 1));
    ht.innerHTML = st.frames.map((f, k) => `<span style="left:${n > 1 ? (k / (n - 1)) * 100 : 0}%">${(f.date || '').slice(0, 4) || k + 1}</span>`).join('');
    hist.hidden = !n;
    const go2 = () => { histRender(); if (st.autoplay && n > 1) histPlay(true); };
    if (A.isStyleLoaded()) go2(); else A.once('idle', go2);
  }
  function histStop() {
    if (!H.st) return;
    histPlay(false);
    for (const f of H.st.frames) if (A.getLayer(f.id)) { A.setLayoutProperty(f.id, 'visibility', 'none'); A.setPaintProperty(f.id, 'raster-opacity', 0); }
    H.st = null; hist.hidden = true;
  }
  hp.addEventListener('click', () => histPlay(!H.playing));
  hr.addEventListener('input', () => { histPlay(false); H.pos = +hr.value; histRender(); });
  // ---- map elements, markers, sound
  function elements(st) {
    const el = st ? st.el || {} : {};
    document.body.classList.toggle('ui-north', !!el.north);
    document.body.classList.toggle('ui-scale', !!el.scale);
    document.body.classList.toggle('ui-legend', !!(el.legend && st.legend));
    document.body.classList.toggle('ui-inset', !!el.inset);
    $('legend').innerHTML = st && st.legend ? st.legend : '';
    if (el.inset && !INSET) {
      INSET = new maplibregl.Map({ container: 'inset', style: { version: 8, sources: { o: { type: 'raster', tiles: ['https://basemaps.cartocdn.com/rastertiles/voyager_nolabels/{z}/{x}/{y}.png'], tileSize: 256 } }, layers: [{ id: 'o', type: 'raster', source: 'o' }] }, center: A.getCenter(), zoom: Math.max(0, A.getZoom() - 6), interactive: false, attributionControl: false });
      const dot = document.createElement('div'); dot.className = 'inset-dot'; $('inset').append(dot);
    }
    markers.splice(0).forEach((m) => m.remove());
    for (const mk2 of (st && st.markers) || []) {
      const d = document.createElement('div'); d.className = 'mk'; d.style.setProperty('--c', mk2.color || D.accent);
      d.innerHTML = `<i></i>${mk2.label ? `<span>${mk2.label.replace(/[<>&]/g, '')}</span>` : ''}`;
      markers.push(new maplibregl.Marker({ element: d, anchor: 'bottom' }).setLngLat(mk2.lngLat).addTo(A));
    }
    cancelAnimationFrame(orbitRaf);
    if (el.orbit) { const spin = () => { A.setBearing(A.getBearing() + 0.06); orbitRaf = requestAnimationFrame(spin); }; A.once('moveend', () => { orbitRaf = requestAnimationFrame(spin); }); }
  }
  function narrate(st) {
    document.querySelectorAll('audio[id^="nar"]').forEach((a) => { if (!st || a.id !== `nar${st.i}`) a.pause(); });
    if (soundOn && st && st.narration) { const a = $(`nar${st.i}`); if (a) { a.currentTime = 0; a.play().catch(() => {}); } }
  }
  const snd = $('sound');
  if (snd) snd.addEventListener('click', () => {
    soundOn = !soundOn; snd.textContent = soundOn ? '🔊 Sound on' : '🔈 Sound off';
    const mu = $('music'); if (mu) { mu.volume = 0.35; soundOn ? mu.play().catch(() => {}) : mu.pause(); }
    narrate(soundOn ? curStep : null);
  });
  // ---- steps
  function go(i) {
    const st = D.steps.find((s) => s.i === i);
    if (!st || cur === i) return;
    cur = i; curStep = st;
    histStop();
    vis(A, st.type === 'swipe' ? st.left : st.layers, st.basemap);
    const cam = { center: st.view.center, zoom: st.view.zoom, bearing: st.view.bearing || 0, pitch: st.view.pitch || 0 };
    if (st.transition === 'jump') A.jumpTo(cam); else if (st.transition === 'ease') A.easeTo({ ...cam, duration: st.duration * 1000 }); else A.flyTo({ ...cam, duration: st.duration * 1000, essential: true });
    swipe(st.type === 'swipe', st);
    elements(st);
    if (st.type === 'history') histStart(st);
    narrate(st);
  }
  function leaveSteps() { if (swipeOn) swipe(false); histStop(); elements(null); narrate(null); cur = -1; curStep = null; }
  const countUp = (el) => {
    el.querySelectorAll('.cnt').forEach((c) => {
      if (c.dataset.done) return; c.dataset.done = '1';
      const v = +c.dataset.v, dec = +c.dataset.dec || 0, t0 = performance.now();
      const f = (t) => { const k = Math.min(1, (t - t0) / 1400), e = 1 - (1 - k) ** 3; c.textContent = (v * e).toLocaleString(undefined, { minimumFractionDigits: dec, maximumFractionDigits: dec }); if (k < 1) requestAnimationFrame(f); };
      requestAnimationFrame(f);
    });
  };
  const io = new IntersectionObserver((ents) => {
    for (const e of ents) {
      const el = e.target;
      if (e.isIntersecting) {
        el.classList.add('active');
        if (el.dataset.step != null) go(+el.dataset.step); else if (el.classList.contains('block') || el.classList.contains('cover')) leaveSteps();
        if (el.classList.contains('statsb')) countUp(el);
        const id = el.id && el.id.slice(1);
        document.querySelectorAll('.dots a').forEach((a) => a.classList.toggle('on', a.dataset.i === id));
      } else el.classList.remove('active');
    }
  }, { rootMargin: '-45% 0px -45% 0px' });
  document.querySelectorAll('.step, .block[id], .cover').forEach((el) => io.observe(el));
  // ---- image compare
  document.querySelectorAll('.ic').forEach((f) => { const r = f.querySelector('input'); r.addEventListener('input', () => f.style.setProperty('--pos', `${r.value}%`)); });
  const prog = $('prog');
  addEventListener('scroll', () => { const d = document.documentElement; prog.style.width = `${(d.scrollTop / Math.max(1, d.scrollHeight - innerHeight)) * 100}%`; document.body.classList.toggle('scrolled', d.scrollTop > innerHeight * 0.6); }, { passive: true });
  const ex = $('explore');
  ex.addEventListener('click', () => { const on = document.body.classList.toggle('explore'); ex.textContent = on ? 'Back to story' : 'Explore map'; });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('explore')) ex.click(); });
}

function storyCSS(th) {
  const fs = S.fontSize || 17, cw = { narrow: 360, normal: 440, wide: 580 }[S.cardWidth] || 440;
  const ff = (f) => (f ? `'${f}', ` : '');
  return `
:root{--accent:${S.accent};--bg:${th.bg};--ink:${th.ink};--ink2:${th.ink2};--card:${th.card};--line:${th.line};--font:${ff(th.font)}"Segoe UI",system-ui,-apple-system,Roboto,Helvetica,Arial,sans-serif;--head:${ff(th.head)}${th.head ? 'Georgia,serif' : 'var(--font)'};--cw:${cw}px;--fs:${fs}px;--side:42vw}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;font:var(--fs)/1.65 var(--font);color:var(--ink);background:var(--bg)}
#map,#map2,#mapui{position:fixed;inset:0;z-index:0;pointer-events:none}#map2{z-index:1;visibility:hidden}#map2.on{visibility:visible}#mapui{z-index:3}
body.explore #map{pointer-events:auto}body.explore main,body.explore .dots{opacity:0;pointer-events:none}
main{position:relative;z-index:4;transition:opacity .4s}
.top{position:fixed;top:0;left:0;right:0;z-index:8;display:flex;align-items:center;gap:10px;padding:10px 18px;color:#fff;background:linear-gradient(180deg,rgba(0,0,0,.55),rgba(0,0,0,0));transition:background .3s}
body.scrolled .top{background:var(--card);color:var(--ink);box-shadow:0 1px 0 var(--line);backdrop-filter:blur(12px)}
.top .t{font:600 15px var(--head);opacity:0;transition:opacity .3s}body.scrolled .top .t{opacity:1}.grow{flex:1}
.top button{font:600 13px var(--font);border:1px solid currentColor;background:transparent;color:inherit;border-radius:999px;padding:6px 14px;cursor:pointer}
.top button:hover{background:var(--accent);border-color:var(--accent);color:#fff}
.progress{position:absolute;left:0;right:0;bottom:0;height:3px}.progress i{display:block;height:100%;width:0;background:var(--accent)}
.dots{position:fixed;right:14px;top:50%;transform:translateY(-50%);z-index:8;display:flex;flex-direction:column;gap:9px;transition:opacity .3s}
.dots a{width:10px;height:10px;border-radius:50%;background:rgba(255,255,255,.6);border:2px solid rgba(0,0,0,.35);transition:transform .2s,background .2s}
.dots a.on{background:var(--accent);border-color:#fff;transform:scale(1.35)}
.cover{min-height:100vh;display:flex;align-items:flex-end;padding:0 6vw 12vh;color:#fff;background:linear-gradient(135deg,var(--accent),#0b1820) center/cover no-repeat;position:relative}
body.cover-map .cover{background:linear-gradient(180deg,rgba(0,0,0,0) 40%,rgba(0,0,0,.65))!important}
body.cover-minimal .cover{background:var(--bg)!important;color:var(--ink);align-items:center}
body.cover-minimal .cover h1{text-shadow:none}
body.cover-split .cover{padding:0;align-items:stretch;background:var(--bg)!important;color:var(--ink)}
body.cover-split .cover .inner{width:46%;padding:14vh 5vw;display:flex;flex-direction:column;justify-content:center}
body.cover-split .cover-img{position:absolute;right:0;top:0;bottom:0;width:54%;background:center/cover no-repeat}
body.cover-split .cover h1{text-shadow:none}
.cover h1{font:700 clamp(36px,6vw,74px)/1.05 var(--head);margin:0 0 14px;max-width:900px;letter-spacing:-.01em;text-shadow:0 2px 24px rgba(0,0,0,.35)}
.cover .sub{font-size:clamp(18px,2.2vw,24px);max-width:760px;margin:0 0 10px;opacity:.95}.cover .by{opacity:.8;font-size:14px;margin:0}
.cover .scroll{margin-top:40px;font-size:13px;letter-spacing:.12em;text-transform:uppercase;opacity:.85;animation:bob 2s infinite}
@keyframes bob{50%{transform:translateY(6px)}}
.step{min-height:100vh;display:flex;align-items:center;padding:0 5vw;pointer-events:none}
.step.right{justify-content:flex-end}.step.center{justify-content:center}
.card{pointer-events:auto;max-width:var(--cw);background:var(--card);border-radius:16px;padding:24px 28px;box-shadow:0 18px 50px rgba(0,0,0,.22);backdrop-filter:blur(${th.blur || 8}px);opacity:.25;transform:translateY(24px);transition:opacity .6s,transform .6s;border:1px solid var(--line)}
body.card-glass .card{background:color-mix(in srgb,var(--card) 55%,transparent);backdrop-filter:blur(18px) saturate(1.4)}
body.card-outline .card{box-shadow:none;border:2px solid var(--ink)}
body.card-bare .card{background:none;border:0;box-shadow:none;backdrop-filter:none;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,.9),0 0 18px rgba(0,0,0,.6)}
.step.active .card{opacity:1;transform:none}
.card h2,.block h2{font:700 28px/1.2 var(--head);margin:0 0 10px${th.upper ? ';text-transform:uppercase;letter-spacing:.03em' : ''}}.card h2{font-size:23px}
${th.glow ? '.cover h1,.card h2,.block h2{text-shadow:0 0 22px color-mix(in srgb,var(--accent) 70%,transparent)}' : ''}
${th.flat ? '.card{box-shadow:none}' : ''}
${th.dropcap ? '.block .inner.rt > p:first-of-type::first-letter{float:left;font:700 3.6em/.85 var(--head);margin:.06em .1em 0 0;color:var(--accent)}' : ''}
.rt p,.card p{margin:.45em 0}.rt h2{font-size:1.5em}.rt h3{font:700 1.2em/1.3 var(--head);margin:.8em 0 .3em}.rt blockquote{margin:.8em 0;padding-left:16px;border-left:4px solid var(--accent);font-style:italic}.rt mark{padding:0 .15em;border-radius:3px}
.badge{display:inline-block;font:700 11px var(--font);letter-spacing:.06em;text-transform:uppercase;color:var(--accent);margin-bottom:6px}
.block{background:var(--bg);padding:14vh 0;position:relative;box-shadow:0 0 0 1px var(--line)}
.block .inner{max-width:720px;margin:0 auto;padding:0 24px}.block .inner.wide{max-width:1180px}
.block figure{margin:18px 0}.block img{width:100%;border-radius:12px;display:block}.block img.chart{background:#fff;padding:8px}
figcaption,.cap{color:var(--ink2);font-size:.9em;margin-top:10px}
.frame{position:relative;padding-top:56.25%;border-radius:12px;overflow:hidden;background:#000}.frame iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
video{width:100%;border-radius:12px}
.audio{display:flex;align-items:center;gap:14px;padding:14px 16px;border:1px solid var(--line);border-radius:14px;background:var(--card)}.audio audio{flex:1;width:100%}.audio-ic{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;background:var(--accent);color:#fff;font-size:20px;flex:none}
.quote blockquote{margin:0;font:italic 600 clamp(24px,3vw,36px)/1.35 var(--head);border-left:5px solid var(--accent);padding-left:24px}
.quote cite{display:block;margin-top:14px;font:500 15px var(--font);color:var(--ink2);font-style:normal}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:18px;margin-top:10px}
.stat{padding:22px;border-radius:16px;background:var(--card);border:1px solid var(--line)}.stat b{display:block;font:700 clamp(34px,4.4vw,56px)/1 var(--head);color:var(--accent);font-variant-numeric:tabular-nums}.stat span{display:block;margin-top:8px;color:var(--ink2)}
.ic{position:relative;margin:18px 0;border-radius:14px;overflow:hidden;user-select:none}.ic img{display:block;width:100%;border-radius:0}
.ic-after{position:absolute;inset:0;clip-path:inset(0 0 0 var(--pos))}.ic-after img{width:100%;height:100%;object-fit:cover}
.ic-h{position:absolute;top:0;bottom:0;left:var(--pos);width:3px;margin-left:-1.5px;background:#fff;box-shadow:0 0 8px rgba(0,0,0,.5);pointer-events:none}.ic-h i{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:40px;height:40px;border-radius:50%;background:#fff;color:#111;display:grid;place-items:center;font-style:normal;font-weight:700;box-shadow:0 2px 10px rgba(0,0,0,.4)}
.ic input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:ew-resize}
.ic-tag{position:absolute;top:12px;padding:4px 10px;border-radius:999px;background:rgba(0,0,0,.6);color:#fff;font-size:13px;font-weight:600;pointer-events:none}.ic-tag.l{left:12px}.ic-tag.r{right:12px}
a{color:var(--accent)}ul,ol{padding-left:1.2em}
.end{padding:8vh 0}.credit{color:var(--ink2);font-size:14px;text-align:center}
.swipe-bar{position:fixed;top:0;bottom:0;z-index:3;width:4px;margin-left:-2px;background:#fff;box-shadow:0 0 8px rgba(0,0,0,.5);cursor:ew-resize;touch-action:none;pointer-events:auto}
.swipe-bar span{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:38px;height:38px;border-radius:50%;background:#fff;color:#111;display:grid;place-items:center;font-weight:700;box-shadow:0 2px 10px rgba(0,0,0,.4)}
.north,.legend,.inset{position:absolute;opacity:0;transition:opacity .4s;pointer-events:none}
.north{top:70px;right:56px;color:#fff;filter:drop-shadow(0 1px 3px rgba(0,0,0,.7));transform-origin:50% 45%}body.ui-north .north{opacity:1}
.legend{bottom:44px;right:56px;max-width:260px;max-height:42vh;overflow:auto;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:10px 12px;font-size:12.5px;box-shadow:0 8px 24px rgba(0,0,0,.2);backdrop-filter:blur(10px)}body.ui-legend .legend{opacity:1}
.lg-l b{display:block;font-size:12px;margin:2px 0 4px}.lg-l+.lg-l{margin-top:8px}.lg-i{display:flex;align-items:center;gap:7px;margin:2px 0}.lg-sw{width:14px;height:11px;border-radius:3px;flex:none}.lg-sw.line{height:3px}.lg-sw.pt{width:10px;height:10px;border-radius:50%}.lg-ramp{width:90px;height:9px;border-radius:3px}
.inset{top:70px;left:16px;width:170px;height:120px;border-radius:10px;overflow:hidden;border:2px solid #fff;box-shadow:0 4px 16px rgba(0,0,0,.35)}body.ui-inset .inset{opacity:1}.inset-dot{position:absolute;left:50%;top:50%;width:12px;height:12px;margin:-6px;border-radius:50%;background:var(--accent);border:2px solid #fff;z-index:2}
.maplibregl-ctrl-scale{opacity:0;transition:opacity .4s}body.ui-scale .maplibregl-ctrl-scale{opacity:1}
.mk{display:flex;flex-direction:column;align-items:center;pointer-events:none}.mk i{width:16px;height:16px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:var(--c);border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.5)}.mk span{order:-1;margin-bottom:4px;padding:3px 8px;border-radius:6px;background:rgba(10,18,24,.8);color:#fff;font:600 12px var(--font);white-space:nowrap}
.hist{position:absolute;left:50%;bottom:40px;transform:translateX(-50%);width:min(620px,calc(100% - 32px));pointer-events:auto;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:16px;padding:10px 16px 22px;box-shadow:0 12px 34px rgba(0,0,0,.3);backdrop-filter:blur(12px)}
.hist-date{font:700 30px/1.1 var(--head);font-variant-numeric:tabular-nums;margin-bottom:6px}.hist-row{display:flex;align-items:center;gap:12px}
.hist button{width:40px;height:40px;border-radius:50%;border:0;background:var(--accent);color:#fff;font-size:15px;cursor:pointer;flex:none}
.hist-track{position:relative;flex:1;height:22px}.hist input{width:100%;margin:6px 0 0;-webkit-appearance:none;appearance:none;height:6px;border-radius:3px;background:linear-gradient(90deg,var(--accent) var(--p,0%),var(--line) var(--p,0%));cursor:pointer}
.hist input::-webkit-slider-thumb{-webkit-appearance:none;width:18px;height:18px;border-radius:50%;background:#fff;border:3px solid var(--accent)}
.hist-ticks{position:absolute;left:9px;right:9px;top:16px}.hist-ticks span{position:absolute;transform:translateX(-50%);font:600 10.5px var(--font);color:var(--ink2)}.hist-ticks span.on{color:var(--accent)}
body.sidecar #map,body.sidecar #map2,body.sidecar #mapui{left:var(--side)}
body.sidecar-right #map,body.sidecar-right #map2,body.sidecar-right #mapui{left:0;right:var(--side)}
body.sidecar main{width:var(--side);background:var(--bg);box-shadow:4px 0 24px rgba(0,0,0,.15);min-height:100vh}
body.sidecar-right main{margin-left:auto}
body.sidecar .step{min-height:92vh;padding:0 3.4vw;justify-content:flex-start!important}
body.sidecar .card{max-width:none;background:none;box-shadow:none;border:0;backdrop-filter:none;padding:0;opacity:.3;color:var(--ink);text-shadow:none}
body.sidecar .block{box-shadow:none;padding:9vh 0}body.sidecar .cover{min-height:86vh}
body.sidecar .dots{display:none}
@media (max-width:800px){body.sidecar #map,body.sidecar #map2,body.sidecar #mapui{left:0;right:0}body.sidecar main{width:100%;background:none;box-shadow:none}body.sidecar .card{background:var(--card);padding:20px;border-radius:14px}body.sidecar .block{background:var(--bg)}
.step{justify-content:center!important;padding:0 14px}.card{max-width:none}.dots{display:none}body{font-size:calc(var(--fs) - 1px)}.legend{right:10px;bottom:30px;max-width:180px}.north{right:10px}.inset{display:none}body.cover-split .cover .inner{width:100%}body.cover-split .cover-img{opacity:.25;width:100%}}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}.card{transition:none}}
`;
}

export function previewStory() {
  if (!S.sections.length) return toast('Add at least one section first.', 'warn');
  const html = buildStoryHTML({ local: true });
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  const close = () => { wrap.remove(); URL.revokeObjectURL(url); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const frame = h('iframe', { class: 'sp-frame', src: url, title: 'Story preview' });
  const wrap = h('div', { class: 'sp-wrap', role: 'dialog', 'aria-label': 'Story preview' },
    h('div', { class: 'sp-bar' },
      h('span', { html: svg(P.story, 18) }), h('b', null, 'Preview'), h('span', { class: 'muted small' }, S.title),
      h('span', { class: 'grow' }),
      h('div', { class: 'seg sp-dev' }, [['100%', 'Desktop'], ['820px', 'Tablet'], ['400px', 'Phone']].map(([w, lab], k) => h('button', { type: 'button', class: k === 0 ? 'active' : '', onclick: (e) => { frame.style.width = w; [...e.currentTarget.parentNode.children].forEach((b) => b.classList.toggle('active', b === e.currentTarget)); } }, lab))),
      btn('Publish HTML', publishStory, 'btn small primary'),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close preview', onclick: close }, '✕')),
    h('div', { class: 'sp-stage' }, frame));
  document.body.append(wrap);
  document.addEventListener('keydown', onKey);
}
export function publishStory() {
  if (!S.sections.length) return toast('Add at least one section first.', 'warn');
  const html = buildStoryHTML();
  download(`${slug(S.title || 'story')}.html`, html, 'text/html');
  toast(`Story published as a single HTML file (${fmt(html.length / 1048576, 1)} MB). Upload it to GitHub Pages or any web host.`, 'ok', { timeout: 9000, action: { label: 'QR code for the story…', run: () => storyQR() } });
}
export function storyQR() {
  const file = `${slug(S.title || 'story')}.html`;
  import('./qr.js').then((q) => q.shareDialog({ title: 'Story map — link & QR code', urlFor: (b) => `${b}stories/${file}`, name: S.title || 'story', qrCaption: S.title || 'Story map',
    note: `Upload ${file} to the “stories” folder of your GitHub Pages site (or change the address below to where you host it). The QR code then opens the story on any phone.` }));
}

// ------------------------------------------------------------------ persistence
export const storyState = () => JSON.parse(JSON.stringify(S));
export function restoreStory(s, idMap = null) {
  if (!s) return;
  Object.assign(S, { title: 'Untitled story', subtitle: '', author: '', theme: 'light', accent: '#1f7ae0', cover: null, coverStyle: 'image', align: 'left', layout: 'float', fontSize: 17, cardWidth: 'normal', cardStyle: 'solid', dots: true, music: null, sections: [] }, s);
  if (idMap) for (const sec of S.sections) for (const k of ['layers', 'left', 'right']) if (sec[k]) sec[k] = sec[k].map((id) => idMap.get(id) || id);
  if (body) renderPanel();
}
