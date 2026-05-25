/* ═══════════════════════════════════════════════════════════════════════
   Heat Stress Monitor — client app
   ═══════════════════════════════════════════════════════════════════════ */

const CONFIG  = window.HEATAPP_CONFIG;
const REFRESH_MS = CONFIG.refreshSeconds * 1000;
const DEVICES = CONFIG.devices;

/* ── Heat Index category colours ─────────────────────────────────────── */
const CAT_COLORS = {
  "Normal":          "#3b82f6",
  "Caution":         "#fde047",
  "Extreme Caution": "#f97316",
  "Danger":          "#dc2626",
  "Extreme Danger":  "#7f1d1d",
};
const CAT_TEXT_COLORS = {
  "Normal":          "#1e3a5f",
  "Caution":         "#78350f",
  "Extreme Caution": "#fff",
  "Danger":          "#fff",
  "Extreme Danger":  "#fff",
};

const FONT = "Inter, Calibri, Segoe UI, Arial, sans-serif";

const PLOTLY_BASE = {
  paper_bgcolor: "rgba(0,0,0,0)",
  plot_bgcolor:  "#ffffff",
  font: { family: FONT, color: "#1c1c1c", size: 12 },
  margin: { l: 60, r: 30, t: 40, b: 60 },
  xaxis: { gridcolor: "#f0f0f0", linecolor: "#e0e0e0", automargin: true, zerolinecolor: "#e0e0e0" },
  yaxis: { gridcolor: "#f0f0f0", linecolor: "#e0e0e0", automargin: true, zerolinecolor: "#e0e0e0" },
};

let LATEST_CACHE   = null;
let HISTORY_CACHE  = {};
let LAYOUT_CONFIG  = { floorplans: {}, pins: {}, thermal_links: {} };
let EDIT_PIN_MODE  = false;

/* ── Date range state ────────────────────────────────────────────────── */
let DATE_FROM = null;
let DATE_TO   = null;

/* ── Pre-defined sensor pin positions per floor (% of image w×h) ─────── */
const PREDEFINED_PINS = {
  ground: {
    "AIROWL_2BA61C": { x: 14.5, y: 43.5 },  // 61C – Ground Stenter
    "AIROWL_2BA554": { x: 60.5, y: 50.0 },  // 554 – Washing-Dyeing
    "AIROWL_2BA298": { x: 60.0, y: 67.0 },  // 298 – Jigger
    "AIROWL_2BA640": { x: 27.0, y: 73.5 },  // 640 – Long Jet B/H Office
    "AIROWL_2D66E4": { x: 21.5, y:  7.5 },  // 6E4 – Zero zero near gate
  },
  first: {
    "AIROWL_2BA578": { x: 27.0, y: 52.0 },  // 578 – First Printing
    "AIROWL_2BA558": { x: 49.5, y: 60.5 },  // 558 – Transition/Circulation
    "AIROWL_2BA64C": { x: 84.5, y: 63.0 },  // 64C – Stenter & Jet
    "AIROWL_2BA4CC": { x: 80.5, y: 52.5 },  // 4CC – Loop & Folding
    "AIROWL_2BA680": { x: 83.5, y: 26.0 },  // 680 – Cabin & Stenter
  },
  second: {
    "AIROWL_2BA478": { x: 21.5, y: 39.5 },  // 478 – Second Folding
    "AIROWL_2BA650": { x: 14.5, y: 49.5 },  // 650 – Printing Table
    "AIROWL_2BA534": { x: 44.0, y: 52.5 },  // 534 – Transition/Circ 2
    "AIROWL_2BA544": { x: 82.5, y: 32.5 },  // 544 – Printing Circ
  },
};

/* ── Pre-built floor plan static paths ──────────────────────────────── */
const FLOOR_STATIC_MAPS = {
  ground: "/static/floorplans/Ground_Floor.jpg",
  first:  "/static/floorplans/First_Floor.jpg",
  second: "/static/floorplans/Second_Floor.jpg",
};

/* ── A/C Office zones per floor (% x, y, w, h of image) ─────────────── */
const OFFICE_ZONES = {
  ground: [
    { x: 70.5, y: 1.5, w: 11.5, h: 9.0,  label: "HR Office" },
    { x: 86.5, y: 1.5, w: 11.0, h: 9.0,  label: "Security Office" },
    { x: 18.0, y: 3.5, w:  7.5, h: 8.0,  label: "Guard Room" },
    { x: 22.5, y: 12.5, w: 14.0, h: 10.0, label: "Car Parking / Office" },
  ],
  first: [
    { x:  2.0, y: 24.0, w: 23.0, h: 21.0, label: "FF Old Office" },
    { x: 78.5, y: 17.0, w: 14.0, h: 14.0, label: "Master Cabin" },
    { x: 80.5, y: 3.0,  w: 12.0, h: 13.0, label: "Design Cabin" },
  ],
  second: [
    { x: 64.5, y: 64.0, w: 32.0, h: 23.0, label: "Mezzanine Office" },
    { x: 75.0, y:  1.5, w: 22.0, h: 15.0, label: "Color Making / Kitchen" },
  ],
};

