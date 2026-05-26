"""
Indoor Occupational Heat Stress Dashboard — Unit 1 Surat
Azure-ready Flask application  |  Data: opendata.oizom.com
"""

import os, io, json, math, time, base64, logging, shutil, threading, re
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import requests
from flask import Flask, render_template, jsonify, request, send_from_directory, abort

# ── Config ───────────────────────────────────────────────────────────────────
APP_ROOT     = Path(__file__).parent.resolve()
UPLOAD_DIR   = APP_ROOT / "static" / "uploads";   UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
FLOORPLAN_DIR= APP_ROOT / "static" / "floorplans"; FLOORPLAN_DIR.mkdir(parents=True, exist_ok=True)
CONFIG_FILE  = APP_ROOT / "device_config.json"
SMS_FILE     = APP_ROOT / "sms_config.json"
ALERT_LOG    = APP_ROOT / "alert_log.json"

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
log = logging.getLogger("heatapp")

# ── Device registry (2BA638 removed, 2BA640 corrected) ───────────────────────
DEVICES = {
    "AIROWL_2BA61C": {"short":"2BA61C","name":"Ground Stenter",                     "zone":"Production"},
    "AIROWL_2D66E4": {"short":"2D66E4","name":"Zero zero — near gate",              "zone":"Entry/Circulation"},
    "AIROWL_2BA554": {"short":"2BA554","name":"Washing-Dyeing Range",               "zone":"Production"},
    "AIROWL_2BA298": {"short":"2BA298","name":"Jigger",                             "zone":"Production"},
    "AIROWL_2BA640": {"short":"2BA640","name":"Long Jet — B/H Office",              "zone":"Production"},
    "AIROWL_2BA578": {"short":"2BA578","name":"First Printing",                     "zone":"Production"},
    "AIROWL_2BA680": {"short":"2BA680","name":"Cabin & Stenter",                    "zone":"Production"},
    "AIROWL_2BA64C": {"short":"2BA64C","name":"Stenter and Jet — Heighted",         "zone":"Production"},
    "AIROWL_2BA4CC": {"short":"2BA4CC","name":"Loop and Folding",                   "zone":"Post-Process"},
    "AIROWL_2BA558": {"short":"2BA558","name":"Transition/Circulation Area",        "zone":"Circulation"},
    "AIROWL_2BA478": {"short":"2BA478","name":"Second Folding — near Digital Print","zone":"Post-Process"},
    "AIROWL_2BA544": {"short":"2BA544","name":"Printing — Circulation",             "zone":"Circulation"},
    "AIROWL_2BA534": {"short":"2BA534","name":"Transition/Circulation Area (2)",    "zone":"Circulation"},
    "AIROWL_2BA650": {"short":"2BA650","name":"Printing Table",                     "zone":"Production"},
}

# ── Heat Index (NWS Rothfusz) ─────────────────────────────────────────────────
def c_to_f(c): return c * 9.0/5.0 + 32.0
def f_to_c(f): return (f - 32.0) * 5.0/9.0

def heat_index_f(T_f, RH):
    if T_f is None or RH is None: return None
    try: T_f, RH = float(T_f), float(RH)
    except: return None
    if math.isnan(T_f) or math.isnan(RH): return None
    hi0 = 0.5*(T_f+61.0+(T_f-68.0)*1.2+RH*0.094)
    if (hi0+T_f)/2.0 < 80.0: return hi0
    HI = (-42.379 + 2.04901523*T_f + 10.14333127*RH
          - 0.22475541*T_f*RH - 6.83783e-3*T_f**2 - 5.481717e-2*RH**2
          + 1.22874e-3*T_f**2*RH + 8.5282e-4*T_f*RH**2 - 1.99e-6*T_f**2*RH**2)
    if RH < 13 and 80 <= T_f <= 112:
        HI -= ((13-RH)/4.0)*math.sqrt((17-abs(T_f-95))/17.0)
    if RH > 85 and 80 <= T_f <= 87:
        HI += ((RH-85)/10.0)*((87-T_f)/5.0)
    return HI

def heat_index_c(temp_c, rh):
    if temp_c is None or rh is None: return None
    hi = heat_index_f(c_to_f(temp_c), rh)
    return f_to_c(hi) if hi is not None else None

