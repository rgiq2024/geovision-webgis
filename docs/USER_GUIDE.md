# GeoVision — User guide

*Created by Rahul Gawai, Geospatial Analyst.*

## Getting started
- **Add data:** drag files onto the map, use *Data → Import*, or the **Catalog** tab (Natural Earth, WorldCover, NASA GIBS, hillshade, demo data).
- **Select a layer** by clicking its name in the **Layers** tab; the menus act on this *active layer*. Double-click a name for properties/style.
- **Identify:** click features or raster pixels on the map. Shift+click adds to the selection.
- **Command palette:** Ctrl+K and type a tool name (e.g. “NDVI”, “buffer”, “print”).

## Basemaps, overview and 3D
- The **layers button** under the zoom buttons opens the basemap gallery (with opacity and an overview-map switch). **Home** returns to the full extent; **3D** toggles terrain.
- The **overview map** (bottom right) shows the current view as an orange box; click it to jump, or collapse it with its button.
- The **3D tab**: tilt/rotate/orbit, 3D terrain, OpenStreetMap 3D buildings (zoom 13+), and **Extrude a layer** — choose a layer, a height field × multiplier (or constant metres), optional base field, colour ramp — then **Extrude layer**. Points become columns and lines become walls.

## Object detection (aircraft, ships, vehicles…)
*Imagery → Object detection* (or the Detect button).
1. **Source**: Esri World Imagery (latest), an **Esri Wayback** release (*Load Esri Wayback releases*, or *Only versions with changes here* to list just the dates when the imagery at the map centre changed), one of your imagery layers, or **Uploaded picture** (screenshot, drone photo — results stay in picture coordinates).
2. **Area & detail**: the current view (or your AOI). Zoom 17 (~1 m/pixel) suits aircraft and ships; zoom 18 for small vehicles. The panel shows the pixel size and warns when the area is too large.
3. **Objects**: tick the classes, set the minimum confidence (0.3 default).
4. **Detect objects** → a map layer with one oriented box per object (class, confidence, length, axis), counts, an annotated image (click to open full size) and exports: **Report (HTML)**, **Print / PDF**, **Annotated image**, **CSV**.
**Compare two dates**: choose an earlier and a later image (e.g. two Wayback releases, or two uploaded pictures of the same place), press *Detect & compare*. Objects of the same class within the match distance count as unchanged; the rest are **new** (green) or **gone** (red dashed). The change report contains totals, a chart per class, the change map, both annotated images, a detection table and method notes.
Custom models: *Model → Load ONNX model…* (see `models/README.md`). Detection is an estimate — always review the annotated image.

## Train your own detector (AI Training studio)
*Imagery → AI training studio*. Work is saved automatically in this browser. Export it to keep a copy.

1. **Add images** (*+ Add images*):
   - **From the map:**
     1. Choose the imagery (Esri, a Wayback date, a tile or raster layer), the area (AOI / view / selection), the zoom and the chip size. Use 640 px, or 1024 px for OBB / DOTA-style models.
     2. Optionally **pre-fill labels from a vector layer**: choose the layer, the class field (or one class name) and whether to fit rotated boxes. Points get boxes of the size you set.
   - **Upload pictures**, or **Import YOLO dataset** (zip with `images/`, `labels/`, `data.yaml`).
2. **Annotate:**
   - **B** draws a box. **R** draws a rotated box: drag along the long side, move the mouse to set the width, then click.
   - **V** selects. Drag a box to move it, its corners to resize it, and the round handle to rotate it (Shift = 15° steps).
   - **1–9** picks the class (and changes the selected box). **Del** deletes. **Ctrl Z** undoes. **Ctrl C / V** copies boxes to another image.
   - **A / D** (or ← / →) moves to the previous / next image. **E** marks a background image (no objects). **F** fits the image. **H** hides labels.
   - Scroll to zoom; right-drag or Space-drag to pan.
3. **AI assist:**
   - *Pre-annotate this image* (or all “to do” images) runs the active model. Suggestions are dashed.
   - **Enter** accepts all, **Y** accepts the selected one and **N** rejects it.
   - Workflow: annotate a few hundred objects → train → pre-annotate new chips with your model → correct → retrain.
