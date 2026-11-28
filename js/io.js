// Import & export of vector / raster data and web services.
import { h, toast, runTask, readFileAs, parseCSV, toCSV, autoType, download, slug, pickFile } from './util.js';
import { addVectorLayer, addRasterLayer, addTileLayer, getLayer, selectedFeatures } from './layers.js';
import { readGeoTIFFBuffer, ensureProj, sampledPercentiles, encodeGeoTIFF, resolutionNote } from './raster.js';
import { openModal, field, select, text, btn } from './ui.js';
import { state } from './map.js';

const MAX_FILE_MB = 300;
const EXT_OK = ['geojson', 'json', 'zip', 'kml', 'kmz', 'gpx', 'csv', 'tsv', 'txt', 'tif', 'tiff'];

export async function importFiles(files) {
  for (const file of files) {
    const ext = file.name.split('.').pop().toLowerCase();
    if (!EXT_OK.includes(ext)) {
      toast(`Unsupported file type ".${ext}" (${file.name}). Supported: ${EXT_OK.join(', ')}. GeoPackage and JPEG2000 need the optional backend.`, 'error');
      continue;
    }
    if (file.size > MAX_FILE_MB * 1024 * 1024) { toast(`${file.name} is larger than ${MAX_FILE_MB} MB.`, 'error'); continue; }
    await runTask(`Import ${file.name}`, () => importOne(file, ext));
  }
}

async function importOne(file, ext) {
  const base = file.name.replace(/\.[^.]+$/, '');
  const meta = { source: `File: ${file.name}`, sizeKB: Math.round(file.size / 1024) };
  if (ext === 'geojson' || ext === 'json') {
    const gj = JSON.parse(await readFileAs(file));
    return addVectorLayer(await reprojectGeoJSON(gj), base, meta);
  }
  if (ext === 'zip') {
    const out = await shp(await readFileAs(file, 'buffer'));
    const list = Array.isArray(out) ? out : [out];
    list.forEach((fc) => addVectorLayer(fc, fc.fileName || base, { ...meta, crs: 'EPSG:4326 (reprojected from .prj)' }));
    return;
  }
  if (ext === 'kml') return addVectorLayer(toGeoJSON.kml(xml(await readFileAs(file))), base, meta);
  if (ext === 'gpx') return addVectorLayer(toGeoJSON.gpx(xml(await readFileAs(file))), base, meta);
  if (ext === 'kmz') {
    const zip = await JSZip.loadAsync(await readFileAs(file, 'buffer'));
    const kmlFile = Object.values(zip.files).find((f) => f.name.toLowerCase().endsWith('.kml'));
    if (!kmlFile) throw new Error('No .kml document found inside the KMZ.');
    return addVectorLayer(toGeoJSON.kml(xml(await kmlFile.async('text'))), base, meta);
  }
  if (['csv', 'tsv', 'txt'].includes(ext)) return addVectorLayer(csvToGeoJSON(await readFileAs(file), ext === 'tsv' ? '\t' : undefined), base, meta);
  if (ext === 'tif' || ext === 'tiff') return importGeoTIFF(await readFileAs(file, 'buffer'), base, meta);
  return null;
}

function xml(t) {
  const d = new DOMParser().parseFromString(t, 'text/xml');
  if (d.querySelector('parsererror')) throw new Error('The file is not valid XML.');
  return d;
}

export async function importGeoTIFF(buf, name, meta = {}) {
  const r = await readGeoTIFFBuffer(buf);
  const keys = Object.keys(r.bands);
  let render;
  if (keys.length >= 3) {
    const st = keys.slice(0, 3).map((k) => sampledPercentiles(r.bands[k]));
    render = { mode: 'rgb', r: keys[0], g: keys[1], b: keys[2], min: st.map((s) => s[0]), max: st.map((s) => s[1]), gamma: 1 };
  } else {
    const [lo, hi] = sampledPercentiles(r.bands[keys[0]]);
    render = { mode: 'single', band: keys[0], ramp: 'viridis', min: lo, max: hi };
  }
  return addRasterLayer({ name, grid: r.grid, bands: r.bands, render, meta: { ...meta, ...r.info, pixelSize: resolutionNote(r.grid), kind: 'Imported raster' } });
}