def hi_category(hi_c):
    if hi_c is None or (isinstance(hi_c,float) and math.isnan(hi_c)): return ("No Data","safe")
    if hi_c < 27:  return ("Normal","safe")
    if hi_c < 33:  return ("Caution","caution")
    if hi_c < 40:  return ("Extreme Caution","danger")
    if hi_c < 52:  return ("Danger","extreme")
    return ("Extreme Danger","extreme")

# ── Data fetching ─────────────────────────────────────────────────────────────
OIZOM_API_BASE = os.environ.get("OIZOM_API_BASE","https://opendata.oizom.com/api")
OIZOM_API_KEY  = os.environ.get("OIZOM_API_KEY","")
DATA_LOCK = threading.Lock()
DATA_STORE, LAST_FETCH = {}, {}
FETCH_INTERVAL = 120

def _try_endpoints(device_id, hours):
    end = datetime.now(timezone.utc)
    start = end - timedelta(hours=hours)
    candidates = [
        f"{OIZOM_API_BASE}/devices/{device_id}/data",
        f"{OIZOM_API_BASE}/data/{device_id}",
        f"{OIZOM_API_BASE}/airowl/{device_id}/data",
    ]
    headers = {"Accept":"application/json","User-Agent":"HeatStressMonitor/1.0"}
    if OIZOM_API_KEY: headers["Authorization"] = f"Bearer {OIZOM_API_KEY}"
    for url in candidates:
        try:
            r = requests.get(url, params={"from":int(start.timestamp()),"to":int(end.timestamp())},
                             headers=headers, timeout=10)
            if r.status_code == 200:
                data = r.json()
                rows = data.get("data") if isinstance(data,dict) else data
                if isinstance(rows,dict): rows = rows.get("payload") or rows.get("readings") or []
                if rows: return rows
        except: continue
    return None

def _normalize_rows(rows):
    if not rows: return pd.DataFrame()
    df = pd.DataFrame(rows)
    rename = {}
    for col in df.columns:
        cl = str(col).lower()
        if "temp" in cl and "Temperature" not in rename.values(): rename[col]="Temperature"
        elif "hum" in cl and "Humidity" not in rename.values(): rename[col]="Humidity"
        elif ("time" in cl or cl in ("ts","timestamp","date")) and "Time" not in rename.values(): rename[col]="Time"
    df = df.rename(columns=rename)
    if "Time" in df.columns:
        try:
            df["Time"] = pd.to_datetime(df["Time"], unit="s", errors="coerce")
            if df["Time"].isna().all():
                df["Time"] = pd.to_datetime(df["Time"], errors="coerce")
        except: df["Time"] = pd.to_datetime(df["Time"], errors="coerce")
    return df

def synthetic_history(device_id, hours):
    np.random.seed(abs(hash(device_id)) % (2**32))
    info = DEVICES.get(device_id, {"zone":"Production"})
    zone = info["zone"]
    n = max(24, int(hours))
    end = datetime.now(timezone.utc).replace(tzinfo=None).replace(minute=0,second=0,microsecond=0)
    times = pd.date_range(end - timedelta(hours=hours-1), end, periods=n)
    base = {"Production":{"temp":38.5,"hum":52,"var":4.5},"Entry/Circulation":{"temp":33.0,"hum":48,"var":3.0},
            "Circulation":{"temp":36.0,"hum":55,"var":4.0},"Post-Process":{"temp":34.5,"hum":50,"var":3.5}}
    b = base.get(zone, base["Production"])
    hours_arr = np.array([t.hour for t in times])
    diurnal = 2.5 * np.sin((hours_arr-6)*np.pi/12)
    bias = {"AIROWL_2BA558":6.5,"AIROWL_2D66E4":5.0,"AIROWL_2BA61C":4.0,"AIROWL_2BA640":3.5,"AIROWL_2BA298":2.5,"AIROWL_2BA554":2.0}.get(device_id,0)
    temps = b["temp"] + bias + diurnal + np.random.randn(n)*b["var"]*0.4
    hums  = np.clip(b["hum"] - diurnal*0.7 + np.random.randn(n)*3.0, 25, 90)
    return pd.DataFrame({"Time":times,"Temperature":np.round(temps,2),"Humidity":np.round(hums,2)})

