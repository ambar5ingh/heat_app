/* ═══════════════════════════════════════════════════════════════════════
   Heat Stress Monitor — client app
   ═══════════════════════════════════════════════════════════════════════ */

const CONFIG = window.HEATAPP_CONFIG;
const REFRESH_MS = CONFIG.refreshSeconds * 1000;
const DEVICES = CONFIG.devices;

const CAT_COLORS = {
  "Normal": "#ffffff",
  "Caution": "#ffff00",
  "Extreme Caution": "#ffa500",
  "Danger": "#ff6600",
  "Extreme Danger": "#ff0000",
};

const CAT_BORDER = {
  "Normal": "#94a3b8",
  "Caution": "#ca8a04",
  "Extreme Caution": "#ea580c",
  "Danger": "#dc2626",
  "Extreme Danger": "#991b1b",
};

const FONT = "Calibri, Segoe UI, Arial, sans-serif";
const PLOTLY_LAYOUT_DEFAULTS = {
  paper_bgcolor: "#eff6ff",
  plot_bgcolor: "#ffffff",
  font: { family: FONT, color: "#0b1220", size: 12 },
  margin: { l: 60, r: 30, t: 40, b: 60 },
  xaxis: { gridcolor: "#bfdbfe", linecolor: "#93c5fd", automargin: true },
  yaxis: { gridcolor: "#bfdbfe", linecolor: "#93c5fd", automargin: true },
};

let LATEST_CACHE = null;
let HISTORY_CACHE = {};   // device_id -> data
let LAYOUT_CONFIG = { floorplans: {}, pins: {}, thermal_links: {} };
let EDIT_PIN_MODE = false;

/* ─────────────── TAB SWITCHING ─────────────── */
document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    const target = btn.dataset.tab;
    document.querySelector(`.panel[data-panel="${target}"]`).classList.add("active");
    // Trigger any panel-specific render
    if (target === "heatmap") renderHeatmapTab();
    if (target === "trends") renderTrendsTab();
    if (target === "hindex") renderHeatIndexRef();
    if (target === "analysis") runAnalysis();
    if (target === "heatflow") renderHeatflow();
    if (target === "thermal") renderThermal();
  });
});

/* ─────────────── UTILITIES ─────────────── */
function fmt(num, digits = 1) {
  if (num === null || num === undefined || Number.isNaN(num)) return "—";
  return Number(num).toFixed(digits);
}

function fmtDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString("en-IN", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

function valueClass(category) {
  if (category === "Normal") return "v-safe";
  if (category === "Caution") return "v-caution";
  if (category === "Extreme Caution") return "v-danger";
  return "v-extreme";
}

function badgeClass(category) {
  if (category === "Normal") return "badge-safe";
  if (category === "Caution") return "badge-caution";
  if (category === "Extreme Caution") return "badge-danger";
  return "badge-extreme";
}

function pinLevelClass(category) {
  if (category === "Normal") return "l-safe";
  if (category === "Caution") return "l-caution";
  if (category === "Extreme Caution") return "l-danger";
  return "l-extreme";
}

/* ─────────────── LOAD CONFIG (pin positions, floorplans) ─────────────── */
async function loadLayoutConfig() {
  try {
    const r = await fetch("/api/config");
    LAYOUT_CONFIG = await r.json();
  } catch (e) {
    console.warn("Failed to load config:", e);
  }
}

async function saveLayoutConfig() {
  try {
    await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(LAYOUT_CONFIG),
    });
  } catch (e) {
    console.warn("Failed to save config:", e);
  }
}

/* ─────────────── LATEST READINGS / OVERVIEW ─────────────── */
async function fetchLatest() {
  try {
    const r = await fetch("/api/latest");
    LATEST_CACHE = await r.json();
    renderOverview();
    populateDeviceSelectors();
    document.getElementById("lastUpdated").textContent =
      "Updated: " + fmtDateTime(LATEST_CACHE.updated_at);

    // Re-render the active panel now that data is available
    const active = document.querySelector(".panel.active");
    if (active) {
      const name = active.dataset.panel;
      if (name === "heatmap") renderHeatmapTab();
      if (name === "heatflow") renderHeatflow();
      if (name === "thermal") renderThermal();
    }
  } catch (e) {
    console.error("fetchLatest failed:", e);
  }
}

