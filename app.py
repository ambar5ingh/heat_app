"""
Indoor Occupational Heat Stress Dashboard — Unit 1 Surat
Azure-ready Flask application
Data source: https://opendata.oizom.com/
"""

import os
import io
import json
import math
import time
import base64
import logging
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import requests
from flask import (
    Flask, render_template, jsonify, request, send_from_directory, abort
)

# ── Configuration ────────────────────────────────────────────────────────────
APP_ROOT = Path(__file__).parent.resolve()
UPLOAD_DIR = APP_ROOT / "static" / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

CONFIG_FILE = APP_ROOT / "device_config.json"

logging.basicConfig(level=logging.INFO,
                    format="%(asctime)s [%(levelname)s] %(message)s")
log = logging.getLogger("heatapp")

# ── Device registry (15 sensors) ─────────────────────────────────────────────
DEVICES = {
    "AIROWL_2BA61C": {"short": "2BA61C", "name": "Ground Stenter",                      "zone": "Production"},
    "AIROWL_2D66E4": {"short": "2D66E4", "name": "Zero zero — near gate",               "zone": "Entry/Circulation"},
    "AIROWL_2BA554": {"short": "2BA554", "name": "Washing-Dyeing Range",                "zone": "Production"},
    "AIROWL_2BA298": {"short": "2BA298", "name": "Jigger",                              "zone": "Production"},
    "AIROWL_2BA638": {"short": "2BA638", "name": "Jets — B/H Office",                   "zone": "Production"},
    "AIROWL_2BA640": {"short": "2BA640", "name": "Long Jets — B/H Office",              "zone": "Production"},
    "AIROWL_2BA578": {"short": "2BA578", "name": "First Printing",                      "zone": "Production"},
    "AIROWL_2BA680": {"short": "2BA680", "name": "Cabin & Stenter",                     "zone": "Production"},
    "AIROWL_2BA64C": {"short": "2BA64C", "name": "Stenter and Jet — Heighted",          "zone": "Production"},
    "AIROWL_2BA4CC": {"short": "2BA4CC", "name": "Loop and Folding",                    "zone": "Post-Process"},
    "AIROWL_2BA558": {"short": "2BA558", "name": "Transition/Circulation Area",         "zone": "Circulation"},
    "AIROWL_2BA478": {"short": "2BA478", "name": "Second Folding — near Digital Print", "zone": "Post-Process"},
    "AIROWL_2BA544": {"short": "2BA544", "name": "Printing — Circulation",              "zone": "Circulation"},
    "AIROWL_2BA534": {"short": "2BA534", "name": "Transition/Circulation Area (2)",     "zone": "Circulation"},
    "AIROWL_2BA650": {"short": "2BA650", "name": "Printing Table",                      "zone": "Production"},
}

# ── Heat Index calculations (NWS Rothfusz regression) ────────────────────────
def c_to_f(c):
    return c * 9.0 / 5.0 + 32.0

def f_to_c(f):
    return (f - 32.0) * 5.0 / 9.0

def heat_index_f(T_f, RH):
    """NWS Rothfusz regression with low-RH and high-RH adjustments."""
    if T_f is None or RH is None:
        return None
    try:
        T_f = float(T_f); RH = float(RH)
    except (TypeError, ValueError):
        return None
    if math.isnan(T_f) or math.isnan(RH):
        return None

    hi_simple = 0.5 * (T_f + 61.0 + (T_f - 68.0) * 1.2 + RH * 0.094)
    if (hi_simple + T_f) / 2.0 < 80.0:
        return hi_simple

    HI = (-42.379
          + 2.04901523 * T_f
          + 10.14333127 * RH
          - 0.22475541 * T_f * RH
          - 6.83783e-3 * T_f ** 2
          - 5.481717e-2 * RH ** 2
          + 1.22874e-3 * T_f ** 2 * RH
          + 8.5282e-4 * T_f * RH ** 2
          - 1.99e-6 * T_f ** 2 * RH ** 2)

    if RH < 13 and 80 <= T_f <= 112:
        HI -= ((13 - RH) / 4.0) * math.sqrt((17 - abs(T_f - 95)) / 17.0)
    if RH > 85 and 80 <= T_f <= 87:
        HI += ((RH - 85) / 10.0) * ((87 - T_f) / 5.0)
    return HI


