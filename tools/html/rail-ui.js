// Stand-alone Railway app: replacements for GeoVision's ui.js, layers.js and project.js.
import { h, download, toast } from '../../js/util.js';
export const btn = (label, onclick, cls = 'btn', attrs = {}) => h('button', { class: cls, type: 'button', onclick, ...attrs }, label);
export function showTab() {}
/** “… → layer” in the stand-alone app saves a GeoJSON file instead (open it in GeoVision, QGIS, etc.). */
export function addVectorLayer(fc, name) {
  const file = `${String(name).replace(/[^\w.-]+/g, '_').replace(/_+/g, '_')}.geojson`;
  download(file, JSON.stringify(fc), 'application/geo+json');
  setTimeout(() => toast(`Saved ${file} — open it in GeoVision, QGIS or any GIS.`, 'ok'), 50);
  return { name, geojson: fc };
}
export function addHistory() {}