/* ─────────────── SIDEBAR ─────────────── */
const sidebar      = document.getElementById("sidebar");
const pageRight    = document.getElementById("pageRight");
const toggleBtn    = document.getElementById("sidebarToggle");
const toggleIcon   = document.getElementById("toggleIcon");

toggleBtn.addEventListener("click", () => {
  const collapsed = sidebar.classList.toggle("collapsed");
  pageRight.classList.toggle("sidebar-collapsed", collapsed);
  toggleIcon.innerHTML = collapsed
    ? '<polyline points="7,5 13,10 7,15"/>'
    : '<polyline points="13,5 7,10 13,15"/>';
});

/* ─────────────── TAB / NAV SWITCHING ─────────────── */
document.querySelectorAll(".nav-item").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    const target = btn.dataset.tab;
    const panel = document.querySelector(`.panel[data-panel="${target}"]`);
    if (panel) panel.classList.add("active");
    if (target === "heatmap")  renderHeatmapTab();
    if (target === "trends")   renderTrendsTab();
    if (target === "hindex")   renderHeatIndexRef();
    if (target === "analysis") runAnalysis();
    if (target === "heatflow") renderHeatflow();
  });
});

/* ─────────────── DATE RANGE ─────────────── */
document.getElementById("applyDateRange").addEventListener("click", () => {
  const f = document.getElementById("dateFrom").value;
  const t = document.getElementById("dateTo").value;
  if (f && t && f <= t) {
    DATE_FROM = f;
    DATE_TO   = t;
    refreshActivePanel();
  }
});

document.getElementById("clearDateRange").addEventListener("click", () => {
  DATE_FROM = DATE_TO = null;
  document.getElementById("dateFrom").value = "";
  document.getElementById("dateTo").value   = "";
  refreshActivePanel();
});

function refreshActivePanel() {
  const active = document.querySelector(".panel.active");
  if (!active) return;
  const name = active.dataset.panel;
  if (name === "trends")   renderTrendsTab();
  if (name === "heatmap")  renderHeatmapTab();
  if (name === "analysis") runAnalysis();
}

function historyUrl(deviceId, hours = 168) {
  const base = `/api/history/${deviceId}`;
  if (DATE_FROM && DATE_TO)
    return `${base}?from_date=${DATE_FROM}&to_date=${DATE_TO}`;
  return `${base}?hours=${hours}`;
}

function analysisUrl() {
  const period = document.getElementById("analysisPeriod").value;
  if (DATE_FROM && DATE_TO)
    return `/api/analysis?from_date=${DATE_FROM}&to_date=${DATE_TO}`;
  return `/api/analysis?period=${period}`;
}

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

/* ─────────────── LAYOUT CONFIG ─────────────── */
async function loadLayoutConfig() {
  try {
    const r = await fetch("/api/config");
    LAYOUT_CONFIG = await r.json();
  } catch (e) { console.warn("Config load failed:", e); }
}

async function saveLayoutConfig() {
  try {
    await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(LAYOUT_CONFIG),
    });
  } catch (e) { console.warn("Config save failed:", e); }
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

    const active = document.querySelector(".panel.active");
    if (active) {
      const name = active.dataset.panel;
      if (name === "heatmap")  renderHeatmapTab();
      if (name === "heatflow") renderHeatflow();
    }
  } catch (e) { console.error("fetchLatest failed:", e); }
}