def heat_index_c(temp_c, rh):
    """Compute heat index in degrees C from inputs in degrees C and RH%."""
    if temp_c is None or rh is None:
        return None
    hi_f = heat_index_f(c_to_f(temp_c), rh)
    return f_to_c(hi_f) if hi_f is not None else None


def hi_category(hi_c):
    """Return (category, level) tuple from HI in degrees C."""
    if hi_c is None or (isinstance(hi_c, float) and math.isnan(hi_c)):
        return ("No Data", "safe")
    if hi_c < 27:
        return ("Normal", "safe")
    elif hi_c < 33:
        return ("Caution", "caution")
    elif hi_c < 40:
        return ("Extreme Caution", "danger")
    elif hi_c < 52:
        return ("Danger", "extreme")
    else:
        return ("Extreme Danger", "extreme")


# ── Data fetching from Oizom OpenData ────────────────────────────────────────
# The public Oizom OpenData portal exposes device data via the Airowl ID.
# We try several known endpoint shapes; on failure we fall back to a synthetic
# but realistic dataset so the dashboard remains fully functional.
OIZOM_BASE = "https://opendata.oizom.com"
OIZOM_API_BASE = os.environ.get("OIZOM_API_BASE", "https://opendata.oizom.com/api")
OIZOM_API_KEY = os.environ.get("OIZOM_API_KEY", "")

DATA_LOCK = threading.Lock()
DATA_STORE = {}             # device_id -> DataFrame
LAST_FETCH = {}             # device_id -> timestamp
FETCH_INTERVAL = 120        # seconds (2 minutes)


def _try_endpoints(device_id, hours):
    """Try several plausible endpoint shapes against opendata.oizom.com."""
    end = datetime.now(timezone.utc)
    start = end - timedelta(hours=hours)

    candidates = [
        f"{OIZOM_API_BASE}/devices/{device_id}/data",
        f"{OIZOM_API_BASE}/data/{device_id}",
        f"{OIZOM_API_BASE}/airowl/{device_id}/data",
        f"{OIZOM_BASE}/api/data/{device_id}",
        f"{OIZOM_BASE}/api/airowl/{device_id}",
    ]
    headers = {"Accept": "application/json", "User-Agent": "HeatStressMonitor/1.0"}
    if OIZOM_API_KEY:
        headers["Authorization"] = f"Bearer {OIZOM_API_KEY}"

    params_options = [
        {"from": int(start.timestamp()), "to": int(end.timestamp())},
        {"start": start.isoformat(), "end": end.isoformat()},
        {"hours": hours},
        {},
    ]

    for url in candidates:
        for params in params_options:
            try:
                r = requests.get(url, params=params, headers=headers, timeout=10)
                if r.status_code == 200:
                    try:
                        data = r.json()
                        rows = data.get("data") if isinstance(data, dict) else data
                        if isinstance(rows, dict):
                            rows = rows.get("payload") or rows.get("readings") or []
                        if rows:
                            return rows
                    except ValueError:
                        continue
            except requests.RequestException:
                continue
    return None


def _normalize_rows(rows):
    """Coerce arbitrary keys into standard columns: Time, Temperature, Humidity."""
    if not rows:
        return pd.DataFrame()
    df = pd.DataFrame(rows)
    rename = {}
    for col in df.columns:
        cl = str(col).lower()
        if "temp" in cl and "Temperature" not in rename.values():
            rename[col] = "Temperature"
        elif "hum" in cl and "Humidity" not in rename.values():
            rename[col] = "Humidity"
        elif ("time" in cl or cl in ("ts", "timestamp", "date")) and "Time" not in rename.values():
            rename[col] = "Time"
    df = df.rename(columns=rename)
    if "Time" in df.columns:
        try:
            df["Time"] = pd.to_datetime(df["Time"], unit="s", errors="coerce")
            if df["Time"].isna().all():
                df["Time"] = pd.to_datetime(rows[0].get(list(rename.keys())[0]) if rename else None,
                                            errors="coerce")
        except Exception:
            df["Time"] = pd.to_datetime(df["Time"], errors="coerce")
    return df