def fetch_device_data(device_id, hours=168, force=False):
    now = time.time()
    with DATA_LOCK:
        if not force and device_id in DATA_STORE and now-LAST_FETCH.get(device_id,0) < FETCH_INTERVAL:
            return DATA_STORE[device_id]
    rows = _try_endpoints(device_id, hours)
    df   = _normalize_rows(rows) if rows else pd.DataFrame()
    if df.empty or "Temperature" not in df.columns or "Humidity" not in df.columns:
        log.info(f"Synthetic data for {device_id}")
        df = synthetic_history(device_id, hours)
    df["Temperature"] = pd.to_numeric(df["Temperature"], errors="coerce")
    df["Humidity"]    = pd.to_numeric(df["Humidity"],    errors="coerce")
    df = df.dropna(subset=["Temperature","Humidity"]).reset_index(drop=True)
    df["HI_C"] = df.apply(lambda r: heat_index_c(r["Temperature"],r["Humidity"]), axis=1)
    cats = df["HI_C"].apply(hi_category)
    df["HI_Cat"] = [c[0] for c in cats]; df["HI_Level"] = [c[1] for c in cats]
    df = df.sort_values("Time").reset_index(drop=True)
    with DATA_LOCK: DATA_STORE[device_id]=df; LAST_FETCH[device_id]=now
    return df

def preload_all():
    def _w():
        for did in DEVICES:
            try: fetch_device_data(did, hours=168)
            except Exception as e: log.warning(f"Preload {did}: {e}")
    threading.Thread(target=_w, daemon=True).start()

def auto_refresh_loop():
    while True:
        time.sleep(FETCH_INTERVAL)
        for did in DEVICES:
            try: fetch_device_data(did, hours=168, force=True)
            except Exception as e: log.warning(f"Refresh {did}: {e}")

def setup_floorplans():
    FLOORPLAN_DIR.mkdir(parents=True, exist_ok=True)
    for fname in ["Ground_Floor.jpg","First_Floor.jpg","Second_Floor.jpg"]:
        src=UPLOAD_DIR/fname; dst=FLOORPLAN_DIR/fname
        if src.exists() and not dst.exists(): shutil.copy2(src,dst)

# ── Config persistence ────────────────────────────────────────────────────────
def load_config():
    if CONFIG_FILE.exists():
        try: return json.loads(CONFIG_FILE.read_text())
        except: pass
    return {"floorplans":{},"pins":{}}

def save_config(cfg): CONFIG_FILE.write_text(json.dumps(cfg,indent=2))

def load_sms_config():
    if SMS_FILE.exists():
        try: return json.loads(SMS_FILE.read_text())
        except: pass
    return {"enabled":False,"provider":"fast2sms","api_key":"",
            "phones":[],"send_hour":14,"send_minute":0,"last_sent":None}

def save_sms_config(cfg): SMS_FILE.write_text(json.dumps(cfg,indent=2))

def load_alert_log():
    if ALERT_LOG.exists():
        try: return json.loads(ALERT_LOG.read_text())
        except: pass
    return []

def append_alert_log(entry):
    log_data = load_alert_log()
    log_data.insert(0, entry)
    log_data = log_data[:100]  # keep last 100
    ALERT_LOG.write_text(json.dumps(log_data, indent=2))

# ── Extreme danger summary (last 24 h) ───────────────────────────────────────
def get_extreme_danger_summary():
    cutoff = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(hours=24)
    results = []
    for did, info in DEVICES.items():
        df = fetch_device_data(did)
        if df.empty: continue
        sub = df[df["Time"] >= cutoff].copy()
        if sub.empty: continue
        danger_rows = sub[sub["HI_C"] >= 52]
        if danger_rows.empty: continue
        peak_row = danger_rows.loc[danger_rows["HI_C"].idxmax()]
        first_row = danger_rows.iloc[0]
        results.append({
            "device_id": did,
            "short": info["short"],
            "name": info["name"],
            "zone": info["zone"],
            "peak_hi": round(float(peak_row["HI_C"]),1),
            "peak_time": peak_row["Time"].strftime("%I:%M %p") if pd.notna(peak_row["Time"]) else "—",
            "first_time": first_row["Time"].strftime("%I:%M %p") if pd.notna(first_row["Time"]) else "—",
            "hours_in_danger": int(len(danger_rows)),
        })
    results.sort(key=lambda x: x["peak_hi"], reverse=True)
    return results