function renderOverview() {
  if (!LATEST_CACHE) return;
  const devices = LATEST_CACHE.devices.filter((d) => d.status === "ok");
  if (devices.length === 0) return;

  const avgTemp = devices.reduce((s, d) => s + d.temp_c, 0) / devices.length;
  const avgHum = devices.reduce((s, d) => s + d.humidity, 0) / devices.length;
  const avgHI = devices.reduce((s, d) => s + (d.hi_c || 0), 0) / devices.length;
  const peakDev = devices.reduce((m, d) =>
    (d.hi_c || -999) > (m.hi_c || -999) ? d : m, devices[0]);

  const peakCat = peakDev.category || "Normal";

  document.getElementById("kpiAvgTemp").innerHTML = `
    <div class="kpi-label">Avg. Temperature</div>
    <div class="kpi-value ${avgTemp > 35 ? "v-danger" : avgTemp > 30 ? "v-caution" : "v-safe"}">${fmt(avgTemp)} °C</div>
    <div class="kpi-sub">${devices.length} active sensors</div>`;

  document.getElementById("kpiAvgHum").innerHTML = `
    <div class="kpi-label">Avg. Relative Humidity</div>
    <div class="kpi-value v-caution">${fmt(avgHum)} %</div>
    <div class="kpi-sub">Indoor RH — all active sensors</div>`;

  document.getElementById("kpiAvgHI").innerHTML = `
    <div class="kpi-label">Avg. Heat Index</div>
    <div class="kpi-value ${valueClass(categoryFromHI(avgHI))}">${fmt(avgHI)} °C</div>
    <div class="kpi-sub">Apparent temperature</div>`;

  document.getElementById("kpiPeakHI").innerHTML = `
    <div class="kpi-label">Peak Heat Index</div>
    <div class="kpi-value ${valueClass(peakCat)}">${fmt(peakDev.hi_c)} °C</div>
    <div class="kpi-sub">${peakDev.name} &nbsp; <span class="badge ${badgeClass(peakCat)}">${peakCat}</span></div>`;

  // Readings table
  const tbody = document.querySelector("#readingsTable tbody");
  tbody.innerHTML = "";
  for (const d of LATEST_CACHE.devices) {
    if (d.status !== "ok") continue;
    const cat = d.category || "—";
    tbody.insertAdjacentHTML("beforeend", `
      <tr>
        <td><code>${d.short}</code></td>
        <td>${d.name}</td>
        <td>${d.zone}</td>
        <td>${fmt(d.temp_c)}</td>
        <td>${fmt(d.humidity)}</td>
        <td>${fmt(d.hi_c)}</td>
        <td><span class="badge ${badgeClass(cat)}">${cat}</span></td>
      </tr>`);
  }

  // Alerts
  const alerts = document.getElementById("alertsContainer");
  alerts.innerHTML = "";
  let alertCount = 0;
  for (const d of LATEST_CACHE.devices) {
    if (d.status !== "ok") continue;
    if (d.hi_c !== null && d.hi_c >= 33) {
      const cat = d.category || "—";
      const cls = d.hi_c >= 52 ? "alert-box extreme" : "alert-box";
      alerts.insertAdjacentHTML("beforeend", `
        <div class="${cls}">
          <strong>${d.name}</strong> (${d.short}) — Heat Index
          <strong>${fmt(d.hi_c)} °C</strong>
          <span class="badge ${badgeClass(cat)}">${cat}</span>
          — Temp ${fmt(d.temp_c)} °C — RH ${fmt(d.humidity)}%
        </div>`);
      alertCount += 1;
    }
  }
  if (alertCount === 0) {
    alerts.innerHTML = `<div class="alert-success">No devices currently exceeding the Caution threshold (33 °C Heat Index).</div>`;
  }

  // Also populate Devices tab
  renderDevicesTab();
}

function categoryFromHI(hi) {
  if (hi === null || hi === undefined) return "Normal";
  if (hi < 27) return "Normal";
  if (hi < 33) return "Caution";
  if (hi < 40) return "Extreme Caution";
  if (hi < 52) return "Danger";
  return "Extreme Danger";
}

/* ─────────────── DEVICE SELECTORS ─────────────── */
function populateDeviceSelectors() {
  const opts = Object.entries(DEVICES)
    .map(([id, info]) => `<option value="${id}">${info.short} — ${info.name}</option>`)
    .join("");
  ["trendDevice", "exportDevice", "pinDeviceSelect", "thermalDevice"].forEach((selId) => {
    const sel = document.getElementById(selId);
    if (sel && !sel.dataset.populated) {
      sel.innerHTML = opts;
      sel.dataset.populated = "1";
    }
  });
}

