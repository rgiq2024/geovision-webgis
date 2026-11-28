// QR codes and share links for maps, stories, reports, dashboards and
// data-collection forms. QR encoding by qrcode-generator (MIT, loaded on
// demand); drawing, colours, logo and the share dialog are ours.
import { APP, LIBS } from './config.js';
import { map, state } from './map.js';
import { h, toast, download, slug, loadScript } from './util.js';
import { openModal, field, text, row } from './ui.js';

/* global qrcode */
export async function ensureQR() { if (typeof qrcode === 'undefined') await loadScript(LIBS.qrcode); }
export const qrReady = () => typeof qrcode !== 'undefined';

/** Draw a QR code on a canvas. Requires ensureQR() first. */
export function qrCanvas(textIn, { size = 512, dark = '#13222b', light = '#ffffff', margin = 4, ecl = 'M', logo = true, caption = '' } = {}) {
  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
  const q = qrcode(0, logo ? 'H' : ecl);
  q.addData(String(textIn));
  q.make();
  const n = q.getModuleCount(), cell = Math.max(1, Math.floor(size / (n + margin * 2)));
  const capH = caption ? Math.round(cell * (n + margin * 2) * 0.12) : 0;
  const S = cell * (n + margin * 2);
  const cv = document.createElement('canvas'); cv.width = S; cv.height = S + capH;
  const c = cv.getContext('2d');
  c.fillStyle = light; c.fillRect(0, 0, S, S + capH);
  c.fillStyle = dark;
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) c.fillRect((k + margin) * cell, (r + margin) * cell, cell, cell);
  if (logo) { // small GeoVision globe in the centre (error correction H tolerates it)
    const L = Math.round(S * 0.19), x = (S - L) / 2;
    c.fillStyle = light; c.beginPath(); c.roundRect(x - cell * 0.6, x - cell * 0.6, L + cell * 1.2, L + cell * 1.2, L * 0.22); c.fill();
    c.strokeStyle = dark; c.lineWidth = L * 0.08;
    c.beginPath(); c.arc(S / 2, S / 2, L * 0.38, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.moveTo(S / 2 - L * 0.38, S / 2); c.lineTo(S / 2 + L * 0.38, S / 2); c.stroke();
    c.beginPath(); c.ellipse(S / 2, S / 2, L * 0.16, L * 0.38, 0, 0, Math.PI * 2); c.stroke();
    c.fillStyle = '#ffb454'; c.beginPath(); c.arc(S / 2 + L * 0.3, S / 2 - L * 0.3, L * 0.11, 0, Math.PI * 2); c.fill();
  }
  if (caption) { c.fillStyle = dark; c.font = `600 ${Math.round(capH * 0.5)}px "Source Sans 3", Arial, sans-serif`; c.textAlign = 'center'; c.fillText(caption.slice(0, 48), S / 2, S + capH * 0.55); }
  return cv;
}
export function qrDataURL(t, o) { return qrCanvas(t, o).toDataURL('image/png'); }
export function qrSVG(textIn, { dark = '#13222b', light = '#ffffff', margin = 4 } = {}) {
  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
  const q = qrcode(0, 'M'); q.addData(String(textIn)); q.make();
  const n = q.getModuleCount(), S = n + margin * 2;
  let d = '';
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) d += `M${k + margin} ${r + margin}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" shape-rendering="crispEdges"><rect width="${S}" height="${S}" fill="${light}"/><path d="${d}" fill="${dark}"/></svg>`;
}