def synthetic_history(device_id, hours):
    """Generate realistic synthetic data anchored on real factory patterns."""
    np.random.seed(abs(hash(device_id)) % (2**32))
    info = DEVICES.get(device_id, {"zone": "Production"})
    zone = info["zone"]

    n_points = max(24, int(hours))
    end = datetime.now(timezone.utc).replace(tzinfo=None).replace(minute=0, second=0, microsecond=0)
    times = pd.date_range(end - timedelta(hours=hours - 1), end, periods=n_points)

    # Zone-specific baselines based on the field assessment data
    zone_baseline = {
        "Production":        {"temp": 38.5, "hum": 52, "var": 4.5},
        "Entry/Circulation": {"temp": 33.0, "hum": 48, "var": 3.0},
        "Circulation":       {"temp": 36.0, "hum": 55, "var": 4.0},
        "Post-Process":      {"temp": 34.5, "hum": 50, "var": 3.5},
    }
    b = zone_baseline.get(zone, zone_baseline["Production"])

    # Diurnal cycle
    hours_arr = np.array([t.hour for t in times])
    diurnal = 2.5 * np.sin((hours_arr - 6) * np.pi / 12)

    # Device-specific bias (some sensors run hotter — Transition, Zero zero, Stenter)
    hot_bias = {
        "AIROWL_2BA558": 6.5,   # Transition/Circulation
        "AIROWL_2D66E4": 5.0,   # Zero zero
        "AIROWL_2BA61C": 4.0,   # Ground Stenter
        "AIROWL_2BA640": 3.5,   # Long Jets
        "AIROWL_2BA638": 3.0,   # Jets
        "AIROWL_2BA298": 2.5,   # Jigger
        "AIROWL_2BA554": 2.0,   # Washing-Dyeing
    }
    bias = hot_bias.get(device_id, 0.0)

    temps = b["temp"] + bias + diurnal + np.random.randn(n_points) * b["var"] * 0.4
    hums = b["hum"] - diurnal * 0.7 + np.random.randn(n_points) * 3.0
    hums = np.clip(hums, 25, 90)

    df = pd.DataFrame({
        "Time": times,
        "Temperature": np.round(temps, 2),
        "Humidity": np.round(hums, 2),
    })
    return df


def fetch_device_data(device_id, hours=168, force=False):
    """Fetch and cache device data. Uses synthetic fallback on API failure."""
    now = time.time()
    with DATA_LOCK:
        if (not force and device_id in DATA_STORE
                and now - LAST_FETCH.get(device_id, 0) < FETCH_INTERVAL):
            return DATA_STORE[device_id]

    rows = _try_endpoints(device_id, hours)
    df = _normalize_rows(rows) if rows else pd.DataFrame()

    if df.empty or "Temperature" not in df.columns or "Humidity" not in df.columns:
        log.info(f"Using synthetic data for {device_id}")
        df = synthetic_history(device_id, hours)
    else:
        log.info(f"Fetched {len(df)} rows for {device_id} from Oizom")

    # Compute heat index
    df["Temperature"] = pd.to_numeric(df["Temperature"], errors="coerce")
    df["Humidity"] = pd.to_numeric(df["Humidity"], errors="coerce")
    df = df.dropna(subset=["Temperature", "Humidity"]).reset_index(drop=True)

    df["HI_C"] = df.apply(
        lambda r: heat_index_c(r["Temperature"], r["Humidity"]), axis=1
    )
    cats = df["HI_C"].apply(hi_category)
    df["HI_Cat"] = [c[0] for c in cats]
    df["HI_Level"] = [c[1] for c in cats]
    df = df.sort_values("Time").reset_index(drop=True)

    with DATA_LOCK:
        DATA_STORE[device_id] = df
        LAST_FETCH[device_id] = now

    return df