function renderOverview() {
  if (!LATEST_CACHE) return;
  const devices = LATEST_CACHE.devices.filter((d) => d.status === "ok");
  if (devices.length === 0) return;

  const avgTemp = devices.reduce((s, d) => s + d.temp_c, 0) / devices.length;
  const avgHum  = devices.reduce((s, d) => s + d.humidity, 0) / devices.length;
  const avgHI   = devices.reduce((s, d) => s + (d.hi_c || 0), 0) / devices.length;
  const peakDev = devices.reduce((m, d) => (d.hi_c || -999) > (m.hi_c || -999) ? d : m, devices[0]);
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
    <div class="kpi-sub">${peakDev.name} &nbsp;<span class="badge ${badgeClass(peakCat)}">${peakCat}</span></div>`;

  const tbody = document.querySelector("#readingsTable tbody");
  tbody.innerHTML = "";
  for (const d of LATEST_CACHE.devices) {
    if (d.status !== "ok") continue;
    const cat = d.category || "—";
    tbody.insertAdjacentHTML("beforeend", `
      <tr>
        <td><code>${d.short}</code></td>
        <td>${d.name}</td><td>${d.zone}</td>
        <td>${fmt(d.temp_c)}</td><td>${fmt(d.humidity)}</td>
        <td><strong>${fmt(d.hi_c)}</strong></td>
        <td><span class="badge ${badgeClass(cat)}">${cat}</span></td>
      </tr>`);
  }

  const alerts = document.getElementById("alertsContainer");
  alerts.innerHTML = "";
  let cnt = 0;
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
      cnt++;
    }
  }
  if (cnt === 0)
    alerts.innerHTML = `<div class="alert-success">✓ No devices currently exceeding the Caution threshold (33 °C Heat Index).</div>`;

  renderDevicesTab();
}

function categoryFromHI(hi) {
  if (!hi) return "Normal";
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
  ["trendDevice", "exportDevice", "pinDeviceSelect"].forEach((selId) => {
    const sel = document.getElementById(selId);
    if (sel && !sel.dataset.populated) { sel.innerHTML = opts; sel.dataset.populated = "1"; }
  });
}

/* ─────────────── HEAT MAP TAB (legends inside chart) ─────────────── */
function renderHeatmapTab() {
  if (!LATEST_CACHE) { setTimeout(renderHeatmapTab, 400); return; }
  const devs = LATEST_CACHE.devices.filter((d) => d.status === "ok");
  if (devs.length === 0) return;
  devs.sort((a, b) => (b.hi_c || 0) - (a.hi_c || 0));

  const names = devs.map((d) => d.name);
  const his   = devs.map((d) => d.hi_c || 0);

  // Create one trace per category so Plotly legend shows category colours
  const CATS = ["Normal", "Caution", "Extreme Caution", "Danger", "Extreme Danger"];
  const traces = CATS.map((cat) => {
    const catDevs = devs.filter((d) => d.category === cat);
    return {
      type: "bar",
      name: cat,
      x: catDevs.map((d) => d.name),
      y: catDevs.map((d) => d.hi_c || 0),
      marker: {
        color: CAT_COLORS[cat],
        line: { color: "rgba(0,0,0,0.15)", width: 1 },
      },
      text: catDevs.map((d) => fmt(d.hi_c) + " °C"),
      textposition: "outside",
      textfont: { color: "#333", family: FONT, size: 11 },
      hovertemplate: "<b>%{x}</b><br>Heat Index: %{y:.1f} °C<br>Category: " + cat + "<extra></extra>",
    };
  }).filter((t) => t.x.length > 0);

  const maxHI = Math.max(...his, 60);

  const shapes = [
    { type: "line", xref: "paper", x0: 0, x1: 1, y0: 27, y1: 27, line: { color: "#78350f", width: 1, dash: "dot" } },
    { type: "line", xref: "paper", x0: 0, x1: 1, y0: 33, y1: 33, line: { color: "#c2410c", width: 1, dash: "dot" } },
    { type: "line", xref: "paper", x0: 0, x1: 1, y0: 40, y1: 40, line: { color: "#dc2626", width: 1.5, dash: "dot" } },
    { type: "line", xref: "paper", x0: 0, x1: 1, y0: 52, y1: 52, line: { color: "#7f1d1d", width: 2, dash: "dash" } },
  ];

  Plotly.newPlot("chartHeatBars", traces, {
    ...PLOTLY_BASE,
    barmode: "group",
    height: 520,
    margin: { l: 60, r: 20, t: 30, b: 170 },
    xaxis: { ...PLOTLY_BASE.xaxis, tickangle: -45, tickfont: { size: 10 }, automargin: true },
    yaxis: { ...PLOTLY_BASE.yaxis, title: "Heat Index (°C)", rangemode: "tozero", range: [0, maxHI * 1.15] },
    shapes,
    annotations: [
      { x: 1, xref: "paper", y: 27, text: "Caution 27°C",      showarrow: false, xanchor: "right", font: { size: 9, color: "#78350f" }, bgcolor: "rgba(255,255,255,0.7)" },
      { x: 1, xref: "paper", y: 33, text: "Ext. Caution 33°C", showarrow: false, xanchor: "right", font: { size: 9, color: "#c2410c" }, bgcolor: "rgba(255,255,255,0.7)" },
      { x: 1, xref: "paper", y: 40, text: "Danger 40°C",        showarrow: false, xanchor: "right", font: { size: 9, color: "#dc2626" }, bgcolor: "rgba(255,255,255,0.7)" },
      { x: 1, xref: "paper", y: 52, text: "Ext. Danger 52°C",   showarrow: false, xanchor: "right", font: { size: 9, color: "#7f1d1d" }, bgcolor: "rgba(255,255,255,0.7)" },
    ],
    showlegend: true,
    legend: { orientation: "h", y: 1.08, x: 0, font: { size: 11 } },
  }, { responsive: true, displayModeBar: false });

  // Temp + Humidity grouped bars
  Plotly.newPlot("chartTempHum", [
    {
      type: "bar", name: "Temperature (°C)",
      x: names, y: devs.map((d) => d.temp_c),
      marker: { color: "#e8681c", line: { color: "#c2410c", width: 0.8 } },
      text: devs.map((d) => fmt(d.temp_c) + "°"),
      textposition: "outside", textfont: { size: 10 },
      hovertemplate: "<b>%{x}</b><br>Temp: %{y:.1f} °C<extra></extra>",
    },
    {
      type: "bar", name: "Rel. Humidity (%)",
      x: names, y: devs.map((d) => d.humidity),
      marker: { color: "#3b82f6", line: { color: "#1d4ed8", width: 0.8 } },
      text: devs.map((d) => fmt(d.humidity) + "%"),
      textposition: "outside", textfont: { size: 10 },
      hovertemplate: "<b>%{x}</b><br>RH: %{y:.1f}%<extra></extra>",
    },
  ], {
    ...PLOTLY_BASE,
    barmode: "group",
    height: 440,
    margin: { l: 60, r: 20, t: 30, b: 170 },
    xaxis: { ...PLOTLY_BASE.xaxis, tickangle: -45, tickfont: { size: 10 }, automargin: true },
    yaxis: { ...PLOTLY_BASE.yaxis, title: "Value", rangemode: "tozero" },
    legend: { orientation: "h", y: 1.08 },
    showlegend: true,
  }, { responsive: true, displayModeBar: false });
}

/* ─────────────── TRENDS TAB (fixed HI subplot) ─────────────── */
async function renderTrendsTab() {
  const did   = document.getElementById("trendDevice").value;
  const hours = document.getElementById("trendHours").value;
  if (!did) return;

  try {
    const r = await fetch(historyUrl(did, hours));
    const result = await r.json();
    HISTORY_CACHE[did] = result;

    const data = result.data || [];
    if (data.length === 0) return;

    const times = data.map((d) => d.time);
    const temps = data.map((d) => d.temp_c);
    const hums  = data.map((d) => d.humidity);
    const his   = data.map((d) => d.hi_c);

    const base = {
      mode: "lines", line: { width: 2 },
      hovertemplate: "%{x|%d %b %H:%M}<br>%{y:.1f}<extra></extra>",
    };

    // Temperature chart
    Plotly.newPlot("chartTrendTemp", [
      { ...base, x: times, y: temps, name: "Temp (°C)", line: { color: "#e8681c", width: 2 }, fill: "tozeroy", fillcolor: "rgba(232,104,28,0.08)" },
    ], {
      ...PLOTLY_BASE, height: 200, margin: { l: 56, r: 16, t: 24, b: 40 },
      yaxis: { ...PLOTLY_BASE.yaxis, title: "Temp (°C)" },
      showlegend: false,
      title: { text: "Temperature", font: { size: 12 }, x: 0.02 },
    }, { responsive: true, displayModeBar: false });

    // Humidity chart
    Plotly.newPlot("chartTrendHum", [
      { ...base, x: times, y: hums, name: "RH (%)", line: { color: "#3b82f6", width: 2 }, fill: "tozeroy", fillcolor: "rgba(59,130,246,0.08)" },
    ], {
      ...PLOTLY_BASE, height: 200, margin: { l: 56, r: 16, t: 24, b: 40 },
      yaxis: { ...PLOTLY_BASE.yaxis, title: "RH (%)" },
      showlegend: false,
      title: { text: "Relative Humidity", font: { size: 12 }, x: 0.02 },
    }, { responsive: true, displayModeBar: false });

    // Heat Index chart — filter out nulls to ensure line renders
    const hiFiltered = his.map((v) => (v !== null && v !== undefined ? v : null));
    const maxHI = Math.max(...hiFiltered.filter((v) => v !== null), 30);

    Plotly.newPlot("chartTrendHI", [
      { ...base, x: times, y: hiFiltered, name: "Heat Index (°C)",
        line: { color: "#dc2626", width: 2.5 },
        fill: "tozeroy", fillcolor: "rgba(220,38,38,0.1)",
        connectgaps: true },
    ], {
      ...PLOTLY_BASE, height: 220, margin: { l: 56, r: 16, t: 24, b: 40 },
      yaxis: { ...PLOTLY_BASE.yaxis, title: "Heat Index (°C)", range: [0, maxHI * 1.15] },
      showlegend: false,
      title: { text: "Heat Index", font: { size: 12 }, x: 0.02 },
      shapes: [
        { type: "line", xref: "paper", x0: 0, x1: 1, y0: 52, y1: 52, line: { color: "#7f1d1d", width: 1, dash: "dash" } },
        { type: "line", xref: "paper", x0: 0, x1: 1, y0: 40, y1: 40, line: { color: "#dc2626", width: 1, dash: "dot"  } },
        { type: "line", xref: "paper", x0: 0, x1: 1, y0: 33, y1: 33, line: { color: "#f97316", width: 1, dash: "dot"  } },
      ],
      annotations: [
        { x: 1, xref: "paper", y: 52, text: "Ext. Danger", showarrow: false, xanchor: "right", font: { size: 9, color: "#7f1d1d" }, bgcolor: "rgba(255,255,255,0.75)" },
        { x: 1, xref: "paper", y: 40, text: "Danger",      showarrow: false, xanchor: "right", font: { size: 9, color: "#dc2626" }, bgcolor: "rgba(255,255,255,0.75)" },
      ],
    }, { responsive: true, displayModeBar: false });

    // Stats cards
    const s = result.stats || {};
    document.getElementById("trendStats").innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Min Temp</div><div class="kpi-value">${fmt(s.min_temp)} °C</div></div>
      <div class="kpi-card"><div class="kpi-label">Max Temp</div><div class="kpi-value v-danger">${fmt(s.max_temp)} °C</div></div>
      <div class="kpi-card"><div class="kpi-label">Avg Temp</div><div class="kpi-value v-caution">${fmt(s.avg_temp)} °C</div></div>
      <div class="kpi-card"><div class="kpi-label">Max HI</div><div class="kpi-value v-extreme">${fmt(s.max_hi)} °C</div></div>
      <div class="kpi-card"><div class="kpi-label">Avg HI</div><div class="kpi-value v-danger">${fmt(s.avg_hi)} °C</div></div>`;
  } catch (e) { console.error("renderTrendsTab failed:", e); }

  await renderMultiDevice(DATE_FROM && DATE_TO ? null : document.getElementById("trendHours").value);
}

