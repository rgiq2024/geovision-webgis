// Entry of GeoVision Railway (stand-alone single-file HTML).
import { map, setBasemap } from './rail-map.js';
import { railTab, startRailway, railState } from '../../js/railway.js';
const panel = document.getElementById('panel');
panel.append(railTab());
map.on('load', () => { setBasemap('dark'); startRailway({ fit: false }); });
document.querySelectorAll('[data-bm]').forEach((b) => b.addEventListener('click', () => {
  setBasemap(b.dataset.bm);
  document.querySelectorAll('[data-bm]').forEach((x) => x.classList.toggle('on', x === b));
}));
document.getElementById('toggle-panel').addEventListener('click', () => document.body.classList.toggle('panel-closed'));
window.GVRail = { map, state: railState };