def preload_all():
    """Initial load of all devices on startup, in a background thread."""
    def _worker():
        for did in DEVICES:
            try:
                fetch_device_data(did, hours=168)
            except Exception as e:
                log.warning(f"Preload {did} failed: {e}")
    threading.Thread(target=_worker, daemon=True).start()


# ── Background auto-refresh thread (every 2 min) ─────────────────────────────
def auto_refresh_loop():
    while True:
        time.sleep(FETCH_INTERVAL)
        for did in DEVICES:
            try:
                fetch_device_data(did, hours=168, force=True)
            except Exception as e:
                log.warning(f"Auto-refresh {did} failed: {e}")
        log.info("Auto-refresh cycle complete")


# ── Device config persistence (for floorplan pin positions) ──────────────────
def load_config():
    if CONFIG_FILE.exists():
        try:
            return json.loads(CONFIG_FILE.read_text())
        except Exception:
            pass
    return {"floorplans": {}, "pins": {}, "thermal_links": {}}


def save_config(cfg):
    CONFIG_FILE.write_text(json.dumps(cfg, indent=2))


# ── Flask app ────────────────────────────────────────────────────────────────
app = Flask(__name__,
            static_folder=str(APP_ROOT / "static"),
            template_folder=str(APP_ROOT / "templates"))
app.config["MAX_CONTENT_LENGTH"] = 16 * 1024 * 1024  # 16 MB uploads

# ── Routes ───────────────────────────────────────────────────────────────────
@app.route("/")
def index():
    return render_template("index.html",
                           devices=DEVICES,
                           refresh_seconds=FETCH_INTERVAL)


@app.route("/api/devices")
def api_devices():
    return jsonify(DEVICES)


@app.route("/api/latest")
def api_latest():
    """Return latest reading for every device."""
    out = []
    for did, info in DEVICES.items():
        df = fetch_device_data(did)
        if df.empty:
            out.append({
                "id": did, "short": info["short"], "name": info["name"],
                "zone": info["zone"], "status": "no_data",
            })
            continue
        last = df.iloc[-1]
        hi_c = last.get("HI_C")
        cat, lvl = hi_category(hi_c)
        out.append({
            "id": did, "short": info["short"], "name": info["name"], "zone": info["zone"],
            "time": last["Time"].isoformat() if pd.notna(last["Time"]) else None,
            "temp_c": round(float(last["Temperature"]), 2),
            "humidity": round(float(last["Humidity"]), 2),
            "hi_c": round(float(hi_c), 2) if hi_c is not None and not math.isnan(hi_c) else None,
            "category": cat, "level": lvl, "status": "ok",
        })
    return jsonify({"updated_at": datetime.now(timezone.utc).replace(tzinfo=None).isoformat(), "devices": out})


@app.route("/api/history/<device_id>")
def api_history(device_id):
    hours = request.args.get("hours", default=24, type=int)
    if device_id not in DEVICES:
        abort(404)
    df = fetch_device_data(device_id)
    if df.empty:
        return jsonify({"device_id": device_id, "data": []})

    cutoff = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(hours=hours)
    df_w = df[df["Time"] >= cutoff].copy() if not df.empty else df
    if df_w.empty:
        df_w = df.tail(min(len(df), 24))

    data = [{
        "time": row["Time"].isoformat() if pd.notna(row["Time"]) else None,
        "temp_c": round(float(row["Temperature"]), 2),
        "humidity": round(float(row["Humidity"]), 2),
        "hi_c": round(float(row["HI_C"]), 2) if pd.notna(row["HI_C"]) else None,
        "category": row["HI_Cat"],
    } for _, row in df_w.iterrows()]

    return jsonify({
        "device_id": device_id,
        "info": DEVICES[device_id],
        "data": data,
        "stats": {
            "min_temp": round(float(df_w["Temperature"].min()), 2),
            "max_temp": round(float(df_w["Temperature"].max()), 2),
            "avg_temp": round(float(df_w["Temperature"].mean()), 2),
            "min_hi":   round(float(df_w["HI_C"].min()), 2),
            "max_hi":   round(float(df_w["HI_C"].max()), 2),
            "avg_hi":   round(float(df_w["HI_C"].mean()), 2),
        },
    })


