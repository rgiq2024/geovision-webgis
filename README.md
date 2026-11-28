# GeoVision

**Interactive GIS, Remote Sensing & Spatial Analysis Platform** — a complete, browser-only GIS that you can publish for free on **GitHub Pages**. No server, no build step, no API keys.

**Created by Rahul Gawai, Geospatial Analyst.**

Everything runs client-side: vector analysis with Turf.js, satellite imagery read directly from Cloud-Optimized GeoTIFFs (Sentinel-2, Landsat) through public STAC APIs, and all spectral / statistical computation in JavaScript on the image's native projected grid.

---

## Publish on GitHub Pages (5 minutes)

1. Create a new repository on GitHub, e.g. `geovision-webgis` (public).
2. Upload the contents of this folder (keep the structure; `index.html` must be at the repository root):
   ```bash
   cd geovision-webgis
   git init && git add . && git commit -m "GeoVision"
   git branch -M main
   git remote add origin https://github.com/<your-user>/geovision-webgis.git
   git push -u origin main
   ```
   (or drag & drop the files in the GitHub web UI → *Add file → Upload files*).
3. In the repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
   The included workflow `.github/workflows/pages.yml` deploys on every push to `main`.
   *Alternative:* Source = “Deploy from a branch”, branch `main`, folder `/ (root)`.
4. After ~1 minute the site is live at `https://<your-user>.github.io/geovision-webgis/`.

`.nojekyll` is included so GitHub serves every file as-is.

### Run locally
ES modules need a web server (opening `index.html` from disk will not work):
```bash
python3 -m http.server 8000     # then open http://localhost:8000
```
Add `?demo=0` to the URL to start without the demo layers.

### Single-file HTML editions (`dist/`)
- **`dist/GeoVision.html`** — the whole app in one file (≈ 9 MB): open it by double-click, no web server needed. Demo data, the Railway timetable and the phone-form preview are built in. Libraries, basemaps and imagery still come from the internet.
- **`dist/GeoVision-Railway.html`** — the Railway map on its own (≈ 8 MB); "→ layer" buttons save GeoJSON files.
- **`dist/GeoVision-whats-new.html`** (also `docs/whats-new.html`) — release notes 2.7–2.9 with screenshots.
- Limits of the single file: the built-in detector model (11 MB) is not inside — set your published site address once (*Map → Share map view*) and it loads from there, or import an ONNX model. Field-form links / QR codes must point to the published site.
- Rebuild after changing the code: `cd tools && npm install && node build-html.mjs`.

### Customise
- App name, subtitle, creator credit, start view: `js/config.js` → `APP`
- Basemaps, STAC catalogs, data catalog, colour ramps, spectral index formulas and classes: `js/config.js`
- Theme colours: CSS variables at the top of `css/style.css`

---

## Features

**New in 2.10 — Ships (AIS)**

