// Central configuration. Change the app name, providers and scientific
// definitions here; nothing else needs editing.

export const APP = {
  name: 'GeoVision',
  subtitle: 'Interactive GIS, Remote Sensing & Spatial Analysis Platform',
  version: '2.10.0',
  creator: 'Rahul Gawai',
  creatorTitle: 'Geospatial Analyst',
  initialView: { center: [20, 20], zoom: 1.8 },
};

// ------------------------------------------------------------------ 3D buildings
// OpenFreeMap vector tiles (OpenMapTiles schema, free, no key). Building
// heights come from OpenStreetMap (render_height / render_min_height).
export const BUILDINGS = {
  tilejson: 'https://tiles.openfreemap.org/planet',
  sourceLayer: 'building',
  minzoom: 13,
  attribution: '© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors',
};

// ------------------------------------------------------------------ basemaps
// Each basemap is an XYZ raster source. Check each provider's terms before
// production use (Esri tiles require attribution and have usage terms).
const ESRI = (svc) => `https://server.arcgisonline.com/ArcGIS/rest/services/${svc}/MapServer/tile/{z}/{y}/{x}`;
const CARTO = (style) => ['a', 'b', 'c', 'd'].map((s) => `https://${s}.basemaps.cartocdn.com/${style}/{z}/{x}/{y}@2x.png`);
const GIBS = (layer, date, level, ext = 'jpg') => [`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${layer}/default/${date}/GoogleMapsCompatible_Level${level}/{z}/{y}/{x}.${ext}`];
const ESRI_LABELS = [ESRI('Reference/World_Boundaries_and_Places')];
const ESRI_ROADS = [ESRI('Reference/World_Transportation')];

