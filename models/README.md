# Detection models

`yolo11n-obb.onnx` — Ultralytics **YOLO11n-OBB** trained on the **DOTA v1** aerial-imagery dataset
(15 classes: plane, ship, storage tank, baseball diamond, tennis court, basketball court, ground track
field, harbor, bridge, large vehicle, small vehicle, helicopter, roundabout, soccer ball field, swimming
pool), exported to ONNX (opset 12, 1024 × 1024 input, oriented boxes). It runs in the browser with
ONNX Runtime Web.

* Weights © Ultralytics, licensed under **AGPL-3.0** (https://github.com/ultralytics/ultralytics). If you
  redistribute GeoVision publicly with this model, keep this notice and your repository public, or use
  an Ultralytics Enterprise licence / your own model.
* DOTA dataset: Xia et al., *DOTA: A Large-scale Dataset for Object Detection in Aerial Images*, CVPR 2018.

## Using your own model
Any Ultralytics YOLO v8 / 11 **detect** or **OBB** model can be used: export with

```
yolo export model=your_model.pt format=onnx imgsz=1024 opset=12
```

then in GeoVision open *Imagery → Object detection → Model*, paste the class names (in training order)
and press **Load ONNX model…**. To make it the default, replace `yolo11n-obb.onnx` (or change
`DETECT_MODEL` in `js/config.js`).

## Free detection models for optical and SAR imagery

GeoVision has two detectors that work out of the box:

| Detector | Imagery | Needs a model? | Where |
|---|---|---|---|
| **YOLO11n-OBB (DOTA)** | Optical, about 0.3–1.5 m (Esri / Wayback, Maxar, NAIP, drone, uploaded photos) | built in (`yolo11n-obb.onnx`) | *Imagery → Object detection → AI model* |
| **CFAR ship detector** | SAR (Sentinel-1, Umbra, Capella, ICEYE) | no, it is a classical statistical detector | *Imagery → SAR ship detection (CFAR)* and the monitoring workflow |

CFAR (constant false-alarm rate) compares each pixel with the local sea clutter in a background ring
(guard window + background window, threshold = mean + k·σ). It then groups the bright pixels into
targets and fits an oriented box to each one. Lower *k* finds more targets. It works best on open water.
Enable *Ignore bright land* to skip large bright land areas.

### Other free models you can use

The list was checked in October 2026. Always check the licence before you redistribute a model.

**SAR (ships / vessels)**

* **allenai/sar_vessel_detect** (Apache-2.0): Faster R-CNN used in the xView3 challenge, on Sentinel-1 VV+VH.
  Runs in Python/PyTorch. It is the best choice for the GitHub Actions monitor
  (`monitoring/monitor.py`) if you need more than CFAR.
  https://github.com/allenai/sar_vessel_detect
* **allenai/vessel-detection-sentinels**: Skylight vessel detection for Sentinel-1 *and* Sentinel-2,
  with Docker images. https://github.com/allenai/vessel-detection-sentinels
* **xView3 1st place** (DIUx-xView): winning Sentinel-1 dark-vessel model. Heavy (GPU), research use.
  https://github.com/DIUx-xView/xView3_first_place
* **YOLO SAR ship models trained on SSDD / HRSID**. Export these to ONNX and load them in GeoVision:
  * YOLO11n on SSDD: https://github.com/Abhi-nandan4238/AI-Based-SAR-Ship-Detection
  * LEAD-YOLO (YOLOv5, SSDD / HRSID / SAR-Ship): https://github.com/qingqing-zijin/LEAD-YOLO
  * YOLOv8 + DeepSort on Sentinel-1: https://github.com/ioEclipse/SAR-SHIP-DETECTION
  * Lightweight Sentinel-1 pipeline: https://github.com/space-challenges-AI2/sentinel1_sar_ship_detection

  Licences vary from repository to repository, and some have none. Without a licence you may use the
  model privately only.

**Optical**

* **Ultralytics YOLO11 OBB (n/s/m/l/x) on DOTA** (AGPL-3.0): `yolo11s-obb` is more accurate than the
  built-in nano model but is 37 MB. GitHub's web uploader accepts files of 25 MB at most, so add it with
  git or Git LFS, or load it from your computer with *Load ONNX model…*.
* **allenai/satlaspretrain_models**: foundation backbones for Sentinel-2 / NAIP. You need to fine-tune
  them yourself. https://github.com/allenai/satlaspretrain_models

### Loading a SAR YOLO model in the browser

```
pip install ultralytics
yolo export model=best.pt format=onnx imgsz=640 opset=12      # SSDD/HRSID models are usually 640 px
```

1. In *Imagery → Object detection*, choose **AI model**.
2. Open *Model*, set the class names (usually just `ship`) and press **Load ONNX model…**.
3. Choose the SAR layer (for example a Sentinel-1 or Umbra scene from *Imagery → Open data*) as the source.

SAR models expect single-band amplitude imagery stretched like their training data, so contrast settings
matter. If results are poor, try CFAR, which needs no training.

## Train, import and deploy your own model (GeoVision 2.6)
1. **Annotate** in *Imagery → AI training studio*, then download the **training kit**.
2. **Train** with the Colab notebook or `train.py` from the kit. The result is `geovision_model.onnx`.
3. **Import** it in *Imagery → AI models → Import ONNX model*. Ultralytics stores the class names, image size and task in the ONNX metadata, so nothing has to be typed.
4. **Deploy:**
   1. In *AI models*, choose **Deploy to site…** and download the model file and `models.json`.
   2. Upload both to this folder.
   3. Each entry in `models.json` looks like:
      ```json
      { "id": "my-ships", "name": "My ships", "url": "models/my-ships.onnx", "classes": ["ship"], "input": 640, "task": "obb" }
      ```
   4. Files larger than 25 MB need git / Git LFS instead of the GitHub web uploader.
