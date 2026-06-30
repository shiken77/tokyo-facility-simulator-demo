# Tokyo Facility Investment Simulator

A zero-dependency, browser-based policy simulator that explores counterfactual mobility responses to facility investments and divestments across the **Tokyo 23 wards**. It is designed as a decision-support prototype for private-sector site selection and public-sector policy evaluation.

> **Status**: synthetic-data demo. The current scoring model is deterministic and intended as a UI prototype prepared for future integration with **PSM + DiD** causal inference and **PPFL** (privacy-preserving / personalized federated learning) models.

![Status](https://img.shields.io/badge/status-demo-orange) ![Stack](https://img.shields.io/badge/stack-vanilla%20JS-yellow) ![License](https://img.shields.io/badge/license-MIT-blue)

## Features

- **Interactive Tokyo 23-ward grid map**, rendered as inline SVG with a hand-rolled Mercator projection (no Leaflet / Mapbox / D3 dependency).
- **Three map layers**:
  - Policy alignment
  - Social benefit
  - Commercial demand
- **Scenario controls**:
  - Facility type: convenience store, restaurant, large retail, leisure facility
  - Intervention direction: add or remove facilities
  - Quantity slider: 1–50 facilities
  - Social priority toggles: older adults (60+), working mothers
- **Per-grid simulation panel**:
  - Social-vs-commercial quadrant classifier (policy-critical / win-win / low-priority / market-driven)
  - Estimated mobility response: participation, daily visits, dwell time, equity gap
  - Synthetic grid context indicators
- **Portfolio builder**: collect candidate grids for comparison.
- **Map interactions**: drag to pan, scroll to zoom, click to select a grid.

## Tech Stack

- HTML + CSS + vanilla JavaScript (no build step, no framework)
- Pure-Python shapefile → GeoJSON converter (no GDAL / Fiona / Shapely dependency)
- Boundary data: Tokyo 23 wards in GeoJSON
- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors

## Project Structure

```
tokyo-facility-simulator-demo/
├── index.html              # Three-pane layout: scenario / map / results
├── styles.css              # All styling
├── app.js                  # Map rendering, projection, interaction, scoring
├── convert_shapefile.py    # Dependency-free SHP -> GeoJSON converter
└── data/
    ├── tokyo_23wards.json              # 23-ward boundary GeoJSON
    └── tokyo_23wards_union_source.json # Pre-union source data
```

## Quick Start

The app is fully static. Any local static server works.

```bash
# Option 1: Python
python3 -m http.server 8000

# Option 2: Node (if installed)
npx serve .
```

Then open <http://localhost:8000> in your browser.

> Opening `index.html` directly via `file://` may break because the app fetches GeoJSON; serve the folder over HTTP.

## Regenerating Boundary Data

If you want to rebuild the GeoJSON from a shapefile:

```bash
python3 convert_shapefile.py path/to/tokyo_23wards.shp data/tokyo_23wards.json
```

The script implements minimal DBF + SHP parsing in pure Python and produces a `FeatureCollection` of `MultiPolygon` geometries.

## Roadmap

- [ ] Replace deterministic demo scores with a calibrated **PSM + DiD** causal-inference backend.
- [ ] Plug in **PPFL**-based personalized mobility response estimates.
- [ ] Add scenario export (CSV / JSON) and side-by-side scenario comparison.
- [ ] Localized UI (Japanese / Chinese).

## Disclaimer

All scores, mobility metrics, and grid-context indicators shown in this demo are **synthetic** and **non-causal**. They illustrate the user experience only and must not be used for real investment or policy decisions.

## License

[MIT](LICENSE) — feel free to fork, adapt, and experiment.
