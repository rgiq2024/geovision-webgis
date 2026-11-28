// Help Center: searchable step-by-step tutorials with "Show me" highlights,
// "Open" buttons that launch the tool, progress tracking, guided tours of the
// interface, and a printable guide.
import { APP } from './config.js';
import { h, setKids, toast, download } from './util.js';
import { openPanel, runCommand, commands } from './ui.js';
import { TUTORIALS, TUTORIAL_GROUPS, tutorialsHTML } from './tutorials-data.js';

const PKEY = 'gv-tut-progress';
let prog = {};
try { prog = JSON.parse(localStorage.getItem(PKEY) || '{}') || {}; } catch { prog = {}; }
const saveProg = () => { try { localStorage.setItem(PKEY, JSON.stringify(prog)); } catch { /* private mode */ } };
const doneOf = (t) => new Set(prog[t.id] || []);
const H = { q: '', group: '', open: null };
let body = null;
const hasCmd = (id) => commands.some((c) => c.id === id);

// ------------------------------------------------------------------ guided tour (spotlight)
let tourEl = null;
export function startTour(steps, { title = 'Guided tour', onEnd } = {}) {
  endTour();
  let i = 0;
  const spot = h('div', { class: 'tour-spot' });
  const card = h('div', { class: 'tour-card', role: 'dialog', 'aria-live': 'polite', 'aria-label': title });
  tourEl = h('div', { class: 'tour-layer' }, spot, card);
  document.body.append(tourEl);
  const show = () => {
    const s = steps[i];
    if (s.cmd && s.runInTour && hasCmd(s.cmd)) runCommand(s.cmd);
    const el = s.sel ? [...document.querySelectorAll(s.sel)].find((x) => x.offsetParent !== null || x.getClientRects().length) : null;
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    setKids(card,
      h('div', { class: 'tour-top' }, h('small', null, `${title} · ${i + 1} / ${steps.length}`), h('button', { type: 'button', class: 'icon-btn small', 'aria-label': 'Close tour', onclick: () => endTour(onEnd) }, '✕')),
      s.title ? h('h4', null, s.title) : null,
      h('p', null, s.text),
      h('div', { class: 'tour-dots' }, steps.map((_, k) => h('i', { class: k === i ? 'on' : k < i ? 'past' : '' }))),
      h('div', { class: 'tour-nav' },
        h('button', { type: 'button', class: 'btn small', disabled: i === 0, onclick: () => { i--; show(); } }, '‹ Back'),
        s.cmd && hasCmd(s.cmd) && !s.runInTour ? h('button', { type: 'button', class: 'btn small', onclick: () => runCommand(s.cmd) }, 'Open it') : null,
        h('button', { type: 'button', class: 'btn small primary', onclick: () => { if (i < steps.length - 1) { i++; show(); } else endTour(onEnd, true); } }, i < steps.length - 1 ? 'Next ›' : 'Finish ✓')));
    const place = () => {
      const pad = 6, vw = innerWidth, vh = innerHeight;
      const cw = Math.min(360, vw - 24);
      card.style.width = `${cw}px`;
      if (el) {
        const r = el.getBoundingClientRect();
        Object.assign(spot.style, { display: 'block', left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
        const ch = card.offsetHeight || 180;
        let top = r.bottom + 14, left = Math.min(Math.max(12, r.left), vw - cw - 12);
        if (top + ch > vh - 12) top = r.top - ch - 14;
        if (top < 12) { top = Math.min(vh - ch - 12, Math.max(12, r.top + 20)); left = r.right + 14 + cw < vw ? r.right + 14 : Math.max(12, r.left - cw - 14); }
        Object.assign(card.style, { left: `${left}px`, top: `${top}px` });
        tourEl.classList.remove('centered');
      } else {
        spot.style.display = 'none';
        Object.assign(card.style, { left: `${(vw - cw) / 2}px`, top: `${Math.max(20, vh / 2 - 120)}px` });
        tourEl.classList.add('centered');
      }
    };
    place();
    requestAnimationFrame(place);
    tourEl._place = place;
    card.querySelector('.btn.primary')?.focus();
  };
  tourEl._key = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endTour(onEnd); }
    else if ((e.key === 'ArrowRight' || e.key === 'Enter') && !/input|textarea|select/i.test(document.activeElement?.tagName)) { e.preventDefault(); e.stopPropagation(); if (i < steps.length - 1) { i++; show(); } else endTour(onEnd, true); }
    else if (e.key === 'ArrowLeft' && i > 0) { e.stopPropagation(); i--; show(); }
  };
  tourEl._resize = () => tourEl?._place?.();
  document.addEventListener('keydown', tourEl._key, true);
  window.addEventListener('resize', tourEl._resize);
  show();
}
export function endTour(onEnd, finished = false) {
  if (!tourEl) return;
  document.removeEventListener('keydown', tourEl._key, true);
  window.removeEventListener('resize', tourEl._resize);
  tourEl.remove(); tourEl = null;
  onEnd?.(finished);
}
/** Highlight one element briefly ("Show me"). */
export function showMe(sel, text) {
  const el = sel && [...document.querySelectorAll(sel)].find((x) => x.getClientRects().length);
  if (!el) return toast('That part of the screen is not visible right now — open the related panel first.', 'info');
  startTour([{ sel, text: text || 'Here it is.' }], { title: 'Show me' });
}