// Each basemap is an XYZ raster source; `overlay` adds a reference (labels)
// layer on top. All are free / keyless. Check each provider's terms before
// production use. Mapbox and other keyed providers are added in
// Basemap gallery → Manage (token stays in the browser).
export const BASEMAPS = [
  { id: 'esri-imagery', name: 'Satellite', group: 'Satellite & aerial', tiles: [ESRI('World_Imagery')], attribution: 'Imagery © Esri, Maxar, Earthstar Geographics, GIS User Community', maxzoom: 19 },
  { id: 'esri-hybrid', name: 'Satellite + labels', group: 'Satellite & aerial', tiles: [ESRI('World_Imagery')], overlay: [...ESRI_LABELS, ...ESRI_ROADS], attribution: 'Imagery © Esri, Maxar, Earthstar Geographics · Labels © Esri', maxzoom: 19 },
  { id: 'esri-clarity', name: 'Satellite (Clarity beta)', group: 'Satellite & aerial', tiles: ['https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], attribution: 'Imagery © Esri, Maxar, Earthstar Geographics', maxzoom: 19 },
  { id: 's2cloudless', name: 'Sentinel-2 cloudless 2016', group: 'Satellite & aerial', tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg'], attribution: 'Sentinel-2 cloudless – https://s2maps.eu by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016)', maxzoom: 15 },
  { id: 'gibs-bluemarble', name: 'Blue Marble (NASA)', group: 'Satellite & aerial', tiles: GIBS('BlueMarble_ShadedRelief_Bathymetry', '2004-08-01', 8), attribution: 'NASA Earth Observatory / GIBS', maxzoom: 8 },
  { id: 'carto-voyager', name: 'Voyager', group: 'Street', tiles: CARTO('rastertiles/voyager'), attribution: '© OpenStreetMap contributors © CARTO', maxzoom: 20 },
  { id: 'osm', name: 'OpenStreetMap', group: 'Street', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], attribution: '© OpenStreetMap contributors', maxzoom: 19 },
  { id: 'hot', name: 'Humanitarian', group: 'Street', tiles: ['a', 'b'].map((s) => `https://${s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png`), attribution: '© OpenStreetMap contributors, HOT, OSM France', maxzoom: 19 },
  { id: 'osm-de', name: 'OSM (German style)', group: 'Street', tiles: ['https://tile.openstreetmap.de/{z}/{x}/{y}.png'], attribution: '© OpenStreetMap contributors', maxzoom: 18 },
  { id: 'cyclosm', name: 'CyclOSM', group: 'Street', tiles: ['a', 'b', 'c'].map((s) => `https://${s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png`), attribution: '© OpenStreetMap contributors · CyclOSM', maxzoom: 19 },
  { id: 'esri-street', name: 'Esri Streets', group: 'Street', tiles: [ESRI('World_Street_Map')], attribution: 'Tiles © Esri', maxzoom: 19 },
  { id: 'esri-natgeo', name: 'National Geographic', group: 'Street', tiles: [ESRI('NatGeo_World_Map')], attribution: 'Tiles © Esri — National Geographic, Esri, Garmin, HERE, UNEP-WCMC, USGS, NASA, ESA, METI, NRCAN, GEBCO, NOAA, iPC', maxzoom: 16 },
  { id: 'esri-topo', name: 'Esri Topographic', group: 'Terrain & topo', tiles: [ESRI('World_Topo_Map')], attribution: 'Tiles © Esri', maxzoom: 19 },
  { id: 'opentopo', name: 'OpenTopoMap', group: 'Terrain & topo', tiles: ['a', 'b', 'c'].map((s) => `https://${s}.tile.opentopomap.org/{z}/{x}/{y}.png`), attribution: '© OpenStreetMap contributors, SRTM | © OpenTopoMap (CC-BY-SA)', maxzoom: 17 },
  { id: 'esri-relief', name: 'Shaded relief', group: 'Terrain & topo', tiles: [ESRI('World_Shaded_Relief')], attribution: 'Tiles © Esri — Source: Esri', maxzoom: 13 },
  { id: 'esri-terrain', name: 'Terrain base', group: 'Terrain & topo', tiles: [ESRI('World_Terrain_Base')], overlay: [ESRI('Reference/World_Reference_Overlay')], attribution: 'Tiles © Esri — Source: USGS, Esri, TANA, DeLorme, NPS', maxzoom: 13 },
  { id: 'esri-ocean', name: 'Ocean', group: 'Terrain & topo', tiles: [ESRI('Ocean/World_Ocean_Base')], overlay: [ESRI('Ocean/World_Ocean_Reference')], attribution: 'Tiles © Esri — GEBCO, NOAA, CHS, OSU, UNH, CSUMB, National Geographic, DeLorme, NAVTEQ, Esri', maxzoom: 13 },
  { id: 'carto-light', name: 'Positron (light)', group: 'Light & gray', tiles: CARTO('light_all'), attribution: '© OpenStreetMap contributors © CARTO', maxzoom: 20 },
  { id: 'carto-light-nolabels', name: 'Light, no labels', group: 'Light & gray', tiles: CARTO('light_nolabels'), attribution: '© OpenStreetMap contributors © CARTO', maxzoom: 20 },
  { id: 'esri-gray', name: 'Esri Light Gray', group: 'Light & gray', tiles: [ESRI('Canvas/World_Light_Gray_Base')], overlay: [ESRI('Canvas/World_Light_Gray_Reference')], attribution: 'Tiles © Esri', maxzoom: 16 },
  { id: 'carto-dark', name: 'Dark Matter', group: 'Dark & black', tiles: CARTO('dark_all'), attribution: '© OpenStreetMap contributors © CARTO', maxzoom: 20 },
  { id: 'carto-dark-nolabels', name: 'Dark, no labels', group: 'Dark & black', tiles: CARTO('dark_nolabels'), attribution: '© OpenStreetMap contributors © CARTO', maxzoom: 20 },
  { id: 'esri-darkgray', name: 'Esri Dark Gray', group: 'Dark & black', tiles: [ESRI('Canvas/World_Dark_Gray_Base')], overlay: [ESRI('Canvas/World_Dark_Gray_Reference')], attribution: 'Tiles © Esri', maxzoom: 16 },
  { id: 'gibs-blackmarble', name: 'Night lights (Black Marble)', group: 'Dark & black', tiles: GIBS('VIIRS_Black_Marble', '2016-01-01', 8, 'png'), attribution: 'NASA Black Marble 2016 / GIBS', maxzoom: 8 },
  { id: 'black', name: 'Black', group: 'Dark & black', tiles: null, background: '#000000' },
  { id: 'white', name: 'White', group: 'Plain', tiles: null, background: '#ffffff' },
  { id: 'none', name: 'No basemap', group: 'Plain', tiles: null },
];

// Keyed providers offered in Basemap gallery → Manage. {token} is replaced
// with the user's own access token (kept only in this browser).
export const MAPBOX_STYLES = [
  { id: 'satellite-v9', name: 'Mapbox Satellite' },
  { id: 'satellite-streets-v12', name: 'Mapbox Satellite Streets' },
  { id: 'streets-v12', name: 'Mapbox Streets' },
  { id: 'outdoors-v12', name: 'Mapbox Outdoors' },
  { id: 'light-v11', name: 'Mapbox Light' },
  { id: 'dark-v11', name: 'Mapbox Dark' },
  { id: 'navigation-night-v1', name: 'Mapbox Navigation Night' },
];
export const DEFAULT_BASEMAP = 'esri-imagery';

// ------------------------------------------------------------------ terrain
export const TERRAIN = {
  // AWS Open Data "Terrain Tiles" (Mapzen terrarium encoding), public, no key.
  tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
  encoding: 'terrarium',
  maxzoom: 15,
  attribution: 'Terrain: Mapzen/AWS Terrain Tiles (SRTM, GMTED, ETOPO1 and others)',
};

// ------------------------------------------------------------------ STAC
// signing: 'planetary-computer' fetches a public SAS token per collection.
export const STAC_CATALOGS = [
  { id: 'earth-search', name: 'Earth Search (Element 84)', url: 'https://earth-search.aws.element84.com/v1',
    description: 'Sentinel-2 L2A COGs, Landsat, Sentinel-1, Copernicus DEM on AWS.',
    preferred: ['sentinel-2-l2a', 'sentinel-2-c1-l2a', 'landsat-c2-l2'], enabled: true },
  { id: 'planetary-computer', name: 'Microsoft Planetary Computer', url: 'https://planetarycomputer.microsoft.com/api/stac/v1',
    description: 'Landsat C2 L2, Sentinel-2 L2A, MODIS and many more. Assets signed with public SAS tokens.',
    preferred: ['sentinel-2-l2a', 'landsat-c2-l2'], signing: 'planetary-computer', enabled: true },
];

// Quick mission presets for the Earth Observation Data Explorer.
// kind: optical (analysable bands), sar, dem, other (browse / download only).
export const MISSIONS = [
  { id: 's2', label: 'Sentinel-2', sub: 'L2A · 10 m', catalog: 'earth-search', collection: 'sentinel-2-l2a', kind: 'optical', cloud: true, color: '#2e7d32' },
  { id: 'l89', label: 'Landsat 8/9', sub: 'C2 L2 · 30 m · thermal', catalog: 'earth-search', collection: 'landsat-c2-l2', kind: 'optical', cloud: true, color: '#1d5fa8' },
  { id: 's1', label: 'Sentinel-1', sub: 'SAR GRD · 10 m', catalog: 'earth-search', collection: 'sentinel-1-grd', kind: 'sar', cloud: false, color: '#7a3fb8' },
  { id: 'modis', label: 'MODIS', sub: 'NDVI 16-day · 250 m', catalog: 'planetary-computer', collection: 'modis-13Q1-061', kind: 'other', cloud: false, color: '#c2410c' },
  { id: 'hls', label: 'HLS', sub: 'Harmonized L/S · 30 m', catalog: 'planetary-computer', collection: 'hls2-s30', kind: 'optical', cloud: true, color: '#0f766e' },
  { id: 'naip', label: 'NAIP (USA)', sub: 'Aerial RGB-NIR · 0.6 m', catalog: 'planetary-computer', collection: 'naip', kind: 'aerial', cloud: false, color: '#9a3412' },
  { id: 'dem', label: 'Copernicus DEM', sub: 'GLO-30 · 30 m', catalog: 'earth-search', collection: 'cop-dem-glo-30', kind: 'dem', cloud: false, color: '#8c6d31' },
];

// Asset keys used by common catalogs for each spectral role.
export const BAND_KEYS = {
  blue: ['blue', 'B02', 'SR_B2', 'B2'],
  green: ['green', 'B03', 'SR_B3', 'B3'],
  red: ['red', 'B04', 'SR_B4', 'B4'],
  nir: ['nir', 'B08', 'nir08', 'SR_B5', 'B5'],
  swir1: ['swir16', 'B11', 'SR_B6', 'B6'],
  swir2: ['swir22', 'B12', 'SR_B7', 'B7'],
  lwir: ['lwir11', 'ST_B10', 'lwir'],
  scl: ['scl', 'SCL'],
  qa: ['qa_pixel', 'QA_PIXEL'],
  fmask: ['Fmask', 'fmask'],
};
export const COMMON_NAMES = {
  blue: ['blue'], green: ['green'], red: ['red'], nir: ['nir', 'nir08'],
  swir1: ['swir16'], swir2: ['swir22'], lwir: ['lwir11', 'lwir'],
};
export const ROLE_LABEL = {
  blue: 'Blue', green: 'Green', red: 'Red', nir: 'NIR', swir1: 'SWIR-1 (1.6 µm)',
  swir2: 'SWIR-2 (2.2 µm)', lwir: 'Thermal (LWIR)',
};

export const COMPOSITES = [
  { id: 'true', name: 'True color', bands: ['red', 'green', 'blue'], note: 'Natural appearance.' },
  { id: 'false', name: 'False color (vegetation)', bands: ['nir', 'red', 'green'], note: 'Healthy vegetation appears red.' },
  { id: 'swir', name: 'SWIR', bands: ['swir2', 'nir', 'red'], note: 'Burn scars, geology, moisture.' },
  { id: 'agri', name: 'Agriculture', bands: ['swir1', 'nir', 'blue'], note: 'Crop vigour.' },
  { id: 'urban', name: 'False color (urban)', bands: ['swir2', 'swir1', 'red'], note: 'Built-up areas.' },
  { id: 'landwater', name: 'Land / water', bands: ['nir', 'swir1', 'red'], note: 'Water is dark blue/black.' },
];

// ------------------------------------------------------------------ colour ramps
export const RAMPS = {
  ndvi: ['#a50026', '#d73027', '#f46d43', '#fdae61', '#fee08b', '#d9ef8b', '#a6d96a', '#66bd63', '#1a9850', '#006837'],
  water: ['#f7fbff', '#deebf7', '#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#08519c', '#08306b'],
  heat: ['#ffffcc', '#ffeda0', '#fed976', '#feb24c', '#fd8d3c', '#fc4e2a', '#e31a1c', '#bd0026', '#800026'],
  burn: ['#1a9850', '#91cf60', '#d9ef8b', '#fee08b', '#fc8d59', '#d73027', '#67001f'],
  diverging: ['#b2182b', '#d6604d', '#f4a582', '#fddbc7', '#f7f7f7', '#d1e5f0', '#92c5de', '#4393c3', '#2166ac'],
  viridis: ['#440154', '#482878', '#3e4989', '#31688e', '#26828e', '#1f9e89', '#35b779', '#6ece58', '#b5de2b', '#fde725'],
  terrain: ['#0b6e4f', '#4f9d69', '#a8c66c', '#e8d98b', '#c8a26b', '#9c6b43', '#7a5a4a', '#ffffff'],
  gray: ['#000000', '#ffffff'],
  magma: ['#000004', '#1c1044', '#4f127b', '#812581', '#b5367a', '#e55064', '#fb8761', '#fec287', '#fcfdbf'],
};

export const CATEGORY_COLORS = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd', '#8c564b', '#e377c2', '#7f7f7f', '#bcbd22', '#17becf',
  '#393b79', '#637939', '#8c6d31', '#843c39', '#7b4173', '#3182bd', '#e6550d', '#31a354', '#756bb1', '#636363'];

// ------------------------------------------------------------------ spectral indices
// All inputs are surface reflectance (0–1). Each fn receives {blue, green, red, nir, swir1, swir2}.
const nd = (a, b) => (a - b) / (a + b);

export const INDICES = [
  { id: 'NDVI', name: 'Normalized Difference Vegetation Index', group: 'Vegetation', bands: ['nir', 'red'],
    formula: 'NDVI = (NIR − Red) / (NIR + Red)', fn: (b) => nd(b.nir, b.red), range: [-0.2, 0.9], ramp: 'ndvi',
    desc: 'Contrast between strong NIR reflectance and red absorption by chlorophyll.',
    interp: 'Below 0: water, snow, clouds. 0–0.2: bare soil, built-up, rock. 0.2–0.4: sparse vegetation. 0.4–0.6: moderate. Above 0.6: dense, healthy vegetation.',
    classes: [[-Infinity, 0, 'Water / non-vegetated', '#4575b4'], [0, 0.2, 'Bare / built-up', '#d8b365'], [0.2, 0.4, 'Sparse vegetation', '#d9ef8b'], [0.4, 0.6, 'Moderate vegetation', '#66bd63'], [0.6, Infinity, 'Dense vegetation', '#006837']] },
  { id: 'EVI', name: 'Enhanced Vegetation Index', group: 'Vegetation', bands: ['nir', 'red', 'blue'],
    formula: 'EVI = 2.5 × (NIR − Red) / (NIR + 6·Red − 7.5·Blue + 1)', fn: (b) => (2.5 * (b.nir - b.red)) / (b.nir + 6 * b.red - 7.5 * b.blue + 1),
    range: [-0.2, 0.8], ramp: 'ndvi', desc: 'Reduces atmospheric and canopy-background effects; less saturation over dense canopy than NDVI.',
    interp: 'Healthy vegetation typically 0.2–0.8.' },
  { id: 'SAVI', name: 'Soil Adjusted Vegetation Index', group: 'Vegetation', bands: ['nir', 'red'],
    formula: 'SAVI = 1.5 × (NIR − Red) / (NIR + Red + 0.5)', fn: (b) => (1.5 * (b.nir - b.red)) / (b.nir + b.red + 0.5),
    range: [-0.2, 0.8], ramp: 'ndvi', desc: 'NDVI with a soil-brightness correction (L = 0.5) for sparse canopies.', interp: 'Use where vegetation cover is low (arid areas).' },
  { id: 'MSAVI', name: 'Modified SAVI', group: 'Vegetation', bands: ['nir', 'red'],
    formula: 'MSAVI = (2·NIR + 1 − √((2·NIR + 1)² − 8·(NIR − Red))) / 2',
    fn: (b) => (2 * b.nir + 1 - Math.sqrt((2 * b.nir + 1) ** 2 - 8 * (b.nir - b.red))) / 2,
    range: [-0.2, 0.8], ramp: 'ndvi', desc: 'Self-adjusting soil factor; no L parameter needed.', interp: 'Similar to SAVI; good in early crop stages.' },
  { id: 'GNDVI', name: 'Green NDVI', group: 'Vegetation', bands: ['nir', 'green'],
    formula: 'GNDVI = (NIR − Green) / (NIR + Green)', fn: (b) => nd(b.nir, b.green), range: [-0.2, 0.9], ramp: 'ndvi',
    desc: 'More sensitive to chlorophyll concentration than NDVI.', interp: 'Higher values indicate higher chlorophyll content.' },
  { id: 'OSAVI', name: 'Optimized SAVI', group: 'Vegetation', bands: ['nir', 'red'],
    formula: 'OSAVI = (NIR − Red) / (NIR + Red + 0.16)', fn: (b) => (b.nir - b.red) / (b.nir + b.red + 0.16),
    range: [-0.2, 0.8], ramp: 'ndvi', desc: 'SAVI variant with L = 0.16 optimised for agricultural monitoring.', interp: 'As SAVI.' },
  { id: 'ARVI', name: 'Atmospherically Resistant VI', group: 'Vegetation', bands: ['nir', 'red', 'blue'],
    formula: 'ARVI = (NIR − (2·Red − Blue)) / (NIR + (2·Red − Blue))', fn: (b) => nd(b.nir, 2 * b.red - b.blue),
    range: [-0.2, 0.9], ramp: 'ndvi', desc: 'Uses the blue band to correct red for aerosol scattering.', interp: 'As NDVI; more robust in hazy scenes.' },
  { id: 'VARI', name: 'Visible Atmospherically Resistant Index', group: 'Vegetation (RGB / drone)', bands: ['green', 'red', 'blue'],
    formula: 'VARI = (Green − Red) / (Green + Red − Blue)', fn: (b) => (b.green - b.red) / (b.green + b.red - b.blue),
    range: [-0.5, 0.5], ramp: 'ndvi', desc: 'Visible-band-only vegetation index (works with RGB data).', interp: 'Higher = greener. Unstable where the denominator is near zero.' },
  { id: 'GLI', name: 'Green Leaf Index', group: 'Vegetation (RGB / drone)', bands: ['green', 'red', 'blue'],
    formula: 'GLI = (2·Green − Red − Blue) / (2·Green + Red + Blue)', fn: (b) => (2 * b.green - b.red - b.blue) / (2 * b.green + b.red + b.blue),
    range: [-0.2, 0.4], ramp: 'ndvi', desc: 'Leaf / green-cover index for ordinary RGB photos (drone, aerial).', interp: 'Above ≈ 0.05: green vegetation; below 0: soil, roads, roofs.',
    classes: [[-Infinity, 0, 'Non-vegetation', '#d8b365'], [0, 0.08, 'Sparse / stressed', '#d9ef8b'], [0.08, Infinity, 'Green vegetation', '#1a9850']] },
  { id: 'NGRDI', name: 'Normalized Green–Red Difference Index', group: 'Vegetation (RGB / drone)', bands: ['green', 'red'],
    formula: 'NGRDI = (Green − Red) / (Green + Red)', fn: (b) => nd(b.green, b.red), range: [-0.3, 0.3], ramp: 'ndvi',
    desc: 'RGB analogue of NDVI; used for crop and canopy monitoring from drones.', interp: 'Positive = vegetation, negative = soil / water / built.' },
  { id: 'ExG', name: 'Excess Green (normalised)', group: 'Vegetation (RGB / drone)', bands: ['green', 'red', 'blue'],
    formula: 'ExG = 2g − r − b, with r = R/(R+G+B), g = G/(R+G+B), b = B/(R+G+B)', fn: (b) => { const t = b.red + b.green + b.blue; return t ? (2 * b.green - b.red - b.blue) / t : NaN; },
    range: [-0.2, 0.5], ramp: 'ndvi', desc: 'Classic plant / soil separation index for RGB imagery (Woebbecke et al. 1995).', interp: 'Above ≈ 0.1 usually plants; threshold with Otsu for crop-row masks.' },
  { id: 'RGBVI', name: 'Red Green Blue Vegetation Index', group: 'Vegetation (RGB / drone)', bands: ['green', 'red', 'blue'],
    formula: 'RGBVI = (Green² − Red·Blue) / (Green² + Red·Blue)', fn: (b) => (b.green * b.green - b.red * b.blue) / (b.green * b.green + b.red * b.blue),
    range: [-0.4, 0.6], ramp: 'ndvi', desc: 'RGB biomass index (Bendig et al. 2015).', interp: 'Higher = more green biomass.' },
  { id: 'NDWI', name: 'Normalized Difference Water Index (McFeeters)', group: 'Water', bands: ['green', 'nir'],
    formula: 'NDWI = (Green − NIR) / (Green + NIR)', fn: (b) => nd(b.green, b.nir), range: [-0.8, 0.8], ramp: 'water',
    desc: 'Enhances open water features.', interp: 'Values above 0 usually indicate open water.',
    classes: [[-Infinity, 0, 'Non-water', '#e0d8c3'], [0, 0.3, 'Moist / shallow water', '#9ecae1'], [0.3, Infinity, 'Open water', '#08519c']] },
  { id: 'MNDWI', name: 'Modified NDWI (Xu)', group: 'Water', bands: ['green', 'swir1'],
    formula: 'MNDWI = (Green − SWIR1) / (Green + SWIR1)', fn: (b) => nd(b.green, b.swir1), range: [-0.8, 0.8], ramp: 'water',
    desc: 'Uses SWIR to suppress built-up noise that affects NDWI.', interp: 'Values above 0 usually indicate water.',
    classes: [[-Infinity, 0, 'Non-water', '#e0d8c3'], [0, Infinity, 'Water', '#08519c']] },
  { id: 'AWEI', name: 'Automated Water Extraction Index (nsh)', group: 'Water', bands: ['green', 'swir1', 'nir', 'swir2'],
    formula: 'AWEInsh = 4·(Green − SWIR1) − (0.25·NIR + 2.75·SWIR2)', fn: (b) => 4 * (b.green - b.swir1) - (0.25 * b.nir + 2.75 * b.swir2),
    range: [-1.5, 0.5], ramp: 'water', desc: 'Water extraction robust in areas without shadows.', interp: 'Values above 0 indicate water.' },
  { id: 'NDMI', name: 'Normalized Difference Moisture Index', group: 'Moisture', bands: ['nir', 'swir1'],
    formula: 'NDMI = (NIR − SWIR1) / (NIR + SWIR1)', fn: (b) => nd(b.nir, b.swir1), range: [-0.6, 0.6], ramp: 'water',
    desc: 'Vegetation water content.', interp: 'High = high canopy water content; low/negative = water stress or bare soil.' },
  { id: 'MSI', name: 'Moisture Stress Index', group: 'Moisture', bands: ['swir1', 'nir'],
    formula: 'MSI = SWIR1 / NIR', fn: (b) => b.swir1 / b.nir, range: [0, 3], ramp: 'heat',
    desc: 'Leaf water stress.', interp: 'Higher values = more water stress (typical vegetation 0.4–2).' },
  { id: 'NDBI', name: 'Normalized Difference Built-up Index', group: 'Built-up', bands: ['swir1', 'nir'],
    formula: 'NDBI = (SWIR1 − NIR) / (SWIR1 + NIR)', fn: (b) => nd(b.swir1, b.nir), range: [-0.6, 0.4], ramp: 'heat',
    desc: 'Highlights built-up and bare surfaces.', interp: 'Positive values typically built-up or bare soil; use with NDVI to separate them.' },
  { id: 'UI', name: 'Urban Index', group: 'Built-up', bands: ['swir2', 'nir'],
    formula: 'UI = (SWIR2 − NIR) / (SWIR2 + NIR)', fn: (b) => nd(b.swir2, b.nir), range: [-0.8, 0.4], ramp: 'heat',
    desc: 'Urban/built-up emphasis using SWIR2.', interp: 'Higher = more urban.' },
  { id: 'IBI', name: 'Index-based Built-up Index', group: 'Built-up', bands: ['swir1', 'nir', 'red', 'green'],
    formula: 'IBI = (NDBI − (SAVI + MNDWI)/2) / (NDBI + (SAVI + MNDWI)/2)',
    fn: (b) => { const ndbi = nd(b.swir1, b.nir); const savi = (1.5 * (b.nir - b.red)) / (b.nir + b.red + 0.5); const m = nd(b.green, b.swir1); const s = (savi + m) / 2; return (ndbi - s) / (ndbi + s); },
    range: [-1, 1], ramp: 'heat', desc: 'Combines NDBI, SAVI and MNDWI (Xu 2008).', interp: 'Higher = built-up. Unstable where the denominator approaches zero.' },
  { id: 'BSI', name: 'Bare Soil Index', group: 'Soil', bands: ['swir1', 'red', 'nir', 'blue'],
    formula: 'BSI = ((SWIR1 + Red) − (NIR + Blue)) / ((SWIR1 + Red) + (NIR + Blue))', fn: (b) => nd(b.swir1 + b.red, b.nir + b.blue),
    range: [-0.5, 0.5], ramp: 'heat', desc: 'Separates bare soil from vegetation.', interp: 'Higher = more bare soil.' },
  { id: 'NBR', name: 'Normalized Burn Ratio', group: 'Burn', bands: ['nir', 'swir2'],
    formula: 'NBR = (NIR − SWIR2) / (NIR + SWIR2)', fn: (b) => nd(b.nir, b.swir2), range: [-0.5, 0.8], ramp: 'ndvi',
    desc: 'Sensitive to burned areas. Compute before and after a fire and difference them (dNBR) in Change Detection.',
    interp: 'Low/negative = recently burned or bare; high = healthy vegetation.' },
  { id: 'BAI', name: 'Burned Area Index', group: 'Burn', bands: ['red', 'nir'],
    formula: 'BAI = 1 / ((0.1 − Red)² + (0.06 − NIR)²)', fn: (b) => 1 / ((0.1 - b.red) ** 2 + (0.06 - b.nir) ** 2),
    range: [0, 500], ramp: 'burn', desc: 'Distance to a charcoal reference point in red/NIR space.', interp: 'Higher = more likely burned.' },
  { id: 'NDSI', name: 'Normalized Difference Snow Index', group: 'Snow', bands: ['green', 'swir1'],
    formula: 'NDSI = (Green − SWIR1) / (Green + SWIR1)', fn: (b) => nd(b.green, b.swir1), range: [-0.5, 1], ramp: 'water',
    desc: 'Snow is bright in green and dark in SWIR.', interp: 'Values above ~0.4 commonly indicate snow (also high for water — combine with NIR).' },
];
export const INDEX_BY_ID = Object.fromEntries(INDICES.map((i) => [i.id, i]));

// ------------------------------------------------------------------ data catalog
export const DATA_CATALOG = [
  { group: 'Vector', name: 'World countries (Natural Earth 1:110m)', type: 'geojson',
    url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson',
    source: 'Natural Earth (public domain)' },
  { group: 'Vector', name: 'States & provinces (Natural Earth 1:50m)', type: 'geojson',
    url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_1_states_provinces.geojson',
    source: 'Natural Earth (public domain)' },
  { group: 'Vector', name: 'Rivers & lake centerlines (1:110m)', type: 'geojson',
    url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_rivers_lake_centerlines.geojson',
    source: 'Natural Earth (public domain)' },
  { group: 'Vector', name: 'Populated places (1:110m)', type: 'geojson',
    url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_populated_places_simple.geojson',
    source: 'Natural Earth (public domain)' },
  { group: 'Vector', name: 'Roads (Natural Earth 1:10m, large)', type: 'geojson',
    url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_roads.geojson',
    source: 'Natural Earth (public domain)' },
  { group: 'Demo', name: 'Demo: world cities (bundled)', type: 'geojson', url: 'data/demo/cities.geojson', source: 'GeoVision demo data' },
  { group: 'Demo', name: 'Demo: analysis zones (bundled)', type: 'geojson', url: 'data/demo/zones.geojson', source: 'GeoVision demo data' },
  { group: 'Demo', name: 'Demo: road network (for network analysis)', type: 'geojson', url: 'data/demo/roads.geojson', source: 'GeoVision synthetic demo data' },
  { group: 'Demo', name: 'Demo: facilities (hospitals, stations)', type: 'geojson', url: 'data/demo/facilities.geojson', source: 'GeoVision synthetic demo data' },
  { group: 'Demo', name: 'Demo: vehicle GPS tracks (for geofencing)', type: 'geojson', url: 'data/demo/vehicle_tracks.geojson', source: 'GeoVision synthetic demo data' },
  { group: 'Terrain', name: 'Hillshade (AWS Terrain Tiles)', type: 'hillshade', source: TERRAIN.attribution },
  { group: 'Land cover', name: 'ESA WorldCover 2021 (WMS)', type: 'wms',
    url: 'https://services.terrascope.be/wms/v2?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=WORLDCOVER_2021_MAP&STYLES=&FORMAT=image/png&TRANSPARENT=true&CRS=EPSG:3857&WIDTH=256&HEIGHT=256&BBOX={bbox-epsg-3857}',
    source: '© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021), CC BY 4.0' },
  { group: 'Satellite', name: 'NASA GIBS MODIS Terra true color (daily)', type: 'xyz',
    url: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/{date}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg',
    maxzoom: 9, dated: true, source: 'NASA EOSDIS GIBS' },
  { group: 'Climate', name: 'NASA GIBS MODIS Land Surface Temp. (day)', type: 'xyz',
    url: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_Land_Surface_Temp_Day/default/{date}/GoogleMapsCompatible_Level7/{z}/{y}/{x}.png',
    maxzoom: 7, dated: true, source: 'NASA EOSDIS GIBS (visualization only, not analysis values)' },
];

// ------------------------------------------------------------------ lazily loaded libraries (v2.3)
export const LIBS = {
  ort: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/ort.wasm.min.js',
  ortBase: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/',
  three: 'https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js',
  gltf: 'https://cdn.jsdelivr.net/npm/three@0.147.0/examples/js/loaders/GLTFLoader.js',
  milsymbol: 'https://cdn.jsdelivr.net/npm/milsymbol@3.0.4/dist/milsymbol.js',
  qrcode: 'https://cdn.jsdelivr.net/npm/qrcode-generator@2.0.4/dist/qrcode.js',
  mqtt: 'https://cdn.jsdelivr.net/npm/mqtt@5.10.1/dist/mqtt.min.js',
};

// ------------------------------------------------------------------ object detection
// Built-in model: Ultralytics YOLO11n-OBB trained on DOTA v1 (aerial / satellite
// imagery, oriented boxes), exported to ONNX, 1024×1024 input. AGPL-3.0 licence.
export const DETECT_MODEL = {
  url: 'models/yolo11n-obb.onnx', name: 'YOLO11n-OBB (DOTA v1, 15 classes)', input: 1024, obb: true,
  classes: ['plane', 'ship', 'storage tank', 'baseball diamond', 'tennis court', 'basketball court', 'ground track field', 'harbor', 'bridge', 'large vehicle', 'small vehicle', 'helicopter', 'roundabout', 'soccer ball field', 'swimming pool'],
};
export const CLASS_COLORS = {
  plane: '#2a78d6', ship: '#eb6834', 'ship (SAR)': '#ff3d7f', helicopter: '#1baf7a', 'large vehicle': '#eda100', 'small vehicle': '#e87ba4', 'storage tank': '#4a3aa7',
  harbor: '#008300', bridge: '#e34948', 'swimming pool': '#2fb4c4', roundabout: '#8c6d31', 'tennis court': '#7d8a2e', 'basketball court': '#b05f9a',
  'baseball diamond': '#5b7f95', 'ground track field': '#a36a2b', 'soccer ball field': '#3f8f5a',
};