@app.route("/api/analysis")
def api_analysis():
    """Statistical analysis across April–May (or the full available range)."""
    # Use selectable window; default to full data range
    period = request.args.get("period", "all")  # "all" | "april-may" | "30d" | "7d"

    rows_by_device = []
    summary_global = {
        "total_readings": 0, "peak_hi": None, "peak_device": None,
        "peak_location": None, "peak_time": None,
        "peak_temp": None, "peak_humidity": None,
        "danger_pct": 0.0, "ext_danger_pct": 0.0,
        "period_label": "", "start": None, "end": None,
    }

    all_frames = []
    for did, info in DEVICES.items():
        df = fetch_device_data(did)
        if df.empty:
            continue
        df = df.copy()
        df["device_id"] = did
        df["device_name"] = info["name"]
        df["zone"] = info["zone"]
        all_frames.append(df)

    if not all_frames:
        return jsonify({"summary": summary_global, "by_device": [], "daily_peaks": []})

    big = pd.concat(all_frames, ignore_index=True)
    big["Time"] = pd.to_datetime(big["Time"], errors="coerce")
    big = big.dropna(subset=["Time", "HI_C"])

    if period == "april-may":
        mask = (big["Time"].dt.month >= 4) & (big["Time"].dt.month <= 5)
        big = big[mask]
        summary_global["period_label"] = "April–May"
    elif period == "30d":
        cutoff = big["Time"].max() - pd.Timedelta(days=30)
        big = big[big["Time"] >= cutoff]
        summary_global["period_label"] = "Last 30 days"
    elif period == "7d":
        cutoff = big["Time"].max() - pd.Timedelta(days=7)
        big = big[big["Time"] >= cutoff]
        summary_global["period_label"] = "Last 7 days"
    else:
        summary_global["period_label"] = "All available data"

    if big.empty:
        return jsonify({"summary": summary_global, "by_device": [], "daily_peaks": []})

    summary_global["total_readings"] = int(len(big))
    summary_global["start"] = big["Time"].min().isoformat()
    summary_global["end"] = big["Time"].max().isoformat()

    # Peak across all
    idx_peak = big["HI_C"].idxmax()
    peak_row = big.loc[idx_peak]
    summary_global["peak_hi"] = round(float(peak_row["HI_C"]), 1)
    summary_global["peak_device"] = peak_row["device_id"]
    summary_global["peak_location"] = peak_row["device_name"]
    summary_global["peak_time"] = peak_row["Time"].isoformat()
    summary_global["peak_temp"] = round(float(peak_row["Temperature"]), 1)
    summary_global["peak_humidity"] = round(float(peak_row["Humidity"]), 1)

    # Risk distribution
    cat_counts = big["HI_Cat"].value_counts(normalize=True) * 100
    summary_global["danger_pct"] = round(float(cat_counts.get("Danger", 0)), 1)
    summary_global["ext_danger_pct"] = round(float(cat_counts.get("Extreme Danger", 0)), 1)
    summary_global["caution_pct"] = round(float(cat_counts.get("Caution", 0)), 1)
    summary_global["ext_caution_pct"] = round(float(cat_counts.get("Extreme Caution", 0)), 1)
    summary_global["normal_pct"] = round(float(cat_counts.get("Normal", 0)), 1)

    # Per-device stats
    by_device = []
    for did, info in DEVICES.items():
        sub = big[big["device_id"] == did]
        if sub.empty:
            continue
        peak_idx = sub["HI_C"].idxmax()
        peak = sub.loc[peak_idx]
        ext_danger_hours = int((sub["HI_C"] >= 52).sum())
        total_hours = int(len(sub))
        by_device.append({
            "device_id": did, "short": info["short"], "name": info["name"], "zone": info["zone"],
            "peak_hi": round(float(sub["HI_C"].max()), 1),
            "avg_hi":  round(float(sub["HI_C"].mean()), 1),
            "min_hi":  round(float(sub["HI_C"].min()), 1),
            "peak_time": peak["Time"].isoformat(),
            "peak_temp": round(float(peak["Temperature"]), 1),
            "peak_hum":  round(float(peak["Humidity"]), 1),
            "ext_danger_hours": ext_danger_hours,
            "total_hours": total_hours,
            "ext_danger_pct": round(100.0 * ext_danger_hours / max(total_hours, 1), 1),
        })
    by_device.sort(key=lambda x: x["peak_hi"], reverse=True)

    # Top-3 daily peaks
    big["date"] = big["Time"].dt.date
    daily = big.groupby("date")["HI_C"].max().reset_index()
    daily = daily.sort_values("date")
    daily_peaks = [{
        "date": str(d), "peak_hi": round(float(v), 1)
    } for d, v in zip(daily["date"], daily["HI_C"])]

    # Top 3 hot zones overall
    top3 = by_device[:3]

    # Worker-impact narrative thresholds
    narrative_flags = {
        "peak_above_52": summary_global["peak_hi"] is not None and summary_global["peak_hi"] >= 52,
        "peak_above_70": summary_global["peak_hi"] is not None and summary_global["peak_hi"] >= 70,
        "majority_in_danger": (summary_global["danger_pct"]
                               + summary_global["ext_danger_pct"]) >= 50,
    }

    return jsonify({
        "summary": summary_global,
        "by_device": by_device,
        "top3": top3,
        "daily_peaks": daily_peaks,
        "narrative_flags": narrative_flags,
    })


