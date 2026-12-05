// Step-by-step tutorials shown in Help → Help & tutorials and in docs/tutorials.html.
// Each step: { text, sel?: CSS selector to highlight ("Show me"), cmd?: command id to open ("Open") }.
// Pure data (no imports) so it can also be rendered outside the app.
export const TUTORIAL_GROUPS = ['Getting started', 'Data & editing', 'Analysis', 'Satellite imagery', 'AI & object detection', 'Maps, stories & sharing'];

const TB = (label) => `.toolbar .tool[aria-label^="${label}"]`;
export const TUTORIALS = [
  // ---------------------------------------------------------------- getting started
  { id: 'tour', group: 'Getting started', title: 'Tour of the GeoVision screen', time: '3 min', level: 'Beginner', tour: true,
    summary: 'Where everything is: menus, search, toolbar, layers, map controls, tool panel and status bar.',
    steps: [
      { title: 'Menu bar', text: 'Every tool lives in these menus: Project, Data, Analysis, Geoprocessing, Imagery, Raster, Map, Story, Layout, Reports, Tools and Help. ★ on the left holds your favourite tools.', sel: '#menubar' },
      { title: 'Search', text: 'Type a place name (“Dubai airport”), coordinates (25.25, 55.36 or 25°15′N 55°21′E) or a feature attribute and press Enter to fly there.', sel: '.search-wrap' },
      { title: 'Command palette', text: 'Press Ctrl K (or click here) and type any tool name — “buffer”, “NDVI”, “layout”… — the fastest way to find anything.', sel: '#btn-palette' },
      { title: 'Toolbar', text: 'Quick buttons grouped by task: panels, selection, drawing, measuring, analysis, insights, story & time, 3D & output. Hover a button to see its name.', sel: '#toolbar' },
      { title: 'Left panel', text: 'Tabs for Layers (your data, drawn top to bottom), Catalog (ready-made data), 3D, Places (bookmarks), Results and History.', sel: '#left-panel' },
      { title: 'Map controls', text: 'Zoom, compass (drag to tilt / rotate), home, basemap gallery, 3D terrain, full screen and your location.', sel: '.maplibregl-ctrl-top-right' },
      { title: 'Quick dock', text: 'One-click access to story, compare, timeline, detection, clipping, measuring, 3D, screenshot, basemaps and autosave.', sel: '.qdock' },
      { title: 'Status bar', text: 'Mouse coordinates (click to switch decimal / DMS), map scale, zoom level, autosave state and messages. Right-click the map to copy coordinates in other formats.', sel: '.statusbar' },
    ] },
  { id: 'add-data', group: 'Getting started', title: 'Add your data to the map', time: '3 min', level: 'Beginner', cmd: 'import',
    summary: 'Open files (GeoJSON, Shapefile, KML, GPX, CSV, GeoTIFF), ready-made layers and web services.',
    steps: [
      { text: 'Drag and drop files onto the map — GeoJSON, zipped Shapefile (.zip), KML / KMZ, GPX, CSV with latitude / longitude columns, or GeoTIFF.', sel: '#map' },
      { text: 'Or click “+ Add data” in the Layers tab (Data → Import data…) and choose files.', sel: '#left-body .btn.primary', cmd: 'import' },
      { text: 'For ready-to-use data open the Catalog tab: world boundaries, land cover, NASA daily imagery, hillshade and demo data. Click “Add”.', sel: '.tab[title="Catalog"]' },
      { text: 'Web services (XYZ tiles, WMS, WMTS, ArcGIS REST, OGC API, Cloud-Optimized GeoTIFF): Data → Add web service…', cmd: 'add-service' },
      { text: 'Your layer appears in the Layers tab. Click its name to make it active, double-click for its properties, use the eye to show / hide it and drag to change the drawing order.', sel: '#left-panel' },
    ] },
  { id: 'navigate', group: 'Getting started', title: 'Navigate, search and copy coordinates', time: '2 min', level: 'Beginner',
    summary: 'Move around the map, go to coordinates, bookmark places and copy coordinates in DD, DMS, UTM or MGRS.',
    steps: [
      { text: 'Drag to pan, scroll to zoom, right-drag (or Ctrl-drag) to rotate and tilt. Alt + ← / → steps back and forward through previous views.' },
      { text: 'Type a place or coordinates in the search box and press Enter.', sel: '.search-wrap' },
      { text: 'Right-click anywhere on the map: copy that point as decimal degrees, DMS, DDM, UTM, MGRS, Web Mercator, GeoJSON or WKT, centre or zoom there, drop a marker, or open it in Google Maps.', sel: '#map' },
      { text: 'Save the current view as a bookmark (Places tab or Project → Bookmark current view) to come back later — bookmarks can also become story-map steps.', cmd: 'bookmark' },
      { text: 'Change the background map with the basemap button under the zoom buttons: satellite, streets, topographic, dark, black and more.', sel: '.gv-bm-btn' },
    ] },
  { id: 'favourites', group: 'Getting started', title: 'Favourite tools and the command palette', time: '1 min', level: 'Beginner', cmd: 'favourites',
    summary: 'Pin the tools you use most to the toolbar.',
    steps: [
      { text: 'Open the command palette (Ctrl K) and type part of a tool name.', cmd: 'palette' },
      { text: 'Hover a result (or any menu item) and click ☆ to star it.' },
      { text: 'Starred tools appear in the ★ group at the left of the toolbar and in the ★ menu.', sel: '.fav-group' },
      { text: 'Tools → Favourite tools… lets you reorder or remove favourites.', cmd: 'favourites' },
    ] },
  { id: 'projects', group: 'Getting started', title: 'Save, open and autosave projects', time: '2 min', level: 'Beginner', cmd: 'save-project',
    summary: 'Keep your work: project files, autosave snapshots and version history.',
    steps: [
      { text: 'Project → Save project… (Ctrl S) downloads a .gvproj.json file with your layers, styles, labels, layout, story, dashboard and 3D models. Tick “include raster values” to keep analysis rasters editable.', cmd: 'save-project' },
      { text: 'Project → Open project… (Ctrl O) loads it again — on any computer.', cmd: 'open-project' },
      { text: 'Autosave keeps snapshots in this browser a few seconds after each change. Project → Autosave & version history… restores any earlier snapshot.', cmd: 'autosave' },
    ] },

  // ---------------------------------------------------------------- data & editing
  { id: 'style', group: 'Data & editing', title: 'Style a layer: colours, categories, symbols, animation', time: '5 min', level: 'Beginner', cmd: 'layer-props',
    summary: 'Single colour, categories or graduated classes, point symbols (incl. military), patterns and animated symbols.',
    steps: [
      { text: 'Select a layer in the Layers tab and click “Style” (or double-click its name).', sel: '#left-panel', cmd: 'layer-props' },
      { text: 'Choose a renderer: Single (one colour), Categories (one colour per value of a field) or Graduated (numeric classes with a colour ramp).' },
      { text: 'In the class list drag ⋮⋮ to reorder the legend, edit values and labels, ✕ removes a class, “+ Add class” adds one. Random colours / Palette / Reverse / Sort help quickly.' },
      { text: 'Points: “Change symbol…” opens the symbol gallery — shapes, transport, places, nature and military (APP-6 / 2525). “Upload icon…” uses your own PNG or SVG. In categories, click the small symbol in a class row to give that class its own symbol.' },
      { text: 'Polygons: set fill opacity and a fill pattern (hatch, dots, grid…). Lines and outlines: colour, width and dashed / dotted styles. Tick “None” next to any colour for no colour.' },
      { text: 'Animation: make points pulse, ripple, glow, blink, bounce or spin, and lines show flowing dashes, a moving light or a neon glow — great for routes, alerts and assets.' },
    ] },
  { id: 'labels', group: 'Data & editing', title: 'Label features', time: '3 min', level: 'Beginner', cmd: 'layer-props',
    summary: 'Show attribute values on the map with fonts, halos, boxes and placement control.',
    steps: [
      { text: 'Open the layer properties and choose the “Labels” tab.', cmd: 'layer-props' },
      { text: 'Pick the label field. Optionally add a second field, a prefix / suffix (e.g. “Pop: ”) and number decimals.' },
      { text: 'Try a preset (Classic, Bold caps, White on dark, Callout box…) then fine-tune the font, weight, size, colour, halo and background box.' },
      { text: 'Placement: around points, along lines or at the line centre; use the 3 × 3 anchor grid and offsets; rotate by a field; set the zoom range where labels are shown.' },
    ] },
  { id: 'table', group: 'Data & editing', title: 'Edit attributes like a spreadsheet', time: '4 min', level: 'Beginner', cmd: 'attr-table',
    summary: 'Open the attribute table, filter, edit cells, paste from Excel, find & replace.',
    steps: [
      { text: 'Select a layer and press Ctrl T (or the table button in the toolbar).', sel: TB('Attribute table'), cmd: 'attr-table' },
      { text: 'Click a row to select and highlight the feature; use the search box or “Selected only” to narrow the list.' },
      { text: 'Click “✎ Edit”: move with the arrow keys / Tab, type to replace a value, Enter or F2 to edit, Delete to clear, and paste a block copied from Excel.' },
      { text: '“⚲ Filters” adds a filter box per column: plain text = contains; also >, <, >=, <=, =, !=, null.' },
      { text: '“Set value…” fills one value into selected or filtered rows; “Find & replace…” works across fields (with regular expressions). The column menu ⋮ has statistics, calculate, rename, convert type and more. Undo with Ctrl Z.' },
    ] },
  { id: 'collect', group: 'Data & editing', title: 'Collect field data with phones (form → QR code → live map)', time: '10 min', level: 'Beginner', cmd: 'collect',
    summary: 'Design a mobile form with GPS, photos and conditions, share it as a link or QR code, and watch records arrive on the map in real time.',
    steps: [
      { text: 'Open Data → Field data collection (or the phone button on the toolbar). Choose a template — survey, damage assessment, tree inventory, asset inspection, route or area — or a blank form.', cmd: 'collect' },
      { text: 'Questions tab: add questions (text, number, choice, multiple choice, yes / no, date, photo, rating…), mark them required, drag ⋮⋮ to reorder. “Show this question only if…” hides questions until another answer matches. The phone preview on the right works like the real app.' },
      { text: 'Settings & location: title, colour, points / lines / areas or no location, GPS and / or tap on the map, required GPS accuracy, phone basemap and start view.' },
      { text: 'Destination — Google Sheets (live): open sheets.new, Extensions → Apps Script, paste the generated script, Deploy → Web app (Execute as Me, Anyone), paste the /exec URL and “Test connection”. Photos go to your Google Drive. Or use a webhook, or “Offline” (collectors export files).' },
      { text: 'Share tab: copy the link or show / print the QR code. Collectors scan it, the form opens in the phone browser (no app store), works offline and sends queued records when back online. “Add to home screen” turns it into an app.' },
      { text: 'Live data tab: “Start live map” checks the sheet every few seconds — new records appear as a “Live: …” layer with a pulse. Click a record in the feed to fly to it; open the attribute table, style, analyse or put it in a dashboard.' },
      { text: 'Offline teams: collectors tap ☰ → GeoJSON / CSV / Share file and send it to you; “Import files from phones…” merges them and skips duplicates.' },
    ] },
  { id: 'ais', group: 'Data & editing', title: 'Ships: live AIS and vessel movement playback', time: '5 min', level: 'Beginner', cmd: 'ais',
    summary: 'Watch ships move live (Baltic open data or worldwide through your relay), replay AIS files, inspect vessels and export tracks.',
    steps: [
      { text: 'Open the “Ships” tab in the left panel (or Data → Ships — AIS).', sel: '#left-tabs .tab[title="Ships"]', cmd: 'ais' },
      { text: 'Baltic live: click “Connect — live Baltic traffic”. Every vessel around Finland appears from Fintraffic’s open AIS and moves as new reports arrive (open data, no account).' },
      { text: 'Global live: AISStream.io gives free worldwide AIS but browsers cannot connect directly. Deploy the small relay in tools/ais-relay with your free key, paste its wss:// address and Connect for the map view, your AOI or the world.' },
      { text: 'File: open AIS CSV (NOAA MarineCadastre, Danish Maritime Authority…), NMEA !AIVDM logs or GeoJSON points. Ships move along their tracks — play, pause, change speed and drag through time. “Demo” loads a clearly labelled simulated scene.' },
      { text: 'Arrows point along the heading and are coloured by type (cargo green, tanker red, passenger blue…); dots are anchored or moored. Trails show where ships came from, dashed lines where they are heading in the next 15 minutes.' },
      { text: 'Click a ship for its card: flag, MMSI / IMO, status, speed, course, destination, ETA, size, track length. “Follow” keeps it centred.' },
      { text: 'Filter by type, “only under way”, “only inside my AOI”, or search names, MMSI or destinations. Traffic statistics show types, top destinations and the fastest ships.' },
      { text: 'Use in GeoVision: ships and tracks become normal layers (heat maps, buffers, AOI counts, dashboards, layouts). In live mode, “Save recording” keeps everything you watched as CSV to replay later.' },
    ] },
  { id: 'politics', group: 'Data & editing', title: 'Political map: constituencies, MPs, MLAs and election results', time: '6 min', level: 'Beginner', cmd: 'politics',
    summary: 'Explore India\u2019s 543 Lok Sabha and ~4,100 assembly constituencies with the 2024 Lok Sabha and latest assembly results, compare maps, open the election dashboard and map your own panchayat or ward results.',
    steps: [
      { text: 'Open the \u201cPolitics\u201d tab in the left panel (or Data \u2192 Political map). Boundaries and results load once (\u2248 1.5 MB compressed). The red line is the official India boundary (Survey of India).', sel: '#left-tabs .tab[title="Politics"]', cmd: 'politics' },
      { text: 'Pick a level: States & UTs, Lok Sabha (MP), Assembly (MLA) or Districts. \u201cTheme\u201d changes the map: winning party, NDA / INDIA alliance, victory margin, turnout, vote share of any party, NOTA, SC / ST seats, women MLAs, age, election year \u2026' },
      { text: 'Choose a state under \u201cArea\u201d to filter and zoom. Click a legend chip to highlight one party or class; click again to show all.' },
      { text: 'Hover a constituency for the winner and margin; click it for the profile: MP or MLA, party, all candidates with votes, NOTA, runner-up \u2014 and for a Lok Sabha seat the list of its assembly segments with their MLAs (click one to go down a level).' },
      { text: 'Search any constituency, MP, MLA or state in the search box.' },
      { text: '\u201cDashboard & charts\u201d opens full-screen charts: the House as a hemicycle, seats and vote share by party and alliance, victory margins, closest contests, assemblies by state (largest party, turnout, women MLAs) and a Sankey of assembly winner \u2192 Lok Sabha winner.' },
      { text: '\u201cCompare maps\u201d puts two political maps side by side with a swipe bar \u2014 e.g. Lok Sabha 2024 winner vs sitting MLA\u2019s party. \u201cDelimitation table\u201d lists seats, SC and ST seats per state.' },
      { text: '\u201cLocal bodies\u201d: add your Gram Panchayat or municipal ward boundaries as a layer, load a results CSV (one row per candidate) and GeoVision computes winners, margins and turnout and styles the map.' },
      { text: '\u201cThis map \u2192 layer\u201d and \u201cDownload CSV\u201d bring the current view into Layers (styling, labels, layouts, story maps, analysis) or a spreadsheet.' },
    ] },
  { id: 'railway', group: 'Data & editing', title: 'Railway: Indian trains moving by timetable', time: '4 min', level: 'Beginner', cmd: 'railway',
    summary: 'Watch all 14,484 trains of the Indian Railways weekly timetable on the map, inspect any train or station, and export the network for analysis.',
    steps: [
      { text: 'Open the “Rail” tab in the left panel (or Data → Railway) and click “Show trains on the map”. The timetable (≈ 2 MB) loads once.', sel: '#left-tabs .tab[title="Rail"]', cmd: 'railway' },
      { text: 'The clock shows the day and time (India Standard Time). ▶ / ❚❚ plays or pauses, the speed list fast-forwards (up to 3 hours per second), the slider jumps to any time of the week, and “Now” follows the real clock.' },
      { text: 'Trains move along their real routes by the timetable — they stop at stations for the halt time. Colours: Rajdhani red, Shatabdi green, Vande Bharat white, Superfast yellow, Express orange, Special purple. The network is coloured by trains per week.' },
      { text: 'Hover a train for its next stop and speed; click it (or search its number / name) to open the train card: route, distance, journey time, running days, progress and the full timetable. “Follow train” keeps it in view.' },
      { text: 'Click a station (or search its code, e.g. NDLS) for its departure / arrival board, sorted from the current time.' },
      { text: 'Filter by train type, jump to a region, change how many trains are drawn, or open “Network statistics” for the busiest stations, fastest and longest trains.' },
      { text: '“Use in GeoVision” turns the network, stations, running trains or one train route into normal layers — style them, run hot spots or buffers, build dashboards, layouts and story maps.' },
    ] },
  { id: 'draw', group: 'Data & editing', title: 'Draw, measure and set an area of interest (AOI)', time: '3 min', level: 'Beginner',
    summary: 'Sketch points, lines and polygons, measure distances / areas and define the AOI used by many tools.',
    steps: [
      { text: 'Use the drawing buttons (point, line, polygon, rectangle, circle). Click to add vertices, double-click to finish. Esc cancels.', sel: TB('Draw polygon') },
      { text: 'Measure distance (M) or area: click points on the map; results show in metres / kilometres and hectares.', sel: TB('Measure distance') },
      { text: 'Draw an area of interest (AOI) with the AOI button — imagery search, analysis, clipping and training-chip capture use it.', sel: TB('Draw area of interest'), cmd: 'aoi-rect' },
      { text: 'Or make the AOI from a selected polygon: Map → AOI from selected feature.', cmd: 'aoi-from-sel' },
    ] },
  { id: 'layers-bulk', group: 'Data & editing', title: 'Manage many layers at once', time: '1 min', level: 'Beginner',
    summary: 'Show / hide all, select several layers, remove, filter.',
    steps: [
      { text: 'The checkbox at the top of the Layers tab shows or hides all layers at once.', sel: '.layer-bulk' },
      { text: '“Select” adds a checkbox to every layer — tick several, then Show, Hide, Zoom or Remove them together.' },
      { text: '⋯ offers: show all, hide all, invert, compact list, remove hidden layers, remove visible layers or remove all. With many layers, type in “Filter layers…”.' },
    ] },

  // ---------------------------------------------------------------- analysis
  { id: 'buffer', group: 'Analysis', title: 'Your first analysis: buffer and count points', time: '3 min', level: 'Beginner', cmd: 'tool-buffer',
    summary: 'Run a geoprocessing tool and use its result.',
    steps: [
      { text: 'Add the demo data (Catalog tab → Demo) or your own point layer.' },
      { text: 'Analysis → Buffer… : choose the layer, a distance (e.g. 50 km) and Run.', cmd: 'tool-buffer' },
      { text: 'The result is a new layer. Analysis → Count points in polygons… then counts how many points fall inside each buffer.', cmd: 'tool-count-points' },
      { text: 'Every tool panel has “How this tool works” with the method and limits; finished runs are listed in the History tab so you can document your workflow.' },
    ] },
  { id: 'toolbox', group: 'Analysis', title: 'Geoprocessing toolbox (50+ tools)', time: '2 min', level: 'Intermediate', cmd: 'toolbox',
    summary: 'Find any tool: geometry, grids, statistics, interpolation, raster ↔ vector.',
    steps: [
      { text: 'Open Geoprocessing → Geoprocessing toolbox (or the toolbar button).', cmd: 'toolbox', sel: TB('Geoprocessing toolbox') },
      { text: 'Type in the search box (“hot spot”, “contour”, “fishnet”) or browse the groups.' },
      { text: 'Typical chains: points → Kernel density (heat map) → Contours; points → IDW interpolation; polygons → Dissolve → Multi-ring buffer; Hot spot analysis (Getis-Ord Gi*) for significant clusters.' },
    ] },
  { id: 'fishnet', group: 'Analysis', title: 'Fishnet grid and map grid lines', time: '2 min', level: 'Intermediate', cmd: 'tool-fishnet',
    summary: 'Create survey / sampling grids in exact metres and lat-long or UTM grid lines.',
    steps: [
      { text: 'Geoprocessing → Fishnet: choose the extent (view, AOI or a layer), the cell size in metres (0 = automatic) or rows × columns.', cmd: 'tool-fishnet' },
      { text: 'Output polygons, grid lines or centre points; cells are labelled A1, B2… for map sheets or field teams. Tick “Keep only cells touching the layer’s polygons” to cover only your study area.' },
      { text: 'Grid lines (graticule) makes lat-long lines with DMS labels or UTM metre lines.', cmd: 'tool-graticule' },
    ] },
  { id: 'select', group: 'Analysis', title: 'Select by attributes and by location', time: '2 min', level: 'Beginner', cmd: 'query',
    summary: 'Find features that match a condition or lie inside / near other features.',
    steps: [
      { text: 'Analysis → Query builder: build “population > 1000000 AND continent = Asia” with drop-downs; matching features are selected.', cmd: 'query' },
      { text: 'Analysis → Select by location: e.g. points that are completely within the selected polygons.', cmd: 'select-location' },
      { text: 'Selected features are highlighted yellow; the attribute table can show only them, export them or use them as the AOI.' },
    ] },
  { id: 'network', group: 'Analysis', title: 'Routes and service areas', time: '3 min', level: 'Intermediate', cmd: 'net-build',
    summary: 'Build a network from a road layer, find shortest routes and isochrones.',
    steps: [
      { text: 'Add a line layer of roads (Catalog → Demo road network).' },
      { text: 'Analysis → Network analysis — build network: choose the road layer (and speed field if any).', cmd: 'net-build' },
      { text: 'Shortest / fastest route: click start and end points. Service area: click a facility and choose travel distances / times.', cmd: 'net-route' },
    ] },

  // ---------------------------------------------------------------- satellite imagery
  { id: 'ndvi', group: 'Satellite imagery', title: 'Find a Sentinel-2 scene and compute NDVI', time: '5 min', level: 'Beginner', cmd: 'stac-search',
    summary: 'Search free satellite imagery and calculate a vegetation index.',
    steps: [
      { text: 'Zoom to your area and draw an AOI (optional but recommended).', sel: TB('Draw area of interest') },
      { text: 'Open Imagery → Earth Observation Explorer. Choose Sentinel-2 (10 m) or Landsat, a date range and maximum cloud cover, then Search.', cmd: 'stac-search', sel: TB('Earth Observation Explorer') },
      { text: 'Scene footprints appear on the map. Pick a clear scene and “Add to map” (true colour) or open it in the Spectral Index Lab.' },
      { text: 'Spectral Index Lab: choose NDVI (or NDWI, NDBI, NBR, SAVI…), tick “Clip to AOI” and Compute. You get a coloured raster, statistics, histogram and class areas.', cmd: 'index-lab' },
      { text: 'Resolution: the result keeps the original pixels — 10 m for Sentinel-2, 30 m for Landsat. If the same scene is already on the map, “Same pixels as … on the map” lines the index up pixel-for-pixel with that image. Very large areas are reduced to the pixel limit (Tools → Appearance & performance → Raster detail) and the result says so.' },
      { text: 'Click on the raster to read pixel values; export it as GeoTIFF from the layer menu.' },
    ] },
  { id: 'change', group: 'Satellite imagery', title: 'Change detection between two dates', time: '4 min', level: 'Intermediate', cmd: 'change',
    summary: 'Measure vegetation loss, burn severity or other change.',
    steps: [
      { text: 'Search two scenes of the same place (before and after) in the Earth Observation Explorer.', cmd: 'stac-search' },
      { text: 'Imagery → Change detection: choose before, after, the index (ΔNDVI, dNBR…) and a threshold.', cmd: 'change' },
      { text: 'The result shows loss / gain areas with hectares; add it to a report or layout.' },
    ] },
  { id: 'history', group: 'Satellite imagery', title: 'Historical imagery: Wayback, timeline and swipe', time: '4 min', level: 'Beginner', cmd: 'eo-wayback',
    summary: 'See how a place changed since 2014 with very-high-resolution imagery.',
    steps: [
      { text: 'Zoom close to a place (e.g. a port or airport). Imagery → Esri Wayback — “Find imagery versions at map centre” lists only the dates when the imagery actually changed there.', cmd: 'eo-wayback' },
      { text: 'Tick versions to add them as layers.' },
      { text: 'Compare two dates with the swipe tool (vertical / horizontal), side-by-side maps or a spyglass.', cmd: 'compare', sel: TB('Compare') },
      { text: 'Or play them all: Imagery timeline — order frames by date, cross-fade, set the speed and record a video.', cmd: 'timeline' },
    ] },
  { id: 'oam', group: 'Satellite imagery', title: 'Open drone & aerial imagery from OpenAerialMap', time: '4 min', level: 'Beginner', cmd: 'oam',
    summary: 'Find 2–20 cm drone / aerial images (HOT OpenAerialMap), add them to the map and compute RGB vegetation indices at full resolution.',
    steps: [
      { text: 'Zoom to a town or district, then open Imagery → OpenAerialMap (or the “OpenAerialMap” tab in the Earth Observation Explorer).', cmd: 'oam' },
      { text: '1 · Area: map view, your AOI or worldwide. 2 · Filters: drone / aircraft / satellite, dates and pixel size (e.g. ≤ 10 cm). 3 · Search — footprints appear on the map; click one to find its card.' },
      { text: '“+ Add to map” streams the image as tiles. It works like any imagery layer: compare (swipe), clip to AOI, object detection, layouts and story maps.' },
      { text: '“Pixels / indices” reads the original GeoTIFF for the view or AOI at full resolution (red, green, blue bands).' },
      { text: 'In the Spectral Index Lab choose GLI, VARI, NGRDI, ExG or RGBVI (RGB / drone indices — NDVI needs a near-infrared band). The result has exactly the same pixels as the drone image.', cmd: 'index-lab' },
      { text: '⋯ menu: copy the XYZ tile URL (QGIS, JOSM, iD), download the GeoTIFF or open the STAC metadata. Please credit the producer and licence shown on the card.' },
    ] },
  { id: 'clip', group: 'Satellite imagery', title: 'Clip imagery to your AOI or polygons', time: '2 min', level: 'Beginner', cmd: 'clip-imagery',
    summary: 'Cut Esri / Wayback / any imagery or raster to an exact shape and download it.',
    steps: [
      { text: 'Draw an AOI, or select polygons (or use a polygon layer).', sel: TB('Draw area of interest') },
      { text: 'Imagery → Clip / mask imagery: choose the source (Esri World Imagery, a Wayback date, a tile layer or a raster), the clip area and “Mask to shape” or “Clip to rectangle”.', cmd: 'clip-imagery' },
      { text: 'Click “Clip imagery”. The result is a raster layer; the message offers “Download PNG + world file” for use in QGIS / ArcGIS.' },
      { text: 'For analysis rasters (NDVI, DEM…) use Raster → Clip / mask raster; Geoprocessing → Extract raster values to points samples rasters at your points.', cmd: 'clip-raster-cmd' },
    ] },
  { id: 'lulc', group: 'Satellite imagery', title: 'Land-cover classification', time: '6 min', level: 'Intermediate', cmd: 'lulc',
    summary: 'Classify a scene into water, vegetation, built-up… with training polygons.',
    steps: [
      { text: 'Load a Sentinel-2 or Landsat scene (Earth Observation Explorer).', cmd: 'stac-search' },
      { text: 'Draw training polygons in a new layer and give them a class field (water, trees, urban, bare…).' },
      { text: 'Imagery → LULC classification: choose the scene, training layer and class field, and Random forest (or k-means for unsupervised).', cmd: 'lulc' },
      { text: 'Check the accuracy table and class areas; rename / recolour classes in the layer style.' },
    ] },

  // ---------------------------------------------------------------- AI
  { id: 'detect', group: 'AI & object detection', title: 'Detect aircraft, ships and vehicles', time: '3 min', level: 'Beginner', cmd: 'detect',
    summary: 'Run the AI detector on very-high-resolution imagery and get counts and a report.',
    steps: [
      { text: 'Zoom to an airport, port or parking area (zoom 16–18). Draw an AOI to limit the area.', sel: TB('Draw area of interest') },
      { text: 'Open Imagery → Object detection (or the Detect button).', cmd: 'detect', sel: TB('Object detection') },
      { text: 'Choose the imagery: Esri latest, a Wayback date, your layer or an uploaded picture. Tick the object classes and set the minimum confidence.' },
      { text: 'Detect objects: boxes appear as a layer with class, confidence and length; you also get counts, an annotated image, CSV and an HTML / PDF report.' },
      { text: '“Compare two dates” finds new and disappeared objects between two images and builds a change report.', cmd: 'detect-change' },
    ] },
  { id: 'train', group: 'AI & object detection', title: 'Train your own detector (annotate → train → deploy)', time: '20 min + training', level: 'Advanced', cmd: 'training',
    summary: 'Create training data, train a YOLO model for free in Google Colab and use it in GeoVision.',
    steps: [
      { text: 'Open Imagery → AI training studio.', cmd: 'training' },
      { text: '“+ Add images” → From the map: choose the imagery, area, zoom (keep the same zoom you will detect at) and chip size (640 px). Optionally pre-fill labels from a vector layer. Click “Capture chips”.' },
      { text: 'Add your classes on the right (e.g. truck, tank, boat). Draw boxes with B, rotated boxes with R, circles with C (drag from the centre — storage tanks, roundabouts) or polygons with P (click the corners, Enter or click the first point to close). 1–9 picks the class; A / D go to the previous / next image; E marks an image with no objects.' },
      { text: 'Editing: drag the handles to resize or rotate, drag polygon corners, double-click an edge to add a corner, arrow keys nudge (Shift = 10 px), Ctrl D duplicates, Z zooms to the shape. ☀ / ◐ brighten dark images (display only) and the ● next to a class hides it while you work.' },
      { text: 'Speed up: “Pre-annotate this image” uses the current model — accept suggestions with Enter / Y, reject with N, correct the rest.' },
      { text: 'Annotate a few hundred objects across varied images, then click “⇩ Training kit”: YOLO OBB for rotated boxes, YOLO-seg if you drew polygons / circles (outlines), plain YOLO for boxes.' },
      { text: 'Open train_colab.ipynb in Google Colab, choose a T4 GPU, run the cells, upload the zip, and download geovision_model.onnx when finished.' },
      { text: 'Imagery → AI models → “Import ONNX model”. Class names are read from the file and it becomes the active detector.', cmd: 'ai-models' },
      { text: '“Evaluate…” shows precision, recall and mAP@0.5 on your validation images. “Deploy to site…” publishes the model for every visitor of your GitHub site.' },
    ] },
  { id: 'sar', group: 'AI & object detection', title: 'Detect ships in SAR (radar) images', time: '3 min', level: 'Intermediate', cmd: 'detect-sar',
    summary: 'Find vessels in Sentinel-1, Umbra, Capella or ICEYE images — day or night, through clouds.',
    steps: [
      { text: 'Load a SAR image: Imagery → Open data (Umbra / Capella / ICEYE events) or Sentinel-1 from the Earth Observation Explorer.', cmd: 'eo-opendata' },
      { text: 'Imagery → SAR ship detection (CFAR). Choose the SAR layer as the source.', cmd: 'detect-sar' },
      { text: 'Set the sensitivity k (lower finds more), the minimum and maximum ship length, keep “Ignore bright land” on, and Detect.' },
    ] },

  // ---------------------------------------------------------------- maps, stories & sharing
  { id: 'layout', group: 'Maps, stories & sharing', title: 'Make a print map (PDF / PNG / SVG)', time: '5 min', level: 'Beginner', cmd: 'layout',
    summary: 'Design a map page with title, legend, scale, north arrow, grid, charts and symbols.',
    steps: [
      { text: 'Set up the map view (layers, styles, zoom) first, then open Layout → Map layout designer (Ctrl P).', cmd: 'layout', sel: TB('Map layout designer') },
      { text: 'Choose the paper (A4…A0, landscape / portrait) on the right. A template with title, map, legend, scale bar, north arrow and overview is created.' },
      { text: 'Drag elements to move them, drag handles to resize; Delete removes; Ctrl D duplicates; “Align on page” buttons line things up. Double-click text to edit; {project}, {date}, {scale} are filled in automatically.' },
      { text: 'Add charts, symbols, animated markers, arrows, logos or text from the left column.' },
      { text: 'Select the map frame to turn on the graticule: lat-long or UTM, DMS labels, horizontal / vertical / parallel label direction, lines, crosses or frame ticks.' },
      { text: 'Pick PDF, PNG, JPEG or SVG and the resolution (300 dpi for print), then Export.' },
    ] },
  { id: 'story', group: 'Maps, stories & sharing', title: 'Create a story map', time: '8 min', level: 'Intermediate', cmd: 'story-builder',
    summary: 'Combine maps, text, images, before / after sliders and charts into one web page.',
    steps: [
      { text: 'Open Story → Story builder.', cmd: 'story-builder', sel: TB('Story builder') },
      { text: 'Add a cover, then sections: Map step (captures the current view and layers), Text, Image, Image compare, Historical imagery, Key numbers, Chart, Audio…' },
      { text: 'For each map step set up the map (zoom, layers, basemap) and click “Capture current map”; add legend, north arrow, markers and narration if you like.' },
      { text: 'Choose a theme (11 themes) and layout (floating or sidecar). Preview on desktop / tablet / phone.', cmd: 'story-preview' },
      { text: 'Publish: download one HTML file and upload it to your GitHub Pages site (or any web host).', cmd: 'story-publish' },
    ] },
  { id: 'dashboard', group: 'Maps, stories & sharing', title: 'Dashboards, charts and reports', time: '4 min', level: 'Intermediate', cmd: 'dashboard',
    summary: 'Summarise layers with KPIs, charts, tables and a live map; build an analysis report.',
    steps: [
      { text: 'Reports → Chart builder: choose a layer, a category and a value field; bar, pie, line, scatter or histogram.', cmd: 'chart-builder' },
      { text: 'Reports → Dashboard builder: add KPI, chart, table, text, QR code and live map widgets on a grid; widgets update with filters.', cmd: 'dashboard' },
      { text: 'Reports → Report builder collects your results, maps and tables into an HTML / PDF report.', cmd: 'report' },
    ] },
  { id: 'qr', group: 'Maps, stories & sharing', title: 'Share maps with a link and QR code', time: '3 min', level: 'Beginner', cmd: 'share-map',
    summary: 'QR codes for the map view, story maps, reports, dashboards and print layouts.',
    steps: [
      { text: 'Map → Share map view: the link opens GeoVision at the same place, zoom, rotation and basemap. Copy it, share it, download the QR code (PNG / SVG) or print a poster. Change the colours or the logo in the middle.', cmd: 'share-map' },
      { text: 'Links must point to your published site (GitHub Pages) for phones to open them — enter its address once under “Published site address”; GeoVision remembers it.' },
      { text: 'Print layouts: Layout → add “QR code” (Graphics group). Leave the link empty to use the current map view, or paste any link; set the colours and caption.', cmd: 'layout' },
      { text: 'Reports: add a “QR code” element; dashboards: add a “QR code” widget — both default to the map-view link.' },
      { text: 'Story maps: after “Publish story”, choose “QR code for the story…” (Story menu) to get a QR code for the published page.', cmd: 'story-qr' },
      { text: 'Any other link or text: Tools → QR code generator.', cmd: 'qr-code' },
    ] },
  { id: '3d', group: 'Maps, stories & sharing', title: '3D terrain, buildings and 3D models', time: '3 min', level: 'Beginner', cmd: 'tab-3d',
    summary: 'Tilt the map, extrude layers and place 3D models.',
    steps: [
      { text: 'Press 3 (or the 3D button) for terrain; hold right mouse button to tilt.', sel: '.maplibregl-ctrl-top-right' },
      { text: 'Open the 3D tab: OpenStreetMap 3D buildings, and “Extrude a layer” by a height field.', sel: '.tab[title="3D"]', cmd: 'tab-3d' },
      { text: '3D models → “+ Sample models”: buildings, aircraft, ships, vehicles, trees, wind turbines… or import your own glTF / GLB / OBJ. Set position, height, heading and size.' },
      { text: '“Place copies on a point layer” puts a model on every point — e.g. trees from a survey.' },
    ] },
  { id: 'publish', group: 'Maps, stories & sharing', title: 'Publish or update GeoVision on GitHub Pages', time: '5 min', level: 'Beginner',
    summary: 'Put your own GeoVision online for free and update it to new versions.',
    steps: [
      { text: 'Create a public repository on github.com (e.g. geovision-webgis).' },
      { text: 'Unzip the GeoVision download and upload all files (Add file → Upload files), keeping the folders. index.html must be at the top level.' },
      { text: 'Settings → Pages → Source: GitHub Actions (or “Deploy from a branch”, main, / root). After about a minute the site is live at https://<user>.github.io/<repository>/.' },
      { text: 'To update: upload the new files over the old ones and commit — the site redeploys automatically. Files larger than 25 MB (big models) need git or Git LFS.' },
    ] },
];

