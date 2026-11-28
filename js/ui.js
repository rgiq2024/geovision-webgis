// UI shell: right tool panel, modals, form helpers, command registry,
// menubar, command palette, toolbar and left tabs.
import { $, h, toast, setKids, bus } from './util.js';
import { state, map } from './map.js';
import { commandIcon, svg, P } from './icons.js';

// ------------------------------------------------------------------ right panel
let panelClose = null;
export function openPanel(title, body, { onClose, wide = false } = {}) {
  if (panelClose) { const f = panelClose; panelClose = null; f(); }
  document.body.classList.toggle('right-wide', wide);
  $('#right-title').textContent = title;
  const b = $('#right-body');
  setKids(b, body);
  b.scrollTop = 0;
  $('#right-panel').hidden = false;
  document.body.classList.add('right-open');
  document.body.classList.remove('right-collapsed');
  panelClose = onClose || null;
  syncPanelTabs();
}
export function closePanel() {
  $('#right-panel').hidden = true;
  document.body.classList.remove('right-open', 'right-wide', 'right-collapsed');
  if (panelClose) { const f = panelClose; panelClose = null; f(); }
  syncPanelTabs();
}

// ------------------------------------------------------------------ hide / unhide side panels
const resizeMap = () => { [0, 60, 220].forEach((t) => setTimeout(() => map?.resize(), t)); };
export function toggleLeft(force) {
  if (window.innerWidth <= 860) { document.body.classList.toggle('left-open', force === undefined ? undefined : !force); resizeMap(); return; }
  const collapse = force ?? !document.body.classList.contains('left-collapsed');
  document.body.classList.toggle('left-collapsed', collapse);
  if (window.innerWidth <= 860) document.body.classList.toggle('left-open', !collapse);
  try { localStorage.setItem('gv-left-collapsed', collapse ? '1' : '0'); } catch { /* private mode */ }
  syncPanelTabs(); resizeMap();
}
export function toggleRight(force) {
  if ($('#right-panel').hidden && !document.body.classList.contains('right-collapsed')) {
    toast('No tool panel is open. Open a tool from the menus or toolbar first.', 'info');
    return;
  }
  const collapse = force ?? !document.body.classList.contains('right-collapsed');
  document.body.classList.toggle('right-collapsed', collapse);
  syncPanelTabs(); resizeMap();
}
export function syncPanelTabs() {
  const b = document.body.classList;
  const lt = $('#edge-left'), rt = $('#edge-right');
  if (lt) lt.hidden = !b.contains('left-collapsed');
  if (rt) { rt.hidden = !b.contains('right-collapsed'); const t = rt.querySelector('span'); if (t) t.textContent = $('#right-title').textContent; }
  for (const [id, on] of [['toggle-left', !b.contains('left-collapsed')], ['toggle-right', !$('#right-panel').hidden && !b.contains('right-collapsed')]]) {
    const btn = toolButtons.get(id);
    if (btn) btn.classList.toggle('on', on);
  }
}
export function initPanelToggles() {
  const mapCol = document.querySelector('.map-col');
  mapCol.append(
    h('button', { id: 'edge-left', class: 'edge-tab left', type: 'button', hidden: true, title: 'Show left panel ([)', onclick: () => toggleLeft(false), html: `${svg(P.panelLeft, 16)}<span>Layers</span>` }),
    h('button', { id: 'edge-right', class: 'edge-tab right', type: 'button', hidden: true, title: 'Show tool panel (])', onclick: () => toggleRight(false), html: `<span></span>${svg(P.panelRight, 16)}` }));
  $('#left-panel').append(h('button', { class: 'panel-collapse left', type: 'button', title: 'Hide left panel ([)', 'aria-label': 'Hide left panel', onclick: () => toggleLeft(true), html: '‹' }));
  $('#right-close').before(h('button', { class: 'icon-btn', type: 'button', title: 'Hide panel — keeps it open (])', 'aria-label': 'Hide tool panel', onclick: () => toggleRight(true), html: svg('<path d="M9 6l6 6-6 6"/>', 16) }));
  let saved = null;
  try { saved = localStorage.getItem('gv-left-collapsed'); } catch { saved = null; }
  if (saved === '1' && window.innerWidth > 860) toggleLeft(true);
  syncPanelTabs();
}