// ------------------------------------------------------------------ CSV
export function csvToGeoJSON(textIn, delim) {
  const rows = parseCSV(textIn, delim);
  if (rows.length < 2) throw new Error('The CSV has no data rows.');
  const head = rows[0].map((s) => s.trim());
  const find = (names) => head.findIndex((c) => names.includes(c.toLowerCase()));
  const la = find(['lat', 'latitude', 'y', 'lat_dd', 'ycoord']);
  const lo = find(['lon', 'lng', 'long', 'longitude', 'x', 'lon_dd', 'xcoord']);
  const wkt = find(['wkt', 'geometry', 'geom', 'the_geom']);
  if ((la < 0 || lo < 0) && wkt < 0) throw new Error(`No coordinate columns found. Name them lat/lon (or latitude/longitude, x/y), or provide a WKT column. Found: ${head.join(', ')}`);
  const feats = [];
  let bad = 0;
  for (const r of rows.slice(1)) {
    const props = Object.fromEntries(head.map((k, i) => [k, autoType(r[i])]));
    let geometry = null;
    if (wkt >= 0 && r[wkt]) geometry = parseWKT(r[wkt]);
    else {
      const y = parseFloat(r[la]), x = parseFloat(r[lo]);
      if (Number.isFinite(x) && Number.isFinite(y) && Math.abs(y) <= 90 && Math.abs(x) <= 180) geometry = { type: 'Point', coordinates: [x, y] };
    }
    if (geometry) feats.push({ type: 'Feature', properties: props, geometry }); else bad++;
  }
  if (bad) toast(`${bad} row(s) had missing or invalid coordinates and were skipped.`, 'warn');
  return { type: 'FeatureCollection', features: feats };
}

export function parseWKT(w) {
  const s = String(w).trim().replace(/^SRID=\d+;/i, '');
  const m = /^(\w+)\s*(?:ZM|Z|M)?\s*(\(.*\))$/is.exec(s);
  if (!m) return null;
  const src = m[2];
  let i = 0;
  const coord = (b) => b.trim().split(/\s+/).slice(0, 2).map(Number);
  const node = () => {
    i++; // skip '('
    const items = [];
    let buf = '';
    while (i < src.length) {
      const c = src[i];
      if (c === '(') items.push(node());
      else if (c === ')') { i++; if (buf.trim()) items.push(coord(buf)); return items; }
      else if (c === ',') { if (buf.trim()) items.push(coord(buf)); buf = ''; i++; }
      else { buf += c; i++; }
    }
    throw new Error('Unbalanced parentheses in WKT');
  };
  const t = node();
  switch (m[1].toUpperCase()) {
    case 'POINT': return { type: 'Point', coordinates: t[0] };
    case 'LINESTRING': return { type: 'LineString', coordinates: t };
    case 'POLYGON': return { type: 'Polygon', coordinates: t };
    case 'MULTIPOINT': return { type: 'MultiPoint', coordinates: t.map((p) => (Array.isArray(p[0]) ? p[0] : p)) };
    case 'MULTILINESTRING': return { type: 'MultiLineString', coordinates: t };
    case 'MULTIPOLYGON': return { type: 'MultiPolygon', coordinates: t };
    default: return null;
  }
}

export function toWKT(g) {
  const pt = (c) => `${c[0]} ${c[1]}`;
  const ls = (a) => `(${a.map(pt).join(', ')})`;
  const pg = (p) => `(${p.map(ls).join(', ')})`;
  switch (g?.type) {
    case 'Point': return `POINT (${pt(g.coordinates)})`;
    case 'LineString': return `LINESTRING ${ls(g.coordinates)}`;
    case 'Polygon': return `POLYGON ${pg(g.coordinates)}`;
    case 'MultiPoint': return `MULTIPOINT ${ls(g.coordinates)}`;
    case 'MultiLineString': return `MULTILINESTRING (${g.coordinates.map(ls).join(', ')})`;
    case 'MultiPolygon': return `MULTIPOLYGON (${g.coordinates.map(pg).join(', ')})`;
    default: return '';
  }
}