/* ─────────────── HEAT MAP TAB ─────────────── */
function renderHeatmapTab() {
  if (!LATEST_CACHE) {
    // Data not yet loaded — wait for it
    setTimeout(renderHeatmapTab, 400);
    return;
  }
  const devs = LATEST_CACHE.devices.filter((d) => d.status === "ok");
  if (devs.length === 0) return;

  // Sort by HI descending for visual impact
  devs.sort((a, b) => (b.hi_c || 0) - (a.hi_c || 0));

  const names = devs.map((d) => d.name);
  const his = devs.map((d) => d.hi_c);
  const colors = devs.map((d) => CAT_COLORS[d.category] || "#ccc");
  const borders = devs.map((d) => CAT_BORDER[d.category] || "#999");

  const trace = {
    type: "bar",
    x: names, y: his,
    marker: { color: colors, line: { color: borders, width: 1 } },
    text: his.map((v) => fmt(v) + " °C"),
    textposition: "outside",
    textfont: { color: "#0b1220", family: FONT, size: 11 },
    hovertemplate: "<b>%{x}</b><br>Heat Index: %{y:.1f} °C<extra></extra>",
  };

  const shapes = [
    { type: "line", xref: "paper", x0: 0, x1: 1, y0: 27, y1: 27, line: { color: "#ca8a04", width: 1, dash: "dot" } },
    { type: "line", xref: "paper", x0: 0, x1: 1, y0: 33, y1: 33, line: { color: "#ea580c", width: 1, dash: "dot" } },
    { type: "line", xref: "paper", x0: 0, x1: 1, y0: 40, y1: 40, line: { color: "#dc2626", width: 1, dash: "dot" } },
    { type: "line", xref: "paper", x0: 0, x1: 1, y0: 52, y1: 52, line: { color: "#991b1b", width: 1.5, dash: "dot" } },
  ];

  const annotations = [
    { x: 1, xref: "paper", y: 27, text: "Caution 27 °C", showarrow: false, xanchor: "right", font: { size: 10 } },
    { x: 1, xref: "paper", y: 33, text: "Ext. Caution 33 °C", showarrow: false, xanchor: "right", font: { size: 10 } },
    { x: 1, xref: "paper", y: 40, text: "Danger 40 °C", showarrow: false, xanchor: "right", font: { size: 10 } },
    { x: 1, xref: "paper", y: 52, text: "Ext. Danger 52 °C", showarrow: false, xanchor: "right", font: { size: 10, color: "#991b1b" } },
  ];

  Plotly.newPlot("chartHeatBars", [trace], {
    ...PLOTLY_LAYOUT_DEFAULTS,
    height: 540,
    margin: { l: 60, r: 30, t: 30, b: 160 },
    xaxis: { ...PLOTLY_LAYOUT_DEFAULTS.xaxis, tickangle: -40, tickfont: { size: 10 } },
    yaxis: { ...PLOTLY_LAYOUT_DEFAULTS.yaxis, title: "Heat Index (°C)", rangemode: "tozero" },
    shapes, annotations,
    showlegend: false,
  }, { responsive: true, displayModeBar: false });

  // Temp + Humidity grouped bars
  const tempTrace = {
    type: "bar", name: "Temperature (°C)",
    x: names, y: devs.map((d) => d.temp_c),
    marker: { color: "#ea580c", line: { color: "#c2410c", width: 0.8 } },
    text: devs.map((d) => fmt(d.temp_c) + " °C"),
    textposition: "outside",
    textfont: { size: 10 },
  };
  const humTrace = {
    type: "bar", name: "Relative Humidity (%)",
    x: names, y: devs.map((d) => d.humidity),
    marker: { color: "#0284c7", line: { color: "#0369a1", width: 0.8 } },
    text: devs.map((d) => fmt(d.humidity) + "%"),
    textposition: "outside",
    textfont: { size: 10 },
  };

  Plotly.newPlot("chartTempHum", [tempTrace, humTrace], {
    ...PLOTLY_LAYOUT_DEFAULTS,
    barmode: "group",
    height: 480,
    margin: { l: 60, r: 30, t: 50, b: 160 },
    xaxis: { ...PLOTLY_LAYOUT_DEFAULTS.xaxis, tickangle: -40, tickfont: { size: 10 } },
    yaxis: { ...PLOTLY_LAYOUT_DEFAULTS.yaxis, title: "Value", rangemode: "tozero" },
    legend: { orientation: "h", y: 1.08 },
  }, { responsive: true, displayModeBar: false });
}