// ------------------------------------------------------------------ modal
export function openModal(title, body, { wide = false, actions = [] } = {}) {
  const root = $('#modal-root');
  const prev = document.activeElement;
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const wrap = h('div', { class: 'modal-wrap', onclick: (e) => { if (e.target === wrap) close(); } },
    h('div', { class: `modal ${wide ? 'wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'panel-head' }, h('h2', null, title), h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: close }, '✕')),
      h('div', { class: 'modal-body' }, body),
      actions.length ? h('div', { class: 'modal-actions' }, actions.map((a) => btn(a.label, () => a.run(close), a.primary ? 'btn primary' : 'btn'))) : null));
  root.append(wrap);
  document.addEventListener('keydown', onKey);
  setTimeout(() => wrap.querySelector('input,select,textarea,button:not(.icon-btn)')?.focus(), 30);
  return close;
}

export function prompt(title, label, value = '') {
  return new Promise((res) => {
    const inp = h('input', { type: 'text', value });
    let done = false;
    const close = openModal(title, field(label, inp), {
      actions: [
        { label: 'Cancel', run: (c) => { done = true; c(); res(null); } },
        { label: 'OK', primary: true, run: (c) => { done = true; c(); res(inp.value); } },
      ],
    });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !done) { done = true; close(); res(inp.value); } });
  });
}

export function confirmBox(title, text) {
  return new Promise((res) => {
    openModal(title, h('p', null, text), {
      actions: [
        { label: 'Cancel', run: (c) => { c(); res(false); } },
        { label: 'Continue', primary: true, run: (c) => { c(); res(true); } },
      ],
    });
  });
}

// ------------------------------------------------------------------ form helpers
export const field = (label, input, hint) => h('label', { class: 'field' },
  h('span', { class: 'field-label' }, label), input, hint ? h('small', { class: 'hint' }, hint) : null);

export function select(opts, value, onchange, attrs = {}) {
  const norm = opts.map((o) => (typeof o === 'object' ? o : { value: o, label: String(o) }));
  const groups = {};
  const plain = [];
  for (const o of norm) { if (o.group) (groups[o.group] ??= []).push(o); else plain.push(o); }
  const opt = (o) => h('option', { value: o.value, selected: String(o.value) === String(value) }, o.label);
  return h('select', { ...attrs, onchange: (e) => onchange?.(e.target.value) },
    plain.map(opt), Object.entries(groups).map(([g, os]) => h('optgroup', { label: g }, os.map(opt))));
}

export const btn = (label, onclick, cls = 'btn', attrs = {}) => h('button', { class: cls, type: 'button', onclick, ...attrs }, label);
export const row = (...kids) => h('div', { class: 'row' }, ...kids);
/** Panel section. A title like “2 · Index” renders as a numbered workflow step. */
export const section = (title, ...kids) => {
  const m = typeof title === 'string' && /^(\d{1,2})\s*[·.)\-–]\s*(.+)$/.exec(title);
  return h('section', { class: `psec${m ? ' step' : ''}` }, m ? h('h3', null, h('span', { class: 'step-n', 'aria-hidden': 'true' }, m[1]), h('span', { class: 'sr-only' }, `Step ${m[1]}: `), m[2]) : title ? h('h3', null, title) : null, ...kids);
};
export const num = (value, attrs = {}) => h('input', { type: 'number', value, step: 'any', ...attrs });
export const text = (value = '', attrs = {}) => h('input', { type: 'text', value, ...attrs });

export function table(headers, rows, { cls = 'data-table' } = {}) {
  return h('div', { class: 'table-wrap' }, h('table', { class: cls },
    h('thead', null, h('tr', null, headers.map((x) => h('th', null, x)))),
    h('tbody', null, rows.map((r) => h('tr', null, r.map((c) => h('td', null, c)))))));
}

export function layerOptions(filter = () => true) {
  return state.layers.filter(filter).map((l) => ({ value: l.id, label: l.name }));
}

export function helpBlock(tool) {
  if (!tool) return null;
  return h('details', { class: 'help' }, h('summary', null, 'How this tool works'),
    tool.description && h('p', null, tool.description),
    tool.formula && h('p', { class: 'formula' }, tool.formula),
    tool.input && h('p', null, h('b', null, 'Input: '), tool.input),
    tool.output && h('p', null, h('b', null, 'Output: '), tool.output),
    tool.limits && h('p', null, h('b', null, 'Limitations: '), tool.limits));
}

// ------------------------------------------------------------------ commands
export const commands = [];
export function registerCommand(cmd) { commands.push(cmd); }
export function runCommand(id) {
  const c = commands.find((x) => x.id === id);
  if (!c) return toast(`Unknown command ${id}`, 'error');
  c.run();
}

// ------------------------------------------------------------------ favourites
const FAV_KEY = 'gv-favs';
let favs = [];
try { favs = JSON.parse(localStorage.getItem(FAV_KEY) || '[]'); } catch { favs = []; }
if (!Array.isArray(favs)) favs = [];
const saveFavs = () => { try { localStorage.setItem(FAV_KEY, JSON.stringify(favs)); } catch { /* private mode */ } bus.emit('favs'); };
export const isFav = (id) => favs.includes(id);
export const favCommands = () => favs.map((id) => commands.find((c) => c.id === id)).filter(Boolean);
export function toggleFav(id, on = !isFav(id)) {
  favs = favs.filter((x) => x !== id);
  if (on) favs.push(id);
  saveFavs();
  const c = commands.find((x) => x.id === id);
  if (c) toast(on ? `★ “${c.label.replace(/…$/, '')}” added to favourites.` : `Removed from favourites.`, on ? 'ok' : 'info', { timeout: 1800 });
}
export function moveFav(id, d) { const i = favs.indexOf(id), j = i + d; if (i < 0 || j < 0 || j >= favs.length) return; [favs[i], favs[j]] = [favs[j], favs[i]]; saveFavs(); }
const starBtn = (c) => h('span', { class: `fav-star ${isFav(c.id) ? 'on' : ''}`, role: 'button', tabindex: '-1', title: isFav(c.id) ? 'Remove from favourites' : 'Add to favourites', 'aria-label': isFav(c.id) ? 'Remove from favourites' : 'Add to favourites',
  onclick: (e) => { e.stopPropagation(); e.preventDefault(); toggleFav(c.id); const on = isFav(c.id); e.currentTarget.classList.toggle('on', on); e.currentTarget.textContent = on ? '★' : '☆'; } }, isFav(c.id) ? '★' : '☆');

export function openFavourites() {
  const q = h('input', { type: 'search', placeholder: 'Search all tools to star them…', 'aria-label': 'Search tools' });
  const mine = h('div', { class: 'fav-mine' });
  const list = h('div', { class: 'fav-all' });
  const draw = () => {
    const fc = favCommands();
    setKids(mine, fc.length ? h('ol', { class: 'fav-list' }, fc.map((c, i) => h('li', null,
      h('span', { class: 'mi-icon', html: commandIcon(c) }), h('span', { class: 'grow' }, c.label, h('small', { class: 'muted' }, ` · ${c.menu}`)),
      h('button', { type: 'button', class: 'icon-btn small', 'aria-label': 'Move up', disabled: i === 0, onclick: () => { moveFav(c.id, -1); draw(); } }, '▲'),
      h('button', { type: 'button', class: 'icon-btn small', 'aria-label': 'Move down', disabled: i === fc.length - 1, onclick: () => { moveFav(c.id, 1); draw(); } }, '▼'),
      h('button', { type: 'button', class: 'icon-btn small', 'aria-label': 'Remove', onclick: () => { toggleFav(c.id, false); draw(); } }, '✕')))) : h('p', { class: 'hint' }, 'No favourites yet — star (☆) tools below, in any menu or in the command palette (Ctrl K).'));
    const s = q.value.trim().toLowerCase();
    const all = commands.filter((c) => !c.hidden && (!s || `${c.label} ${c.menu} ${c.keywords || ''}`.toLowerCase().includes(s))).slice(0, 80);
    setKids(list, all.map((c) => h('button', { type: 'button', class: `fav-row ${isFav(c.id) ? 'on' : ''}`, onclick: () => { toggleFav(c.id); draw(); } },
      h('span', { class: 'fav-star-static' }, isFav(c.id) ? '★' : '☆'), h('span', { class: 'mi-icon', html: commandIcon(c) }), h('span', { class: 'grow' }, c.label), h('small', { class: 'muted' }, c.menu))));
  };
  q.addEventListener('input', draw);
  draw();
  openModal('Favourite tools', h('div', { class: 'fav-manager' }, h('h3', { class: 'side-h' }, 'My favourites (toolbar ★ group and ★ menu)'), mine, h('h3', { class: 'side-h' }, 'All tools'), q, list), { wide: true });
}

/** Toolbar group with the favourite tools (rebuilt when favourites change). */
export function renderFavBar() {
  const bar = $('#toolbar');
  if (!bar) return;
  bar.querySelector('.fav-group')?.remove();
  const fc = favCommands();
  const grp = h('div', { class: 'tool-group fav-group', role: 'group', 'aria-label': 'Favourite tools' },
    h('button', { type: 'button', class: 'tool fav-head', title: 'Favourite tools — click to manage', 'aria-label': 'Manage favourite tools', onclick: openFavourites, html: `<svg viewBox="0 0 24 24" width="19" height="19" fill="${fc.length ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z"/></svg>` }),
    fc.map((c) => h('button', { type: 'button', class: 'tool', title: `${c.label} (favourite)`, 'aria-label': c.label, onclick: () => c.run(), html: commandIcon(c, 19) })));
  bar.prepend(grp);
}
bus.on('favs', renderFavBar);

const MENU_ORDER = ['Project', 'Data', 'Analysis', 'Geoprocessing', 'Imagery', 'Raster', 'Map', 'Story', 'Layout', 'Reports', 'Tools', 'Help'];
export const menuIcon = commandIcon;
export function buildMenubar() {
  const bar = $('#menubar');
  setKids(bar);
  let openMenu = null;
  const closeAll = () => { openMenu?.classList.remove('open'); openMenu = null; };
  document.addEventListener('click', (e) => { if (!bar.contains(e.target)) closeAll(); });
  // ★ favourites menu (contents rebuilt each time it opens)
  {
    const list = h('div', { class: 'menu-list', role: 'menu' });
    const wrap = h('div', { class: 'menu menu-fav' });
    const fill = () => {
      const fc = favCommands();
      setKids(list, fc.length ? fc.map((c) => h('button', { class: 'menu-item', role: 'menuitem', type: 'button', onclick: () => { closeAll(); c.run(); } },
        h('span', { class: 'mi-icon', html: commandIcon(c) }), h('span', { class: 'mi-label' }, c.label), starBtn(c))) : h('div', { class: 'menu-head' }, 'Star (☆) any tool to add it here'),
      h('div', { class: 'menu-sep' }), h('button', { class: 'menu-item', role: 'menuitem', type: 'button', onclick: () => { closeAll(); openFavourites(); } }, h('span', { class: 'mi-icon' }, '★'), h('span', { class: 'mi-label' }, 'Manage favourites…')));
    };
    const trigger = h('button', { class: 'menu-trigger', type: 'button', title: 'Favourite tools', 'aria-label': 'Favourite tools', 'aria-haspopup': 'true', onclick: () => {
      const was = wrap.classList.contains('open');
      closeAll();
      if (!was) { fill(); wrap.classList.add('open'); openMenu = wrap; list.querySelector('button')?.focus(); }
    } }, '★');
    wrap.append(trigger, list);
    bar.append(wrap);
  }
  for (const m of MENU_ORDER) {
    const items = commands.filter((c) => c.menu === m && !c.hidden);
    if (!items.length) continue;
    const list = h('div', { class: 'menu-list', role: 'menu' });
    let lastSec = null;
    for (const c of items) {
      if (c.section && c.section !== lastSec && lastSec !== null) list.append(h('div', { class: 'menu-sep' }));
      if (c.sectionTitle && c.section !== lastSec) list.append(h('div', { class: 'menu-head' }, c.sectionTitle));
      lastSec = c.section || lastSec || '';
      list.append(h('button', { class: 'menu-item', role: 'menuitem', type: 'button', onclick: () => { closeAll(); c.run(); } },
        h('span', { class: 'mi-icon', html: commandIcon(c) }), h('span', { class: 'mi-label' }, c.label), c.keys ? h('kbd', null, c.keys) : null, starBtn(c)));
    }
    const wrap = h('div', { class: 'menu' });
    const trigger = h('button', { class: 'menu-trigger', type: 'button', 'aria-haspopup': 'true', onclick: () => {
      const was = wrap.classList.contains('open');
      closeAll();
      if (!was) { wrap.classList.add('open'); openMenu = wrap; list.querySelector('button')?.focus(); }
    }, onmouseenter: () => { if (openMenu && openMenu !== wrap) { closeAll(); wrap.classList.add('open'); openMenu = wrap; } } }, m);
    wrap.append(trigger, list);
    list.addEventListener('keydown', (e) => {
      const btns = [...list.querySelectorAll('button')];
      const i = btns.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); btns[(i + 1) % btns.length].focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
      if (e.key === 'Escape') { closeAll(); trigger.focus(); }
    });
    bar.append(wrap);
  }
}

export function openPalette() {
  const inp = h('input', { type: 'search', placeholder: 'Type a tool name — e.g. NDVI, Buffer, Export map', 'aria-label': 'Search commands' });
  const list = h('div', { class: 'palette-list', role: 'listbox' });
  let sel = 0, shown = [];
  const draw = () => {
    const q = inp.value.trim().toLowerCase();
    const base = q ? commands : [...favCommands(), ...commands.filter((c) => !isFav(c.id))];
    const rank = (c) => { const l = c.label.toLowerCase(); return l.startsWith(q) ? 0 : l.includes(q) ? 1 : 2; };
    shown = base.filter((c) => !c.hidden || q).filter((c) => !q || `${c.label} ${c.menu} ${c.keywords || ''}`.toLowerCase().includes(q));
    if (q) shown = shown.map((c, i) => [c, i]).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map((x) => x[0]);
    shown = shown.slice(0, 40);
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    setKids(list, ...shown.map((c, i) => h('button', {
      class: `palette-item ${i === sel ? 'sel' : ''}`, type: 'button', role: 'option',
      onclick: () => { close(); c.run(); },
    }, h('span', { class: 'mi-icon', html: commandIcon(c) }), h('span', { class: 'mi-label' }, c.label), h('small', null, c.menu), starBtn(c))));
    if (!shown.length) list.append(h('p', { class: 'muted pad' }, 'No matching tool.'));
  };
  const close = openModal('Command palette', h('div', { class: 'palette' }, inp, list));
  inp.addEventListener('input', () => { sel = 0; draw(); });
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { sel = Math.min(shown.length - 1, sel + 1); draw(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
    if (e.key === 'Enter' && shown[sel]) { close(); shown[sel].run(); }
  });
  draw();
}

// ------------------------------------------------------------------ left tabs
const tabs = [];
export function registerTab(id, label, render, icon = '') { tabs.push({ id, label, render, icon }); }
let activeTab = null;
export function showTab(id) {
  activeTab = id;
  const t = tabs.find((x) => x.id === id);
  setKids($('#left-tabs'), ...tabs.map((x) => h('button', {
    class: `tab ${x.id === id ? 'active' : ''}`, role: 'tab', 'aria-selected': String(x.id === id), type: 'button',
    onclick: () => showTab(x.id), title: x.label, html: `${x.icon || ''}<span>${x.label}</span>`,
  })));
  setKids($('#left-body'), t.render());
}
export function refreshTab(id) { if (!id || id === activeTab) showTab(activeTab); }
export const currentTab = () => activeTab;

// ------------------------------------------------------------------ toolbar
const toolButtons = new Map();
export function buildToolbar(groups) {
  const bar = $('#toolbar');
  setKids(bar);
  for (const g of groups) {
    const grp = h('div', { class: 'tool-group', role: 'group', 'aria-label': g.label });
    for (const t of g.tools) {
      const b = h('button', {
        class: 'tool', type: 'button', title: `${t.label}${t.keys ? ` (${t.keys})` : ''}`, 'aria-label': t.label,
        'aria-pressed': t.toggle ? 'false' : null, onclick: t.run, html: `${t.icon}<span class="tool-text">${t.short || ''}</span>`,
      });
      toolButtons.set(t.id, b);
      grp.append(b);
    }
    bar.append(grp);
  }
}
export function setToolActive(id) {
  for (const [k, b] of toolButtons) if (b.hasAttribute('aria-pressed')) b.setAttribute('aria-pressed', String(k === id));
}