async function renderMultiDevice(hours) {
  const ids = Object.keys(DEVICES);
  const palette = [
    "#e8681c","#dc2626","#3b82f6","#16a34a","#9333ea",
    "#0891b2","#db2777","#65a30d","#ca8a04","#7c3aed",
    "#0369a1","#be123c","#15803d","#a16207","#581c87",
  ];
  const traces = [];
  await Promise.all(ids.map(async (did, idx) => {
    try {
      const url = hours ? `/api/history/${did}?hours=${hours}` : historyUrl(did);
      const r = await fetch(url);
      const res = await r.json();
      if (!res.data || res.data.length === 0) return;
      const hiData = res.data.map((d) => d.hi_c);
      traces.push({
        x: res.data.map((d) => d.time),
        y: hiData,
        mode: "lines", name: DEVICES[did].name,
        line: { color: palette[idx % palette.length], width: 1.5 },
        connectgaps: true,
        hovertemplate: "<b>" + DEVICES[did].name + "</b><br>%{x|%d %b %H:%M}<br>HI: %{y:.1f} °C<extra></extra>",
      });
    } catch (e) { /* skip */ }
  }));

  Plotly.newPlot("chartMulti", traces, {
    ...PLOTLY_BASE,
    height: 440,
    yaxis: { ...PLOTLY_BASE.yaxis, title: "Heat Index (°C)" },
    legend: { font: { size: 10 } },
    showlegend: true,
    shapes: [
      { type: "line", xref: "paper", x0: 0, x1: 1, y0: 52, y1: 52, line: { color: "#7f1d1d", dash: "dash", width: 1.5 } },
    ],
  }, { responsive: true, displayModeBar: false });
}