/* ─────────────── TRENDS TAB ─────────────── */
async function renderTrendsTab() {
  const did = document.getElementById("trendDevice").value;
  const hours = document.getElementById("trendHours").value;
  if (!did) return;

  try {
    const r = await fetch(`/api/history/${did}?hours=${hours}`);
    const result = await r.json();
    HISTORY_CACHE[did] = result;

    const data = result.data || [];
    if (data.length === 0) return;

    const times = data.map((d) => d.time);
    const temps = data.map((d) => d.temp_c);
    const hums = data.map((d) => d.humidity);
    const his = data.map((d) => d.hi_c);

    const traceTemp = { x: times, y: temps, mode: "lines", name: "Temp", line: { color: "#ea580c", width: 2 }, xaxis: "x", yaxis: "y" };
    const traceHum = { x: times, y: hums, mode: "lines", name: "RH", line: { color: "#0284c7", width: 2 }, xaxis: "x2", yaxis: "y2" };
    const traceHI = { x: times, y: his, mode: "lines", name: "HI", line: { color: "#dc2626", width: 2 }, xaxis: "x3", yaxis: "y3" };

    Plotly.newPlot("chartTrend", [traceTemp, traceHum, traceHI], {
      ...PLOTLY_LAYOUT_DEFAULTS,
      height: 600,
      grid: { rows: 3, columns: 1, pattern: "independent", roworder: "top to bottom" },
      xaxis: { ...PLOTLY_LAYOUT_DEFAULTS.xaxis, anchor: "y" },
      yaxis: { ...PLOTLY_LAYOUT_DEFAULTS.yaxis, title: "Temp (°C)", domain: [0.70, 1.0] },
      xaxis2: { ...PLOTLY_LAYOUT_DEFAULTS.xaxis, anchor: "y2" },
      yaxis2: { ...PLOTLY_LAYOUT_DEFAULTS.yaxis, title: "RH (%)", domain: [0.36, 0.66] },
      xaxis3: { ...PLOTLY_LAYOUT_DEFAULTS.xaxis, anchor: "y3" },
      yaxis3: { ...PLOTLY_LAYOUT_DEFAULTS.yaxis, title: "HI (°C)", domain: [0.0, 0.32] },
      showlegend: false,
    }, { responsive: true, displayModeBar: false });

    // Stats cards
    const s = result.stats || {};
    document.getElementById("trendStats").innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Min Temp</div><div class="kpi-value">${fmt(s.min_temp)} °C</div></div>
      <div class="kpi-card"><div class="kpi-label">Max Temp</div><div class="kpi-value v-danger">${fmt(s.max_temp)} °C</div></div>
      <div class="kpi-card"><div class="kpi-label">Avg Temp</div><div class="kpi-value v-caution">${fmt(s.avg_temp)} °C</div></div>
      <div class="kpi-card"><div class="kpi-label">Max HI</div><div class="kpi-value v-extreme">${fmt(s.max_hi)} °C</div></div>
      <div class="kpi-card"><div class="kpi-label">Avg HI</div><div class="kpi-value v-danger">${fmt(s.avg_hi)} °C</div></div>
    `;
  } catch (e) {
    console.error("renderTrendsTab failed:", e);
  }

  await renderMultiDevice(hours);
}

async function renderMultiDevice(hours) {
  // Fetch all devices in parallel
  const ids = Object.keys(DEVICES);
  const traces = [];
  const palette = [
    "#1d4ed8", "#dc2626", "#ea580c", "#16a34a", "#9333ea",
    "#0891b2", "#db2777", "#65a30d", "#ca8a04", "#7c3aed",
    "#0369a1", "#be123c", "#15803d", "#a16207", "#581c87",
  ];
  await Promise.all(ids.map(async (did, idx) => {
    try {
      const r = await fetch(`/api/history/${did}?hours=${hours}`);
      const res = await r.json();
      if (!res.data || res.data.length === 0) return;
      traces.push({
        x: res.data.map((d) => d.time),
        y: res.data.map((d) => d.hi_c),
        mode: "lines",
        name: DEVICES[did].name,
        line: { color: palette[idx % palette.length], width: 1.5 },
      });
    } catch (e) { /* ignore */ }
  }));

  Plotly.newPlot("chartMulti", traces, {
    ...PLOTLY_LAYOUT_DEFAULTS,
    height: 460,
    yaxis: { ...PLOTLY_LAYOUT_DEFAULTS.yaxis, title: "Heat Index (°C)" },
    legend: { font: { size: 10 } },
    showlegend: true,
  }, { responsive: true, displayModeBar: false });
}

document.addEventListener("change", (e) => {
  if (e.target.id === "trendDevice" || e.target.id === "trendHours") renderTrendsTab();
});

/* ─────────────── HEAT INDEX REFERENCE TAB ─────────────── */
function renderHeatIndexRef() {
  // Reference grid: Temp (°C) on y-axis, RH on x-axis
  const tempC = [];
  for (let t = 27; t <= 44; t++) tempC.push(t);
  const rhArr = [];
  for (let h = 40; h <= 100; h += 5) rhArr.push(h);

  const z = tempC.map((t) => rhArr.map((h) => heatIndexC(t, h)));
  const text = z.map((row) => row.map((v) => Math.round(v)));

  Plotly.newPlot("chartHIRef", [{
    type: "heatmap",
    z, x: rhArr.map((h) => h + "%"), y: tempC.map((t) => t + " °C"),
    colorscale: [
      [0.0,  "#ffffff"],
      [0.18, "#ffff00"],
      [0.45, "#ffa500"],
      [0.72, "#ff6600"],
      [1.0,  "#cc0000"],
    ],
    zmin: 25, zmax: 80,
    text, texttemplate: "%{text}",
    textfont: { size: 9, color: "#0b1220", family: FONT },
    colorbar: {
      title: { text: "HI (°C)", font: { family: FONT } },
      tickvals: [27, 33, 40, 52, 70],
      ticktext: ["27 Caution", "33 Ext.Caution", "40 Danger", "52 Ext.Danger", "70+"],
    },
    hovertemplate: "Temp: %{y}<br>RH: %{x}<br>HI: %{z:.0f} °C<extra></extra>",
  }], {
    ...PLOTLY_LAYOUT_DEFAULTS,
    height: 580,
    margin: { l: 70, r: 140, t: 30, b: 50 },
    xaxis: { ...PLOTLY_LAYOUT_DEFAULTS.xaxis, title: "Relative Humidity (%)" },
    yaxis: { ...PLOTLY_LAYOUT_DEFAULTS.yaxis, title: "Air Temperature (°C)" },
  }, { responsive: true, displayModeBar: false });
}

function heatIndexC(tempC, rh) {
  const TF = tempC * 9 / 5 + 32;
  const hiSimple = 0.5 * (TF + 61 + (TF - 68) * 1.2 + rh * 0.094);
  if ((hiSimple + TF) / 2 < 80) return (hiSimple - 32) * 5 / 9;

  let HI = -42.379
    + 2.04901523 * TF
    + 10.14333127 * rh
    - 0.22475541 * TF * rh
    - 6.83783e-3 * TF * TF
    - 5.481717e-2 * rh * rh
    + 1.22874e-3 * TF * TF * rh
    + 8.5282e-4 * TF * rh * rh
    - 1.99e-6 * TF * TF * rh * rh;

  if (rh < 13 && TF >= 80 && TF <= 112)
    HI -= ((13 - rh) / 4) * Math.sqrt((17 - Math.abs(TF - 95)) / 17);
  if (rh > 85 && TF >= 80 && TF <= 87)
    HI += ((rh - 85) / 10) * ((87 - TF) / 5);

  return (HI - 32) * 5 / 9;
}

/* ─────────────── DEVICES TAB ─────────────── */
function renderDevicesTab() {
  if (!LATEST_CACHE) return;
  const grid = document.getElementById("deviceGrid");
  grid.innerHTML = "";

  for (const d of LATEST_CACHE.devices) {
    if (d.status !== "ok") {
      grid.insertAdjacentHTML("beforeend", `
        <div class="device-card no-data">
          <div class="device-head">
            <div>
              <div class="device-id">${d.short}</div>
              <div class="device-name">${d.name}</div>
              <span class="device-zone">${d.zone}</span>
            </div>
          </div>
          <div style="font-size:11px; margin-top:14px;">No data</div>
        </div>`);
      continue;
    }
    const cat = d.category || "Normal";
    grid.insertAdjacentHTML("beforeend", `
      <div class="device-card">
        <div class="device-head">
          <div>
            <div class="device-id">${d.short}</div>
            <div class="device-name">${d.name}</div>
            <span class="device-zone">${d.zone}</span>
          </div>
          <span class="badge ${badgeClass(cat)}">${cat}</span>
        </div>
        <div class="device-readings">
          <div><div class="label">Temp</div><div class="v-temp">${fmt(d.temp_c)} °C</div></div>
          <div><div class="label">RH</div><div class="v-hum">${fmt(d.humidity)}%</div></div>
          <div><div class="label">HI</div><div class="v-hi">${fmt(d.hi_c)} °C</div></div>
        </div>
      </div>`);
  }
}

/* ─────────────── EXPORT CSV ─────────────── */
document.getElementById("exportBtn").addEventListener("click", async () => {
  const did = document.getElementById("exportDevice").value;
  if (!did) return;
  const r = await fetch(`/api/history/${did}?hours=720`);  // 30 days
  const result = await r.json();
  const rows = result.data || [];
  if (rows.length === 0) { alert("No data to export."); return; }

  const cols = ["time", "temp_c", "humidity", "hi_c", "category"];
  const csv = [cols.join(",")].concat(
    rows.map((r) => cols.map((c) => JSON.stringify(r[c] ?? "")).join(","))
  ).join("\n");

  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `heat_${DEVICES[did].short}_${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});

/* ─────────────── ANALYSIS TAB ─────────────── */
async function runAnalysis() {
  const period = document.getElementById("analysisPeriod").value;
  try {
    const r = await fetch(`/api/analysis?period=${period}`);
    const a = await r.json();
    renderAnalysis(a);
  } catch (e) {
    console.error("Analysis failed:", e);
  }
}

document.getElementById("runAnalysis").addEventListener("click", runAnalysis);
document.getElementById("analysisPeriod").addEventListener("change", runAnalysis);

function renderAnalysis(a) {
  const s = a.summary || {};
  const flags = a.narrative_flags || {};

  // Headline finding card
  const headline = document.getElementById("analysisHeadline");
  if (s.peak_hi !== null) {
    headline.innerHTML = `
      <div class="headline-title">Peak finding · ${s.period_label}</div>
      <div class="headline-value">${fmt(s.peak_hi)} °C heat index at ${s.peak_location}</div>
      <div class="headline-detail">
        ${fmtDateTime(s.peak_time)} · air temp <strong>${fmt(s.peak_temp)} °C</strong>,
        humidity <strong>${fmt(s.peak_humidity)}%</strong>
        ${flags.peak_above_52 ? " · <strong style='color:#991b1b'>Above the Extreme Danger threshold (52 °C)</strong>" : ""}
      </div>`;
  } else {
    headline.innerHTML = `<div class="headline-detail">No data in the selected period yet.</div>`;
  }

  // KPI cards
  document.getElementById("aStatReadings").innerHTML = `
    <div class="kpi-label">Total readings analysed</div>
    <div class="kpi-value">${(s.total_readings || 0).toLocaleString()}</div>
    <div class="kpi-sub">Across all sensors · ${s.period_label || ""}</div>`;
  document.getElementById("aStatPeak").innerHTML = `
    <div class="kpi-label">Peak Heat Index</div>
    <div class="kpi-value ${valueClass(categoryFromHI(s.peak_hi))}">${fmt(s.peak_hi)} °C</div>
    <div class="kpi-sub">${s.peak_location || "—"}</div>`;
  document.getElementById("aStatExtPct").innerHTML = `
    <div class="kpi-label">Time in Extreme Danger</div>
    <div class="kpi-value v-extreme">${fmt(s.ext_danger_pct)}%</div>
    <div class="kpi-sub">HI ≥ 52 °C</div>`;
  document.getElementById("aStatDangerPct").innerHTML = `
    <div class="kpi-label">Time in Danger</div>
    <div class="kpi-value v-danger">${fmt(s.danger_pct)}%</div>
    <div class="kpi-sub">HI 40–51 °C</div>`;

  // Top-3 hot zones
  const t3 = document.getElementById("top3Grid");
  t3.innerHTML = "";
  (a.top3 || []).forEach((d, i) => {
    t3.insertAdjacentHTML("beforeend", `
      <div class="top3-card">
        <div class="top3-rank">${i + 1}</div>
        <div class="top3-name">${d.name}</div>
        <div class="top3-zone">${d.zone} · ${d.short}</div>
        <div class="top3-stat-label">Peak heat index</div>
        <div class="top3-stat">${fmt(d.peak_hi)} °C</div>
        <div class="top3-when">Avg: ${fmt(d.avg_hi)} °C · Peak hit ${fmtDateTime(d.peak_time)}</div>
      </div>`);
  });

  // Daily peaks chart
  if (a.daily_peaks && a.daily_peaks.length) {
    const x = a.daily_peaks.map((d) => d.date);
    const y = a.daily_peaks.map((d) => d.peak_hi);
    Plotly.newPlot("chartDailyPeaks", [{
      x, y, type: "scatter", mode: "lines+markers",
      line: { color: "#dc2626", width: 2.5 },
      marker: { color: "#b91c1c", size: 6 },
      fill: "tozeroy", fillcolor: "rgba(220,38,38,0.12)",
      hovertemplate: "%{x}<br>Peak HI: %{y:.1f} °C<extra></extra>",
    }], {
      ...PLOTLY_LAYOUT_DEFAULTS,
      height: 360,
      shapes: [
        { type: "line", xref: "paper", x0: 0, x1: 1, y0: 52, y1: 52, line: { color: "#991b1b", dash: "dash", width: 1.5 } },
        { type: "line", xref: "paper", x0: 0, x1: 1, y0: 40, y1: 40, line: { color: "#dc2626", dash: "dot",  width: 1 } },
      ],
      annotations: [
        { x: 1, xref: "paper", y: 52, text: "Ext. Danger (52 °C)", showarrow: false, xanchor: "right", font: { size: 10, color: "#991b1b" } },
      ],
      yaxis: { ...PLOTLY_LAYOUT_DEFAULTS.yaxis, title: "Daily peak heat index (°C)" },
    }, { responsive: true, displayModeBar: false });
  }

  // Per-device stats table
  const tbody = document.querySelector("#analysisTable tbody");
  tbody.innerHTML = "";
  (a.by_device || []).forEach((d) => {
    tbody.insertAdjacentHTML("beforeend", `
      <tr>
        <td><code>${d.short}</code></td>
        <td>${d.name}</td>
        <td><strong>${fmt(d.peak_hi)}</strong></td>
        <td>${fmt(d.avg_hi)}</td>
        <td>${d.ext_danger_hours} / ${d.total_hours}</td>
        <td>${fmt(d.ext_danger_pct)}%</td>
        <td>${fmtDateTime(d.peak_time)}</td>
      </tr>`);
  });

  // Worker-impact narrative
  const narr = document.getElementById("impactNarrative");
  narr.innerHTML = buildNarrative(s, a.top3 || [], flags);
}

function buildNarrative(s, top3, flags) {
  const lines = [];

  if (s.peak_hi >= 80) {
    lines.push(`<p>The single highest heat index recorded was <strong>${fmt(s.peak_hi)} °C</strong> at <strong>${s.peak_location}</strong> on <strong>${fmtDateTime(s.peak_time)}</strong>. At that moment, air temperature was <strong>${fmt(s.peak_temp)} °C</strong> with <strong>${fmt(s.peak_humidity)}%</strong> humidity. This is far above the "Extreme Danger" threshold of 52 °C — literally off the standard NWS heat index chart.</p>`);
  } else if (s.peak_hi >= 52) {
    lines.push(`<p>The peak heat index was <strong>${fmt(s.peak_hi)} °C</strong> at <strong>${s.peak_location}</strong> on <strong>${fmtDateTime(s.peak_time)}</strong>, exceeding the "Extreme Danger" threshold of 52 °C.</p>`);
  } else if (s.peak_hi !== null) {
    lines.push(`<p>The peak heat index in the selected period was <strong>${fmt(s.peak_hi)} °C</strong> at <strong>${s.peak_location}</strong>.</p>`);
  }

  if (top3.length) {
    lines.push("<h4>Top 3 hot zones</h4><ul>");
    top3.forEach((d, i) => {
      lines.push(`<li><strong>${i + 1}. ${d.name}</strong> — peak ${fmt(d.peak_hi)} °C · average ${fmt(d.avg_hi)} °C · peak hit ${fmtDateTime(d.peak_time)}</li>`);
    });
    lines.push("</ul>");
  }

  if (flags.peak_above_52) {
    lines.push(`<h4>How a worker would feel at extreme heat-index levels</h4><ul>
      <li><strong>Severe heat-stroke risk within minutes</strong> of exposure, not hours. The body cannot dump heat by sweating — sweat won't evaporate fast enough at high humidity and high air temperature.</li>
      <li><strong>Core body temperature rises quickly.</strong> Symptoms appear in this order: heavy sweating that suddenly stops, dizziness, throbbing headache, nausea, confused or slurred speech, rapid weak pulse.</li>
      <li><strong>Cognitive impairment is almost immediate</strong> — reaction time, decision-making, and balance all degrade within 10–15 minutes, itself a hazard around machinery.</li>
      <li><strong>Rapid dehydration</strong> — a person can lose 1–2 litres of fluid per hour and not feel thirsty enough to keep up.</li>
      <li>Above ~50 °C HI, <strong>organ damage (kidney, brain, heart)</strong> becomes a real possibility without prompt cooling.</li>
    </ul>`);
  }

  if (flags.majority_in_danger) {
    lines.push(`<h4>This is not a one-time spike</h4>
      <p>${fmt((s.danger_pct || 0) + (s.ext_danger_pct || 0))}% of all readings fall in the "Danger" or "Extreme Danger" zones (HI ≥ 40 °C). The hottest zones spend the majority of working hours above safe thresholds, which warrants urgent intervention — increased ventilation/exhaust, work–rest cycling (e.g. 15 min work / 45 min rest in a cooled area at HI &gt; 52 °C per ACGIH/OSHA guidance), mandatory hydration breaks, and engineering controls like spot coolers or insulating the heat sources (jets, stenters, dyeing ranges).</p>`);
  }

  if (!lines.length) lines.push("<p>Not enough data yet to interpret. The narrative will populate once readings accumulate.</p>");

  return lines.join("");
}

/* ─────────────── HEAT FLOW MAP TAB ─────────────── */
async function renderHeatflow() {
  // Restore floor selection
  const floor = document.getElementById("floorSelect").value;
  const fpUrl = (LAYOUT_CONFIG.floorplans || {})[floor];
  const img = document.getElementById("floorplanImg");
  const placeholder = document.getElementById("floorplanPlaceholder");
  if (fpUrl) {
    img.src = fpUrl;
    img.style.display = "block";
    placeholder.style.display = "none";
  } else {
    img.style.display = "none";
    placeholder.style.display = "flex";
  }

  // Wait for image to be sized
  await new Promise((r) => {
    if (!fpUrl) return r();
    if (img.complete) return r();
    img.onload = r; img.onerror = r;
  });

  // Render pins
  const layer = document.getElementById("pinLayer");
  layer.innerHTML = "";

  try {
    const r = await fetch("/api/heatflow");
    const result = await r.json();
    const pins = (LAYOUT_CONFIG.pins || {})[floor] || {};
    const showOverlay = document.getElementById("showHeatflowOverlay").checked;

    // Draw heat-flow canvas
    drawHeatflowCanvas(result.devices, pins, showOverlay);

    for (const d of result.devices) {
      const pos = pins[d.id];
      if (!pos) continue;
      const cat = d.category || "Normal";
      const pin = document.createElement("div");
      pin.className = "heatpin " + pinLevelClass(cat);
      pin.style.left = pos.x + "%";
      pin.style.top = pos.y + "%";
      pin.title = `${d.name} · ${fmt(d.temp_c)} °C / HI ${fmt(d.hi_c)} °C`;
      pin.dataset.deviceId = d.id;
      pin.innerHTML = `${fmt(d.temp_c, 0)}°
        <div class="pin-tooltip">
          <strong>${d.name}</strong><br>
          Temp ${fmt(d.temp_c)} °C · RH ${fmt(d.humidity)}%<br>
          HI ${fmt(d.hi_c)} °C — ${cat}
        </div>`;
      attachPinDrag(pin);
      layer.appendChild(pin);
    }
  } catch (e) {
    console.error("Heatflow render failed:", e);
  }
}

function drawHeatflowCanvas(devs, pins, show) {
  const canvas = document.getElementById("heatflowCanvas");
  const stage = document.getElementById("floorplanStage");
  const img = document.getElementById("floorplanImg");
  const w = stage.clientWidth;
  const h = (img.style.display !== "none" && img.clientHeight) ? img.clientHeight : stage.clientHeight;
  canvas.width = w; canvas.height = h;
  canvas.style.width = w + "px"; canvas.style.height = h + "px";

  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, w, h);
  if (!show) return;

  // Paint a soft Gaussian "heat blob" at each pin, blended together by additive alpha
  for (const d of devs) {
    const p = pins[d.id];
    if (!p) continue;
    const cx = (p.x / 100) * w;
    const cy = (p.y / 100) * h;
    const r = Math.min(w, h) * 0.22;
    const color = tempToColor(d.temp_c);
    const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    gradient.addColorStop(0,   color + "cc");
    gradient.addColorStop(0.5, color + "55");
    gradient.addColorStop(1,   color + "00");
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function tempToColor(t) {
  if (t === null || t === undefined) return "#94a3b8";
  if (t <= 28)  return "#3b82f6";
  if (t <= 32)  return "#fde047";
  if (t <= 36)  return "#f97316";
  return "#dc2626";
}

function attachPinDrag(pin) {
  let dragging = false;
  pin.addEventListener("mousedown", (e) => {
    if (!EDIT_PIN_MODE) return;
    e.preventDefault();
    dragging = true;
    pin.classList.add("dragging");
  });
  document.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    const stage = document.getElementById("floorplanStage");
    const rect = stage.getBoundingClientRect();
    const xPct = ((e.clientX - rect.left) / rect.width) * 100;
    const yPct = ((e.clientY - rect.top) / rect.height) * 100;
    pin.style.left = xPct + "%";
    pin.style.top = yPct + "%";
    const floor = document.getElementById("floorSelect").value;
    if (!LAYOUT_CONFIG.pins[floor]) LAYOUT_CONFIG.pins[floor] = {};
    LAYOUT_CONFIG.pins[floor][pin.dataset.deviceId] = { x: xPct, y: yPct };
  });
  document.addEventListener("mouseup", () => {
    if (dragging) {
      dragging = false;
      pin.classList.remove("dragging");
      // Redraw overlay
      renderHeatflow();
    }
  });
}