// ------------------------------------------------------------------ public site URL & map links
const PUB_KEY = 'gv-public-url';
const isLocal = () => /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(location.hostname) || location.protocol === 'file:';
export function publicBase() {
  let v = null;
  try { v = localStorage.getItem(PUB_KEY); } catch { v = null; }
  return (v || new URL('.', location.href).href).replace(/\/?$/, '/');
}
export function setPublicBase(u) { try { localStorage.setItem(PUB_KEY, u); } catch { /* private mode */ } }
/** Link that reopens GeoVision at the current view (#view=lng,lat,zoom,bearing,pitch&bm=basemap). */
export function mapViewURL(base = publicBase()) {
  const c = map.getCenter();
  return `${base}index.html?nowelcome#view=${c.lng.toFixed(5)},${c.lat.toFixed(5)},${map.getZoom().toFixed(2)},${Math.round(map.getBearing())},${Math.round(map.getPitch())}&bm=${encodeURIComponent(state.basemap)}`;
}
/** Apply a #view= hash on start-up. Returns true when a view was applied. */
export function applyViewHash() {
  const m = /[#&]view=([-\d.]+),([-\d.]+),([\d.]+)(?:,([-\d.]+))?(?:,([\d.]+))?/.exec(location.hash);
  if (!m) return false;
  map.jumpTo({ center: [+m[1], +m[2]], zoom: +m[3], bearing: +(m[4] || 0), pitch: +(m[5] || 0) });
  return true;
}

// ------------------------------------------------------------------ share dialog
/**
 * Share a link with copy / open / native share / QR (PNG, SVG, printable card).
 * opts: { title, url, name, note, baseEditable, urlFor(base) }
 */
export async function shareDialog({ title = 'Share', url, name = 'geovision', note = '', urlFor = null, qrCaption = '', editable = false } = {}) {
  await ensureQR();
  let cur = url || (urlFor ? urlFor(publicBase()) : location.href);
  const img = h('img', { class: 'qr-img', alt: 'QR code' });
  const linkInp = h('input', { type: 'text', value: cur, readOnly: !editable, class: 'qr-link', 'aria-label': editable ? 'Text or link to encode' : 'Link', onfocus: (e) => { if (!editable) e.target.select(); }, oninput: (e) => { if (editable) { cur = e.target.value; clearTimeout(linkInp._t); linkInp._t = setTimeout(redraw, 200); } } });
  const opts = { dark: '#13222b', light: '#ffffff', logo: true, caption: qrCaption };
  const warn = h('p', { class: 'callout small', hidden: true });
  const redraw = () => {
    if (document.activeElement !== linkInp) linkInp.value = cur;
    try { img.src = qrDataURL(cur, { size: 720, ...opts }); } catch (e) { img.removeAttribute('src'); toast(`QR code: ${e.message} (link too long?)`, 'error'); }
    const local = /\/\/(localhost|127\.)/.test(cur) || cur.startsWith('file:');
    warn.hidden = !local;
    warn.textContent = local ? 'This link points to your own computer (localhost) — phones cannot open it. Enter the public address of your published GeoVision site below (e.g. https://user.github.io/geovision-webgis/).' : '';
  };
  const baseInp = urlFor ? text(publicBase(), { placeholder: 'https://user.github.io/geovision-webgis/', onchange: (e) => { let v = e.target.value.trim(); if (v && !/\/$/.test(v)) v += '/'; setPublicBase(v); cur = urlFor(v); redraw(); } }) : null;
  const body = h('div', { class: 'qr-share' },
    h('div', { class: 'qr-left' }, img,
      h('div', { class: 'row wrap qr-colors' },
        h('label', { class: 'small' }, 'Colour ', h('input', { type: 'color', value: opts.dark, oninput: (e) => { opts.dark = e.target.value; redraw(); } })),
        h('label', { class: 'small' }, 'Background ', h('input', { type: 'color', value: opts.light, oninput: (e) => { opts.light = e.target.value; redraw(); } })),
        h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: opts.logo, onchange: (e) => { opts.logo = e.target.checked; redraw(); } }), 'Logo'))),
    h('div', { class: 'qr-right' },
      note ? h('p', { class: 'hint' }, note) : null,
      warn,
      field('Link', h('div', { class: 'row' }, linkInp,
        h('button', { type: 'button', class: 'btn small primary', onclick: async () => { try { await navigator.clipboard.writeText(cur); toast('Link copied.', 'ok', { timeout: 1500 }); } catch { linkInp.select(); document.execCommand('copy'); toast('Link copied.', 'ok', { timeout: 1500 }); } } }, 'Copy'))),
      baseInp ? field('Published site address (for links that work on phones)', baseInp) : null,
      field('Caption under the QR code', text(opts.caption, { placeholder: 'e.g. Scan to open the map', oninput: (e) => { opts.caption = e.target.value; redraw(); } })),
      h('div', { class: 'row wrap' },
        h('button', { type: 'button', class: 'btn small', onclick: () => window.open(cur, '_blank', 'noopener') }, 'Open ↗'),
        navigator.share ? h('button', { type: 'button', class: 'btn small', onclick: () => navigator.share({ title, url: cur }).catch(() => {}) }, 'Share…') : null,
        h('button', { type: 'button', class: 'btn small', onclick: () => download(`${slug(name)}_qr.png`, dataURLtoBlob(qrDataURL(cur, { size: 1200, ...opts }))) }, '⇩ QR PNG'),
        h('button', { type: 'button', class: 'btn small', onclick: () => download(`${slug(name)}_qr.svg`, qrSVG(cur, opts), 'image/svg+xml') }, '⇩ QR SVG'),
        h('button', { type: 'button', class: 'btn small', onclick: () => printCard(title, cur, opts) }, '⎙ Print poster')),
      h('p', { class: 'hint' }, 'Tip: QR codes can also be added to map layouts (Layout → QR code element), reports and dashboards.')));
  redraw();
  openModal(title, body, { wide: true });
}
function dataURLtoBlob(u) { const [hd, b64] = u.split(','); const bin = atob(b64); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type: hd.match(/:(.*?);/)[1] }); }
function printCard(title, url, opts) {
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups to print the poster.', 'warn');
  const e = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  w.document.write(`<!doctype html><meta charset="utf-8"><title>${e(title)}</title><style>body{font-family:system-ui,Arial,sans-serif;text-align:center;margin:40px;color:#13222b}img{width:min(80vw,520px);image-rendering:pixelated}h1{font-size:30px;margin:0 0 6px}p{color:#51626c;word-break:break-all}small{color:#8a9aa3}</style>
<h1>${e(opts.caption || title)}</h1><p>Scan with your phone camera</p><img src="${qrDataURL(url, { size: 1200, ...opts, caption: '' })}" alt="QR code"><p>${e(url)}</p><small>${e(APP.name)} · ${e(APP.creator)}</small><script>setTimeout(()=>print(),400)<\/script>`);
  w.document.close();
}

// ------------------------------------------------------------------ shortcuts used by commands
export function shareMap() {
  return shareDialog({ title: 'Share this map view (link & QR code)', urlFor: (b) => mapViewURL(b), name: `${state.project.name}_map`, qrCaption: 'Scan to open the map',
    note: 'The link opens GeoVision at the current location, zoom, rotation and basemap. To share your own layers too, publish a story map or add the data to the published site.' });
}
export function shareURL(title, url, name, note = '') { return shareDialog({ title, url, name, note }); }
export { isLocal, row };