document.addEventListener("change", (e) => {
  if (e.target.id === "trendDevice" || e.target.id === "trendHours") renderTrendsTab();
});

/* ─────────────── HEAT INDEX REFERENCE TAB ─────────────── */
function renderHeatIndexRef() {
  const tempC = [];
  for (let t = 27; t <= 44; t++) tempC.push(t);
  const rhArr = [];
  for (let h = 40; h <= 100; h += 5) rhArr.push(h);

  const z    = tempC.map((t) => rhArr.map((h) => heatIndexC(t, h)));
  const text = z.map((row) => row.map((v) => Math.round(v)));

  Plotly.newPlot("chartHIRef", [{
    type: "heatmap",
    z, x: rhArr.map((h) => h + "%"), y: tempC.map((t) => t + " °C"),
    colorscale: [
      [0.0,  "#e0f2fe"],
      [0.15, "#fefce8"],
      [0.40, "#fde047"],
      [0.65, "#f97316"],
      [0.85, "#dc2626"],
      [1.0,  "#7f1d1d"],
    ],
    zmin: 25, zmax: 85,
    text, texttemplate: "%{text}",
    textfont: { size: 9, color: "#1c1c1c", family: FONT },
    colorbar: {
      title: { text: "HI (°C)", font: { family: FONT } },
      tickvals: [27, 33, 40, 52, 70],
      ticktext: ["27 Caution", "33 Ext.Caution", "40 Danger", "52 Ext.Danger", "70+"],
      len: 0.9,
    },
    hovertemplate: "Temp: %{y}<br>RH: %{x}<br>HI: %{z:.0f} °C<extra></extra>",
  }], {
    ...PLOTLY_BASE,
    height: 600,
    margin: { l: 70, r: 150, t: 30, b: 50 },
    xaxis: { ...PLOTLY_BASE.xaxis, title: "Relative Humidity (%)" },
    yaxis: { ...PLOTLY_BASE.yaxis, title: "Air Temperature (°C)" },
  }, { responsive: true, displayModeBar: false });
}

