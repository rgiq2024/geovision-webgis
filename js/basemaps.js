// Basemap manager: add Mapbox basemaps with your own token, or any XYZ tile
// service, as custom basemaps (kept in this browser only).
import { MAPBOX_STYLES } from './config.js';
import { state, setBasemap, customBasemaps, saveCustomBasemaps } from './map.js';
import { h, toast, setKids } from './util.js';
import { openModal, field, text, num, btn, row, section, table } from './ui.js';

const TOKEN_KEY = 'gv-mapbox-token';
const getToken = () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } };

function testTile(url) {
  return new Promise((res) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => res(true);
    img.onerror = () => res(false);
    img.src = url.replace('{z}', '3').replace('{x}', '5').replace('{y}', '3').replace('{s}', 'a').replace('{r}', '');
    setTimeout(() => res(false), 8000);
  });
}

export function openBasemapManager() {
  const body = h('div');
  const draw = () => {
    const tok = text(getToken(), { placeholder: 'pk.eyJ1Ijoi…', 'aria-label': 'Mapbox access token' });
    const checks = MAPBOX_STYLES.map((s) => ({ s, el: h('input', { type: 'checkbox', checked: customBasemaps().some((b) => b.id === `mapbox-${s.id}`) || s.id === 'satellite-streets-v12' }) }));
    const name = text('', { placeholder: 'e.g. My orthophoto 2024' });
    const url = text('', { placeholder: 'https://server/tiles/{z}/{x}/{y}.png' });
    const attr = text('', { placeholder: 'Attribution (required by most providers)' });
    const maxz = num(19, { min: 1, max: 24 });
    const list = customBasemaps();
    setKids(body,
      section('Mapbox',
        h('p', { class: 'hint' }, 'Mapbox basemaps need a free access token from account.mapbox.com (Tokens page). Use a public token restricted to your GitHub Pages URL. The token is stored only in this browser.'),
        field('Access token', tok),
        h('div', { class: 'bm-checks' }, checks.map(({ s, el }) => h('label', { class: 'check small' }, el, s.name))),
        btn('Add selected Mapbox basemaps', async () => {
          const t = tok.value.trim();
          if (!/^pk\./.test(t)) return toast('Paste a public Mapbox token (it starts with “pk.”).', 'error');
          const testUrl = `https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/256/{z}/{x}/{y}?access_token=${t}`;
          if (!(await testTile(testUrl))) return toast('Mapbox did not accept the token (or the network is blocked). Check the token and its URL restrictions.', 'error');
          try { localStorage.setItem(TOKEN_KEY, t); } catch { /* */ }
          const keep = customBasemaps().filter((b) => !b.id.startsWith('mapbox-'));
          const add = checks.filter((c) => c.el.checked).map(({ s }) => ({
            id: `mapbox-${s.id}`, name: s.name, group: 'Mapbox', maxzoom: 22, tileSize: 256,
            tiles: [`https://api.mapbox.com/styles/v1/mapbox/${s.id}/tiles/256/{z}/{x}/{y}@2x?access_token=${t}`],
            attribution: '© Mapbox © OpenStreetMap contributors · Improve this map: mapbox.com/map-feedback',
          }));
          saveCustomBasemaps([...keep, ...add]);
          toast(`${add.length} Mapbox basemap(s) added to the gallery.`, 'ok');
          if (add[0]) setBasemap(add[0].id);
          draw();
        }, 'btn small primary')),
      section('Custom XYZ tile service',
        row(field('Name', name), field('Max zoom', maxz)),
        field('Tile URL template', url, 'Use {z}, {x}, {y} placeholders (and {s} for subdomains a/b/c). WMTS / ArcGIS tile URLs with {z}/{y}/{x} work too.'),
        field('Attribution', attr),
        btn('Test & add', async () => {
          let u = url.value.trim();
          if (!/^https:\/\/.+\{z\}.+\{[xy]\}.+\{[xy]\}/.test(u)) return toast('Enter an https URL containing {z}, {x} and {y}.', 'error');
          const tiles = u.includes('{s}') ? ['a', 'b', 'c'].map((s) => u.replace('{s}', s)) : [u];
          if (!(await testTile(tiles[0]))) return toast('A test tile could not be loaded (wrong URL, no CORS, or offline).', 'error');
          const id = `xyz-${Date.now()}`;
          saveCustomBasemaps([...customBasemaps(), { id, name: name.value.trim() || 'Custom basemap', tiles, attribution: attr.value.trim(), maxzoom: +maxz.value || 19, group: 'My basemaps' }]);
          setBasemap(id);
          toast('Basemap added.', 'ok');
          draw();
        }, 'btn small primary')),
      section(`My basemaps (${list.length})`,
        list.length ? table(['Name', 'Group', ''], list.map((b) => [b.name, b.group || 'My basemaps', h('span', { class: 'row' },
          btn('Use', () => setBasemap(b.id), 'link-btn'),
          btn('Remove', () => { saveCustomBasemaps(customBasemaps().filter((x) => x.id !== b.id)); if (state.basemap === b.id) setBasemap('esri-imagery'); draw(); }, 'link-btn'))]))
          : h('p', { class: 'hint' }, 'None yet.')));
  };
  draw();
  openModal('Basemap manager', body, { wide: true });
}