4. **Export.** **⇩ Training kit** gives a zip with the dataset (YOLO OBB or detect), `train.py`, `train_colab.ipynb` and a README. *Dataset ▾ → Export annotations* also offers COCO JSON and GeoJSON; *Add annotations to the map* creates a layer.
5. **Train:**
   1. Open `train_colab.ipynb` in Google Colab (*File → Upload notebook*) and choose the **T4 GPU** runtime.
   2. Run the cells and upload the zip when asked.
   3. Download `geovision_model.onnx` at the end.

   On your own PC: `pip install ultralytics` then `python train.py`.
6. **Import and use the model.**
   - *AI models → Import ONNX model*. Class names are read from the file, and the model becomes the active detector for *Object detection* and pre-annotation.
   - **Evaluate…** shows precision / recall / AP per class and mAP@0.5 on your validation images.
   - **Deploy to site…** gives the model file and an updated `models.json`. Upload both to the `models/` folder of your repository so every visitor can use the model.

## Symbols, animation and “no colour” (Style tab)
Double-click a layer, or use *Style*, to open its properties.

**Renderer:** *Single*, *Categories* or *Graduated*. In the class list you can:
- drag ⋮⋮ to reorder the legend;
- edit the value (category) or the lower bound (graduated), and the legend label;
- remove a class with ✕, or add one with *+ Add class*;
- use *Reclassify*, *Random colours*, *Palette*, *Reverse* or *Sort A→Z*.

**Point symbol:** *Change symbol…* opens the gallery (Shapes, Transport, Places, Nature & hazards, Military). Under Military, *SIDC* accepts any MIL-STD-2525 / APP-6 code. *Upload icon…* uses your own PNG / SVG. In category mode, click the small symbol in a class row to give that class its own symbol. You can also set the size, a rotation (fixed or from a field) and whether to use standard military colours.

**Fill / outline:**
- Tick **None** next to any colour to make it transparent.
- *Fill style* adds patterns: hatch, cross-hatch, dots, grid, zigzag.
- *Line style* gives dashed, long-dash, dotted or dash-dot lines.

**Animation:** choose a point animation (pulse, ripple, glow, blink, bounce, spin) and/or a line animation (flowing dashes, comet, pulse, neon glow — also on polygon outlines). Set the speed, size, colour and direction.

## Labels tab
1. **Choose the text.** Pick the label field, then optionally a second field and separator, a prefix / suffix, the number of decimals and the case.
2. **Choose the look.** Pick a preset, or set the font family and weight, italic, size, opacity, letter spacing, line height and wrap width. The halo (colour / width / blur) and a background box (fill, border, corner radius) are optional. Each colour has a **None** option.
3. **Place the labels.**
   - Choose around point / along lines / line centre.
   - Set the 9-position anchor, X / Y offset and rotation (also from a field).
   - For line labels, set the repeat spacing and keep text upright.
   - Choose whether labels may overlap, the collision padding, a priority field and the **zoom range** in which labels are shown.

## Right-click on the map
Right-click anywhere on the map. The menu shows the coordinate in DD, DMS, DDM, UTM, MGRS / USNG, Web Mercator, GeoJSON and WKT; click a line to copy it. The same menu can centre or zoom on the point, drop a marker into a *Markers* layer, or open the place in Google Maps / OpenStreetMap.

## Favourite tools
Hover any menu item or command-palette entry and click ☆ to star it. Starred tools appear in the ★ group at the left of the toolbar, in the ★ menu and at the top of the palette. *Tools → Favourite tools…* lets you reorder or remove them.

## Layers panel
- The checkbox above the list shows or hides **all** layers. The eye toggles one layer.
- **Select** shows a checkbox on each layer so you can show, hide, zoom to or **remove** the selected layers together.
- **⋯** has show all / hide all / invert, a compact list, and *remove hidden layers*, *remove visible layers* or *remove all*.