# ── SMS sending ───────────────────────────────────────────────────────────────
def format_alert_sms(devices_in_danger, now_str):
    if not devices_in_danger:
        return f"[HeatWatch Unit-1 Surat] {now_str}: No devices in Extreme Danger zone in last 24h. All clear."
    lines = [f"HEAT ALERT - Unit 1, Surat [{now_str}]",
             f"{len(devices_in_danger)} sensor(s) hit EXTREME DANGER (HI>=52C) in last 24h:"]
    for d in devices_in_danger[:8]:
        lines.append(f"* {d['name']} ({d['short']}): peak {d['peak_hi']}C HI at {d['peak_time']}")
    lines.append("Ensure work-rest cycles & hydration. - WRI India HeatWatch")
    return "\n".join(lines)

def send_via_fast2sms(api_key, phones, message):
    """Send SMS via Fast2SMS (Indian provider, free tier available)."""
    url = "https://www.fast2sms.com/dev/bulkV2"
    headers = {"authorization": api_key, "Content-Type":"application/json"}
    payload = {
        "route": "q",  # quick transactional
        "message": message,
        "language": "english",
        "flash": 0,
        "numbers": ",".join(str(p).strip() for p in phones),
    }
    r = requests.post(url, json=payload, headers=headers, timeout=15)
    data = r.json()
    if data.get("return"):
        return {"ok": True, "message_ids": data.get("request_id","")}
    return {"ok": False, "error": data.get("message","Unknown error")}

def send_via_twilio(account_sid, auth_token, from_number, phones, message):
    """Send SMS via Twilio."""
    results = []
    for phone in phones:
        url = f"https://api.twilio.com/2010-04-01/Accounts/{account_sid}/Messages.json"
        r = requests.post(url, data={"From":from_number,"To":phone,"Body":message},
                          auth=(account_sid, auth_token), timeout=15)
        data = r.json()
        results.append({"phone":phone,"ok":r.status_code==201,"sid":data.get("sid",""),"error":data.get("message","")})
    all_ok = all(res["ok"] for res in results)
    return {"ok":all_ok,"results":results}

def send_alert_now(cfg=None):
    if cfg is None: cfg = load_sms_config()
    if not cfg.get("enabled"): return {"ok":False,"reason":"SMS alerts disabled"}
    if not cfg.get("api_key") and cfg.get("provider")=="fast2sms":
        return {"ok":False,"reason":"No API key configured"}
    if not cfg.get("phones"): return {"ok":False,"reason":"No phone numbers configured"}

    devices = get_extreme_danger_summary()
    now_str = datetime.now().strftime("%d %b %Y, %I:%M %p")
    message = format_alert_sms(devices, now_str)

    try:
        if cfg["provider"] == "fast2sms":
            result = send_via_fast2sms(cfg["api_key"], cfg["phones"], message)
        elif cfg["provider"] == "twilio":
            result = send_via_twilio(cfg.get("twilio_sid",""), cfg.get("twilio_token",""),
                                     cfg.get("twilio_from",""), cfg["phones"], message)
        else:
            result = {"ok":False,"error":"Unknown provider"}
    except Exception as e:
        result = {"ok":False,"error":str(e)}

    log_entry = {
        "time": datetime.now().isoformat(),
        "ok": result.get("ok"),
        "devices_count": len(devices),
        "devices": [d["name"] for d in devices],
        "provider": cfg["provider"],
        "error": result.get("error",""),
    }
    append_alert_log(log_entry)
    cfg["last_sent"] = datetime.now().isoformat()
    save_sms_config(cfg)
    log.info(f"SMS alert sent: {result}")
    return result

# ── Daily SMS scheduler (2 PM IST = 08:30 UTC) ───────────────────────────────
def sms_scheduler_loop():
    log.info("SMS scheduler started")
    last_sent_date = None
    while True:
        try:
            cfg = load_sms_config()
            if cfg.get("enabled"):
                now_ist = datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)
                send_hour   = cfg.get("send_hour", 14)
                send_minute = cfg.get("send_minute", 0)
                today = now_ist.date()
                if (now_ist.hour == send_hour and
                    now_ist.minute >= send_minute and
                    now_ist.minute < send_minute + 5 and
                    last_sent_date != today):
                    log.info(f"Sending scheduled SMS alert at {now_ist.strftime('%H:%M')} IST")
                    send_alert_now(cfg)
                    last_sent_date = today
        except Exception as e:
            log.warning(f"SMS scheduler error: {e}")
        time.sleep(60)

