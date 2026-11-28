# Roadmap

The GitHub Pages build is fully static. Features that need a server are planned as an **optional backend** that the frontend can call when configured (`APP.backendUrl`).

## Phase 1 — Processing API (FastAPI + GDAL/rasterio + GeoPandas)
- Full-resolution raster processing (whole scenes, mosaics, cloud-free composites, median composites over time).
- Export: Shapefile, GeoPackage, FlatGeobuf, reprojected outputs; DOCX / XLSX reports.
- SVM, gradient boosting and deep-learning classifiers; stratified, spatially independent accuracy assessment.
- Drought: SPEI (with PET), PDSI, TVDI, SVI, DSI from climate rasters (CHIRPS, ERA5, TerraClimate); gridded SPI.
- LST from Level-1 data with user-defined emissivity (NDVI threshold / split-window).

## Phase 2 — Data (PostGIS + pg_featureserv / pg_tileserv)
- Persistent, shareable layers and projects; vector tiles for large datasets; multi-user editing with vertex editing and topology checks.
- User accounts, roles and project sharing.

## Phase 3 — UX
- Swipe / side-by-side comparison, drag-and-drop layout editor with multiple map frames and insets.
- Visual workflow (model) builder that chains tools and re-runs them on new inputs.
- Plugin API: `registerCommand` + `registerTab` are already the extension points in `js/ui.js`.