## Clip / mask imagery
*Imagery → Clip / mask imagery*.
1. **Choose a source.** Esri World Imagery, any **Esri Wayback** release, any imagery tile layer or a raster.
2. **Choose the area.** The AOI, selected polygons, all polygons of a layer, or the view.
3. **Choose the method.**
   - *Mask to shape*: outside the shape becomes transparent / NoData.
   - *Clip to rectangle*: the bounding rectangle is kept.
4. **Set the detail.** The zoom is chosen automatically to stay under about 9 megapixels.

The result is an RGB raster layer. The toast offers *Download PNG + world file* (.png, .pgw, .prj). In *EO Explorer → Esri Wayback*, every version has a *Clip to AOI* link.

## New geoprocessing tools
| Tool | What it does |
|---|---|
| **Fishnet** | Rectangular cells in exact metres (local UTM) over the view, AOI or a layer. Set the cell size or rows × columns. Cells are labelled A1, B2… Output is polygons, lines or centre points, optionally only cells touching polygons. |
| **Grid lines (graticule)** | Lat/long lines with DMS / DDM / decimal labels, or UTM metre lines. |
| **Split layer by attribute** | Creates one layer per unique value (up to 50), keeping the style. |
| **Extract raster values to points** | Adds the raster value(s) at each point (or feature centroid) as fields. Uses nearest or bilinear sampling, from one raster or all rasters. |
| **Clip / mask raster** | Crops a raster to the AOI, selected features, a polygon layer or the view, with an optional mask. |
| **Extract vertices** | Every vertex of lines and polygons becomes a point. |
| **Delete duplicate geometries** | Removes features with identical geometry. |

## Layout designer additions
**Add → Graphics** has:
- **Chart / graph:** bars, columns, pie, donut or line, by category field (count, sum or mean), with layer colours.
- **Symbol / marker:** any symbol, including military, with an optional caption.
- **Animated symbol:** pulse, ripple, radar sweep or blink. It animates in the designer and in SVG export; PNG / PDF show a still frame.
- **Arrow / shape:** block arrow, line arrow, ellipse or callout, with rotation.

**Graticule options** (select the map frame, tick *Graticule / grid*):
- grid type (lat/long or UTM) and interval;
- label format (DMS / DDM / decimal);
- drawn as lines, crosses or frame ticks;
- **label direction (horizontal, vertical, parallel to frame)**;
- which sides get labels, labels inside or outside the frame, colours, line width / opacity and dashes.

The header has page zoom (−, %, +, Fit) and a 5 mm guide grid. Each element has *Align on page* buttons (L C R T M B).

## 3D sample models
In the 3D tab, open **3D models → + Sample models** and click any model; it appears at the map centre. The groups are:
- **Buildings:** house, villa, office, skyscraper, factory, dome, hangar.
- **Aircraft:** airliner, fighter jet, helicopter, drone.
- **Ships:** container ship, frigate, yacht, tug.
- **Vehicles:** car, truck, bus, tank, train.
- **Trees & nature:** broadleaf, pine, palm, bush, rock.
- **Infrastructure:** wind turbine, radar, oil tank, lighthouse, mast, street light, container.

Helicopter and drone rotors, wind turbines and radars rotate. **Place copies on a point layer** puts a model on every point (up to 300), with random size and rotation for trees.

## Attribute table: editing like a spreadsheet
- **✎ Edit**: click a cell or move with the arrow keys / Tab.
  - Start typing to replace the value. Enter or F2 edits the cell, Delete clears it, and Ctrl+C copies it.
  - **Paste** a block copied from Excel to fill several cells at once.
  - Values are checked against the field type, and edited cells are highlighted.
- **⚲ Filters**: one box per column.
  - Plain text means *contains*. You can also use `>`, `<`, `>=`, `<=`, `=`, `!=`, `null` and `!null`.
  - Filters combine with the search box and *Selected only*.
- **Set value…** writes one value to the selected rows (or to all filtered rows).
- **Find & replace…** works in all fields or one field, with match case, whole cell, regular expressions and only-shown rows. It previews the number of changes.
- The **column menu (⋮)** has statistics, calculate, filter, rename, convert to number / text, trim, change case, fill empty and delete.
- **More ▾** has copy rows as a table, CSV export, export selected features and duplicate selected features.
- **↶ / ↷** (or Ctrl+Z / Ctrl+Y) undo and redo every edit.