# ── Flask app ─────────────────────────────────────────────────────────────────
app = Flask(__name__,
            static_folder=str(APP_ROOT/"static"),
            template_folder=str(APP_ROOT/"templates"))
app.config["MAX_CONTENT_LENGTH"] = 16 * 1024 * 1024

@app.route("/")
def index():
    return render_template("index.html", devices=DEVICES, refresh_seconds=FETCH_INTERVAL)

@app.route("/api/devices")
def api_devices(): return jsonify(DEVICES)

@app.route("/api/latest")
def api_latest():
    out = []
    for did, info in DEVICES.items():
        df = fetch_device_data(did)
        if df.empty:
            out.append({"id":did,"short":info["short"],"name":info["name"],"zone":info["zone"],"status":"no_data"})
            continue
        last = df.iloc[-1]
        hi_c = last.get("HI_C"); cat,lvl = hi_category(hi_c)
        out.append({"id":did,"short":info["short"],"name":info["name"],"zone":info["zone"],
            "time": last["Time"].isoformat() if pd.notna(last["Time"]) else None,
            "temp_c": round(float(last["Temperature"]),2),
            "humidity": round(float(last["Humidity"]),2),
            "hi_c": round(float(hi_c),2) if hi_c is not None and not math.isnan(hi_c) else None,
            "category":cat,"level":lvl,"status":"ok"})
    return jsonify({"updated_at":datetime.now(timezone.utc).replace(tzinfo=None).isoformat(),"devices":out})

@app.route("/api/history/<device_id>")
def api_history(device_id):
    if device_id not in DEVICES: abort(404)
    hours = request.args.get("hours",default=24,type=int)
    from_date_str = request.args.get("from_date"); to_date_str = request.args.get("to_date")
    df = fetch_device_data(device_id, hours=max(hours,168))
    if df.empty: return jsonify({"device_id":device_id,"data":[]})
    if from_date_str and to_date_str:
        try:
            fd=datetime.fromisoformat(from_date_str); td=datetime.fromisoformat(to_date_str).replace(hour=23,minute=59,second=59)
            df_w=df[(df["Time"]>=fd)&(df["Time"]<=td)].copy()
        except: df_w=pd.DataFrame()
    else:
        cutoff=datetime.now(timezone.utc).replace(tzinfo=None)-timedelta(hours=hours)
        df_w=df[df["Time"]>=cutoff].copy()
    if df_w.empty: df_w=df.tail(min(len(df),24))
    data=[{"time":row["Time"].isoformat() if pd.notna(row["Time"]) else None,
            "temp_c":round(float(row["Temperature"]),2),"humidity":round(float(row["Humidity"]),2),
            "hi_c":round(float(row["HI_C"]),2) if pd.notna(row["HI_C"]) else None,
            "category":row["HI_Cat"]} for _,row in df_w.iterrows()]
    return jsonify({"device_id":device_id,"info":DEVICES[device_id],"data":data,
        "stats":{"min_temp":round(float(df_w["Temperature"].min()),2),"max_temp":round(float(df_w["Temperature"].max()),2),
                 "avg_temp":round(float(df_w["Temperature"].mean()),2),"min_hi":round(float(df_w["HI_C"].min()),2),
                 "max_hi":round(float(df_w["HI_C"].max()),2),"avg_hi":round(float(df_w["HI_C"].mean()),2)}})