/** Stand-alone, printable HTML guide of all tutorials (Help → Download guide, docs/tutorials.html). */
export function tutorialsHTML(app = { name: 'GeoVision', creator: 'Rahul Gawai', creatorTitle: 'Geospatial Analyst', version: '' }) {
  const e = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const toc = TUTORIAL_GROUPS.map((g) => `<li><b>${e(g)}</b><ol>${TUTORIALS.filter((t) => t.group === g).map((t) => `<li><a href="#${t.id}">${e(t.title)}</a></li>`).join('')}</ol></li>`).join('');
  const body = TUTORIAL_GROUPS.map((g) => `<h2>${e(g)}</h2>${TUTORIALS.filter((t) => t.group === g).map((t) => `<section id="${t.id}"><h3>${e(t.title)}</h3><p class="meta">${e(t.level)} · ${e(t.time)}</p><p>${e(t.summary)}</p><ol>${t.steps.map((s) => `<li>${s.title ? `<b>${e(s.title)}.</b> ` : ''}${e(s.text)}</li>`).join('')}</ol></section>`).join('')}`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${e(app.name)} — step-by-step tutorials</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sora:wght@600;700&family=Source+Sans+3:wght@400;600&display=swap">
<style>:root{--ink:#102236;--ink2:#5a6b7f;--acc:#1f7ae0;--line:#d6e0ea}*{box-sizing:border-box}body{font:16px/1.6 "Source Sans 3",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);margin:0;background:#eef3f8}h1,h2,h3{font-family:Sora,"Segoe UI",sans-serif;letter-spacing:-.01em}main{max-width:860px;margin:0 auto;padding:32px 20px 60px;background:#fff}
h1{font-size:28px;margin:0 0 4px}h2{margin:36px 0 8px;padding-bottom:6px;border-bottom:2px solid var(--acc);font-size:21px}h3{margin:22px 0 2px;font-size:17px}.meta{color:var(--ink2);font-size:13px;margin:0}
section{break-inside:avoid;padding:4px 0 8px;border-bottom:1px solid var(--line)}ol ol{margin:4px 0 10px}li{margin:4px 0}a{color:var(--acc)}.sub{color:var(--ink2)}nav{background:#f4f7f8;border-radius:10px;padding:12px 18px;margin:18px 0}
@media print{body{background:#fff}main{padding:0}nav{break-after:page}}</style></head><body><main>
<h1>${e(app.name)} — step-by-step tutorials</h1><p class="sub">Version ${e(app.version)} · created by ${e(app.creator)}, ${e(app.creatorTitle)} · ${TUTORIALS.length} tutorials</p>
<p>Tip: inside the app open <b>Help → Help &amp; tutorials</b> (or press <b>F1</b>) — the same tutorials with “Show me” highlights, “Open” buttons and guided tours.</p>
<nav><b>Contents</b><ol>${toc}</ol></nav>${body}
<p class="sub" style="margin-top:30px">© ${new Date().getFullYear()} ${e(app.creator)}</p></main></body></html>`;
}
