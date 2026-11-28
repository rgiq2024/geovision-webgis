// Small shared helpers used across modules.

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/** Tiny hyperscript: h('div', {class:'x', onclick:fn}, child, ...) */
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') { for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; } }
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'value') el.value = v;
      else if (typeof v === 'boolean' || (k in el && typeof v !== 'string')) el[k] = v;
      else el.setAttribute(k, v);
    }
  }
  appendKids(el, kids);
  return el;
}
function appendKids(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

/** replaceChildren that flattens arrays and skips null / false (safe for conditional UI). */
export function setKids(el, ...kids) {
  el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false && k !== true).map((k) => (k instanceof Node ? k : String(k))));
  return el;
}

export const uid = (p = 'id') => `${p}-${Math.random().toString(36).slice(2, 9)}`;

const handlers = {};
export const bus = {
  on(evt, fn) { (handlers[evt] ??= []).push(fn); },
  emit(evt, ...args) { (handlers[evt] || []).forEach((fn) => fn(...args)); },
};

export function download(filename, data, mime = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function dataURLtoBlob(dataURL) {
  const [head, b64] = dataURL.split(',');
  const mime = head.match(/:(.*?);/)[1];
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

export function fmt(n, d = 3) {
  if (n == null || Number.isNaN(n)) return '—';
  if (typeof n !== 'number') return String(n);
  const a = Math.abs(n);
  if (a !== 0 && (a < 1e-3 || a >= 1e9)) return n.toExponential(2);
  return n.toLocaleString(undefined, { maximumFractionDigits: d });
}

export function formatDMS(v, isLat) {
  const hemi = isLat ? (v >= 0 ? 'N' : 'S') : v >= 0 ? 'E' : 'W';
  const a = Math.abs(v);
  let d = Math.floor(a);
  let m = Math.floor((a - d) * 60);
  let s = ((a - d) * 60 - m) * 60;
  if (s >= 59.995) { s = 0; m += 1; }
  if (m >= 60) { m = 0; d += 1; }
  return `${d}°${String(m).padStart(2, '0')}′${s.toFixed(2).padStart(5, '0')}″${hemi}`;
}

export function debounce(fn, ms = 200) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function slug(s) {
  return String(s || 'output').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'output';
}

// ---------------------------------------------------------------- status

let busyCount = 0;
export function setStatus(text) {
  const el = $('#st-status');
  if (el) el.textContent = text;
}
function setBusy(delta) {
  busyCount = Math.max(0, busyCount + delta);
  const el = $('#st-busy');
  if (el) el.hidden = busyCount === 0;
}

// ---------------------------------------------------------------- toasts

export function toast(msg, type = 'info', { details, retry, timeout, action } = {}) {
  const box = $('#toasts');
  const pre = details ? h('pre', { class: 'toast-details', hidden: true }, details) : null;
  const close = () => el.remove();
  const actions = h('div', { class: 'toast-actions' },
    action && h('button', { class: 'link-btn', onclick: () => { close(); action.run(); } }, action.label),
    retry && h('button', { class: 'link-btn', onclick: () => { close(); retry(); } }, 'Retry'),
    details && h('button', { class: 'link-btn', onclick: () => { pre.hidden = !pre.hidden; } }, 'View details'),
    type === 'error' && h('button', {
      class: 'link-btn',
      onclick: () => navigator.clipboard?.writeText(`${msg}\n\n${details || ''}`).then(() => toast('Error copied to clipboard', 'ok')),
    }, 'Copy error'),
    h('button', { class: 'link-btn', onclick: close, 'aria-label': 'Dismiss' }, 'Dismiss'),
  );
  const el = h('div', { class: `toast ${type}`, role: type === 'error' ? 'alert' : 'status' },
    h('div', { class: 'toast-msg' }, msg), actions, pre);
  box.append(el);
  const ms = timeout ?? (type === 'error' ? 0 : 4500);
  if (ms) setTimeout(close, ms);
  return el;
}

/** Runs an async task with busy indicator + visible errors (never fails silently). */
export async function runTask(label, fn) {
  setBusy(1);
  setStatus(`${label}…`);
  try {
    const r = await fn();
    setStatus(`${label}: done`);
    return r;
  } catch (e) {
    console.error(e);
    setStatus(`${label}: failed`);
    toast(`${label} failed. ${e?.message || e}`, 'error', {
      details: e?.stack || String(e),
      retry: () => runTask(label, fn),
    });
    return undefined;
  } finally {
    setBusy(-1);
  }
}

export function readFileAs(file, how = 'text') {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(new Error(`Unable to read ${file.name}`));
    if (how === 'buffer') r.readAsArrayBuffer(file);
    else if (how === 'dataurl') r.readAsDataURL(file);
    else r.readAsText(file);
  });
}

export function pickFile(accept, multiple = false) {
  return new Promise((res) => {
    const inp = h('input', { type: 'file', accept, multiple, style: { display: 'none' } });
    inp.addEventListener('change', () => { res([...inp.files]); inp.remove(); });
    document.body.append(inp);
    inp.click();
  });
}

// Simple CSV parser (RFC 4180 quotes, auto delimiter).
export function parseCSV(text, delim) {
  text = text.replace(/^\uFEFF/, '');
  if (!delim) {
    const first = text.split(/\r?\n/)[0];
    delim = [',', '\t', ';', '|'].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  }
  const rows = [];
  let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); rows.push(row); row = []; cur = '';
    } else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.length > 1 || r[0] !== '');
}

export function toCSV(rows) {
  return rows.map((r) => r.map((v) => {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\n');
}

export function autoType(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && /^\s*-?[\d.]+(e[+-]?\d+)?\s*$/i.test(v) ? n : v;
}

/** Load a classic (UMD) script once. */
const scriptCache = new Map();
export function loadScript(src) {
  if (!scriptCache.has(src)) {
    scriptCache.set(src, new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.async = true; s.crossOrigin = 'anonymous';
      s.onload = () => res();
      s.onerror = () => { scriptCache.delete(src); rej(new Error(`Could not load ${src.split('/').slice(-1)[0]} (offline or blocked?)`)); };
      document.head.append(s);
    }));
  }
  return scriptCache.get(src);
}