// ------------------------------------------------------------------ CRS for GeoJSON
export async function reprojectGeoJSON(gj) {
  const name = gj?.crs?.properties?.name;
  if (!name) return gj;
  const m = /EPSG:{1,2}(\d+)/i.exec(name);
  if (!m || +m[1] === 4326 || /CRS84/i.test(name)) return gj;
  const src = await ensureProj(+m[1]);
  const out = JSON.parse(JSON.stringify(gj));
  turf.coordEach(out, (c) => { const p = proj4(src, 'EPSG:4326', [c[0], c[1]]); c[0] = p[0]; c[1] = p[1]; });
  delete out.crs;
  toast(`Reprojected from ${src} to WGS84.`, 'info');
  return out;
}

// ------------------------------------------------------------------ URL / services
export async function loadGeoJSONUrl(url, name, meta = {}) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status} loading ${url}`);
  const gj = await r.json();
  return addVectorLayer(await reprojectGeoJSON(gj), name, { source: url, ...meta });
}

export function addServiceDialog() {
  const types = [
    { value: 'xyz', label: 'XYZ tiles ({z}/{x}/{y})' },
    { value: 'wms', label: 'WMS (GetMap)' },
    { value: 'wmts', label: 'WMTS (REST template)' },
    { value: 'arcgis', label: 'ArcGIS REST MapServer (cached tiles)' },
    { value: 'arcgis-fs', label: 'ArcGIS REST FeatureServer layer' },
    { value: 'ogcapi', label: 'OGC API – Features collection' },
    { value: 'geojson', label: 'GeoJSON URL' },
    { value: 'cog', label: 'Cloud Optimized GeoTIFF URL' },
  ];
  let type = 'xyz';
  const url = text('', { placeholder: 'https://…' });
  const layerName = text('', { placeholder: 'Layer name' });
  const wmsLayers = text('', { placeholder: 'WMS layer name(s), comma-separated' });
  const help = h('small', { class: 'hint' });
  const wmsField = field('WMS layers', wmsLayers);
  const upd = () => {
    wmsField.hidden = type !== 'wms';
    help.textContent = {
      xyz: 'Template with {z}, {x}, {y}. Example: https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      wms: 'Base URL of the WMS endpoint (without query string). Requests EPSG:3857 PNG tiles.',
      wmts: 'RESTful template with {z}/{y}/{x} (TileMatrix/TileRow/TileCol) in GoogleMapsCompatible matrix set.',
      arcgis: 'e.g. https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer',
      'arcgis-fs': 'e.g. …/FeatureServer/0 — first 2000 features are loaded as GeoJSON.',
      ogcapi: 'Collection URL, e.g. https://demo.pygeoapi.io/master/collections/lakes',
      geojson: 'Any CORS-enabled GeoJSON URL.',
      cog: 'CORS-enabled COG. Only the part covering the current view is read.',
    }[type];
  };
  upd();
  openModal('Add data from URL / web service', h('div', null,
    field('Service type', select(types, type, (v) => { type = v; upd(); })),
    field('URL', url), help, wmsField, field('Layer name', layerName)), {
    actions: [{ label: 'Cancel', run: (c) => c() }, {
      label: 'Add layer', primary: true, run: (c) => {
        const u = url.value.trim();
        if (!/^https?:\/\//.test(u)) return toast('Enter a full http(s) URL.', 'error');
        c();
        const nm = layerName.value.trim() || u.split('/').filter(Boolean).pop().split('?')[0] || 'Service';
        runTask(`Add ${type.toUpperCase()} layer`, () => addService(type, u, nm, wmsLayers.value.trim()));
      },
    }],
  });
}

export async function addService(type, u, name, wmsLyr) {
  if (type === 'xyz' || type === 'wmts') return addTileLayer({ name, tiles: [u.replace('{TileMatrix}', '{z}').replace('{TileRow}', '{y}').replace('{TileCol}', '{x}')] });
  if (type === 'wms') {
    if (!wmsLyr) throw new Error('Enter at least one WMS layer name.');
    const base = u.split('?')[0];
    return addTileLayer({ name, tiles: [`${base}?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=${encodeURIComponent(wmsLyr)}&STYLES=&FORMAT=image/png&TRANSPARENT=true&CRS=EPSG:3857&WIDTH=256&HEIGHT=256&BBOX={bbox-epsg-3857}`] });
  }
  if (type === 'arcgis') return addTileLayer({ name, tiles: [`${u.replace(/\/$/, '')}/tile/{z}/{y}/{x}`] });
  if (type === 'arcgis-fs') return loadGeoJSONUrl(`${u.replace(/\/$/, '')}/query?where=1%3D1&outFields=*&outSR=4326&f=geojson&resultRecordCount=2000`, name);
  if (type === 'ogcapi') return loadGeoJSONUrl(`${u.replace(/\/$/, '')}/items?f=json&limit=1000`, name);
  if (type === 'geojson') return loadGeoJSONUrl(u, name);
  if (type === 'cog') {
    const { map } = await import('./map.js');
    const { readCOGWindow } = await import('./stac.js');
    return readCOGWindow(u, name, map);
  }
  return null;
}

// ------------------------------------------------------------------ export
function stripFid(features) {
  return features.map((f) => { const p = { ...f.properties }; delete p._fid; return { type: 'Feature', properties: p, geometry: f.geometry }; });
}

export function exportVector(l, format, onlySelected = false) {
  let feats = onlySelected ? selectedFeatures() : l.geojson.features;
  if (onlySelected && state.selection.layerId !== l.id) feats = [];
  if (!feats.length) return toast(onlySelected ? 'No selected features in this layer.' : 'Layer has no features.', 'warn');
  feats = stripFid(feats);
  const name = slug(l.name);
  if (format === 'geojson') return download(`${name}.geojson`, JSON.stringify({ type: 'FeatureCollection', features: feats }), 'application/geo+json');
  if (format === 'csv') {
    const fields = [...new Set(feats.flatMap((f) => Object.keys(f.properties)))];
    const rows = [[...fields, 'WKT'], ...feats.map((f) => [...fields.map((k) => { const v = f.properties[k]; return typeof v === 'object' && v ? JSON.stringify(v) : v; }), toWKT(f.geometry)])];
    return download(`${name}.csv`, toCSV(rows), 'text/csv');
  }
  if (format === 'kml' || format === 'kmz') {
    const kml = toKML(feats, l.name);
    if (format === 'kml') return download(`${name}.kml`, kml, 'application/vnd.google-earth.kml+xml');
    const zip = new JSZip();
    zip.file('doc.kml', kml);
    return zip.generateAsync({ type: 'blob' }).then((b) => download(`${name}.kmz`, b));
  }
  if (format === 'gpx') return download(`${name}.gpx`, toGPX(feats, l.name), 'application/gpx+xml');
  return toast(`Unsupported export format ${format}.`, 'error');
}

const esc = (s) => String(s ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
function toKML(feats, name) {
  const c = (a) => a.map((p) => `${p[0]},${p[1]}`).join(' ');
  const geom = (g) => {
    switch (g.type) {
      case 'Point': return `<Point><coordinates>${c([g.coordinates])}</coordinates></Point>`;
      case 'LineString': return `<LineString><coordinates>${c(g.coordinates)}</coordinates></LineString>`;
      case 'Polygon': return `<Polygon>${g.coordinates.map((r, i) => `<${i ? 'innerBoundaryIs' : 'outerBoundaryIs'}><LinearRing><coordinates>${c(r)}</coordinates></LinearRing></${i ? 'innerBoundaryIs' : 'outerBoundaryIs'}>`).join('')}</Polygon>`;
      case 'MultiPoint': return `<MultiGeometry>${g.coordinates.map((p) => geom({ type: 'Point', coordinates: p })).join('')}</MultiGeometry>`;
      case 'MultiLineString': return `<MultiGeometry>${g.coordinates.map((p) => geom({ type: 'LineString', coordinates: p })).join('')}</MultiGeometry>`;
      case 'MultiPolygon': return `<MultiGeometry>${g.coordinates.map((p) => geom({ type: 'Polygon', coordinates: p })).join('')}</MultiGeometry>`;
      default: return '';
    }
  };
  const pm = feats.map((f) => {
    const p = f.properties;
    const nm = p.name ?? p.NAME ?? p.Name ?? '';
    const ext = Object.entries(p).map(([k, v]) => `<Data name="${esc(k)}"><value>${esc(v)}</value></Data>`).join('');
    return `<Placemark><name>${esc(nm)}</name><ExtendedData>${ext}</ExtendedData>${geom(f.geometry)}</Placemark>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${esc(name)}</name>\n${pm}\n</Document></kml>`;
}
function toGPX(feats, name) {
  const wpts = [], trks = [];
  for (const f of feats) {
    const nm = esc(f.properties.name ?? f.properties.NAME ?? '');
    const g = f.geometry;
    if (g.type === 'Point') wpts.push(`<wpt lat="${g.coordinates[1]}" lon="${g.coordinates[0]}"><name>${nm}</name></wpt>`);
    else if (g.type === 'LineString' || g.type === 'MultiLineString') {
      const segs = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
      trks.push(`<trk><name>${nm}</name>${segs.map((s) => `<trkseg>${s.map((p) => `<trkpt lat="${p[1]}" lon="${p[0]}"/>`).join('')}</trkseg>`).join('')}</trk>`);
    }
  }
  if (!wpts.length && !trks.length) toast('GPX supports points and lines only; polygons were skipped.', 'warn');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="GeoVision" xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>${esc(name)}</name></metadata>${wpts.join('')}${trks.join('')}</gpx>`;
}