// Floorplan upload
document.getElementById("floorplanUpload").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const fd = new FormData();
  fd.append("file", file);
  fd.append("kind", "floorplan");
  const r = await fetch("/api/upload-floorplan", { method: "POST", body: fd });
  const result = await r.json();
  if (result.ok) {
    const floor = document.getElementById("floorSelect").value;
    if (!LAYOUT_CONFIG.floorplans) LAYOUT_CONFIG.floorplans = {};
    LAYOUT_CONFIG.floorplans[floor] = result.url;
    await saveLayoutConfig();
    renderHeatflow();
  }
});

document.getElementById("floorSelect").addEventListener("change", renderHeatflow);
document.getElementById("showHeatflowOverlay").addEventListener("change", renderHeatflow);

document.getElementById("toggleEditPins").addEventListener("click", (e) => {
  EDIT_PIN_MODE = !EDIT_PIN_MODE;
  e.target.textContent = EDIT_PIN_MODE ? "Lock pin positions" : "Edit pin positions";
  e.target.classList.toggle("btn-primary", EDIT_PIN_MODE);
  e.target.classList.toggle("btn-secondary", !EDIT_PIN_MODE);
});

document.getElementById("saveLayout").addEventListener("click", async () => {
  await saveLayoutConfig();
  alert("Layout saved.");
});