## SAR ship detection
*Imagery → SAR ship detection (CFAR)*. You can also open *Object detection* and choose **SAR ships (CFAR · no model)**.
1. Load a SAR image, for example *EO Explorer → Open data* (Umbra / Capella / ICEYE) or a Sentinel-1 layer, and choose it as the source.
2. Set the sensitivity *k* (lower finds more targets) and the minimum and maximum ship length in metres.
3. Run the detector. The result is a layer of oriented boxes with their length.

Deep-learning SAR models (for example YOLO trained on SSDD / HRSID) can be loaded under *AI model → Model*. See `models/README.md`.

## More imagery: Wayback & open data
*Imagery → Earth Observation Explorer* has three tabs. **Esri Wayback**: *Find imagery versions at map centre* lists every distinct version with release and capture date; tick versions to add them as layers, compare two, play them as a timeline or run change detection. **Open data**: Maxar Open Data (very high-resolution optical, CC BY-NC), Umbra / Capella / ICEYE SAR (CC BY): open a catalog, pick an event, see footprints, open an image and **Add to map (view)** to read the Cloud-Optimized GeoTIFF for the current view — then detect objects or compare. *Add another static STAC catalog* accepts any catalog.json URL. **Satellite search** now includes NAIP (USA, 0.6 m).

## 3D models
3D tab → **3D models**: *Import model…* (.glb, self-contained .gltf, .obj) or *Add sample…*. The model appears at the map centre. Set **Longitude / Latitude** (or *Pick on map*, *Place at map centre*, nudge arrows), **Altitude**, **Heading**, **Scale** or **Real length (m)**, opacity; *Fly to model* tilts the camera. Models are saved with the project (up to 15 MB each).

## Story builder (Story menu)
1. Navigate the map to a place, switch on the layers you want, choose a basemap.
2. *Story → Story builder* → **Map step**: the step captures the view (incl. tilt/rotation), visible layers and basemap. Re-capture any time with **Capture current map**; **Show on map** replays it.
3. Add **Text**, **Image** (upload or map snapshot), **Video / web** (YouTube, Vimeo, .mp4 or any embeddable https page), **Chart** (from a vector layer), **Quote** and **Swipe** (left = before, right = after) sections. Drag cards (or use ↑ ↓) to reorder.
4. *Story settings & cover*: title, subtitle, author, theme, accent colour, card position and cover image.
5. **▶ Preview** shows the story as readers will see it (desktop / tablet / phone). **Publish HTML** downloads one self-contained page — upload it to your GitHub repository (e.g. `stories/my-story.html`) to share it. Readers can press **Explore map** to pan freely.
Text sections have a formatting toolbar (paragraph / heading / quote, size, bold, italic, underline, strike, colour, highlight, lists, link, alignment, clear). *Story design* offers 11 themes, floating or sidecar layout, card style / width, text size, cover style and background music. Extra sections: **Historical imagery** (time slider with play button — use Imagery-timeline frames or *Esri Wayback versions here*), **Image compare**, **Key numbers** (`value | label` per line), **Audio**, charts from typed numbers. Map steps can show a legend, north arrow, scale bar, locator inset, markers and a slow orbit, use fly / glide / cut transitions and play narration (readers switch sound on in the header). Stories are saved with the project and by autosave.

## Compare
*Imagery → Compare layers* (or the toolbar / dock). Choose a mode — **Swipe ↔**, **Swipe ↕**, **Side by side** or **Spyglass** — then tick the layers and basemap for each side and press **Start compare**. Drag the handle (or use the arrow keys); in spyglass mode hold **Shift + scroll** to resize the lens. **Swap sides** flips them; **Esc** closes.

## Imagery timeline (history)
*Imagery → Imagery timeline*.
- **My layers**: tick your imagery layers (e.g. `Pune_2002.tif`, `Pune_2003.tif`, `Pune_2024.tif`); dates are read from scene metadata or a year in the name and can be edited.
- **Esri Wayback**: adds World Imagery as it looked on each release (one per year, or every release) since 2014 — zoom into a city to see change.
- **NASA daily**: MODIS / VIIRS true colour (or NDVI) for the same day of every year since 2000.
Then **Show timeline**: a player appears on the map — ▶ play / pause (Space), ◀ ▶ step, drag the slider, click a year tick, speed, loop and cross-fade toggles, and ● to **record a WebM video**. *Seconds per frame* and *Hold before fade* fine-tune the animation. Closing the player restores your layers.