// ------------------------------------------------------------------ Help Center panel
function card(t) {
  const d = doneOf(t), pct = Math.round((d.size / t.steps.length) * 100);
  return h('button', { type: 'button', class: `hc-card ${pct === 100 ? 'done' : ''}`, onclick: () => { H.open = t.id; render(); } },
    h('span', { class: 'hc-card-top' }, h('b', null, t.title), pct === 100 ? h('span', { class: 'hc-ok', title: 'Completed' }, '✓') : null),
    h('span', { class: 'hc-sum' }, t.summary),
    h('span', { class: 'hc-meta' }, h('span', { class: `hc-lvl l-${t.level.toLowerCase()}` }, t.level), h('span', null, `⏱ ${t.time}`), h('span', null, `${t.steps.length} steps`), t.tour ? h('span', null, '▶ tour') : null),
    pct && pct < 100 ? h('span', { class: 'hc-bar' }, h('i', { style: { width: `${pct}%` } })) : null);
}
function listView() {
  const q = H.q.trim().toLowerCase();
  const match = (t) => (!H.group || t.group === H.group) && (!q || `${t.title} ${t.summary} ${t.steps.map((s) => s.text).join(' ')}`.toLowerCase().includes(q));
  const total = TUTORIALS.length, completed = TUTORIALS.filter((t) => doneOf(t).size === t.steps.length).length;
  const inp = h('input', { type: 'search', class: 'hc-search', placeholder: 'Search the tutorials — e.g. NDVI, label, PDF, train, coordinates…', value: H.q, 'aria-label': 'Search tutorials', oninput: (e) => { H.q = e.target.value; const pos = e.target.selectionStart; render(); const n = body.querySelector('.hc-search'); n.focus(); n.setSelectionRange(pos, pos); } });
  return h('div', { class: 'hc' },
    h('div', { class: 'hc-hero' },
      h('div', null, h('b', null, `Learn ${APP.name} step by step`), h('small', null, `${completed} of ${total} tutorials completed · F1 opens this help anytime`)),
      h('div', { class: 'row wrap' },
        h('button', { type: 'button', class: 'btn small primary', onclick: () => startTour(TUTORIALS.find((t) => t.id === 'tour').steps, { title: 'Screen tour', onEnd: (f) => { if (f) { prog.tour = TUTORIALS[0].steps.map((_, k) => k); saveProg(); render(); } } }) }, '▶ 2-minute screen tour'),
        h('button', { type: 'button', class: 'btn small', onclick: printGuide }, '⎙ Printable guide'))),
    inp,
    h('div', { class: 'hc-groups' }, ['', ...TUTORIAL_GROUPS].map((g) => h('button', { type: 'button', class: H.group === g ? 'active' : '', onclick: () => { H.group = g; render(); } }, g || 'All'))),
    TUTORIAL_GROUPS.filter((g) => !H.group || g === H.group).map((g) => {
      const ts = TUTORIALS.filter((t) => t.group === g && match(t));
      return ts.length ? h('div', { class: 'hc-group' }, h('h3', { class: 'side-h' }, g), h('div', { class: 'hc-grid' }, ts.map(card))) : null;
    }),
    TUTORIALS.some(match) ? null : h('p', { class: 'hint' }, 'No tutorial matches — try another word, or press Ctrl K to search all tools.'),
    h('div', { class: 'hc-foot' },
      h('p', { class: 'hint' }, 'More: Help → Keyboard shortcuts · Help → User guide · every tool panel has “How this tool works”.'),
      h('div', { class: 'row wrap' }, h('button', { type: 'button', class: 'link-btn', onclick: () => { prog = {}; saveProg(); render(); } }, 'Reset my progress'))));
}
function detailView(t) {
  const d = doneOf(t);
  const idx = TUTORIALS.indexOf(t), next = TUTORIALS[idx + 1];
  const mark = (k, on) => { const s = doneOf(t); if (on) s.add(k); else s.delete(k); prog[t.id] = [...s]; saveProg(); render(); };
  const tourSteps = t.steps.filter((s) => s.sel);
  return h('div', { class: 'hc-detail' },
    h('button', { type: 'button', class: 'link-btn', onclick: () => { H.open = null; render(); } }, '‹ All tutorials'),
    h('h3', { class: 'hc-title' }, t.title),
    h('p', { class: 'hc-meta' }, h('span', { class: `hc-lvl l-${t.level.toLowerCase()}` }, t.level), h('span', null, `⏱ ${t.time}`), h('span', null, t.group)),
    h('p', null, t.summary),
    h('div', { class: 'row wrap' },
      tourSteps.length >= 2 ? h('button', { type: 'button', class: 'btn small primary', onclick: () => startTour(t.tour ? t.steps : t.steps.map((s) => ({ ...s, sel: s.sel || null })), { title: t.title, onEnd: (f) => { if (f) { prog[t.id] = t.steps.map((_, k) => k); saveProg(); render(); } } }) }, '▶ Guided walkthrough') : null,
      t.cmd && hasCmd(t.cmd) ? h('button', { type: 'button', class: 'btn small', onclick: () => runCommand(t.cmd) }, 'Open the tool') : null),
    h('ol', { class: 'hc-steps' }, t.steps.map((s, k) => h('li', { class: d.has(k) ? 'done' : '' },
      h('label', { class: 'hc-check', title: 'Mark this step done' }, h('input', { type: 'checkbox', checked: d.has(k), onchange: (e) => mark(k, e.target.checked) }), h('span', { class: 'hc-num' }, String(k + 1))),
      h('div', null,
        s.title ? h('b', null, s.title) : null,
        h('p', null, s.text),
        s.sel || (s.cmd && hasCmd(s.cmd)) ? h('div', { class: 'row wrap' },
          s.sel ? h('button', { type: 'button', class: 'btn tiny', onclick: () => showMe(s.sel, s.text) }, '👁 Show me') : null,
          s.cmd && hasCmd(s.cmd) ? h('button', { type: 'button', class: 'btn tiny', onclick: () => { runCommand(s.cmd); mark(k, true); } }, 'Open ↗') : null) : null)))),
    d.size === t.steps.length ? h('div', { class: 'callout small' }, '✓ Tutorial completed.') : null,
    next ? h('div', { class: 'hc-next' }, h('small', { class: 'muted' }, 'Next tutorial'), h('button', { type: 'button', class: 'link-btn', onclick: () => { H.open = next.id; render(); } }, `${next.title} ›`)) : null);
}
function render() {
  if (!body) return;
  const t = H.open && TUTORIALS.find((x) => x.id === H.open);
  setKids(body, t ? detailView(t) : listView());
  body.closest('.panel-body')?.scrollTo?.(0, 0);
}
export function openHelp(id = null) {
  H.open = id;
  body = h('div', { class: 'hc-panel' });
  const mine = body;
  render();
  openPanel('Help & tutorials', body, { wide: true, onClose: () => { if (body === mine) body = null; } });
}
export function printGuide() {
  const html = tutorialsHTML(APP);
  const w = window.open('', '_blank');
  if (w) { w.document.write(html); w.document.close(); } else download('GeoVision_tutorials.html', html, 'text/html');
}
export function startScreenTour() { startTour(TUTORIALS.find((t) => t.id === 'tour').steps, { title: 'Screen tour' }); }
export { TUTORIALS };