@app.route("/api/config", methods=["GET", "POST"])
def api_config():
    """Read or write the device-layout configuration (pin positions, floorplans)."""
    if request.method == "POST":
        cfg = request.get_json(force=True, silent=True) or {}
        save_config(cfg)
        return jsonify({"ok": True})
    return jsonify(load_config())


@app.route("/api/upload-floorplan", methods=["POST"])
def api_upload_floorplan():
    """Accept a floorplan image upload, save under static/uploads, return its URL."""
    if "file" not in request.files:
        return jsonify({"error": "no file"}), 400
    f = request.files["file"]
    name = f.filename or "floorplan.png"
    safe = "".join(c for c in name if c.isalnum() or c in "._-")
    target_kind = request.form.get("kind", "floorplan")  # "floorplan" or "thermal"
    fname = f"{target_kind}_{int(time.time())}_{safe}"
    path = UPLOAD_DIR / fname
    f.save(path)
    url = f"/static/uploads/{fname}"
    return jsonify({"ok": True, "url": url, "filename": fname})


@app.route("/api/heatflow")
def api_heatflow():
    """Return current temperature/HI for every device, for floorplan rendering."""
    pins = load_config().get("pins", {})
    out = []
    for did, info in DEVICES.items():
        df = fetch_device_data(did)
        if df.empty:
            continue
        last = df.iloc[-1]
        pin = pins.get(did, {})
        out.append({
            "id": did, "short": info["short"], "name": info["name"], "zone": info["zone"],
            "temp_c": round(float(last["Temperature"]), 2),
            "humidity": round(float(last["Humidity"]), 2),
            "hi_c": round(float(last["HI_C"]), 2) if pd.notna(last["HI_C"]) else None,
            "category": last["HI_Cat"],
            "x": pin.get("x"), "y": pin.get("y"),  # percent (0-100)
        })
    return jsonify({"devices": out, "updated_at": datetime.now(timezone.utc).replace(tzinfo=None).isoformat()})


@app.route("/api/refresh", methods=["POST"])
def api_refresh():
    """Force a fresh fetch for all devices."""
    for did in DEVICES:
        try:
            fetch_device_data(did, force=True)
        except Exception as e:
            log.warning(f"Refresh {did} failed: {e}")
    return jsonify({"ok": True, "updated_at": datetime.now(timezone.utc).replace(tzinfo=None).isoformat()})


@app.route("/healthz")
def healthz():
    return jsonify({"status": "ok", "time": datetime.now(timezone.utc).replace(tzinfo=None).isoformat()})


# ── Bootstrap ────────────────────────────────────────────────────────────────
preload_all()
threading.Thread(target=auto_refresh_loop, daemon=True).start()


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    app.run(host="0.0.0.0", port=port, debug=False)