## Autosave
The status bar shows *Saved hh:mm* / *Unsaved changes*. Click it (or *Project → Autosave & version history*) to switch autosave on/off, choose how many snapshots to keep and how often to save, and to **Restore**, **Download** or delete any snapshot. Snapshots stay in this browser only; use *Project → Save project* for a file you can share.

## Basemaps
Satellite imagery is the default. The basemap gallery (layers button under the zoom buttons) groups 28 basemaps — satellite & hybrid, street, terrain, light & gray, **dark & black**. *Map → Basemaps — Mapbox & custom XYZ*: paste a public Mapbox token (`pk.…`, restrict it to your GitHub Pages URL) to add Mapbox Streets, Outdoors, Light, Dark, Satellite and Satellite Streets, or add any XYZ tile URL. *Use current basemap as default* remembers your choice.

## Georeferencing
*Imagery → Georeference image*: load a PNG/JPEG. Click a recognisable point on the image, then the same point on the map (repeat; markers can be dragged to refine, coordinates typed in the table). Pick the transformation (similarity ≥2, affine ≥3, projective ≥4, polynomial ≥6 points); watch the RMSE and per-point residuals (large ones are red — untick or move them). The warped preview updates live. **Create raster layer**, **Download GeoTIFF** or **World file + .prj**. *Place by corners* lets you simply drag the image's corners on the map. GCPs can be exported to / imported from QGIS `.points` files.

## Geoprocessing
The *Geoprocessing* menu groups the new tools (Geometry, Sampling, Spatial statistics, Surfaces & interpolation, Attributes); *Geoprocessing toolbox* lists **all** tools with search. Highlights: **Hot spot analysis** (Getis-Ord Gi*, styled hot/cold with 90/95/99 % confidence), **Kernel density** and **IDW** (raster surfaces), **Contours** from any raster, **DBSCAN / k-means** clusters, **Standard deviational ellipse**, **Moran's I**, **Average nearest neighbour**, **Multi-ring buffer**, **Points along lines**, **Join attributes by field**, **Reproject & export** to any EPSG code.

## Appearance
*Tools → Appearance*: accent colour, compact layout, animations, hover tooltips, the quick-actions dock and the welcome launcher (*Help → Welcome & quick start* reopens it).

## Satellite imagery workflow
1. Toolbar **Imagery** opens the Earth Observation Explorer.
2. Pick a mission (Sentinel-2, Landsat 8/9, Sentinel-1, MODIS, HLS, Copernicus DEM, or *Other…* for any STAC collection).
3. Area: map view, draw a box or polygon, upload GeoJSON/KML/zipped Shapefile, type coordinates, or use a selected polygon.
4. Dates (or a preset), cloud cover → **Search imagery**. Results show as a grid or list, on a date × cloud timeline and as footprints on the map (click a footprint to open its scene).
5. Open a scene: choose a band composite to add it to the map, click an index chip (NDVI, NDWI…) to run the Index Lab, or open change detection, time series or LST.
4. In the Spectral Index Lab choose an index, keep cloud masking on, **Calculate**. Results include statistics, a histogram, class areas and GeoTIFF export.
5. More: *Imagery → Change detection*, *Time series*, *LULC classification*, *Land surface temperature* (Landsat), *VCI/TCI/VHI*.

## Classification
Draw training polygons (*Data → Draw polygon*), add a text field `class` in the attribute table (**+ Field**), type class names (Water, Built-up, Vegetation, Bare soil…), then *Imagery → LULC classification*, choose the image and the training layer.

## Zonal statistics
*Analysis → Zonal statistics*: pick a raster (e.g. an NDVI result) and a polygon layer. Values are written to `zs_mean`, `zs_min`… and the polygons are styled by `zs_mean`.