// Click on map to drop a pin for selected device
document.getElementById("floorplanStage").addEventListener("click", (e) => {
  if (!EDIT_PIN_MODE) return;
  if (e.target.classList.contains("heatpin")) return;
  if (e.target.closest(".heatpin")) return;
  const did = document.getElementById("pinDeviceSelect").value;
  if (!did) return;
  const stage = document.getElementById("floorplanStage");
  const rect = stage.getBoundingClientRect();
  const xPct = ((e.clientX - rect.left) / rect.width) * 100;
  const yPct = ((e.clientY - rect.top) / rect.height) * 100;
  const floor = document.getElementById("floorSelect").value;
  if (!LAYOUT_CONFIG.pins[floor]) LAYOUT_CONFIG.pins[floor] = {};
  LAYOUT_CONFIG.pins[floor][did] = { x: xPct, y: yPct };
  renderHeatflow();
});

/* ─────────────── THERMAL SCROLL TAB ─────────────── */
function renderThermal() {
  const did = document.getElementById("thermalDevice").value;
  if (!did) return;
  const link = (LAYOUT_CONFIG.thermal_links || {})[did];
  const base = document.getElementById("thermalBase");
  const thermal = document.getElementById("thermalImg");
  const placeholder = document.getElementById("thermalPlaceholder");

  if (link && link.image_url) {
    base.src = link.image_url;
    thermal.src = link.image_url;
    base.style.display = "block";
    placeholder.style.display = "none";
  } else {
    base.style.display = "none";
    placeholder.style.display = "flex";
  }

  // Update readout from latest cache
  if (LATEST_CACHE) {
    const d = LATEST_CACHE.devices.find((x) => x.id === did);
    if (d && d.status === "ok") {
      document.getElementById("trSensor").textContent = `${d.short} — ${d.name}`;
      document.getElementById("trTemp").textContent = fmt(d.temp_c) + " °C";
      document.getElementById("trHum").textContent = fmt(d.humidity) + "%";
      document.getElementById("trHI").textContent = fmt(d.hi_c) + " °C";
      document.getElementById("trRisk").textContent = d.category;
      document.getElementById("trRisk").style.color = categoryColor(d.category);
    }
  }

  // Re-apply current slider position
  applyThermalSlider();
}

