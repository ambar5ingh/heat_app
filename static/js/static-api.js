/* ═══════════════════════════════════════════════════════════
   Static-host API shim (GitHub Pages)
   GitHub Pages can only serve files, so this script answers the
   dashboard's /api/* calls in the browser, mirroring app.py:
   - sensor data: tries the Oizom OpenData API, falls back to the
     same kind of synthetic dataset the Flask app uses
   - floor-plan layout and uploads: saved in this browser (localStorage)
   - SMS alerts: need the Flask server, so they report "not available"
   Loaded only in the static build (see scripts/build_static.py).
   ═══════════════════════════════════════════════════════════ */
(function(){
  const DEVICES = window.HEATAPP_CONFIG.devices;
  const OIZOM_API_BASE = "https://opendata.oizom.com/api";
  const FETCH_INTERVAL_MS = 120000;
  const HISTORY_HOURS = 168;
  const STORE = {}, LAST = {};
  const realFetch = window.fetch.bind(window);
  const SMS_MSG = "SMS alerts need the server version of this app (Flask). They are not available on GitHub Pages.";

  /* ── Heat index (NWS Rothfusz), same as app.py ── */
  const cToF = c => c*9/5+32, fToC = f => (f-32)*5/9;
  function heatIndexF(T, RH){
    const hi0 = 0.5*(T+61+(T-68)*1.2+RH*0.094);
    if((hi0+T)/2 < 80) return hi0;
    let HI = -42.379+2.04901523*T+10.14333127*RH-0.22475541*T*RH-6.83783e-3*T*T
             -5.481717e-2*RH*RH+1.22874e-3*T*T*RH+8.5282e-4*T*RH*RH-1.99e-6*T*T*RH*RH;
    if(RH<13 && T>=80 && T<=112) HI -= ((13-RH)/4)*Math.sqrt((17-Math.abs(T-95))/17);
    if(RH>85 && T>=80 && T<=87)  HI += ((RH-85)/10)*((87-T)/5);
    return HI;
  }
  const heatIndexC = (t, rh) => fToC(heatIndexF(cToF(t), rh));
  function hiCategory(h){
    if(h==null || Number.isNaN(h)) return ["No Data","safe"];
    if(h<27) return ["Normal","safe"];
    if(h<33) return ["Caution","caution"];
    if(h<40) return ["Extreme Caution","danger"];
    if(h<52) return ["Danger","extreme"];
    return ["Extreme Danger","extreme"];
  }
  const r2 = v => Math.round(v*100)/100, r1 = v => Math.round(v*10)/10;

  /* ── Seeded random (synthetic data stays stable per device) ── */
  function seedFrom(str){ let h=2166136261; for(const c of str){ h^=c.charCodeAt(0); h=Math.imul(h,16777619);} return h>>>0; }
  function mulberry32(a){ return function(){ a|=0; a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a);
    t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }
  function gauss(rand){ let u=0,v=0; while(u===0)u=rand(); while(v===0)v=rand();
    return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v); }

  function syntheticHistory(id, hours){
    const rand = mulberry32(seedFrom(id));
    const zone = (DEVICES[id]||{zone:"Production"}).zone;
    const base = {"Production":{temp:38.5,hum:52,v:4.5},"Entry/Circulation":{temp:33.0,hum:48,v:3.0},
                  "Circulation":{temp:36.0,hum:55,v:4.0},"Post-Process":{temp:34.5,hum:50,v:3.5}};
    const b = base[zone] || base.Production;
    const bias = {"AIROWL_2BA558":6.5,"AIROWL_2D66E4":5.0,"AIROWL_2BA61C":4.0,"AIROWL_2BA640":3.5,
                  "AIROWL_2BA298":2.5,"AIROWL_2BA554":2.0}[id] || 0;
    const end = new Date(); end.setUTCMinutes(0,0,0);
    const n = Math.max(24, hours), rows = [];
    for(let i=0;i<n;i++){
      const t = new Date(end.getTime() - (n-1-i)*3600e3);
      const diurnal = 2.5*Math.sin((t.getUTCHours()-6)*Math.PI/12);
      const temp = b.temp + bias + diurnal + gauss(rand)*b.v*0.4;
      const hum = Math.min(90, Math.max(25, b.hum - diurnal*0.7 + gauss(rand)*3.0));
      rows.push({time:t, temp:r2(temp), hum:r2(hum)});
    }
    return rows;
  }

  /* ── Oizom OpenData attempt (same endpoints as app.py) ── */
  function parseTime(v){
    if(v==null) return null;
    if(typeof v==="number") return new Date(v>1e12 ? v : v*1000);
    const n = Number(v); if(!Number.isNaN(n) && String(v).trim()!=="") return parseTime(n);
    const d = new Date(v); return isNaN(d) ? null : d;
  }
  function normalizeRows(rows){
    if(!Array.isArray(rows) || !rows.length) return null;
    const keys = Object.keys(rows[0]);
    const tk = keys.find(k=>/temp/i.test(k)), hk = keys.find(k=>/hum/i.test(k));
    const ik = keys.find(k=>/time/i.test(k) || ["ts","timestamp","date"].includes(k.toLowerCase()));
    if(!tk || !hk) return null;
    const out = rows.map(r=>({time:parseTime(ik?r[ik]:null), temp:parseFloat(r[tk]), hum:parseFloat(r[hk])}))
                    .filter(r=>!Number.isNaN(r.temp) && !Number.isNaN(r.hum));
    return out.length ? out : null;
  }
  async function tryOizom(id, hours){
    const to = Math.floor(Date.now()/1000), from = to - hours*3600;
    for(const path of [`devices/${id}/data`, `data/${id}`, `airowl/${id}/data`]){
      try{
        const r = await realFetch(`${OIZOM_API_BASE}/${path}?from=${from}&to=${to}`,
                                  {headers:{Accept:"application/json"}, signal:AbortSignal.timeout(8000)});
        if(!r.ok) continue;
        const data = await r.json();
        let rows = (data && !Array.isArray(data)) ? data.data : data;
        if(rows && !Array.isArray(rows)) rows = rows.payload || rows.readings || [];
        const norm = normalizeRows(rows);
        if(norm) return norm;
      }catch(e){ /* CORS / network: fall through */ }
    }
    return null;
  }

  async function fetchDevice(id, force=false){
    const now = Date.now();
    if(!force && STORE[id] && now-(LAST[id]||0) < FETCH_INTERVAL_MS) return STORE[id];
    const rows = (await tryOizom(id, HISTORY_HOURS)) || syntheticHistory(id, HISTORY_HOURS);
    rows.forEach(r=>{ r.hi = heatIndexC(r.temp, r.hum); r.cat = hiCategory(r.hi)[0]; r.level = hiCategory(r.hi)[1]; });
    rows.sort((a,b)=>(a.time||0)-(b.time||0));
    STORE[id] = rows; LAST[id] = now;
    return rows;
  }
  const fetchAll = force => Promise.all(Object.keys(DEVICES).map(id=>fetchDevice(id, force).then(rows=>[id,rows])));

  /* ── Helpers ── */
  const iso = d => d ? d.toISOString() : null;
  const hm = d => d ? d.toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",hour12:true}) : "—";
  function dayRange(from, to){
    const f = new Date(from+"T00:00:00"), t = new Date(to+"T23:59:59");
    return isNaN(f)||isNaN(t) ? null : [f,t];
  }
  const argmax = (arr, key) => arr.reduce((best,r)=> (best==null || r[key]>best[key]) ? r : best, null);
  const mean = arr => arr.reduce((s,v)=>s+v,0)/Math.max(arr.length,1);

  /* ── Local storage (layout config) ── */
  const LS_CONFIG = "heatapp.device_config";
  function loadConfig(){ try{ return JSON.parse(localStorage.getItem(LS_CONFIG)) || {floorplans:{},pins:{}}; }catch(e){ return {floorplans:{},pins:{}}; } }
  function saveConfig(cfg){ try{ localStorage.setItem(LS_CONFIG, JSON.stringify(cfg)); return true; }catch(e){ console.warn("Could not save layout:", e); return false; } }

  /* ── Route handlers ── */
  async function latest(){
    const devices = (await fetchAll()).map(([id,rows])=>{
      const info = DEVICES[id], base = {id, short:info.short, name:info.name, zone:info.zone};
      if(!rows.length) return {...base, status:"no_data"};
      const l = rows[rows.length-1];
      return {...base, time:iso(l.time), temp_c:r2(l.temp), humidity:r2(l.hum), hi_c:r2(l.hi),
              category:l.cat, level:l.level, status:"ok"};
    });
    return {updated_at:new Date().toISOString(), devices};
  }

  async function history(id, q){
    if(!DEVICES[id]) return [404, {error:"not found"}];
    const rows = await fetchDevice(id);
    let w;
    const fd = q.get("from_date"), td = q.get("to_date");
    if(fd && td){ const rg = dayRange(fd, td); w = rg ? rows.filter(r=>r.time>=rg[0] && r.time<=rg[1]) : []; }
    else { const cut = Date.now() - (parseInt(q.get("hours"))||24)*3600e3; w = rows.filter(r=>r.time>=cut); }
    if(!w.length) w = rows.slice(-Math.min(rows.length,24));
    const T = w.map(r=>r.temp), H = w.map(r=>r.hi);
    return {device_id:id, info:DEVICES[id],
      data:w.map(r=>({time:iso(r.time), temp_c:r2(r.temp), humidity:r2(r.hum), hi_c:r2(r.hi), category:r.cat})),
      stats:{min_temp:r2(Math.min(...T)), max_temp:r2(Math.max(...T)), avg_temp:r2(mean(T)),
             min_hi:r2(Math.min(...H)), max_hi:r2(Math.max(...H)), avg_hi:r2(mean(H))}};
  }

  async function analysis(q){
    const summary = {total_readings:0,peak_hi:null,peak_device:null,peak_location:null,peak_time:null,
      peak_temp:null,peak_humidity:null,danger_pct:0,ext_danger_pct:0,caution_pct:0,ext_caution_pct:0,
      normal_pct:0,period_label:"",start:null,end:null};
    let big = [];
    for(const [id,rows] of await fetchAll()) rows.forEach(r=>{ if(r.time) big.push({...r, id}); });
    if(!big.length) return {summary, by_device:[], daily_peaks:[]};
    const fd = q.get("from_date"), td = q.get("to_date"), period = q.get("period")||"all";
    const maxT = Math.max(...big.map(r=>r.time.getTime()));
    if(fd && td){ const rg = dayRange(fd,td); if(rg){ big = big.filter(r=>r.time>=rg[0]&&r.time<=rg[1]); summary.period_label = `${fd} to ${td}`; } }
    else if(period==="april-may"){ big = big.filter(r=>[3,4].includes(r.time.getMonth())); summary.period_label="April–May"; }
    else if(period==="30d"){ big = big.filter(r=>r.time>=maxT-30*864e5); summary.period_label="Last 30 days"; }
    else if(period==="7d"){ big = big.filter(r=>r.time>=maxT-7*864e5); summary.period_label="Last 7 days"; }
    else summary.period_label = "All available data";
    if(!big.length) return {summary, by_device:[], daily_peaks:[]};

    summary.total_readings = big.length;
    summary.start = iso(new Date(Math.min(...big.map(r=>r.time))));
    summary.end = iso(new Date(Math.max(...big.map(r=>r.time))));
    const pk = argmax(big, "hi");
    Object.assign(summary, {peak_hi:r1(pk.hi), peak_device:pk.id, peak_location:DEVICES[pk.id].name,
      peak_time:iso(pk.time), peak_temp:r1(pk.temp), peak_humidity:r1(pk.hum)});
    const pct = cat => r1(100*big.filter(r=>r.cat===cat).length/big.length);
    Object.assign(summary, {danger_pct:pct("Danger"), ext_danger_pct:pct("Extreme Danger"), caution_pct:pct("Caution"),
      ext_caution_pct:pct("Extreme Caution"), normal_pct:pct("Normal")});

    const by_device = [];
    for(const id of Object.keys(DEVICES)){
      const sub = big.filter(r=>r.id===id); if(!sub.length) continue;
      const p = argmax(sub,"hi"), H = sub.map(r=>r.hi), ext = sub.filter(r=>r.hi>=52).length, info = DEVICES[id];
      by_device.push({device_id:id, short:info.short, name:info.name, zone:info.zone,
        peak_hi:r1(p.hi), avg_hi:r1(mean(H)), min_hi:r1(Math.min(...H)), peak_time:iso(p.time),
        peak_temp:r1(p.temp), peak_hum:r1(p.hum), ext_danger_hours:ext, total_hours:sub.length,
        ext_danger_pct:r1(100*ext/sub.length)});
    }
    by_device.sort((a,b)=>b.peak_hi-a.peak_hi);
    const daily = {};
    big.forEach(r=>{ const d = r.time.toLocaleDateString("en-CA"); daily[d] = Math.max(daily[d]??-Infinity, r.hi); });
    const daily_peaks = Object.keys(daily).sort().map(d=>({date:d, peak_hi:r1(daily[d])}));
    return {summary, by_device, top3:by_device.slice(0,3), daily_peaks,
      narrative_flags:{peak_above_52:summary.peak_hi>=52, peak_above_70:summary.peak_hi>=70,
                       majority_in_danger:(summary.danger_pct+summary.ext_danger_pct)>=50}};
  }

  async function extremeDanger(){
    const cut = Date.now() - 24*3600e3, out = [];
    for(const [id,rows] of await fetchAll()){
      const d = rows.filter(r=>r.time>=cut && r.hi>=52); if(!d.length) continue;
      const p = argmax(d,"hi"), info = DEVICES[id];
      out.push({device_id:id, short:info.short, name:info.name, zone:info.zone, peak_hi:r1(p.hi),
                peak_time:hm(p.time), first_time:hm(d[0].time), hours_in_danger:d.length});
    }
    out.sort((a,b)=>b.peak_hi-a.peak_hi);
    return {devices:out, count:out.length, generated_at:new Date().toISOString()};
  }

  async function heatflow(){
    const pins = loadConfig().pins || {};
    const devices = (await fetchAll()).filter(([,rows])=>rows.length).map(([id,rows])=>{
      const l = rows[rows.length-1], info = DEVICES[id], pin = pins[id] || {};
      return {id, short:info.short, name:info.name, zone:info.zone, temp_c:r2(l.temp), humidity:r2(l.hum),
              hi_c:r2(l.hi), category:l.cat, x:pin.x, y:pin.y};
    });
    return {devices, updated_at:new Date().toISOString()};
  }

  function readAsDataURL(file){
    return new Promise((res,rej)=>{ const fr = new FileReader(); fr.onload=()=>res(fr.result); fr.onerror=rej; fr.readAsDataURL(file); });
  }

  async function route(path, method, init, q){
    let m;
    if(path==="/api/devices") return DEVICES;
    if(path==="/api/latest") return latest();
    if((m = path.match(/^\/api\/history\/([^/]+)$/))) return history(decodeURIComponent(m[1]), q);
    if(path==="/api/analysis") return analysis(q);
    if(path==="/api/config"){
      if(method==="POST"){ const ok = saveConfig(JSON.parse(init.body||"{}")); return {ok}; }
      return loadConfig();
    }
    if(path==="/api/upload-floorplan"){
      const file = init.body && init.body.get && init.body.get("file");
      if(!file) return [400, {error:"no file"}];
      return {ok:true, url:await readAsDataURL(file), filename:file.name};
    }
    if(path==="/api/heatflow") return heatflow();
    if(path==="/api/refresh"){ await fetchAll(true); return {ok:true, updated_at:new Date().toISOString()}; }
    if(path==="/api/extreme-danger-summary") return extremeDanger();
    if(path==="/api/alert-log") return {log:[]};
    if(path==="/api/sms-config"){
      if(method==="POST") return {ok:false, reason:SMS_MSG};
      return {enabled:false, provider:"fast2sms", api_key:"", phones:[], send_hour:14, send_minute:0, last_sent:null};
    }
    if(path==="/api/sms-test" || path==="/api/sms-send-now") return {ok:false, reason:SMS_MSG};
    if(path==="/healthz") return {status:"ok"};
    return [404, {error:"not found"}];
  }

  window.fetch = async function(input, init={}){
    const url = new URL(typeof input==="string" ? input : input.url, location.href);
    const apiPath = url.origin===location.origin && url.pathname.match(/\/(api\/.*|healthz)$/);
    if(!apiPath) return realFetch(input, init);
    let result = await route("/"+apiPath[1], (init.method||"GET").toUpperCase(), init, url.searchParams);
    let status = 200;
    if(Array.isArray(result)) [status, result] = result;
    return new Response(JSON.stringify(result), {status, headers:{"Content-Type":"application/json"}});
  };
})();