## Drought (SPI)
*Imagery → Drought monitoring (SPI)*: load a monthly precipitation CSV (`date,precip_mm`) or the demo series, choose SPI-1/3/6/9/12, **Compute SPI**.

## Maps and reports
- Toolbar **Layout** opens the Map Layout Designer. Drag any element to move it and drag its handles to resize it; arrow keys nudge (Shift = 5 mm), Delete removes, Ctrl+D duplicates. Add elements from the left column; edit the selected element on the right (text, fonts, colours, legend layers, north-arrow style, scale units, overview zoom, map scale 1:N, graticule). Choose PDF/PNG/JPEG/SVG and **Export**.
- Toolbar **Report** opens the Report Builder: tick sections on/off, drag ⋮⋮ (or use ▲▼) to reorder them, add text sections, and watch the live preview. Then **Download HTML** or **Print / Save PDF**.
- *Project → Save project* writes a `.gvproj.json` file (optionally with raster values).

## Panels
Hide or show the left panel with the first toolbar button, the ‹ tab on its edge, or the `[` key. Hide the tool panel (without closing the tool) with its › button or `]`; a tab at the top right of the map brings it back.

## Dashboard builder
*Reports → Dashboard builder* (or the dashboard button in the toolbar). A template is created from the active layer. **Edit layout** lets you drag widgets by their header, resize them with the corner handle, configure (⚙), duplicate or remove them, and add KPI cards, charts, a map, tables and text. The filter at the top (All features / Map extent / Selection) applies to every widget; with *Map extent* the widgets follow the dashboard map. Click chart marks, table rows or map features to select features. **Export HTML** or **Print / PDF** saves a static copy. The dashboard is saved with the project.

## Chart builder
*Reports → Chart builder*: choose a layer and a chart type, the category / numeric fields, the aggregation (count, sum, mean, median, min, max), optional series field and top-N (the rest is grouped as “Other”). *Features* = Map extent or Selection makes the chart update as you pan or select. Click a bar or slice to select its features. Use **+ Dashboard** or **+ Report** to reuse a chart.

## Network analysis
Load a road layer (Catalog → *Demo: road network*), open *Analysis → Network analysis*, pick the layer, speed / one-way / name fields, choose Distance or Travel time and **Build network**. Then:
- **Route** — add stops by clicking the map (they snap to the nearest road), **Find route**; steps are listed by road name.
- **Service area** — pick an origin and enter breaks (e.g. `5, 10, 15` minutes).
- **Closest facility** — choose a facility point layer, pick an incident, set how many facilities to find.
- **OD matrix** — origins × destinations network cost, downloadable as CSV.
Use *Show dead ends & islands* to check connectivity.

## Geofencing
*Analysis → Geofencing*. Create fences from a polygon layer, from buffers, or by drawing, and set each fence’s rule. **Points in fences** tags a point layer; **Track events** needs an object-id field and a time field (try *Demo: vehicle GPS tracks*) and lists enter / exit events, dwell time and violations; **Live monitor** follows your device GPS (after permission) or a position you click on the map, and raises alerts.

## Report elements
In the Report Builder use **Add element** to insert: map snapshot (current view), overview map, map layout page, graph, infographic (KPI tiles — fill them automatically from a layer — or a class-share bar from an analysis result), image, attribute table, legend, text, divider or page break. New elements are added at the end — drag them into place.

## Expressions (field calculator, query builder, raster calculator)
`+ - * / ^ %`, comparisons `= != < <= > >=`, `and or not`, functions `abs sqrt round(x,n) floor ceil min max log ln exp pow if(c,a,b) upper lower concat len coalesce int float str`, strings in `'single quotes'`, field names with spaces in `"double quotes"`. Vector specials: `$area` (m²), `$perimeter`, `$length` (m), `$x`, `$y`, `$id`.

## Keyboard
Ctrl+K palette · [ / ] hide or show side panels · Ctrl+S save · Ctrl+O open · Ctrl+P print · Ctrl+Z / Ctrl+Y undo/redo · Ctrl+T attribute table · M measure · 3 toggle 3D · Alt+←/→ extent history · Esc cancel.