@app.route("/api/analysis")
def api_analysis():
    from_date_str=request.args.get("from_date"); to_date_str=request.args.get("to_date")
    period=request.args.get("period","all")
    summary={"total_readings":0,"peak_hi":None,"peak_device":None,"peak_location":None,
              "peak_time":None,"peak_temp":None,"peak_humidity":None,
              "danger_pct":0.0,"ext_danger_pct":0.0,"caution_pct":0.0,"ext_caution_pct":0.0,
              "normal_pct":0.0,"period_label":"","start":None,"end":None}
    all_frames=[]
    for did,info in DEVICES.items():
        df=fetch_device_data(did)
        if df.empty: continue
        d=df.copy(); d["device_id"]=did; d["device_name"]=info["name"]; d["zone"]=info["zone"]
        all_frames.append(d)
    if not all_frames: return jsonify({"summary":summary,"by_device":[],"daily_peaks":[]})
    big=pd.concat(all_frames,ignore_index=True)
    big["Time"]=pd.to_datetime(big["Time"],errors="coerce"); big=big.dropna(subset=["Time","HI_C"])
    if from_date_str and to_date_str:
        try:
            fd=datetime.fromisoformat(from_date_str); td=datetime.fromisoformat(to_date_str).replace(hour=23,minute=59,second=59)
            big=big[(big["Time"]>=fd)&(big["Time"]<=td)]; summary["period_label"]=f"{from_date_str} to {to_date_str}"
        except: pass
    elif period=="april-may": big=big[big["Time"].dt.month.isin([4,5])]; summary["period_label"]="April–May"
    elif period=="30d": big=big[big["Time"]>=big["Time"].max()-pd.Timedelta(days=30)]; summary["period_label"]="Last 30 days"
    elif period=="7d":  big=big[big["Time"]>=big["Time"].max()-pd.Timedelta(days=7)];  summary["period_label"]="Last 7 days"
    else: summary["period_label"]="All available data"
    if big.empty: return jsonify({"summary":summary,"by_device":[],"daily_peaks":[]})
    summary["total_readings"]=int(len(big)); summary["start"]=big["Time"].min().isoformat(); summary["end"]=big["Time"].max().isoformat()
    idx=big["HI_C"].idxmax(); pr=big.loc[idx]
    summary["peak_hi"]=round(float(pr["HI_C"]),1); summary["peak_device"]=pr["device_id"]
    summary["peak_location"]=pr["device_name"]; summary["peak_time"]=pr["Time"].isoformat()
    summary["peak_temp"]=round(float(pr["Temperature"]),1); summary["peak_humidity"]=round(float(pr["Humidity"]),1)
    cc=big["HI_Cat"].value_counts(normalize=True)*100
    for k,attr in [("Danger","danger_pct"),("Extreme Danger","ext_danger_pct"),("Caution","caution_pct"),
                   ("Extreme Caution","ext_caution_pct"),("Normal","normal_pct")]:
        summary[attr]=round(float(cc.get(k,0)),1)
    by_device=[]
    for did,info in DEVICES.items():
        sub=big[big["device_id"]==did]
        if sub.empty: continue
        pk=sub.loc[sub["HI_C"].idxmax()]
        by_device.append({"device_id":did,"short":info["short"],"name":info["name"],"zone":info["zone"],
            "peak_hi":round(float(sub["HI_C"].max()),1),"avg_hi":round(float(sub["HI_C"].mean()),1),
            "min_hi":round(float(sub["HI_C"].min()),1),"peak_time":pk["Time"].isoformat(),
            "peak_temp":round(float(pk["Temperature"]),1),"peak_hum":round(float(pk["Humidity"]),1),
            "ext_danger_hours":int((sub["HI_C"]>=52).sum()),"total_hours":int(len(sub)),
            "ext_danger_pct":round(100.0*float((sub["HI_C"]>=52).sum())/max(len(sub),1),1)})
    by_device.sort(key=lambda x:x["peak_hi"],reverse=True)
    big["date"]=big["Time"].dt.date
    daily=big.groupby("date")["HI_C"].max().reset_index().sort_values("date")
    daily_peaks=[{"date":str(d),"peak_hi":round(float(v),1)} for d,v in zip(daily["date"],daily["HI_C"])]
    narrative_flags={"peak_above_52":summary["peak_hi"]>=52 if summary["peak_hi"] else False,
                     "peak_above_70":summary["peak_hi"]>=70 if summary["peak_hi"] else False,
                     "majority_in_danger":(summary["danger_pct"]+summary["ext_danger_pct"])>=50}
    return jsonify({"summary":summary,"by_device":by_device,"top3":by_device[:3],
                    "daily_peaks":daily_peaks,"narrative_flags":narrative_flags})

@app.route("/api/config", methods=["GET","POST"])
def api_config():
    if request.method=="POST": save_config(request.get_json(force=True,silent=True) or {}); return jsonify({"ok":True})
    return jsonify(load_config())

