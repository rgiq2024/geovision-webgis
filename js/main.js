// Application entry point: wires the map, panels, commands, menus, toolbar,
// keyboard shortcuts, theme and drag & drop import.
import { APP, INDICES } from './config.js';
import { map, state, initMap, setBasemap, stepExtent } from './map.js';
import { $, h, bus, toast, runTask } from './util.js';
import {
  registerCommand, runCommand, buildMenubar, buildToolbar, openPalette, showTab, closePanel, openModal, commands, setToolActive, table,
} from './ui.js';
import { initDraw, drawFeature, measure, clearMeasure, drawAOI, setAOI, selectByRectangle, cancelSketch, sketchActive, drawOpts } from './draw.js';
import { undo, redo, clearSelection, getLayer } from './layers.js';
import { importFiles, importDialog, addServiceDialog, exportDialog, loadGeoJSONUrl } from './io.js';
import { catalogManager, clearFootprints } from './stac.js';
import { openStacPanel } from './eo.js';
import { initMapControls } from './mapctl.js';
import { openDashboard } from './dashboard.js';
import { openChartBuilder } from './graphs.js';
import { openNetwork } from './network.js';
import { openGeofence } from './geofence.js';
import { toggleLeft, toggleRight, initPanelToggles } from './ui.js';
import { saveProjectDialog, openProjectFile, newProject, projectProperties, addBookmark, loadProject } from './project.js';
import { openIndexLab, openChangeLab, openTimeSeries, openLST, openVHI } from './rs.js';
import { openRasterCalculator, openReclassify, openFocal, openZonalStats, openClassification } from './rastertools.js';
import { openDroughtLab } from './drought.js';
import { TOOLS, openTool, openSelectByLocation, openQueryBuilder, openToolbox } from './analysis.js';
import { openAttributeTable } from './attr.js';
import { openProperties } from './props.js';
import { initPanels } from './panels.js';
import { toggle3D, terrainPanel, elevationProfile, openDEMAnalysis } from './terrain.js';
import { openLayout, exportMapImage } from './layout.js';
import { openReport } from './report.js';
import { initSearch, openCRSTool } from './search.js';
import { DEFAULT_BASEMAP } from './config.js';
import { basemapById } from './map.js';
import { P } from './icons.js';
import { openBasemapManager } from './basemaps.js';
import { openCompare } from './compare.js';
import { openTimeline } from './timeline.js';
import { openStoryBuilder, newStory, previewStory, publishStory, storyFromBookmarks } from './story.js';
import { initAutosave, openAutosave, setAutosave, autosaveOn, saveNow } from './autosave.js';
import { openGeoref } from './georef.js';
import { initUX, openWelcome, openAppearance } from './ux.js';
import { openDetect } from './detect.js';
import { importModel } from './models3d.js';
import { initMapMenu } from './mapmenu.js';
import { openHelp, startScreenTour, printGuide } from './help.js';
import { shareMap, shareDialog, applyViewHash } from './qr.js';
import { openClipImagery } from './clipimg.js';
import { openFavourites, renderFavBar } from './ui.js';