function categoryColor(cat) {
  return {
    "Normal": "#86efac",
    "Caution": "#fef08a",
    "Extreme Caution": "#fb923c",
    "Danger": "#f87171",
    "Extreme Danger": "#fca5a5",
  }[cat] || "white";
}

function applyThermalSlider() {
  const v = document.getElementById("thermalRange").value;
  document.getElementById("thermalOverlay").style.width = v + "%";
  document.getElementById("thermalDivider").style.left = v + "%";

  // Sync the thermal overlay image's width to match the base photo exactly,
  // so as the slider moves we reveal the thermal version of the same image.
  const base = document.getElementById("thermalBase");
  const overlayImg = document.getElementById("thermalImg");
  if (base && base.clientWidth) {
    overlayImg.style.width = base.clientWidth + "px";
  }
}

document.getElementById("thermalRange").addEventListener("input", applyThermalSlider);

// Optional: scroll-wheel control
document.getElementById("thermalStage").addEventListener("wheel", (e) => {
  e.preventDefault();
  const range = document.getElementById("thermalRange");
  let v = parseInt(range.value, 10);
  v += (e.deltaY > 0 ? 2 : -2);
  v = Math.max(0, Math.min(100, v));
  range.value = v;
  applyThermalSlider();
}, { passive: false });

