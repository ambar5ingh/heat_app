# Indoor Occupational Heat Stress Dashboard — Unit 1, Surat

A professional Flask web application that monitors 15 Airowl IAQ sensors deployed
across a textile-processing MSME in Surat. Data is sourced from
[opendata.oizom.com](https://opendata.oizom.com/) and refreshed automatically
every 2 minutes.

## Features

- **Overview**: Live KPIs (avg temp / RH / HI, peak), readings table, alerts
- **Heat Map**: Spatial HI distribution, grouped Temp + Humidity bars
- **Trends**: Per-device time-series, multi-device HI comparison
- **Heat Index**: NWS Rothfusz reference chart (in °C), risk categories
- **Devices**: All 15 sensors with live readings, raw CSV export
- **Analysis**: Statistical analysis (peak, top-3 hot zones, daily peaks, %time
  in Danger / Extreme Danger, worker-impact narrative — all live)
- **Heat Flow Map**: Upload your GIS floor plan (Ground / First / Second floor),
  drop draggable device pins, live heat-flow overlay rendered on canvas
- **Thermal Scroll**: Upload an area photo, link to a sensor, drag the slider
  (or scroll wheel) to reveal a thermal view with live sensor readout
- **About**: WRI study context and references

Everything is in **degrees Celsius**. Heat Index uses the NWS Rothfusz
regression internally (Fahrenheit), then converted back to °C for display.

## Sensor List (15 Airowl devices)

```
AIROWL_2BA478   Second Folding — near Digital Print
AIROWL_2BA534   Transition/Circulation Area (2)
AIROWL_2BA61C   Ground Stenter
AIROWL_2BA650   Printing Table
AIROWL_2BA640   Long Jets — B/H Office
AIROWL_2BA578   First Printing
AIROWL_2BA298   Jigger
AIROWL_2BA544   Printing — Circulation
AIROWL_2BA680   Cabin & Stenter
AIROWL_2BA64C   Stenter and Jet — Heighted
AIROWL_2BA558   Transition/Circulation Area
AIROWL_2BA638   Jets — B/H Office
AIROWL_2BA554   Washing-Dyeing Range
AIROWL_2BA4CC   Loop and Folding
AIROWL_2D66E4   Zero zero — near gate
```

## Local development

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python app.py
```

Then visit <http://localhost:8000>.

## Deploy to Azure App Service (Linux)

### Option A — `az` CLI

```bash
# From the project root
az login
az group create --name heatstress-rg --location centralindia
az appservice plan create --name heatstress-plan --resource-group heatstress-rg \
    --is-linux --sku B1
az webapp create --name <unique-name> --resource-group heatstress-rg \
    --plan heatstress-plan --runtime "PYTHON:3.11"

# Configure startup
az webapp config set --name <unique-name> --resource-group heatstress-rg \
    --startup-file "gunicorn --bind=0.0.0.0:8000 --workers=1 --threads=8 --timeout=120 app:app"

# Deploy
zip -r app.zip . -x "*.git*" "*.venv*" "__pycache__/*"
az webapp deploy --name <unique-name> --resource-group heatstress-rg \
    --src-path app.zip --type zip
```

### Option B — VS Code / GitHub Actions

1. Open this folder in VS Code with the *Azure App Service* extension.
2. Right-click → **Deploy to Web App…**
3. Confirm Python 3.11 runtime; the extension will pick up `requirements.txt`
   and run `startup.sh` automatically.

### Environment variables (optional)

If/when the Oizom API requires a key, set:

```
OIZOM_API_KEY=<your-key>
OIZOM_API_BASE=https://opendata.oizom.com/api
```

In Azure: **Configuration → Application settings → New application setting**.

If the API is unreachable or the key is absent, the app falls back to a
realistic synthetic dataset so the dashboard remains fully functional for
demos.

## Deploy to GitHub Pages (static version)

GitHub Pages only serves static files, so it can't run `app.py`. The workflow
`.github/workflows/pages.yml` builds a static copy on every push to `main`:

- `scripts/build_static.py` renders `templates/index.html` once and copies
  `static/` into `_site/`.
- `static/js/static-api.js` (loaded only in that build) answers the
  dashboard's `/api/*` calls in the browser with the same heat-index maths as
  `app.py`. It tries the Oizom OpenData API first and falls back to the
  synthetic dataset if the API is unreachable or blocks browser requests.
- Floor-plan pin layouts and uploaded floor plans are saved in the viewer's
  browser (localStorage), not on a server.
- SMS alerts need the Flask server, so they are disabled on Pages.

One-time setup: **Settings → Pages → Build and deployment → Source: GitHub
Actions**. The site is then served at `https://<user>.github.io/heat_app/`.

Build locally with `python scripts/build_static.py` and open `_site/index.html`
through any static server.

## Project layout

```
heat_app/
├── app.py                 # Flask app + API routes + heat-index math
├── requirements.txt
├── startup.sh             # Azure Linux startup command
├── web.config             # Azure Windows fallback
├── Procfile               # Alternate PaaS deployment
├── device_config.json     # Persistent floorplan + pin layout (auto-created)
├── templates/
│   └── index.html
└── static/
    ├── css/styles.css
    ├── js/app.js
    └── uploads/           # User-uploaded floorplans + thermal photos
```

## How the Thermal Scroll tab works

The user uploads a normal photo of a workshop area and links it to a sensor.
On display, the photo is shown twice (left half normal, right half styled with
a CSS-only thermal LUT applied via the `filter` property: desaturate → sepia →
hue-rotate → re-saturate). A slider/scroll-wheel sweeps the divider left to
right, revealing the "thermal" view, while the live sensor readout panel
shows current temperature, humidity, heat index, and risk category.

The colours of the thermal LUT shift with each refresh based on the device's
current heat-index category, so the same photo will look hotter on a warm day
and cooler on a cold one.

## How the Heat Flow Map works

1. Upload a floor plan (PNG/JPG) for each floor (Ground / First / Second).
2. Click **Edit pin positions**, pick a device from the dropdown, click on the
   map to drop the pin. Drag to reposition.
3. The heat-flow overlay draws a soft Gaussian blob at each pin coloured by
   that sensor's current temperature, using the same bands as the WRI field
   maps (≤28 °C blue, 28.1–32 °C yellow, 32.1–36 °C orange, ≥36.1 °C red).
4. Click **Save layout** to persist positions to `device_config.json` —
   they'll reload automatically next time.

---

**WRI India · Heat Index: NWS Rothfusz Regression · Data: Oizom OpenData API**