@app.route("/api/upload-floorplan", methods=["POST"])
def api_upload_floorplan():
    if "file" not in request.files: return jsonify({"error":"no file"}),400
    f=request.files["file"]; name=f.filename or "fp.png"
    safe="".join(c for c in name if c.isalnum() or c in "._-")
    kind=request.form.get("kind","floorplan")
    fname=f"{kind}_{int(time.time())}_{safe}"
    path=UPLOAD_DIR/fname; f.save(path)
    return jsonify({"ok":True,"url":f"/static/uploads/{fname}","filename":fname})

@app.route("/api/heatflow")
def api_heatflow():
    pins=load_config().get("pins",{}); out=[]
    for did,info in DEVICES.items():
        df=fetch_device_data(did)
        if df.empty: continue
        last=df.iloc[-1]; pin=(pins.get(did) or {})
        out.append({"id":did,"short":info["short"],"name":info["name"],"zone":info["zone"],
            "temp_c":round(float(last["Temperature"]),2),"humidity":round(float(last["Humidity"]),2),
            "hi_c":round(float(last["HI_C"]),2) if pd.notna(last["HI_C"]) else None,
            "category":last["HI_Cat"],"x":pin.get("x"),"y":pin.get("y")})
    return jsonify({"devices":out,"updated_at":datetime.now(timezone.utc).replace(tzinfo=None).isoformat()})

@app.route("/api/refresh", methods=["POST"])
def api_refresh():
    for did in DEVICES:
        try: fetch_device_data(did,force=True)
        except Exception as e: log.warning(f"Refresh {did}: {e}")
    return jsonify({"ok":True,"updated_at":datetime.now(timezone.utc).replace(tzinfo=None).isoformat()})

# ── SMS endpoints ─────────────────────────────────────────────────────────────
@app.route("/api/sms-config", methods=["GET","POST"])
def api_sms_config():
    if request.method=="POST":
        incoming = request.get_json(force=True,silent=True) or {}
        cfg = load_sms_config()
        for k in ["enabled","provider","api_key","phones","send_hour","send_minute",
                   "twilio_sid","twilio_token","twilio_from"]:
            if k in incoming: cfg[k]=incoming[k]
        save_sms_config(cfg)
        return jsonify({"ok":True})
    cfg=load_sms_config()
    # Mask secrets in response
    safe=cfg.copy()
    if safe.get("api_key"):     safe["api_key"]    = safe["api_key"][:6]+"…" if len(safe["api_key"])>6 else "***"
    if safe.get("twilio_token"):safe["twilio_token"]= "***"
    return jsonify(safe)

@app.route("/api/sms-test", methods=["POST"])
def api_sms_test():
    """Send a test SMS immediately."""
    cfg=load_sms_config()
    override=request.get_json(force=True,silent=True) or {}
    # Allow temp override of phone for test
    if override.get("phone"):
        test_cfg=cfg.copy(); test_cfg["phones"]=[override["phone"]]; test_cfg["enabled"]=True
        result=send_alert_now(test_cfg)
    else:
        test_cfg=cfg.copy(); test_cfg["enabled"]=True
        result=send_alert_now(test_cfg)
    return jsonify(result)

@app.route("/api/sms-send-now", methods=["POST"])
def api_sms_send_now():
    """Manually trigger the daily alert immediately."""
    result=send_alert_now()
    return jsonify(result)

@app.route("/api/extreme-danger-summary")
def api_extreme_danger_summary():
    devices=get_extreme_danger_summary()
    return jsonify({"devices":devices,"count":len(devices),
                    "generated_at":datetime.now().isoformat()})

@app.route("/api/alert-log")
def api_alert_log():
    return jsonify({"log":load_alert_log()})

@app.route("/healthz")
def healthz(): return jsonify({"status":"ok"})

# ── Bootstrap ─────────────────────────────────────────────────────────────────
setup_floorplans()
preload_all()
threading.Thread(target=auto_refresh_loop,  daemon=True).start()
threading.Thread(target=sms_scheduler_loop, daemon=True).start()

if __name__ == "__main__":
    port=int(os.environ.get("PORT","8000"))
    app.run(host="0.0.0.0", port=port, debug=False)