export function exportRaster(l, format) {
  const name = slug(l.name);
  if (format === 'png') {
    const a = h('a', { href: l.url, download: `${name}.png` });
    a.click();
    return;
  }
  const bandNames = Object.keys(l.bands);
  const band = l.render.band || bandNames[0];
  if (bandNames.length > 1 && format === 'geotiff') toast(`GeoTIFF export writes one band ("${band}"). Choose the band under Rendering → single band to export another.`, 'info');
  const buf = encodeGeoTIFF(l.bands[band], l.grid, -9999);
  download(`${name}.tif`, new Blob([buf], { type: 'image/tiff' }));
  toast(`Exported ${name}.tif — Float32, ${l.grid.crs}, NoData −9999, ${l.grid.width}×${l.grid.height}.`, 'ok');
}

export function exportDialog(layerId) {
  const l = getLayer(layerId || state.activeLayerId);
  if (!l) return toast('Select a layer to export.', 'warn');
  if (l.kind === 'vector') {
    let fmt = 'geojson', sel = false;
    openModal(`Export “${l.name}”`, h('div', null,
      field('Format', select([{ value: 'geojson', label: 'GeoJSON' }, { value: 'kml', label: 'KML' }, { value: 'kmz', label: 'KMZ' }, { value: 'csv', label: 'CSV (attributes + WKT)' }, { value: 'gpx', label: 'GPX (points, lines)' }], fmt, (v) => { fmt = v; })),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (e) => { sel = e.target.checked; } }), 'Selected features only'),
      h('p', { class: 'hint' }, 'Coordinates are exported in WGS84 (EPSG:4326). Shapefile and GeoPackage export are available with the optional Python backend (see docs/ROADMAP.md).')), {
      actions: [{ label: 'Cancel', run: (c) => c() }, { label: 'Export', primary: true, run: (c) => { c(); exportVector(l, fmt, sel); } }],
    });
  } else if (l.kind === 'raster') {
    let fmt = 'geotiff';
    openModal(`Export “${l.name}”`, h('div', null,
      field('Format', select([{ value: 'geotiff', label: 'GeoTIFF (Float32, analysis values)' }, { value: 'png', label: 'PNG (rendered visualization)' }], fmt, (v) => { fmt = v; })),
      h('p', { class: 'hint' }, `CRS ${l.grid.crs}, ${l.grid.width} × ${l.grid.height} px. PNG is a visualization only; use GeoTIFF for scientific values.`)), {
      actions: [{ label: 'Cancel', run: (c) => c() }, { label: 'Export', primary: true, run: (c) => { c(); exportRaster(l, fmt); } }],
    });
  } else toast('Tile service layers cannot be exported; export the map instead.', 'info');
}

export async function importDialog() {
  const files = await pickFile('.geojson,.json,.zip,.kml,.kmz,.gpx,.csv,.tsv,.txt,.tif,.tiff', true);
  if (files.length) importFiles(files);
}

export { btn };