- **Ships tab** (left panel → **Ships**, *Data → Ships — AIS*, or the ship button on the toolbar): see vessels move on the map.
  - **Baltic live** — every vessel around Finland from Fintraffic's open AIS ([Digitraffic](https://www.digitraffic.fi/en/marine-traffic/), CC BY 4.0, no key): REST snapshot plus a live MQTT stream (falls back to 30-second updates).
  - **Global live** — [AISStream.io](https://aisstream.io) (free key) through your own small relay in `tools/ais-relay` (AISStream does not allow direct browser connections; the relay keeps your key secret). The relay can also forward NMEA `!AIVDM` or simple JSON from your own receiver.
  - **File playback** — AIS CSV (NOAA MarineCadastre, Danish Maritime Authority, most exports), NMEA logs (with tag-block times) and GeoJSON points become tracks you can play, pause, speed up and scrub through.
  - **Demo** — a clearly labelled *simulated* scene (names start with "SIM") to try everything offline.
  - Ship arrows rotated by heading and coloured by type, anchored/moored dots, trails, predicted path, names, OpenSeaMap sea marks; vessel card (flag from MMSI, IMO, call sign, status, speed, course, destination, ETA, size, track); filters (type, under way, inside AOI, age), search, traffic statistics; follow mode.
  - Ships, tracks and live recordings export to normal GeoVision layers or CSV.
  - AIS is what ships broadcast — positions can be delayed, missing or wrong. Not for navigation.

**New in 2.9 — Railway tab**

- **Indian Railways, live by timetable** (left panel → **Rail**, *Data → Railway*, or the train button on the toolbar): all **14,484 trains** and **8,639 stations** of the weekly timetable move on the map.
  - Trains follow their real route geometry **by the schedule**: they run each section at its timetabled speed and wait at stations for the halt time; weekly loop for every running day.
  - Clock in India Standard Time: play / pause, fast-forward (real time … 3 h per second), week slider, **Now** = follow the real clock.
  - Rail network coloured and sized by **trains per week** on each section; stations and major hubs; train-type colours (Rajdhani, Shatabdi, Vande Bharat, Superfast, Express, Special).
  - **Train card:** route, distance, journey time, running days, live progress, next stop and speed, full timetable (arr / dep / halt / km / day), follow mode, CSV export, "route as layer".
  - **Station board:** next departures / arrivals at any station.
  - Search by train number, name or station code; type filters; region jumps; density control; network statistics (busiest stations, fastest and longest trains).
  - Export the network, stations, running trains or a route as normal GeoVision layers for styling, analysis, dashboards, layouts and stories.
  - Data and idea: [Rail Route Rendering](https://sonakshimehrotra.github.io/Rail-Route-Rendering/) by Sonakshi Mehrotra, converted to `data/railway/india-trains.json` (7.6 MB, ≈ 2.2 MB as served with gzip by GitHub Pages). Positions are scheduled, not live GPS.

**New in 2.8 — new look, OpenAerialMap, full-resolution indices**

- **New look** (shared with the GeoAI Urban Mapping Platform): night-navy header and status bar, signal-blue actions, Sora + Source Sans 3 type, pill navigation and buttons, white cards on a paper background, **numbered workflow steps** in tool panels, and a hero welcome screen. Dark theme and mobile layout updated too.
- **OpenAerialMap** (*Imagery → OpenAerialMap*, or the tab in the Earth Observation Explorer): open drone, aerial and satellite imagery from the Humanitarian OpenStreetMap Team ([imagery.hotosm.org](https://imagery.hotosm.org)).
  - Search by map view, AOI or worldwide; filter by platform (drone / aircraft / satellite), date and pixel size; sort newest / sharpest; footprints and thumbnails on the map.
  - **Add to map** as tiles (served by OAM's TiTiler) — works with compare, clip, object detection, layouts and stories.
  - **Pixels / indices** reads the original Cloud-Optimized GeoTIFF at full resolution as red / green / blue bands.
  - New **RGB vegetation indices** for drone photos: GLI, NGRDI, ExG, RGBVI (plus VARI).
  - Copy the XYZ URL for QGIS / JOSM / iD, download the GeoTIFF, open the STAC metadata.
- **Indices keep the original resolution:** NDVI and every index (and change detection / LST) are computed on the image's **native pixels** (10 m Sentinel-2, 30 m Landsat, cm-level drone images) — or on **exactly the same grid as the image already on the map**. Scenes added to the map are also read at native resolution. Only areas larger than the pixel limit (*Tools → Appearance & performance → Raster detail*, 4–64 megapixels, default 16) are reduced, and every result states its pixel size ("Original resolution ✓" or "Reduced ×2 → 20 m").

**New in 2.7 — field data collection, QR codes, better annotation**

- **Field data collection** (*Data → Field data collection*, phone button on the toolbar): a mobile data-collector app that you design inside GeoVision.
  - **Form designer:** 15 question types (text, number, choice, multiple choice, yes / no, date / time, photo, rating, e-mail, phone, section headings…), required answers, hints, defaults, min / max, **show-if conditions**, drag to reorder, 7 templates (survey, damage assessment, tree inventory, asset inspection, route, area, blank) and a **live phone preview**.
  - **Location:** points, lines or polygons from GPS (with accuracy check) and / or tapping the map; streets or satellite basemap on the phone.
  - **Share as a link or QR code** (printable poster). The form opens in any phone browser (`collect.html`) — no app store. It is a PWA: add it to the home screen, it works **offline** and queues records until the phone is back online.
  - **Real time:** records go to **your own Google Sheet** (generated Apps Script; photos saved to your Google Drive) or to any **webhook**. *Live data → Start live map* shows new records on the map within seconds, with a live feed and KPIs.
  - **No internet service?** Use *Offline*: collectors export GeoJSON / CSV / share the file; *Import files from phones* merges them and skips duplicates.
  - Privacy: the form link holds only the form and a submit token; the key to read records stays in your browser and in your script.
- **QR codes everywhere:** *Map → Share map view* (link reopens the same place, zoom and basemap), **Layout** QR element, **Report** QR element, **Dashboard** QR widget, **Story** “QR code for the published story”, and *Tools → QR code generator*. PNG / SVG download, colours, centre logo, caption, printable poster.
- **Annotation studio:** **circles** (C) and **polygons** (P), vertex dragging and inserting, arrow-key nudge, Ctrl D duplicate, Z zoom-to-shape, brightness / contrast, hide a class; **YOLO-seg** export / import, COCO segmentation and GeoJSON outlines.

> Field forms and QR links must point to your **published** site (e.g. `https://<user>.github.io/geovision-webgis/`), because phones cannot open `localhost`. Enter that address once in the share dialog.

**New in 2.6 — help & tutorials, and train your own object detector**

- **Help & tutorials:** press **F1**, click **?** in the header, or use *Help → Help & tutorials*.
  - 33 step-by-step tutorials, searchable, with progress tracking.
  - **Show me** highlights the button or panel on screen, and **Open** launches the tool.
  - Guided walkthroughs, including a 2-minute screen tour.
  - A printable guide (`docs/tutorials.html`).

- **AI Training studio** (*Imagery → AI training studio*): build training data for object detection.
  - **Images:**
    - **chips captured from the map**, at any zoom, from Esri World Imagery, any Esri Wayback release, tile layers or rasters. They keep their georeference.
    - **uploaded pictures** (drone, screenshots);
    - an **existing YOLO dataset (.zip)**.
  - **Annotation:**
    - **boxes** (B) and **rotated boxes** (R), with move, resize and rotate handles;
    - classes with colours, number keys 1–9, copy / paste, undo;
    - background images, a train / validation split, and filters (to do / AI review / done).
  - **Faster labelling:**
    - **AI pre-annotation** with the active model: suggestions are shown dashed, then accept (Y / Enter) or reject (N);
    - **labels pre-filled from any vector layer**: digitised polygons / points, or earlier detection results become (rotated) boxes.
  - **Export:** **YOLO OBB**, **YOLO detect**, **COCO JSON** (with rotated polygons), and **georeferenced GeoJSON** (or straight to a map layer).
  - **Training kit:** one zip containing the dataset, `train.py` (Ultralytics) and a **Google Colab notebook** (free GPU). Training produces `geovision_model.onnx`.
- **AI models** (*Imagery → AI models*):
  - **Import** a YOLO v8 / 11 / 26 ONNX model (detect or OBB, incl. NMS-free exports). Class names, input size and task are **read from the file**.
  - Models are stored in the browser. You can switch the **active model** used by Object detection and pre-annotation.
  - **Evaluate** a model on your annotated validation images: precision, recall, F1, AP per class and **mAP@0.5**.
  - **Deploy to site:** download the model and an updated `models/models.json`, upload both to the repository, and every visitor gets the model.

**New in 2.5**

- **Point symbols.** Replace circles with any of 50+ symbols:
  - shapes, transport (aircraft, helicopter, drone, ship, boat, car, truck, bus, train, tank), places, and nature & hazards;
  - **military MIL-STD-2525 / APP-6 symbols** (friendly / hostile / neutral / unknown units, aircraft, ships, any SIDC code), drawn by milsymbol;
  - **your own PNG / SVG icon**.

  You can set a different symbol per category, and set size and rotation (fixed or from a field).
- **Animated symbology.**
  - Points can **pulse**, show **ripple / sonar rings**, **glow**, **blink**, **bounce** or **spin**.
  - Lines and polygon outlines can show **flowing dashes** (traffic / direction), a **moving light (comet)**, a **pulsing width** or a **neon glow**.
  - You can set the speed, size, colour and direction.
- **Symbology editor.**
  - Drag classes to reorder the legend, edit category values / class breaks and labels, remove or add classes, and see a feature count per class.
  - Random colours, palette, reverse and A→Z sort.
  - **“None” colour** for fill, outline, label text, halo and background.
  - Fill patterns (hatch, cross-hatch, dots, grid…) and dashed / dotted lines.
- **Label properties.**
  - Font family and weight (Open Sans, Metropolis, Noto Sans), italic, size, opacity, letter spacing, line height, wrap width and justification.
  - Halo colour / width / blur, and a **background box** with border and rounded corners.
  - Second field, prefix / suffix, number decimals and UPPER / lower case.
  - Placement:
    - point, along lines or line centre;
    - a 9-position anchor and X / Y offset;
    - rotation, optionally taken from a field;
    - repeat spacing, keep upright, overlap and priority field;
    - **zoom range**.
  - One-click presets.
- **Map layout designer.**
  - New elements: **charts** (bars, columns, pie, donut, line from any layer field), **symbols / markers** (including military), **animated symbols** (pulse, ripple, radar sweep, blink — animated in SVG export) and **arrows / shapes / callouts**.
  - **Graticule formatting:**
    - lat/long or UTM grid, with a fixed or automatic interval;
    - DMS / DDM / decimal labels;
    - lines, crosses or frame ticks;
    - **horizontal, vertical or parallel-to-frame label direction**, labels inside or outside the frame, chosen sides, colours and widths.
  - Page zoom, guide grid and align-to-page buttons. The legend shows point symbols and patterns.
- **Geoprocessing.**
  - **Fishnet** (exact metres, cells labelled A1, B2…), **grid lines / graticule** (lat-long or UTM) and **split layer by attribute**.
  - **Extract raster values to points** (nearest or bilinear, one or all rasters) and **clip / mask raster** by AOI, selected features, a polygon layer or the view.
  - **Extract vertices** and **delete duplicate geometries**.
- **Clip / mask imagery** (*Imagery → Clip / mask imagery*, or *Clip to AOI* next to every Wayback version):
  - Sources: Esri World Imagery, any Esri Wayback release, any XYZ tile layer, or a raster.
  - The result is a georeferenced RGB raster that you can analyse or download as PNG + world file.
- **Right-click the map** to copy the coordinate as DD (lat, lon or lon, lat), **DMS**, **DDM**, **UTM**, **MGRS / USNG**, Web Mercator, GeoJSON or WKT. You can also centre or zoom there, drop a marker, or open the place in Google Maps / OpenStreetMap.
- **Favourite tools.** Star (☆) any tool in a menu or the command palette. Favourites appear in a ★ toolbar group, a ★ menu and at the top of the palette, and you can reorder them in *Tools → Favourite tools*.
- **Layers panel.**
  - Show / hide all layers with one checkbox, and an eye toggle per layer.
  - A **Select** mode to show, hide, zoom to or remove several layers at once.
  - Remove all hidden or all visible layers.
  - Filter layers by name and a compact list.
- **3D sample models.**
  - Over 30 procedural models: houses, villa, offices, skyscraper, factory, domed building, hangar, airliner, fighter jet, **helicopter and drone with spinning rotors**, container ship, frigate, yacht, tug, car, truck, bus, tank, train, broadleaf / pine / palm trees, bush, rock, **wind turbine and radar that rotate**, oil tank, lighthouse, telecom mast, street light and shipping container.
  - **Place copies on every point of a layer**, for example trees from a survey.
- **Interface.** Card-style panel sections, clearer segmented controls, symbol galleries and a tidier layout designer.
- The automated monitoring module from 2.4 has been removed for now.

**New in 2.4**

- **SAR ship detection (CFAR)**: *Imagery → SAR ship detection*. A classical constant-false-alarm-rate detector for Sentinel-1, Umbra, Capella and ICEYE images. It needs no model and gives oriented boxes with length. `models/README.md` lists free optical and SAR deep-learning models you can load (allenai/sar_vessel_detect, xView3, YOLO models trained on SSDD / HRSID…).
- **Spreadsheet-style attribute table**:
  - **Edit mode:** move around with the arrow keys, Tab and Enter, or simply type into a cell. Value suggestions appear as you type.
  - **Paste blocks from Excel / Google Sheets.** Ctrl+C copies a cell.
  - **Per-column filters** (`>100`, `!=port`, `null` …) and **Find & replace** (regex, match case, whole cell).
  - **Set value…** for selected or filtered rows, and duplicate rows.
  - **Field tools:** rename, convert to number / text, trim, UPPER / lower / Title case, fill empty.
  - **Undo / redo** buttons. Edited cells are highlighted, and the header stays visible while you scroll.

**New in 2.3**

- **AI object detection & change reports** — *Imagery → Object detection*. A deep-learning model (YOLO11n-OBB, DOTA classes: aircraft, ships, helicopters, large / small vehicles, storage tanks, harbours, bridges …) runs fully in the browser (ONNX Runtime Web) on Esri World Imagery, any **Esri Wayback** release, your raster / tile layers or uploaded pictures (screenshots, drone photos). Results: oriented boxes as a map layer (class, confidence, length, axis), counts per class, annotated image, CSV. **Compare two dates** matches objects and reports new / gone / unchanged per class with a change map, and builds a self-contained **HTML / PDF report** (also added to the Report builder). Load your own YOLO ONNX model (xView, ships, aircraft…).
- **More imagery in the EO Explorer** — source tabs: *Satellite search* (now with **NAIP 0.6 m**), **Esri Wayback** (finds the imagery versions that actually changed at a place, with capture date, provider and resolution; show, compare, timeline or detect), and **Open data**: **Maxar Open Data** (30–50 cm), **Umbra**, **Capella** and **ICEYE** SAR static STAC catalogs (browse events, footprints, previews, load any COG for the view) — or any static STAC catalog URL.
- **Story builder 2** — rich-text editor (headings, bold / italic / underline / strike, colours, highlight, lists, quotes, links, alignment, sizes), 11 themes (Light, Dark, Glass, Magazine, Minimal, Ocean, Sunset, Forest, Paper, Newsprint, Neon) with Google Fonts, floating or **sidecar** layouts, card styles and widths, 4 cover styles, background music; new sections **Historical imagery** (time slider with play over the map — Wayback versions or timeline frames), **Image compare** (before / after slider), **Key numbers** (animated infographic), **Audio**, charts from typed numbers; per-step **map elements**: legend, north arrow, scale bar, locator inset, markers, slow orbit, fly / glide / cut transitions and **narration audio**.
- **3D models** — import **glTF / GLB / OBJ** (or a sample aircraft / tower) in the 3D tab and georeference it: place at the map centre or click on the map, type longitude / latitude, altitude, heading, scale or real length, nudge, opacity; saved with the project.
- **Layers panel** — the basemap card moved out (use the basemap button on the map); every layer shows a graphic type badge and label (Point, Line, Polygon, Mixed, Raster · n bands, Web tiles, Terrain) with feature count / size and date.

**New in 2.2**

- **Story builder (StoryMaps-style)** — *Story* menu. Build a scrolling story from map steps (captures view, tilt, visible layers and basemap), text, images, video / web embeds, charts, quotes and before/after swipes. Drag to reorder, themes (light, dark, ocean, paper), accent colour, cover image. **Preview** (desktop / tablet / phone) and **Publish** as one self-contained HTML page you can host on GitHub Pages.
- **Compare** — swipe (vertical or horizontal), side-by-side synchronised maps, or a spyglass lens; each side has its own layers and basemap (images from two dates, an index against true colour, two vector datasets).
- **Imagery timeline (historical imagery)** — put images from different years (e.g. 2002, 2003 … 2024) in order and play them with cross-fades or scrub with a slider; loop, speed, “hold before fade”, frame ticks and a big date stamp; record the animation as a **WebM video**. Frames come from your own raster / tile layers (dates read from metadata or the layer name), **Esri World Imagery Wayback** (every release since 2014) or **NASA GIBS** daily MODIS / VIIRS mosaics (2000 →).
- **Autosave & version history** — snapshots in the browser's IndexedDB a few seconds after each change (and on a timer), status-bar indicator, keep 5–40 snapshots, restore / download / delete any snapshot, restore offer at start-up.
- **Georeferencer** — load a scanned map, drone photo or screenshot; add control points (image ↔ map) with similarity, affine, projective or 2nd-order polynomial transforms, per-point residuals and RMSE, live warped preview; or place by dragging four corners. Output: raster layer, 3-band GeoTIFF, world file (.pgw/.jgw) + .prj; import / export QGIS `.points` files.
- **Geoprocessing menu & toolbox (25 new tools)** — multipart → singlepart, polygons ↔ lines, polygonize, smoothing, concave hull, multi-ring buffer, points along lines, split lines, move / rotate / scale, reproject & export (any EPSG), random points in polygons, regular point grid, mean / median centre, standard deviational ellipse, average nearest neighbour, global Moran's I, **hot spot analysis (Getis-Ord Gi\*)**, DBSCAN and k-means clustering, **kernel density**, **IDW interpolation**, TIN, **contours from any raster**, join attributes by field. A searchable *Geoprocessing toolbox* lists every tool.
- **Modern, interactive UI** — welcome launcher, floating quick-actions dock on the map, feature tooltips on hover, accent colour / compact density / animation settings (*Tools → Appearance*), slide-in panels and micro-animations.

**Map & data** — MapLibre GL map that opens on **satellite imagery** by default, with 28 basemaps (satellite, hybrid with labels, streets, terrain, ocean, light/gray, dark, **pure black**, white, NASA Blue/Black Marble, plus your own **Mapbox** styles with a token and any **custom XYZ** service; any basemap can be set as your default) chosen from an on-map gallery next to the zoom buttons (with basemap opacity), Home and 2D/3D buttons, a collapsible overview (locator) map, layer manager (visibility, opacity, drag-to-reorder, legend), bookmarks, previous/next extent, DD/DMS coordinates, scale, command palette (Ctrl+K), dark/light theme, responsive layout.

**3D** — a dedicated 3D tab: camera tilt/rotation and orbit animation, 3D terrain with exaggeration, OpenStreetMap 3D buildings (OpenFreeMap), and extrusion of any vector layer — polygons by a field or constant height (with base height), points as 3D columns, lines as walls, coloured by ramp, layer symbology or a single colour.
Import by drag & drop: GeoJSON, zipped Shapefile, KML/KMZ, GPX, CSV/TSV (lat/lon or WKT), GeoTIFF/COG. Web services: XYZ, WMS, WMTS, ArcGIS tiles & FeatureServer, OGC API Features, remote GeoJSON, COG URL. Export: GeoJSON, KML, KMZ, GPX, CSV+WKT, GeoTIFF (Float32), PNG.

**Editing & tables** — draw points, lines, polygons, rectangles, circles, freehand (snapping, undo/redo); attribute table with sort, search, selection, inline edit, add/rename/delete field, field calculator (safe expression language, `$area`, `$length`…), field statistics.

**Vector analysis** — buffer, clip, intersect, union, difference, dissolve, merge, centroids, convex hull, bounding boxes, simplify, Voronoi, spatial join, count points in polygons, nearest feature, line intersections, hex/square grid, geometry attributes, distance matrix, select by location, visual query builder (AND / OR / NOT), measurement (geodesic distance, area, perimeter, azimuth).

**Remote sensing** — Earth Observation Explorer on Element 84 Earth Search and Microsoft Planetary Computer (plus your own STAC catalogs): one-click mission presets (Sentinel-2, Landsat 8/9, Sentinel-1, MODIS, HLS, Copernicus DEM), area by map view / box / polygon / uploaded GeoJSON-KML-Shapefile / coordinates / selected feature, date presets, cloud slider, result grid or list with sorting, a date × cloud timeline, clickable footprints, and a scene page with band-composite buttons (true/false colour, SWIR, agriculture, urban, land/water), one-click indices, raster assets, metadata and downloads.
Spectral Index Lab with 20 indices (NDVI, EVI, SAVI, MSAVI, GNDVI, OSAVI, ARVI, VARI, NDWI, MNDWI, AWEI, NDMI, MSI, NDBI, UI, IBI, BSI, NBR, BAI, NDSI), cloud/shadow masking (SCL / QA_PIXEL), AOI clipping, statistics, histograms, class areas, GeoTIFF export.
Change detection (ΔIndex, dNBR with USGS classes), time series with trend, monthly/seasonal/annual means, Land Surface Temperature (Landsat C2 L2), VCI / TCI / VHI, SPI drought index, LULC classification (Random Forest, minimum distance, k-means) with confusion matrix, overall accuracy, kappa, producer's / user's accuracy.

**Raster tools** — raster calculator, reclassify, threshold, focal statistics, zonal statistics (writes `zs_*` fields and maps them), terrain analysis (elevation, slope, aspect, hillshade, TRI) and elevation profiles from global DEM tiles.

**Insights** — Dashboard builder (12-column grid of KPI cards with optional targets, charts, a live map, top-N tables and text; drag and resize widgets; filter everything by all features / map extent / selection; clicking a bar, slice, table row or map feature selects features everywhere; export HTML or print to PDF). Chart builder (bar, column, pie, donut, line, area, scatter with trend line, histogram, box plot; series grouping, top-N with “Other”; charts follow the map extent or selection; export PNG / SVG / CSV / Excel; send to a dashboard or the report).

**Network analysis** — build a routable network from any line layer (snapping tolerance, split at crossings, speed and one-way fields, topology check for dead ends and disconnected parts); shortest or fastest multi-stop route with turn-by-turn steps; service areas (distance or drive-time isochrones as lines and polygons); closest facility; OD cost matrix. Points snap onto the nearest road segment.

**Geofencing** — create fences from polygons, buffers around points/lines or drawn shapes, each with a rule (alert on enter / alert on exit / restricted); tag points inside/outside; detect enter / exit events and dwell time from GPS tracks (per vehicle, time-ordered) with violations; live monitoring of the device GPS or a click-simulated position with sound, toast and desktop-notification alerts and an event log.

**Workspace** — every sub-menu and palette entry has an icon; hide / show the left and right panels from the toolbar, the panel edges or with the `[` and `]` keys.

**Output** — drag-and-drop Map Layout Designer (A4–A0, Letter, Legal, custom size; portrait/landscape; 96–300 dpi): move and resize every element on the page — map frame (fit view or fixed scale 1:N, graticule), title, subtitle, text boxes, legend (columns, layer selection), north arrow, scale bar, overview/locator map, map info, credits, disclaimer, logos/images, neatline — then export PDF, PNG, JPEG or SVG. Report Builder with drag-to-reorder sections and live preview; add map snapshots, an overview (locator) map, the Map Layout Designer page, graphs, infographics (KPI tiles or class-share bars), images, attribute tables, legends, text, dividers and page breaks → HTML or PDF. Projects saved as `.gvproj.json` (including the layout and 3D extrusions); processing history log.

---

## Architecture

```
index.html            app shell (loads pinned UMD libraries from jsDelivr, then js/main.js)
css/style.css         design tokens, light/dark themes, responsive layout
js/config.js          ALL configuration: basemaps, catalogs, indices, ramps, data catalog
js/main.js            boot, command registry → menus, toolbar, palette, shortcuts
js/map.js             map + shared application state
js/layers.js          layer engine, styling, selection, undo/redo
js/draw.js            sketching, measurement, AOI, identify
js/io.js              import / export / web services
js/stac.js            STAC client (catalogs, signing, search, scene reading)
js/eo.js              Earth Observation Explorer UI
js/mapctl.js          on-map controls: home, basemap gallery, 2D/3D, overview map
js/threed.js          3D tab: camera, terrain, 3D buildings, layer extrusion
js/story.js           story builder, preview and standalone HTML publisher
js/detect.js          object detection (ONNX Runtime Web), change matching, reports · models/ the ONNX model
js/wayback.js         Esri Wayback releases, versions-at-location, metadata · js/opendata.js open data / Wayback EO tabs
js/models3d.js        glTF / GLB / OBJ models in a three.js custom layer
js/compare.js         swipe / side-by-side / spyglass compare
js/timeline.js        imagery timeline (own layers, Esri Wayback, NASA GIBS), video recording
js/autosave.js        IndexedDB autosave & version history
js/georef.js          georeferencer (GCP transforms, warping, world files)
js/geoprocess.js      geoprocessing tools (statistics, surfaces, contours…)
js/basemaps.js        Mapbox / custom XYZ basemap manager · js/ux.js welcome, dock, tooltips, appearance
js/dashboard.js       dashboard builder · js/graphs.js + js/chartkit.js chart builder & shared chart engine
js/network.js         network analysis UI · js/netcore.js graph building, Dijkstra, service areas (pure, tested)
js/geofence.js        geofences, enter/exit events, live monitor · js/icons.js icon library
js/raster.js          COG reading, reprojection, statistics, rendering, GeoTIFF writer
js/rs.js              index lab, change detection, time series, LST, VHI
js/rastertools.js     raster calculator, reclassify, focal, zonal, classification UI
js/ml.js  js/spi.js   pure algorithms (k-means, random forest, accuracy, SPI) — unit-testable
js/analysis.js        vector toolbox + query builder
js/attr.js js/props.js js/panels.js   attribute table, layer properties, sidebar tabs
js/terrain.js js/layout.js js/report.js js/search.js js/drought.js js/project.js js/charts.js
```
Each tool is registered once as a command (menu + palette + shortcut), so adding a tool = one function + one `registerCommand` line.

## Scientific notes & limitations (please read)

- Imagery is read **over the AOI or current view** and resampled (nearest neighbour) to a configurable maximum size (default 1400 px per side); every result reports its pixel size and CRS. Zoom in / draw an AOI for native resolution.
- Areas of raster results use the projected pixel area (UTM for Sentinel-2/Landsat). Vector areas are geodesic.
- VCI/TCI/VHI are computed relative to the scenes in your search (not a multi-year climatology). Use a multi-year, same-season date range.
- Classification accuracy uses a random hold-out of pixels from the training polygons, which is optimistic; digitise independent validation polygons for rigorous work.
- Public services (STAC, tiles, Nominatim, epsg.io) have their own usage policies and availability. Everything degrades with a visible error and a Retry option.
- Very large files (>100 MB vectors, multi-GB rasters) exceed what a browser tab can handle.

### Not included in the static build
SVM classification, SPEI / PDSI / TVDI / SVI / DSI, vertex editing of existing features, Shapefile / GeoPackage / DOCX export, visual workflow builder, plugin system, user accounts and server-side processing. See **docs/ROADMAP.md** for the optional FastAPI + PostGIS backend plan that adds these.

## Credits
MapLibre GL JS, Turf.js, geotiff.js, proj4js, shpjs, @tmcw/togeojson, JSZip, jsPDF, Apache ECharts, ONNX Runtime Web, three.js, milsymbol (military symbols, MIT, loaded on demand). Data: OpenStreetMap, CARTO, Esri, OpenTopoMap, Copernicus Sentinel-2 (ESA), Landsat (USGS), AWS Terrain Tiles, ESA WorldCover, NASA GIBS, Natural Earth. Demo polygons, the demo road network, facilities, vehicle tracks and the precipitation series are **illustrative, synthetic data**.

License: MIT (see LICENSE). © 2026 Rahul Gawai.