// ------------------------------------------------------------------ theme
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  bus.emit('theme', t);
  try { localStorage.setItem('gv-theme', t); } catch { /* private mode */ }
}
function initTheme() {
  let t = null;
  try { t = localStorage.getItem('gv-theme'); } catch { t = null; }
  applyTheme(t || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  $('#btn-theme').addEventListener('click', () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
}

// ------------------------------------------------------------------ icons (inline SVG, stroke = currentColor)
const I = (d) => `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  pointer: I('<path d="M5.5 3.5l12.5 7-5.6 1.6 3.3 5.9-2.4 1.3-3.3-5.9-4.5 3.8z"/>'),
  select: I('<path d="M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3"/><path d="M10 10l7 3-3 1-1 3z"/>'),
  back: I('<path d="M9 14l-5-5 5-5"/><path d="M4 9h11a5 5 0 010 10h-2"/>'),
  fwd: I('<path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 000 10h2"/>'),
  point: I('<path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0113 0c0 4.8-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>'),
  line: I('<circle cx="5" cy="18" r="1.8"/><circle cx="11" cy="8" r="1.8"/><circle cx="19" cy="14" r="1.8"/><path d="M6.2 16.6l3.6-7M12.6 9l5 3.9"/>'),
  polygon: I('<path d="M6 7l7-3 7 6-3 9H6z"/><circle cx="6" cy="7" r="1.5" fill="currentColor"/><circle cx="13" cy="4" r="1.5" fill="currentColor"/><circle cx="20" cy="10" r="1.5" fill="currentColor"/><circle cx="17" cy="19" r="1.5" fill="currentColor"/><circle cx="6" cy="19" r="1.5" fill="currentColor"/>'),
  rect: I('<rect x="4" y="6" width="16" height="12" rx="1.5"/><circle cx="4" cy="6" r="1.4" fill="currentColor"/><circle cx="20" cy="18" r="1.4" fill="currentColor"/>'),
  circle: I('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><path d="M12 12h8"/>'),
  undo: I('<path d="M3 7v5h5"/><path d="M3.5 12A8 8 0 1112 20"/>'),
  redo: I('<path d="M21 7v5h-5"/><path d="M20.5 12A8 8 0 1012 20"/>'),
  ruler: I('<path d="M3.5 16.5l13-13 4 4-13 13z"/><path d="M7.5 12.5l2 2M10.5 9.5l1.5 1.5M13.5 6.5l2 2"/>'),
  area: I('<path d="M4 18L7 5l12 3-2 11z"/><path d="M4 18l13 1" stroke-dasharray="2 2"/><path d="M9 11h5v4H9z" opacity=".55"/>'),
  clear: I('<path d="M19 20H8.5L4 15.5a1.5 1.5 0 010-2.1L12.4 5a1.5 1.5 0 012.1 0l5 5a1.5 1.5 0 010 2.1L12 19.6"/><path d="M8 10l6 6"/>'),
  aoi: I('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/><path d="M9 9h6v6H9z" stroke-dasharray="2 2"/>'),
  sat: I('<rect x="9.5" y="9.5" width="5" height="5" rx="1" transform="rotate(45 12 12)"/><path d="M8.5 8.5L4.5 4.5M3 7l4-4M15.5 15.5l4 4M17 21l4-4"/><path d="M15 6.5a3 3 0 012.5 2.5M15 3.5a6 6 0 015.5 5.5"/>'),
  leaf: I('<path d="M20 4C9 4 4 9 4 16c0 1.5.3 2.8.8 4"/><path d="M20 4c0 9-4.5 14-11 14-1.6 0-3-.3-4.2-.8"/><path d="M4.8 20C7 15 11 11 16 8"/>'),
  table: I('<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5v10"/>'),
  analysis: I('<circle cx="8" cy="9" r="4.5"/><circle cx="15.5" cy="14.5" r="5"/><path d="M11.8 11.6a4.5 4.5 0 01-.9 2" />'),
  cube: I('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>'),
  profile: I('<path d="M3 18l5-7 4 4 3-6 6 8"/><path d="M3 21h18"/>'),
  print: I('<path d="M7 8V3.5h10V8"/><rect x="3.5" y="8" width="17" height="8.5" rx="1.5"/><path d="M7 14h10v6.5H7z"/><circle cx="17" cy="11" r=".6" fill="currentColor"/>'),
  panelL: I('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/><path d="M5.5 8h1.5M5.5 11h1.5" opacity=".6"/>'),
  panelR: I('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/><path d="M17 8h1.5M17 11h1.5" opacity=".6"/>'),
  dash: I('<rect x="3" y="3" width="8" height="10" rx="1.5"/><rect x="13" y="3" width="8" height="6" rx="1.5"/><rect x="13" y="11" width="8" height="10" rx="1.5"/><rect x="3" y="15" width="8" height="6" rx="1.5"/>'),
  chart: I('<path d="M4 20h16"/><rect x="5.5" y="11" width="3" height="7" rx=".8"/><rect x="10.5" y="6" width="3" height="12" rx=".8"/><rect x="15.5" y="13" width="3" height="5" rx=".8"/>'),
  network: I('<circle cx="5" cy="6" r="2"/><circle cx="19" cy="6" r="2"/><circle cx="12" cy="18" r="2"/><circle cx="12" cy="10" r="2"/><path d="M6.7 7l3.6 2M17.3 7l-3.6 2M12 12v4"/>'),
  geofence: I('<path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0113 0c0 4.8-6.5 11-6.5 11z"/><path d="M3 21h18" stroke-dasharray="2 2"/><circle cx="12" cy="10" r="2.3"/>'),
  detect: I(P.detect), story: I(P.story), compare: I(P.compare), timeline: I(P.timeline), georef: I(P.georef), toolbox: I(P.gear2), phone: I(P.phone), qr: I(P.qr), train: I(P.train), vote: I(P.vote), ship: I(P.ship),
  report: I('<path d="M14 3H6.5A1.5 1.5 0 005 4.5v15A1.5 1.5 0 006.5 21h11a1.5 1.5 0 001.5-1.5V8z"/><path d="M14 3v5h5M8.5 17v-3M12 17v-6M15.5 17v-4"/>'),
};

// ------------------------------------------------------------------ commands
function registerAll() {
  const C = (menu, section, id, label, run, extra = {}) => registerCommand({ id, label, menu, section, run, ...extra });
  // Project
  C('Project', 'file', 'new-project', 'New project', newProject);
  C('Project', 'file', 'open-project', 'Open project…', openProjectFile, { keys: 'Ctrl+O' });
  C('Project', 'file', 'save-project', 'Save project…', saveProjectDialog, { keys: 'Ctrl+S' });
  C('Project', 'file', 'restore-project', 'Restore last saved project', () => {
    let j = null; try { j = localStorage.getItem('gv-last-project'); } catch { j = null; }
    if (!j) return toast('No project saved in this browser yet.', 'info');
    runTask('Restore project', async () => loadProject(JSON.parse(j)));
  });
  C('Project', 'autosave', 'autosave', 'Autosave & version history…', openAutosave, { keywords: 'autosave backup recover snapshot versions history restore' });
  C('Project', 'autosave', 'autosave-toggle', 'Turn autosave on / off', () => setAutosave(!autosaveOn()), { keywords: 'autosave' });
  C('Project', 'autosave', 'autosave-now', 'Save snapshot now', () => saveNow('manual').then(() => toast('Snapshot saved in this browser.', 'ok')), { icon: 'autosave' });
  C('Project', 'props', 'project-props', 'Project properties…', projectProperties);
  C('Project', 'props', 'bookmark', 'Bookmark current view', addBookmark, { keywords: 'save view' });
  // Data
  C('Data', 'import', 'import', 'Import data…', importDialog, { keywords: 'geojson shapefile kml gpx csv geotiff open file' });
  C('Data', 'import', 'add-service', 'Add web service (XYZ, WMS, WMTS, ArcGIS, OGC API, COG)…', addServiceDialog, { keywords: 'wms wmts wfs url layer' });
  C('Data', 'import', 'catalog', 'Open data catalog', () => showTab('catalog'));
  C('Data', 'export', 'export', 'Export active layer…', () => exportDialog(), { keywords: 'save download geojson kml csv geotiff' });
  C('Data', 'table', 'attr-table', 'Attribute table (active layer)', () => openAttributeTable(), { keys: 'Ctrl+T' });
  C('Data', 'table', 'layer-props', 'Layer properties / style (active layer)', () => openProperties(), { keywords: 'symbology style legend labels' });
  C('Data', 'draw', 'draw-point', 'Draw point', () => drawFeature('point'), { keywords: 'digitize edit add feature' });
  C('Data', 'draw', 'draw-line', 'Draw line', () => drawFeature('line'), { keywords: 'digitize edit' });
  C('Data', 'draw', 'draw-polygon', 'Draw polygon', () => drawFeature('polygon'), { keywords: 'digitize edit' });
  C('Data', 'draw', 'draw-rectangle', 'Draw rectangle', () => drawFeature('rectangle'));
  C('Data', 'draw', 'draw-circle', 'Draw circle', () => drawFeature('circle'));
  C('Data', 'draw', 'draw-freehand', 'Draw freehand', () => drawFeature('freehand'));
  C('Data', 'draw', 'draw-target', 'Set drawing target layer = active layer', () => {
    const l = getLayer(state.activeLayerId);
    if (!l || l.kind !== 'vector') return toast('Select a vector layer first.', 'warn');
    drawOpts.target = l.id; toast(`New drawings go to “${l.name}”.`, 'ok');
  });
  C('Data', 'draw', 'snap', 'Toggle vertex snapping', () => { drawOpts.snap = !drawOpts.snap; toast(`Snapping ${drawOpts.snap ? 'on' : 'off'}.`, 'info'); });
  C('Data', 'edit', 'undo', 'Undo edit', undo, { keys: 'Ctrl+Z' });
  C('Data', 'edit', 'redo', 'Redo edit', redo, { keys: 'Ctrl+Y' });
  // Analysis
  C('Analysis', 'select', 'query', 'Query builder / select by attribute…', () => openQueryBuilder(), { keywords: 'filter where sql attribute' });
  C('Analysis', 'select', 'select-location', 'Select by location…', openSelectByLocation, { keywords: 'spatial query intersect within' });
  C('Analysis', 'select', 'select-rect', 'Select by rectangle', selectByRectangle);
  C('Analysis', 'select', 'clear-selection', 'Clear selection', clearSelection);
  let sec = '';
  C('Geoprocessing', 'tbx', 'toolbox', 'Geoprocessing toolbox (all tools)…', openToolbox, { keywords: 'toolbox tools geoprocessing arcgis', icon: 'gear2' });
  const GP_TITLES = { geom: 'Geometry', sample: 'Grids & sampling', stats: 'Spatial statistics', surface: 'Surfaces, interpolation & raster', table: 'Attributes & raster values' };
  const SEC_ORDER = ['geom', 'sample', 'stats', 'surface', 'table'];
  const ordered = [...TOOLS.filter((t) => !t.menu), ...TOOLS.filter((t) => t.menu).sort((a, b) => SEC_ORDER.indexOf(a.section) - SEC_ORDER.indexOf(b.section))];
  for (const t of ordered) {
    if (t.menu) C(t.menu, t.section || 'gp', `tool-${t.id}`, `${t.name}…`, () => openTool(t.id), { keywords: `${t.keywords} ${t.group}`, sectionTitle: GP_TITLES[t.section] });
    else C(t.group === 'Data management' ? 'Tools' : 'Analysis', t.group === 'Data management' ? 'data' : `v-${(sec = 'tools')}`, `tool-${t.id}`, `${t.name}…`, () => openTool(t.id), { keywords: t.keywords });
  }
  C('Analysis', 'zonal', 'zonal', 'Zonal statistics…', openZonalStats, { keywords: 'district statistics mean per polygon' });
  C('Analysis', 'network', 'net-build', 'Network analysis — build network…', () => openNetwork('network'), { keywords: 'network graph roads topology' });
  C('Analysis', 'network', 'net-route', 'Shortest / fastest route…', () => openNetwork('route'), { keywords: 'network routing directions path dijkstra' });
  C('Analysis', 'network', 'net-service', 'Service area (isochrones)…', () => openNetwork('service'), { keywords: 'network catchment drive time isochrone reach' });
  C('Analysis', 'network', 'net-closest', 'Closest facility…', () => openNetwork('closest'), { keywords: 'network nearest hospital emergency' });
  C('Analysis', 'network', 'net-od', 'OD cost matrix…', () => openNetwork('od'), { keywords: 'network origin destination matrix' });
  C('Analysis', 'geofence', 'geofence', 'Geofencing — manage fences…', () => openGeofence('fences'), { keywords: 'geofence fence boundary alert' });
  C('Analysis', 'geofence', 'geofence-tag', 'Points inside geofences…', () => openGeofence('tag'), { keywords: 'geofence inside outside' });
  C('Analysis', 'geofence', 'geofence-events', 'Geofence enter / exit events (tracks)…', () => openGeofence('events'), { keywords: 'geofence gps track dwell enter exit' });
  C('Analysis', 'geofence', 'geofence-live', 'Live geofence monitor (GPS)…', () => openGeofence('live'), { keywords: 'geofence live gps alert' });
  // Imagery (remote sensing)
  C('Imagery', 'eo', 'stac-search', 'Earth Observation Explorer (STAC)…', openStacPanel, { keywords: 'sentinel landsat satellite imagery scene download' });
  C('Imagery', 'eo', 'stac-catalogs', 'Manage STAC catalogs…', catalogManager);
  C('Imagery', 'eo', 'clear-footprints', 'Clear scene footprints', clearFootprints);
  C('Imagery', 'eo', 'eo-wayback', 'Esri Wayback — imagery versions here…', () => openStacPanel('wayback'), { keywords: 'wayback historical esri world imagery versions archive' });
  C('Imagery', 'eo', 'oam', 'OpenAerialMap — drone & aerial imagery…', () => openStacPanel('oam'), { keywords: 'openaerialmap oam hot hotosm drone uav aerial imagery orthophoto open imagery high resolution' });
  C('Imagery', 'eo', 'eo-opendata', 'Open data: Maxar · Umbra · Capella · ICEYE…', () => openStacPanel('open'), { keywords: 'maxar umbra capella iceye sar open data high resolution' });
  C('Imagery', 'ai', 'detect', 'Object detection (aircraft, ships, vehicles…)…', () => openDetect({ mode: 'detect' }), { keywords: 'object detection ai deep learning aircraft plane ship vessel vehicle count yolo' });
  C('Imagery', 'ai', 'training', 'AI training studio — annotate, export, train…', () => import('./train.js').then((t) => t.openTraining()), { keywords: 'annotation annotate label labelling training data dataset yolo coco train model deep learning machine learning bounding box obb custom model' });
  C('Imagery', 'ai', 'ai-models', 'AI models — import, evaluate, deploy…', () => import('./models.js').then((m) => m.openModels()), { keywords: 'model onnx import deploy custom yolo detector manage evaluate' });
  C('Imagery', 'ai', 'detect-change', 'Object change between two dates + report…', () => openDetect({ mode: 'compare' }), { keywords: 'object change detection compare dates aircraft ships report' });
  C('Imagery', 'history', 'compare', 'Compare layers (swipe / side by side / spyglass)…', () => openCompare(), { keywords: 'compare swipe before after slider side by side spyglass lens' });
  C('Imagery', 'ai', 'detect-sar', 'SAR ship detection (CFAR)…', () => openDetect({ mode: 'detect', method: 'cfar' }), { keywords: 'sar ship vessel detection cfar sentinel-1 radar iceye umbra capella' });
  C('Imagery', 'clip', 'clip-imagery', 'Clip / mask imagery by AOI or features…', () => openClipImagery(), { keywords: 'clip mask cut extract imagery wayback esri world imagery aoi polygon raster tiles download' });
  C('Raster', 'clip', 'clip-raster-cmd', 'Clip / mask raster by AOI or features…', () => openTool('clip-raster'), { keywords: 'clip mask raster extract by mask aoi', icon: 'clip' });
  C('Imagery', 'history', 'timeline', 'Imagery timeline — historical images…', () => openTimeline(), { keywords: 'timeline history historical time slider animation fade play years' });
  C('Imagery', 'history', 'timeline-wayback', 'History from Esri Wayback (2014 →)…', () => openTimeline('wayback'), { keywords: 'wayback historical world imagery esri' });
  C('Imagery', 'history', 'timeline-gibs', 'History from NASA daily mosaics (2000 →)…', () => openTimeline('gibs'), { keywords: 'nasa gibs modis viirs daily history' });
  C('Imagery', 'georef', 'georef', 'Georeference image (control points)…', () => openGeoref('gcp'), { keywords: 'georeference georeferencing gcp control points scanned map rectify warp world file' });
  C('Imagery', 'georef', 'georef-corners', 'Place image by corners…', () => openGeoref('corners'), { keywords: 'georeference overlay image corners' });
  C('Imagery', 'lab', 'index-lab', 'Spectral Index Lab…', () => openIndexLab(), { keywords: INDICES.map((i) => i.id).join(' ') });
  for (const i of INDICES) C('Imagery', 'idx', `index-${i.id}`, `${i.id} — ${i.name}`, () => openIndexLab({ index: i.id }), { keywords: `${i.group} index`, hidden: true });
  C('Imagery', 'lab', 'change', 'Change detection (ΔNDVI, dNBR…)…', openChangeLab, { keywords: 'difference before after burn severity dnbr' });
  C('Imagery', 'lab', 'timeseries', 'Time series explorer…', openTimeSeries, { keywords: 'trend temporal seasonal' });
  C('Imagery', 'lab', 'lulc', 'LULC classification (RF, min. distance, k-means)…', () => openClassification(), { keywords: 'land cover classification random forest kmeans supervised unsupervised accuracy kappa' });
  C('Imagery', 'climate', 'lst', 'Land surface temperature (Landsat)…', openLST, { keywords: 'lst thermal heat island uhi temperature' });
  C('Imagery', 'climate', 'vhi', 'Vegetation condition VCI / TCI / VHI…', openVHI, { keywords: 'drought vci tci vhi kogan' });
  C('Imagery', 'climate', 'drought', 'Drought monitoring (SPI)…', openDroughtLab, { keywords: 'spi precipitation drought rainfall' });
  // Raster
  C('Raster', 'calc', 'raster-calc', 'Raster calculator…', openRasterCalculator, { keywords: 'map algebra expression band math' });
  C('Raster', 'calc', 'reclass', 'Reclassify…', () => openReclassify('reclass'), { keywords: 'classes remap' });
  C('Raster', 'calc', 'threshold', 'Threshold classification…', () => openReclassify('threshold'), { keywords: 'binary mask' });
  C('Raster', 'calc', 'focal', 'Focal (neighbourhood) statistics…', openFocal, { keywords: 'filter smooth moving window' });
  C('Raster', 'terrain', 'dem', 'Terrain analysis (elevation, slope, aspect, hillshade, TRI)…', openDEMAnalysis, { keywords: 'dem slope aspect hillshade ruggedness' });
  C('Raster', 'terrain', 'profile', 'Elevation profile', elevationProfile, { keywords: 'cross section' });
  // Map
  C('Map', 'view', 'terrain3d', 'Toggle 3D terrain', () => toggle3D(), { keys: '3' });
  C('Map', 'view', 'terrain-settings', '3D terrain settings…', terrainPanel);
  C('Map', 'view', 'tab-3d', '3D view, buildings & extrusion…', () => { document.body.classList.add('left-open'); showTab('3d'); }, { keywords: 'extrude extrusion buildings 3d height columns' });
  C('Map', 'view', '3d-model', 'Add 3D model (glTF / GLB / OBJ)…', () => { importModel().then(() => { document.body.classList.add('left-open'); showTab('3d'); }); }, { keywords: 'gltf glb obj 3d model building georeference' });
  C('Map', 'view', 'prev-extent', 'Previous extent', () => stepExtent(-1), { keys: 'Alt+←' });
  C('Map', 'view', 'next-extent', 'Next extent', () => stepExtent(1), { keys: 'Alt+→' });
  C('Map', 'view', 'north-up', 'Reset north & tilt', () => map.easeTo({ bearing: 0, pitch: 0 }));
  C('Map', 'basemap', 'basemap-manager', 'Basemaps — Mapbox & custom XYZ…', openBasemapManager, { keywords: 'basemap mapbox xyz tiles custom background satellite black' });
  C('Map', 'basemap', 'basemap-default', 'Use current basemap as default', () => { try { localStorage.setItem('gv-default-basemap', state.basemap); } catch { /* */ } toast(`“${basemapById(state.basemap)?.name}” is now the default basemap.`, 'ok'); });
  C('Map', 'compare', 'compare-swipe', 'Swipe compare', () => openCompare('swipe'), { keywords: 'swipe' });
  C('Map', 'compare', 'compare-side', 'Side-by-side maps', () => openCompare('side'), { keywords: 'side by side dual map' });
  C('Map', 'compare', 'compare-lens', 'Spyglass (lens) compare', () => openCompare('lens'), { keywords: 'spyglass lens magnifier reveal' });
  C('Map', 'measure', 'measure-line', 'Measure distance', () => measure('line'), { keys: 'M' });
  C('Map', 'measure', 'measure-area', 'Measure area', () => measure('area'));
  C('Map', 'measure', 'clear-measure', 'Clear measurements', clearMeasure);
  C('Map', 'aoi', 'aoi-rect', 'Draw AOI (rectangle)', () => drawAOI('rectangle'), { keywords: 'area of interest' });
  C('Map', 'aoi', 'aoi-poly', 'Draw AOI (polygon)', () => drawAOI('polygon'));
  C('Map', 'aoi', 'aoi-from-sel', 'AOI from selected feature', () => {
    const l = getLayer(state.selection.layerId);
    const f = l?.geojson.features.find((x) => state.selection.ids.has(x.properties._fid) && /Polygon/.test(x.geometry.type));
    if (!f) return toast('Select a polygon feature first (click it on the map).', 'warn');
    setAOI(f); toast('AOI set from the selected polygon.', 'ok');
  });
  C('Map', 'aoi', 'aoi-clear', 'Clear AOI', () => setAOI(null));
  // Story
  C('Story', 'story', 'story-builder', 'Story builder…', openStoryBuilder, { keywords: 'story storymap storymaps narrative scrollytelling presentation' });
  C('Story', 'story', 'story-new', 'New story', newStory);
  C('Story', 'story', 'story-bookmarks', 'Create steps from bookmarks', storyFromBookmarks, { icon: 'bookmark' });
  C('Story', 'out', 'story-preview', 'Preview story', previewStory);
  C('Story', 'out', 'story-publish', 'Publish story (HTML)…', publishStory, { keywords: 'export html website github pages' });
  C('Story', 'out', 'story-qr', 'QR code for the published story…', () => import('./story.js').then((m) => m.storyQR()), { icon: 'qr', keywords: 'qr code share link phone story' });
  // Layout / reports
  C('Layout', 'print', 'layout', 'Map layout designer (PDF, PNG, JPEG, SVG)…', openLayout, { keys: 'Ctrl+P', keywords: 'export map pdf print composer' });
  C('Layout', 'print', 'map-image', 'Quick map screenshot (PNG)', exportMapImage);
  C('Reports', 'insight', 'dashboard', 'Dashboard builder…', openDashboard, { keywords: 'dashboard kpi widgets charts insights' });
  C('Reports', 'insight', 'chart-builder', 'Chart builder (graphs)…', () => openChartBuilder(), { keywords: 'graph chart bar pie line scatter histogram box plot' });
  C('Reports', 'rep', 'report', 'Report builder…', openReport, { keywords: 'html pdf summary' });
  C('Reports', 'rep', 'results', 'Show results panel', () => showTab('results'));
  C('Reports', 'rep', 'history', 'Processing history', () => showTab('history'));
  // Tools
  C('Tools', 'crs', 'crs', 'CRS & coordinate converter…', openCRSTool, { keywords: 'epsg projection utm transform' });
  C('Tools', 'crs', 'coord-format', 'Toggle coordinate display DD / DMS', () => { state.coordFormat = state.coordFormat === 'dd' ? 'dms' : 'dd'; });
  C('Tools', 'ui', 'palette', 'Command palette', openPalette, { keys: 'Ctrl+K' });
  C('Tools', 'ui', 'favourites', 'Favourite tools…', openFavourites, { keywords: 'favourites favorites star pin quick access toolbar' });
  C('Tools', 'ui', 'toggle-left', 'Hide / show left panel', () => toggleLeft(), { keys: '[' });
  C('Tools', 'ui', 'toggle-right', 'Hide / show tool panel', () => toggleRight(), { keys: ']' });
  C('Tools', 'ui', 'theme', 'Toggle dark / light theme', () => $('#btn-theme').click());
  C('Tools', 'ui', 'settings-ui', 'Appearance & performance (colour, density, raster detail)…', openAppearance, { keywords: 'theme colour color accent settings compact animation resolution megapixel raster detail memory' });
  // Help
  C('Data', 'collect', 'collect', 'Field data collection — mobile forms, QR, live map…', () => import('./collect.js').then((m) => m.openCollect()), { keywords: 'survey form mobile data collector field app gps photo qr code link real time live collect questionnaire kobo survey123 fieldmaps' });
  C('Data', 'collect', 'collect-live', 'Live field data (collected records)…', () => import('./collect.js').then((m) => m.openCollect({ tab: 'live' })), { keywords: 'live real time records submissions collected' });
  C('Data', 'rail', 'ais', 'Ships — AIS live & playback…', () => import('./ais.js').then((m) => m.openAIS()), { keywords: 'ais ship ships vessel vessels marine maritime boat tanker cargo ferry mmsi imo port harbour tracking live movement digitraffic aisstream nmea marinecadastre' });
  C('Data', 'rail', 'politics', 'Political map — Lok Sabha, assembly, MPs & MLAs…', () => import('./politics.js').then((m) => m.openPolitics()), { keywords: 'politics political election elections india lok sabha vidhan sabha assembly parliament parliamentary constituency constituencies mp mla party bjp congress nda india alliance vote votes turnout margin delimitation panchayat ward municipal results map' });
  C('Data', 'rail', 'politics-dashboard', 'Election dashboard — seats, vote share, charts…', () => import('./politics.js').then((m) => m.openPoliticsDashboard()), { keywords: 'election dashboard seats vote share hemicycle parliament chart graph lok sabha assembly sankey' });
  C('Data', 'rail', 'railway', 'Railway — Indian trains moving by timetable…', () => import('./railway.js').then((m) => m.openRailway()), { keywords: 'railway train trains rail india indian railways timetable schedule station route rajdhani shatabdi vande bharat animation live' });
  C('Map', 'share', 'share-map', 'Share map view — link & QR code…', shareMap, { keywords: 'share link qr code url map view phone' });
  C('Tools', 'share', 'qr-code', 'QR code generator (any link or text)…', () => shareDialog({ title: 'QR code generator', url: 'https://', name: 'qr', editable: true }), { keywords: 'qr code generator barcode link url' });
  C('Help', 'learn', 'help-center', 'Help & tutorials (step by step)…', () => openHelp(), { keys: 'F1', keywords: 'help tutorial how to learn guide step by step training manual' });
  C('Help', 'learn', 'tour', 'Guided tour of the screen', startScreenTour, { keywords: 'tour onboarding interface walkthrough' });
  C('Help', 'learn', 'print-guide', 'Printable tutorial guide (PDF)…', printGuide, { keywords: 'print pdf manual tutorials' });
  C('Help', 'help', 'welcome', 'Welcome & quick start', openWelcome, { keywords: 'start launcher home whats new' });
  C('Help', 'help', 'shortcuts', 'Keyboard shortcuts', shortcuts);
  C('Help', 'help', 'guide', 'User guide (tutorials)', () => import('./help.js').then((m) => m.openHelp()));
  C('Help', 'help', 'sources', 'Data sources & licences', sources);
  C('Help', 'help', 'about', `About ${APP.name}`, about);
}

function shortcuts() {
  const rows = commands.filter((c) => c.keys).map((c) => [h('kbd', null, c.keys), c.label]);
  rows.push([h('kbd', null, 'Esc'), 'Cancel drawing / close dialog'], [h('kbd', null, 'Enter'), 'Finish drawing'], [h('kbd', null, 'Backspace'), 'Remove last vertex while drawing'],
    [h('kbd', null, 'Shift+click'), 'Add to selection'], [h('kbd', null, 'Right-drag'), 'Rotate / tilt map']);
  openModal('Keyboard shortcuts', table(['Keys', 'Action'], rows));
}
function sources() {
  openModal('Data sources & licences', h('div', { class: 'prose' },
    h('p', null, 'Basemaps: © OpenStreetMap contributors (ODbL); CARTO; Esri (World Imagery, Wayback, Clarity, Street, Topo, National Geographic, Ocean, Gray — subject to Esri terms); OpenTopoMap & CyclOSM (CC-BY-SA); Humanitarian OSM Team; EOX Sentinel-2 cloudless 2016 (CC BY 4.0, contains modified Copernicus Sentinel data); NASA Blue Marble & Black Marble (GIBS); Mapbox (only with your own token, Mapbox terms apply).'),
    h('p', null, 'Open data: Maxar Open Data (CC BY-NC 4.0); Umbra, Capella Space and ICEYE SAR open data (CC BY 4.0) — credit the provider. NAIP (USDA, public domain) via Microsoft Planetary Computer.'),
    h('p', null, 'Object detection model: Ultralytics YOLO11n-OBB (AGPL-3.0) trained on DOTA v1 (Xia et al., CVPR 2018); runs with ONNX Runtime Web (MIT). 3D models rendered with three.js (MIT). Military symbols: milsymbol by Måns Beckman (MIT), MIL-STD-2525 / APP-6 symbology.'),
    h('p', null, 'Historical imagery: Esri World Imagery Wayback (2014 →) and NASA GIBS daily MODIS / VIIRS mosaics (2000 →) — for visual comparison, not radiometric analysis.'),
    h('p', null, 'Imagery: Sentinel-2 L2A (Copernicus, ESA — free and open) and Landsat Collection 2 Level-2 (USGS — public domain) via Element 84 Earth Search on AWS and Microsoft Planetary Computer STAC APIs.'),
    h('p', null, 'Elevation: AWS Terrain Tiles (Mapzen; SRTM, GMTED2010, ETOPO1, NED, and others — see attribution). Land cover: ESA WorldCover 2021 (CC BY 4.0). NASA GIBS (public).'),
    h('p', null, 'Vectors: Natural Earth (public domain). Geocoding: Nominatim / OpenStreetMap (usage policy: light, interactive use only).'),
    h('p', { class: 'hint' }, 'Check each provider\'s terms before heavy or commercial use.')), { wide: true });
}
function about() {
  openModal(`About ${APP.name}`, h('div', { class: 'prose' },
    h('p', null, h('b', null, APP.name), ` ${APP.version} — ${APP.subtitle}.`),
    h('p', null, 'Created by ', h('b', null, APP.creator), `, ${APP.creatorTitle}.`),
    h('p', null, 'A fully client-side GIS and remote-sensing workbench: everything runs in your browser, nothing is uploaded to a server. Satellite imagery is read directly from cloud-optimized GeoTIFFs.'),
    h('p', null, 'Libraries: MapLibre GL JS, Turf.js, geotiff.js, proj4js, shpjs, togeojson, JSZip, jsPDF, Apache ECharts, ONNX Runtime Web, three.js. Object detection model: Ultralytics YOLO11n-OBB (AGPL-3.0).'),
    h('p', { class: 'hint' }, 'See README.md and docs/ROADMAP.md for architecture, limitations and the optional backend roadmap.')));
}

// ------------------------------------------------------------------ toolbar
function toolbar() {
  const T = (id, label, icon, run, extra = {}) => ({ id, label, icon: ICON[icon], run, ...extra });
  buildToolbar([
    { label: 'Panels', tools: [
      T('toggle-left', 'Hide / show left panel ([)', 'panelL', () => toggleLeft()),
      T('toggle-right', 'Hide / show tool panel (])', 'panelR', () => toggleRight()),
    ] },
    { label: 'Navigate', tools: [
      T('identify', 'Identify / pan (default, Esc)', 'pointer', () => { cancelSketch(true); setToolActive('identify'); }, { toggle: true }),
      T('select-rect', 'Select by rectangle', 'select', selectByRectangle, { toggle: true }),
      T('prev', 'Previous extent (Alt+←)', 'back', () => stepExtent(-1)),
      T('next', 'Next extent (Alt+→)', 'fwd', () => stepExtent(1)),
    ] },
    { label: 'Draw & edit', tools: [
      T('draw-point', 'Draw point', 'point', () => drawFeature('point'), { toggle: true }),
      T('draw-line', 'Draw line', 'line', () => drawFeature('line'), { toggle: true }),
      T('draw-polygon', 'Draw polygon', 'polygon', () => drawFeature('polygon'), { toggle: true }),
      T('draw-rectangle', 'Draw rectangle', 'rect', () => drawFeature('rectangle'), { toggle: true }),
      T('draw-circle', 'Draw circle', 'circle', () => drawFeature('circle'), { toggle: true }),
      T('undo', 'Undo (Ctrl+Z)', 'undo', undo), T('redo', 'Redo (Ctrl+Y)', 'redo', redo),
    ] },
    { label: 'Measure', tools: [
      T('measure-line', 'Measure distance (M)', 'ruler', () => measure('line'), { toggle: true }),
      T('measure-area', 'Measure area', 'area', () => measure('area'), { toggle: true }),
      T('clear-measure', 'Clear measurements', 'clear', clearMeasure),
    ] },
    { label: 'Analyse', tools: [
      T('aoi', 'Draw area of interest', 'aoi', () => drawAOI('rectangle'), { short: 'AOI' }),
      T('stac', 'Earth Observation Explorer', 'sat', openStacPanel, { short: 'Imagery' }),
      T('index', 'Spectral Index Lab', 'leaf', () => openIndexLab(), { short: 'Indices' }),
      T('detect', 'Object detection (aircraft, ships…)', 'detect', () => openDetect(), { short: 'Detect' }),
      T('tools', 'Analysis tools (command palette)', 'analysis', openPalette, { short: 'Tools' }),
      T('table', 'Attribute table (Ctrl+T)', 'table', () => openAttributeTable()),
    ] },
    { label: 'Insights', tools: [
      T('dashboard', 'Dashboard builder', 'dash', openDashboard),
      T('chart-builder', 'Chart builder (graphs)', 'chart', () => openChartBuilder()),
      T('network', 'Network analysis', 'network', () => openNetwork()),
      T('geofence', 'Geofencing', 'geofence', () => openGeofence()),
      T('ais', 'Ships — AIS live & playback', 'ship', () => import('./ais.js').then((m) => m.openAIS()), { short: 'Ships' }),
      T('politics', 'Political map — constituencies, MPs, MLAs, results', 'vote', () => import('./politics.js').then((m) => m.openPolitics()), { short: 'Politics' }),
      T('railway', 'Railway — trains moving by timetable', 'train', () => import('./railway.js').then((m) => m.openRailway()), { short: 'Rail' }),
      T('collect', 'Field data collection (mobile forms, QR, live map)', 'phone', () => import('./collect.js').then((m) => m.openCollect()), { short: 'Collect' }),
    ] },
    { label: 'Story & time', tools: [
      T('story-builder', 'Story builder', 'story', openStoryBuilder, { short: 'Story' }),
      T('compare', 'Compare (swipe / side by side / spyglass)', 'compare', () => openCompare(), { short: 'Compare' }),
      T('timeline', 'Imagery timeline (history)', 'timeline', () => openTimeline(), { short: 'Timeline' }),
      T('georef', 'Georeference image', 'georef', () => openGeoref()),
      T('toolbox', 'Geoprocessing toolbox', 'toolbox', openToolbox),
    ] },
    { label: '3D & output', tools: [
      T('tab3d', '3D view & extrusion', 'cube', () => { document.body.classList.add('left-open'); showTab('3d'); }, { short: '3D' }),
      T('profile', 'Elevation profile', 'profile', elevationProfile, { toggle: true }),
      T('layout', 'Map layout designer (Ctrl+P)', 'print', openLayout, { short: 'Layout' }),
      T('report', 'Report builder', 'report', openReport, { short: 'Report' }),
    ] },
  ]);
  setToolActive('identify');
}

// ------------------------------------------------------------------ keyboard, drag & drop
function keyboard() {
  document.addEventListener('keydown', (e) => {
    const typing = /input|textarea|select/i.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (document.querySelector('.trn-shell')) return; // the AI training studio owns the keyboard while open
    if (mod && k === 'k') { e.preventDefault(); openPalette(); return; }
    if (e.key === 'F1') { e.preventDefault(); openHelp(); return; }
    if (mod && k === 's') { e.preventDefault(); saveProjectDialog(); return; }
    if (mod && k === 'o') { e.preventDefault(); openProjectFile(); return; }
    if (mod && k === 'p') { e.preventDefault(); openLayout(); return; }
    if (typing) return;
    if (document.activeElement?.closest?.('.attr-scroll.editing') && !mod) return; // spreadsheet grid owns plain keys
    if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
    else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
    else if (mod && k === 't') { e.preventDefault(); openAttributeTable(); }
    else if (e.altKey && e.key === 'ArrowLeft') stepExtent(-1);
    else if (e.altKey && e.key === 'ArrowRight') stepExtent(1);
    else if (!mod && !e.altKey && k === 'm') measure('line');
    else if (!mod && !e.altKey && k === '3') toggle3D();
    else if (!mod && !e.altKey && e.key === '[') toggleLeft();
    else if (!mod && !e.altKey && e.key === ']') toggleRight();
    else if (e.key === 'Escape' && !sketchActive() && !document.querySelector('.modal-wrap')) { closePanel(); setToolActive('identify'); }
  });
}
function dragDrop() {
  const zone = document.querySelector('.map-col');
  const over = h('div', { class: 'drop-overlay', hidden: true }, h('div', null, 'Drop files to add them to the map', h('small', null, 'GeoJSON · Shapefile (.zip) · KML/KMZ · GPX · CSV · GeoTIFF')));
  zone.append(over);
  let depth = 0;
  zone.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types?.includes('Files')) { depth++; over.hidden = false; } });
  zone.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) over.hidden = true; });
  zone.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
  zone.addEventListener('drop', (e) => {
    depth = 0; over.hidden = true;
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    importFiles([...e.dataTransfer.files]);
  });
}

// ------------------------------------------------------------------ boot
function boot() {
  $('#app-name').textContent = APP.name;
  $('.brand').title = APP.subtitle;
  $('#st-credit').textContent = `Created by ${APP.creator} · ${APP.creatorTitle}`;
  document.title = `${APP.name} — ${APP.subtitle}`;
  initTheme();
  if (typeof maplibregl === 'undefined' || typeof turf === 'undefined') {
    document.body.append(h('div', { class: 'fatal' }, h('h2', null, 'Libraries could not be loaded'), h('p', null, 'The map libraries are loaded from cdn.jsdelivr.net. Check your internet connection or content blocker, then reload.')));
    return;
  }
  initMap();
  registerAll();
  window.GeoVision = { version: APP.version, map, state, runCommand, commands }; // console / automation handle
  buildMenubar();
  toolbar();
  renderFavBar();
  initMapMenu();
  initPanels();
  initPanelToggles();
  showTab('layers');
  initSearch();
  keyboard();
  dragDrop();
  $('#btn-palette').addEventListener('click', openPalette);
  $('#btn-palette').after(h('button', { class: 'icon-btn hdr', id: 'btn-help', title: 'Help & tutorials (F1)', 'aria-label': 'Help and tutorials', onclick: () => openHelp(), html: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.6 2.6 0 015 .9c0 1.7-2.5 2.2-2.5 3.8"/><circle cx="12" cy="17" r=".6" fill="currentColor"/></svg>' }));
  $('#right-close').addEventListener('click', closePanel);
  $('#btn-left-toggle').addEventListener('click', () => document.body.classList.toggle('left-open'));
  bus.on('sketch-end', () => setToolActive('identify'));
  bus.on('analyse-scene', (a) => openIndexLab(typeof a === 'object' ? { src: `stac:${a.i}`, index: a.index } : { src: `stac:${a}` }));
  bus.on('open-tool', (id) => runCommand(id));
  bus.on('toast', (m) => toast(m, 'ok'));
  bus.on('open-detect', (o) => openDetect(o));
  let defBm = null;
  try { defBm = localStorage.getItem('gv-default-basemap'); } catch { defBm = null; }
  state.basemap = defBm && basemapById(defBm) ? defBm : DEFAULT_BASEMAP;
  const hashBm = /[#&]bm=([^&]+)/.exec(location.hash);
  if (hashBm && basemapById(decodeURIComponent(hashBm[1]))) state.basemap = decodeURIComponent(hashBm[1]);
  map.on('load', () => {
    setBasemap(state.basemap);
    const sharedView = applyViewHash();
    initDraw();
    initMapControls();
    initAutosave();
    initUX();
    const demo = new URLSearchParams(location.search).get('demo');
    if (demo !== '0') {
      loadGeoJSONUrl('data/demo/zones.geojson', 'Demo: analysis zones', { source: 'GeoVision demo data' })
        .then(() => loadGeoJSONUrl('data/demo/cities.geojson', 'Demo: world cities', { source: 'GeoVision demo data' }))
        .then(() => { if (!sharedView) map.flyTo({ center: [55.4, 25.2], zoom: 8.5 }); else applyViewHash(); })
        .catch((e) => toast(`Demo data could not be loaded: ${e.message}`, 'warn'));
    }
    let last = null;
    try { last = localStorage.getItem('gv-last-project'); } catch { last = null; }
    if (last) toast('A project saved in this browser is available.', 'info', { timeout: 12000, action: { label: 'Restore it', run: () => runTask('Restore project', async () => loadProject(JSON.parse(last))) } });
  });
  map.on('error', (e) => { const m = e?.error?.message || ''; console.warn(/tile|fetch|Failed/i.test(m) ? 'Map source error:' : 'Map error:', m); });
}
boot();