function heatIndexC(tempC, rh) {
  const TF = tempC * 9 / 5 + 32;
  const hiSimple = 0.5 * (TF + 61 + (TF - 68) * 1.2 + rh * 0.094);
  if ((hiSimple + TF) / 2 < 80) return (hiSimple - 32) * 5 / 9;
  let HI = -42.379 + 2.04901523 * TF + 10.14333127 * rh
    - 0.22475541 * TF * rh - 6.83783e-3 * TF * TF - 5.481717e-2 * rh * rh
    + 1.22874e-3 * TF * TF * rh + 8.5282e-4 * TF * rh * rh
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
            <div><div class="device-id">${d.short}</div>
            <div class="device-name">${d.name}</div>
            <span class="device-zone">${d.zone}</span></div>
          </div>
          <div style="font-size:11px;margin-top:14px;color:#888">No data</div>
        </div>`);
      continue;
    }
    const cat = d.category || "Normal";
    grid.insertAdjacentHTML("beforeend", `
      <div class="device-card">
        <div class="device-head">
          <div><div class="device-id">${d.short}</div>
          <div class="device-name">${d.name}</div>
          <span class="device-zone">${d.zone}</span></div>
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
  const r = await fetch(historyUrl(did, 720));
  const result = await r.json();
  const rows = result.data || [];
  if (rows.length === 0) { alert("No data to export."); return; }
  const cols = ["time", "temp_c", "humidity", "hi_c", "category"];
  const csv  = [cols.join(",")].concat(
    rows.map((row) => cols.map((c) => JSON.stringify(row[c] ?? "")).join(","))
  ).join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url  = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `heat_${DEVICES[did].short}_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click(); URL.revokeObjectURL(url);
});

/* ─────────────── ANALYSIS TAB ─────────────── */
async function runAnalysis() {
  try {
    const r = await fetch(analysisUrl());
    const a = await r.json();
    renderAnalysis(a);
  } catch (e) { console.error("Analysis failed:", e); }
}

document.getElementById("runAnalysis").addEventListener("click", runAnalysis);
document.getElementById("analysisPeriod").addEventListener("change", runAnalysis);

function renderAnalysis(a) {
  const s     = a.summary || {};
  const flags = a.narrative_flags || {};

  const headline = document.getElementById("analysisHeadline");
  if (s.peak_hi !== null) {
    headline.innerHTML = `
      <div class="headline-title">Peak finding · ${s.period_label}</div>
      <div class="headline-value">${fmt(s.peak_hi)} °C heat index at ${s.peak_location}</div>
      <div class="headline-detail">
        ${fmtDateTime(s.peak_time)} · air temp <strong>${fmt(s.peak_temp)} °C</strong>,
        humidity <strong>${fmt(s.peak_humidity)}%</strong>
        ${flags.peak_above_52 ? " · <strong style='color:#7f1d1d'>Above Extreme Danger threshold (52 °C)</strong>" : ""}
      </div>`;
  }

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

  if (a.daily_peaks && a.daily_peaks.length) {
    Plotly.newPlot("chartDailyPeaks", [{
      x: a.daily_peaks.map((d) => d.date),
      y: a.daily_peaks.map((d) => d.peak_hi),
      type: "scatter", mode: "lines+markers",
      line: { color: "#dc2626", width: 2.5 },
      marker: { color: "#b91c1c", size: 6 },
      fill: "tozeroy", fillcolor: "rgba(220,38,38,0.1)",
      hovertemplate: "%{x}<br>Peak HI: %{y:.1f} °C<extra></extra>",
    }], {
      ...PLOTLY_BASE, height: 340,
      shapes: [
        { type: "line", xref: "paper", x0: 0, x1: 1, y0: 52, y1: 52, line: { color: "#7f1d1d", dash: "dash", width: 1.5 } },
        { type: "line", xref: "paper", x0: 0, x1: 1, y0: 40, y1: 40, line: { color: "#dc2626", dash: "dot",  width: 1   } },
      ],
      annotations: [
        { x: 1, xref: "paper", y: 52, text: "Ext. Danger (52 °C)", showarrow: false, xanchor: "right", font: { size: 9, color: "#7f1d1d" }, bgcolor: "rgba(255,255,255,0.75)" },
      ],
      yaxis: { ...PLOTLY_BASE.yaxis, title: "Daily peak heat index (°C)" },
    }, { responsive: true, displayModeBar: false });
  }

  const tbody = document.querySelector("#analysisTable tbody");
  tbody.innerHTML = "";
  (a.by_device || []).forEach((d) => {
    tbody.insertAdjacentHTML("beforeend", `
      <tr>
        <td><code>${d.short}</code></td><td>${d.name}</td>
        <td><strong>${fmt(d.peak_hi)}</strong></td><td>${fmt(d.avg_hi)}</td>
        <td>${d.ext_danger_hours} / ${d.total_hours}</td>
        <td>${fmt(d.ext_danger_pct)}%</td>
        <td>${fmtDateTime(d.peak_time)}</td>
      </tr>`);
  });

  document.getElementById("impactNarrative").innerHTML = buildNarrative(s, a.top3 || [], flags);
}

function buildNarrative(s, top3, flags) {
  const lines = [];
  if (s.peak_hi >= 80) {
    lines.push(`<p>The highest heat index recorded was <strong>${fmt(s.peak_hi)} °C</strong> at <strong>${s.peak_location}</strong> on <strong>${fmtDateTime(s.peak_time)}</strong>. Air temperature was <strong>${fmt(s.peak_temp)} °C</strong> with <strong>${fmt(s.peak_humidity)}%</strong> humidity — far above the Extreme Danger threshold of 52 °C.</p>`);
  } else if (s.peak_hi >= 52) {
    lines.push(`<p>The peak heat index was <strong>${fmt(s.peak_hi)} °C</strong> at <strong>${s.peak_location}</strong> — exceeding the Extreme Danger threshold of 52 °C.</p>`);
  } else if (s.peak_hi !== null) {
    lines.push(`<p>The peak heat index was <strong>${fmt(s.peak_hi)} °C</strong> at <strong>${s.peak_location}</strong>.</p>`);
  }
  if (top3.length) {
    lines.push("<h4>Top 3 hot zones</h4><ul>");
    top3.forEach((d, i) => {
      lines.push(`<li><strong>${i + 1}. ${d.name}</strong> — peak ${fmt(d.peak_hi)} °C · avg ${fmt(d.avg_hi)} °C · peaked ${fmtDateTime(d.peak_time)}</li>`);
    });
    lines.push("</ul>");
  }
  if (flags.peak_above_52) {
    lines.push(`<h4>How a worker feels at extreme heat-index levels</h4><ul>
      <li><strong>Severe heat-stroke risk within minutes</strong> — body cannot dump heat fast enough at high humidity.</li>
      <li><strong>Core temperature rises rapidly</strong>: sweating stops suddenly, dizziness, headache, nausea, confusion.</li>
      <li><strong>Cognitive impairment within 10–15 min</strong> — hazardous around machinery.</li>
      <li><strong>Rapid dehydration</strong>: 1–2 litres per hour loss without adequate thirst signal.</li>
      <li>Above 50 °C HI — <strong>organ damage (kidney, brain, heart)</strong> without prompt cooling.</li>
    </ul>`);
  }
  if (flags.majority_in_danger) {
    lines.push(`<h4>Not a one-time spike</h4><p>${fmt((s.danger_pct || 0) + (s.ext_danger_pct || 0))}% of all readings are in the Danger or Extreme Danger zone (HI ≥ 40 °C). Urgent interventions needed: ventilation/exhaust, work-rest cycling (15 min on / 45 min in cooled area when HI &gt; 52 °C), mandatory hydration breaks, and engineering controls.</p>`);
  }
  if (!lines.length) lines.push("<p>Not enough data yet. The narrative will populate once readings accumulate.</p>");
  return lines.join("");
}

/* ─────────────── HEAT FLOW MAP ─────────────── */
async function renderHeatflow() {
  const floor   = document.getElementById("floorSelect").value;
  const img     = document.getElementById("floorplanImg");
  const placeholder = document.getElementById("floorplanPlaceholder");

  // Resolve floor plan URL: user-uploaded first, then static
  const customUrl = (LAYOUT_CONFIG.floorplans || {})[floor];
  const staticUrl = FLOOR_STATIC_MAPS[floor];
  const fpUrl = customUrl || staticUrl;

  if (fpUrl) {
    img.src = fpUrl;
    img.style.display = "block";
    placeholder.style.display = "none";
  } else {
    img.style.display = "none";
    placeholder.style.display = "flex";
  }

  await new Promise((resolve) => {
    if (!fpUrl) return resolve();
    if (img.complete && img.naturalWidth > 0) return resolve();
    img.onload  = resolve;
    img.onerror = resolve;
  });

  // Merge pre-defined pins with any saved user pins
  const savedPins = (LAYOUT_CONFIG.pins || {})[floor] || {};
  const defaultPins = PREDEFINED_PINS[floor] || {};
  const mergedPins = { ...defaultPins, ...savedPins };

  try {
    const r = await fetch("/api/heatflow");
    const result = await r.json();
    const showOverlay = document.getElementById("showHeatflowOverlay").checked;
    const showOffice  = document.getElementById("showOfficeZones").checked;

    drawHeatflowCanvas(result.devices, mergedPins, showOverlay, showOffice, floor);
    renderPins(result.devices, mergedPins);
  } catch (e) { console.error("Heatflow render failed:", e); }
}

function renderPins(devices, pins) {
  const layer = document.getElementById("pinLayer");
  layer.innerHTML = "";
  for (const d of devices) {
    const pos = pins[d.id];
    if (!pos) continue;
    const cat = d.category || "Normal";
    const pin = document.createElement("div");
    pin.className = "heatpin " + pinLevelClass(cat);
    pin.style.left = pos.x + "%";
    pin.style.top  = pos.y + "%";
    pin.title = `${d.name} · ${fmt(d.temp_c)} °C / HI ${fmt(d.hi_c)} °C`;
    pin.dataset.deviceId = d.id;
    // Show last 3 chars of device ID + HI
    const shortLast3 = d.short.slice(-3);
    pin.innerHTML = `<span class="pin-id">${shortLast3}</span>
      <span class="pin-hi">${fmt(d.hi_c, 0)}°</span>
      <div class="pin-tooltip">
        <strong>${d.name}</strong><br>
        Temp ${fmt(d.temp_c)} °C · RH ${fmt(d.humidity)}%<br>
        HI ${fmt(d.hi_c)} °C — ${cat}
      </div>`;
    attachPinDrag(pin);
    layer.appendChild(pin);
  }
}

function drawHeatflowCanvas(devs, pins, showHeat, showOffice, floor) {
  const canvas = document.getElementById("heatflowCanvas");
  const stage  = document.getElementById("floorplanStage");
  const img    = document.getElementById("floorplanImg");
  const w = stage.clientWidth;
  const h = (img.style.display !== "none" && img.clientHeight) ? img.clientHeight : stage.clientHeight;
  canvas.width  = w; canvas.height = h;
  canvas.style.width = w + "px"; canvas.style.height = h + "px";

  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, w, h);

  // 1. Draw A/C office zones (blue tint)
  if (showOffice) {
    const zones = OFFICE_ZONES[floor] || [];
    for (const zone of zones) {
      const zx = (zone.x / 100) * w;
      const zy = (zone.y / 100) * h;
      const zw = (zone.w / 100) * w;
      const zh = (zone.h / 100) * h;
      ctx.fillStyle = "rgba(147,197,253,0.28)";
      ctx.fillRect(zx, zy, zw, zh);
      ctx.strokeStyle = "rgba(59,130,246,0.45)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(zx, zy, zw, zh);
      ctx.setLineDash([]);
      ctx.font = "bold 10px " + FONT;
      ctx.fillStyle = "rgba(30,64,175,0.75)";
      ctx.fillText("❄ " + zone.label, zx + 4, zy + 14);
    }
  }

  // 2. Draw heat blobs at sensor positions, coloured by Heat Index
  if (!showHeat) return;

  ctx.globalCompositeOperation = "multiply";
  const blobR = Math.min(w, h) * 0.16;

  for (const d of devs) {
    const p = pins[d.id];
    if (!p) continue;
    const cx = (p.x / 100) * w;
    const cy = (p.y / 100) * h;
    const color = hiToColor(d.hi_c);
    const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, blobR);
    gradient.addColorStop(0,   color + "bb");
    gradient.addColorStop(0.45, color + "66");
    gradient.addColorStop(1,   color + "00");
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(cx, cy, blobR, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = "source-over";
}

function hiToColor(hi) {
  if (hi === null || hi === undefined) return "#94a3b8";
  if (hi < 27)  return "#3b82f6";  // Normal — cool blue
  if (hi < 33)  return "#fbbf24";  // Caution — amber
  if (hi < 40)  return "#f97316";  // Ext. Caution — orange
  if (hi < 52)  return "#dc2626";  // Danger — red
  return "#7f1d1d";                // Extreme Danger — dark red
}

function attachPinDrag(pin) {
  let dragging = false;
  pin.addEventListener("mousedown", (e) => {
    if (!EDIT_PIN_MODE) return;
    e.preventDefault(); dragging = true; pin.classList.add("dragging");
  });
  document.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    const stage = document.getElementById("floorplanStage");
    const rect  = stage.getBoundingClientRect();
    const xPct  = Math.max(0, Math.min(100, ((e.clientX - rect.left)  / rect.width)  * 100));
    const yPct  = Math.max(0, Math.min(100, ((e.clientY - rect.top)   / rect.height) * 100));
    pin.style.left = xPct + "%";
    pin.style.top  = yPct + "%";
    const floor = document.getElementById("floorSelect").value;
    if (!LAYOUT_CONFIG.pins[floor]) LAYOUT_CONFIG.pins[floor] = {};
    LAYOUT_CONFIG.pins[floor][pin.dataset.deviceId] = { x: xPct, y: yPct };
  });
  document.addEventListener("mouseup", () => {
    if (dragging) { dragging = false; pin.classList.remove("dragging"); renderHeatflow(); }
  });
}

document.getElementById("floorplanUpload").addEventListener("change", async (e) => {
  const file = e.target.files[0]; if (!file) return;
  const fd = new FormData(); fd.append("file", file); fd.append("kind", "floorplan");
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
document.getElementById("showOfficeZones").addEventListener("change", renderHeatflow);

document.getElementById("toggleEditPins").addEventListener("click", (e) => {
  EDIT_PIN_MODE = !EDIT_PIN_MODE;
  e.target.textContent = EDIT_PIN_MODE ? "Lock pins" : "Edit pin positions";
  e.target.classList.toggle("btn-primary",   EDIT_PIN_MODE);
  e.target.classList.toggle("btn-secondary", !EDIT_PIN_MODE);
});

document.getElementById("saveLayout").addEventListener("click", async () => {
  await saveLayoutConfig(); alert("Layout saved.");
});

document.getElementById("floorplanStage").addEventListener("click", (e) => {
  if (!EDIT_PIN_MODE) return;
  if (e.target.closest(".heatpin")) return;
  const did = document.getElementById("pinDeviceSelect").value;
  if (!did) return;
  const stage = document.getElementById("floorplanStage");
  const rect  = stage.getBoundingClientRect();
  const xPct  = ((e.clientX - rect.left) / rect.width)  * 100;
  const yPct  = ((e.clientY - rect.top)  / rect.height) * 100;
  const floor = document.getElementById("floorSelect").value;
  if (!LAYOUT_CONFIG.pins[floor]) LAYOUT_CONFIG.pins[floor] = {};
  LAYOUT_CONFIG.pins[floor][did] = { x: xPct, y: yPct };
  renderHeatflow();
});

/* ─────────────── MANUAL REFRESH ─────────────── */
document.getElementById("manualRefresh").addEventListener("click", async () => {
  await fetch("/api/refresh", { method: "POST" });
  await fetchLatest();
  refreshActivePanel();
});

window.addEventListener("resize", () => {
  const active = document.querySelector(".panel.active");
  if (!active) return;
  const name = active.dataset.panel;
  if (name === "heatflow") renderHeatflow();
  if (name === "heatmap")  renderHeatmapTab();
});

/* ─────────────── BOOTSTRAP ─────────────── */
async function bootstrap() {
  await loadLayoutConfig();
  await fetchLatest();
  setInterval(fetchLatest, REFRESH_MS);
  setInterval(() => {
    const active = document.querySelector(".panel.active");
    if (!active) return;
    const name = active.dataset.panel;
    if (name === "trends")   renderTrendsTab();
    if (name === "heatflow") renderHeatflow();
    if (name === "heatmap")  renderHeatmapTab();
  }, REFRESH_MS);
}

bootstrap();
