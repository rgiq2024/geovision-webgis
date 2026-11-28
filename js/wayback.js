// Esri World Imagery Wayback helpers: release catalogue, "which imagery
// versions exist at this place" (tilemap walk, as used by Esri's Wayback app)
// and per-location acquisition metadata (date, provider, resolution).
import { map } from './map.js';

export const WAYBACK_CONFIG = 'https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json';
const TILEMAP = 'https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tilemap';
export const WAYBACK_ATTR = 'Esri World Imagery Wayback — Esri, Maxar, Earthstar Geographics, and the GIS User Community';
let releases = null;

/** All releases, oldest first: { release, date, url (XYZ template), metaUrl }. */
export async function loadWayback() {
  if (releases) return releases;
  const r = await fetch(WAYBACK_CONFIG);
  if (!r.ok) throw new Error(`Wayback catalogue: HTTP ${r.status}`);
  const j = await r.json();
  releases = Object.entries(j).map(([rel, v]) => ({
    release: +rel,
    date: (String(v.itemTitle).match(/\d{4}-\d{2}-\d{2}/) || [''])[0],
    url: String(v.itemURL).replace('{release}', rel).replace('{level}', '{z}').replace('{row}', '{y}').replace('{col}', '{x}'),
    metaUrl: v.metadataLayerUrl || '',
  })).filter((w) => w.date).sort((a, b) => a.date.localeCompare(b.date));
  return releases;
}
export const tileXY = (lng, lat, z) => {
  const n = 2 ** z, la = Math.max(-85.05, Math.min(85.05, lat)) * Math.PI / 180;
  return [Math.floor(((lng + 180) / 360) * n), Math.floor(((1 - Math.log(Math.tan(la) + 1 / Math.cos(la)) / Math.PI) / 2) * n)];
};

/**
 * Distinct imagery versions at a location (newest first). Walks back from the
 * latest release: the tilemap says which release actually holds the tile, then
 * we continue from the release before it — so only real changes are listed.
 */
export async function versionsAt(lng, lat, z = 16, max = 40) {
  const all = await loadWayback();
  const [x, y] = tileXY(lng, lat, z);
  const byRel = new Map(all.map((w, i) => [w.release, i]));
  const out = [];
  let i = all.length - 1;
  while (i >= 0 && out.length < max) {
    const w = all[i];
    let sel = w.release;
    try {
      const r = await fetch(`${TILEMAP}/${w.release}/${z}/${y}/${x}`);
      const t = await r.json();
      if (t?.data && t.data[0] === 0) break; // no imagery tile at this level in this (or older) release
      if (Array.isArray(t?.select) && t.select.length) sel = t.select[0];
    } catch { /* tilemap unavailable: fall back to stepping one release */ }
    const k = byRel.has(sel) ? byRel.get(sel) : i;
    const v = all[k];
    if (!out.some((o) => o.release === v.release)) out.push({ ...v, tile: v.url.replace('{z}', z).replace('{y}', y).replace('{x}', x) });
    i = Math.min(k, i) - 1;
  }
  return out;
}

/** Acquisition metadata for a release at a point (best effort; returns {} when unavailable). */
export async function metadataAt(w, lng, lat, zoom = map?.getZoom?.() ?? 16) {
  if (!w.metaUrl) return {};
  const layerId = Math.max(0, Math.min(13, 23 - Math.round(zoom)));
  const q = new URLSearchParams({ f: 'json', where: '1=1', outFields: 'SRC_DATE2,NICE_DESC,SRC_DESC,SAMP_RES,SRC_ACC,NICE_NAME', returnGeometry: 'false',
    geometry: JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }), geometryType: 'esriGeometryPoint', spatialRel: 'esriSpatialRelIntersects' });
  for (const id of [layerId, 0]) {
    try {
      const r = await fetch(`${w.metaUrl.replace(/\/$/, '')}/${id}/query?${q}`);
      const a = (await r.json())?.features?.[0]?.attributes;
      if (a) return { acquired: a.SRC_DATE2 ? new Date(a.SRC_DATE2).toISOString().slice(0, 10) : '', provider: a.NICE_DESC || a.SRC_DESC || '', resolution: a.SAMP_RES ?? null, accuracy: a.SRC_ACC ?? null };
    } catch { /* try next */ }
  }
  return {};
}