document.getElementById("thermalUpload").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const fd = new FormData();
  fd.append("file", file);
  fd.append("kind", "thermal");
  const r = await fetch("/api/upload-floorplan", { method: "POST", body: fd });
  const result = await r.json();
  if (result.ok) {
    const did = document.getElementById("thermalDevice").value;
    if (!LAYOUT_CONFIG.thermal_links) LAYOUT_CONFIG.thermal_links = {};
    LAYOUT_CONFIG.thermal_links[did] = { image_url: result.url };
    await saveLayoutConfig();
    renderThermal();
  }
});

document.getElementById("saveThermalLink").addEventListener("click", async () => {
  await saveLayoutConfig();
  alert("Thermal image link saved.");
});

document.getElementById("thermalDevice").addEventListener("change", renderThermal);

/* ─────────────── REFRESH / BOOTSTRAP ─────────────── */
document.getElementById("manualRefresh").addEventListener("click", async () => {
  await fetch("/api/refresh", { method: "POST" });
  await fetchLatest();
});

window.addEventListener("resize", () => {
  // Re-render the active heatmap panels if needed
  const active = document.querySelector(".panel.active");
  if (!active) return;
  const name = active.dataset.panel;
  if (name === "heatflow") renderHeatflow();
  if (name === "thermal") applyThermalSlider();
  if (name === "heatmap") renderHeatmapTab();
});

async function bootstrap() {
  await loadLayoutConfig();
  await fetchLatest();

  // Auto-refresh
  setInterval(fetchLatest, REFRESH_MS);

  // Also refresh active-tab data on a slower cadence (in case user is on Trends/Analysis)
  setInterval(() => {
    const active = document.querySelector(".panel.active");
    if (!active) return;
    const name = active.dataset.panel;
    if (name === "trends") renderTrendsTab();
    if (name === "heatflow") renderHeatflow();
    if (name === "thermal") renderThermal();
    if (name === "heatmap") renderHeatmapTab();
  }, REFRESH_MS);
}

bootstrap();
