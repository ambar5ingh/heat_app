/* ═══════════════════════════════════════════════════════════════════════
   Heat Stress Monitor — client app
   Wind-driven heat flow animation + fixed Heat Index chart
   ═══════════════════════════════════════════════════════════════════════ */

const CONFIG     = window.HEATAPP_CONFIG;
const REFRESH_MS = CONFIG.refreshSeconds * 1000;
const DEVICES    = CONFIG.devices;
const FONT       = "Inter, Calibri, Segoe UI, Arial, sans-serif";

const CAT_FILL = {
  "Normal":"#3b82f6","Caution":"#fbbf24",
  "Extreme Caution":"#f97316","Danger":"#dc2626","Extreme Danger":"#7f1d1d",
};

const PL = {
  paper_bgcolor:"rgba(0,0,0,0)", plot_bgcolor:"#ffffff",
  font:{ family:FONT, color:"#1c1c1e", size:12 },
  margin:{ l:60, r:30, t:36, b:60 },
  xaxis:{ gridcolor:"#f0f0f0", linecolor:"#e0e0e0", automargin:true, zerolinecolor:"#e0e0e0" },
  yaxis:{ gridcolor:"#f0f0f0", linecolor:"#e0e0e0", automargin:true, zerolinecolor:"#e0e0e0" },
};

let LATEST_CACHE=null, HISTORY_CACHE={}, LAYOUT_CONFIG={floorplans:{},pins:{}};
let EDIT_PIN_MODE=false, DATE_FROM=null, DATE_TO=null;

/* ════ WIND DATA ════ */
let WIND = { speed:3.5, dir:225, temp:33.0, rh:55, updated:null };

const OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast?latitude=21.1702&longitude=72.8311&current=wind_speed_10m,wind_direction_10m,temperature_2m,relative_humidity_2m&wind_speed_unit=ms&timezone=Asia/Kolkata";

async function fetchWind() {
  try {
    const r = await fetch(OPEN_METEO_URL, { signal: AbortSignal.timeout(7000) });
    const d = await r.json();
    const c = d.current || {};
    WIND = { speed:c.wind_speed_10m??WIND.speed, dir:c.wind_direction_10m??WIND.dir,
             temp:c.temperature_2m??WIND.temp, rh:c.relative_humidity_2m??WIND.rh,
             updated:c.time||new Date().toISOString() };
  } catch(e) { console.warn("Wind fetch failed (using defaults):", e.message); }
  renderWindPanel();
}

function windDirText(deg) {
  const dirs=["N","NNE","NE","ENE","E","ESE","SE","SSE","S","SSW","SW","WSW","W","WNW","NW","NNW"];
  return dirs[Math.round(deg/22.5)%16];
}

function renderWindPanel() {
  const el=(id,v)=>{ const e=document.getElementById(id); if(e) e.textContent=v; };
  el("wSpeed", WIND.speed.toFixed(1)+" m/s");
  el("wDir",   windDirText(WIND.dir)+"  ("+Math.round(WIND.dir)+"°)");
  el("wTemp",  WIND.temp.toFixed(1)+" °C");
  el("wRH",    Math.round(WIND.rh)+" %");
  if (WIND.updated) {
    const d=new Date(WIND.updated.replace(" ","T"));
    const t=isNaN(d)?WIND.updated:d.toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"});
    el("wSource","Open-Meteo · Surat · "+t);
  }
}
document.getElementById("refreshWind")?.addEventListener("click", fetchWind);

/* ════ FLOOR CONFIG ════ */
const GATES = {
  ground:[
    {x:0.07, y:0.025,facing:0,  label:"Gate 1"}, {x:0.145,y:0.025,facing:0,  label:"Gate 2"},
    {x:0.37, y:0.025,facing:0,  label:"Gate 3"}, {x:0.575,y:0.025,facing:0,  label:"Gate 4"},
    {x:0.895,y:0.025,facing:0,  label:"Gate 5"}, {x:0.005,y:0.55, facing:270,label:"W Entry"},
    {x:0.995,y:0.55, facing:90, label:"E Entry"},{x:0.50, y:0.57, facing:0,  label:"M Entry"},
    {x:0.12, y:0.57, facing:0,  label:"M-W"},    {x:0.50, y:0.99, facing:180,label:"S Entry"},
  ],
  first:[
    {x:0.50,y:0.025,facing:0,  label:"N Opening"},{x:0.005,y:0.48,facing:270,label:"W Opening"},
    {x:0.50,y:0.67, facing:180,label:"S Ramp"},   {x:0.995,y:0.48,facing:90, label:"E Opening"},
  ],
  second:[
    {x:0.33,y:0.025,facing:0,  label:"N Opening"},{x:0.005,y:0.40,facing:270,label:"W Opening"},
    {x:0.50,y:0.54, facing:180,label:"Passage"},
  ],
};

const DEAD_ZONES = {
  ground:[
    {x:0.60,y:0.49,rx:0.10,ry:0.08,label:"Processing-2\n(heat trap)",   color:"#7f1d1d"},
    {x:0.25,y:0.73,rx:0.08,ry:0.07,label:"Dyeing Shed",                  color:"#b91c1c"},
    {x:0.62,y:0.71,rx:0.10,ry:0.06,label:"Long Jets zone",               color:"#c2410c"},
    {x:0.55,y:0.28,rx:0.07,ry:0.06,label:"Processing-3",                 color:"#b91c1c"},
  ],
  first:[
    {x:0.28,y:0.48,rx:0.09,ry:0.08,label:"Processing-2",  color:"#b91c1c"},
    {x:0.80,y:0.55,rx:0.09,ry:0.07,label:"Stenter/Jet",   color:"#c2410c"},
  ],
  second:[
    {x:0.14,y:0.38,rx:0.09,ry:0.08,label:"Screen\nProcessing",color:"#b91c1c"},
    {x:0.30,y:0.55,rx:0.08,ry:0.06,label:"Printing Tables",   color:"#c2410c"},
  ],
};

const OFFICE_ZONES = {
  ground:[
    {x:0.715,y:0.01,w:0.115,h:0.085,label:"HR Office"},
    {x:0.87, y:0.01,w:0.11, h:0.085,label:"Security Office"},
    {x:0.18, y:0.01,w:0.075,h:0.08, label:"Guard Room"},
    {x:0.22, y:0.12,w:0.14, h:0.10, label:"Old Office"},
  ],
  first:[
    {x:0.02, y:0.22,w:0.23,h:0.22,label:"FF Old Office"},
    {x:0.785,y:0.16,w:0.14,h:0.14,label:"Master Cabin"},
    {x:0.805,y:0.02,w:0.12,h:0.13,label:"Design Cabin"},
  ],
  second:[
    {x:0.645,y:0.625,w:0.32,h:0.23,label:"Mezzanine Office"},
    {x:0.755,y:0.01, w:0.22,h:0.14,label:"Color Kitchen"},
  ],
};

const PREDEFINED_PINS = {
  ground:{
    "AIROWL_2BA61C":{x:14.5,y:43.5},"AIROWL_2BA554":{x:60.5,y:50.0},
    "AIROWL_2BA298":{x:60.0,y:67.0},"AIROWL_2BA640":{x:27.0,y:73.5},
    "AIROWL_2D66E4":{x:21.5,y:7.5},
  },
  first:{
    "AIROWL_2BA578":{x:27.0,y:52.0},"AIROWL_2BA558":{x:49.5,y:60.5},
    "AIROWL_2BA64C":{x:84.5,y:63.0},"AIROWL_2BA4CC":{x:80.5,y:52.5},
    "AIROWL_2BA680":{x:83.5,y:26.0},
  },
  second:{
    "AIROWL_2BA478":{x:21.5,y:39.5},"AIROWL_2BA650":{x:14.5,y:49.5},
    "AIROWL_2BA534":{x:44.0,y:52.5},"AIROWL_2BA544":{x:82.5,y:32.5},
  },
};

const FLOOR_MAPS = {ground:"/static/floorplans/Ground_Floor.jpg",first:"/static/floorplans/First_Floor.jpg",second:"/static/floorplans/Second_Floor.jpg"};

/* ════ PARTICLE SYSTEM ════ */
const MAX_PARTICLES=500;
let particles=[], animRunning=false, animFrameId=null, animSpeedMult=1.0, spawnTick=0;

class HeatParticle {
  constructor(gate,W,H) {
    this.x=(gate.x+(Math.random()-.5)*0.04)*W;
    this.y=(gate.y+(Math.random()-.5)*0.04)*H;
    const toRad=((WIND.dir+180)%360)*Math.PI/180;
    const spd=Math.min(WIND.speed,10)*0.28+0.6;
    this.vx=Math.sin(toRad)*spd+(Math.random()-.5)*0.5;
    this.vy=-Math.cos(toRad)*spd+(Math.random()-.5)*0.5;
    this.heat=0.05; this.alpha=0.55+Math.random()*0.35;
    this.age=0; this.maxAge=150+Math.random()*100;
    this.r=2+Math.random()*2.5; this.W=W; this.H=H;
  }
  update(sensors,deadZones) {
    this.x+=this.vx*animSpeedMult; this.y+=this.vy*animSpeedMult;
    this.age+=animSpeedMult;
    for(const s of sensors){
      const dx=this.x-s.cx,dy=this.y-s.cy,d=Math.hypot(dx,dy);
      if(d<s.radius&&d>0){
        const inf=(1-d/s.radius)*0.035*s.hiNorm;
        this.heat=Math.min(1,this.heat+inf);
        const a=Math.atan2(dy,dx),push=(1-d/s.radius)*0.08;
        this.vx+=Math.cos(a)*push*0.3; this.vy-=s.hiNorm*push*0.15;
      }
    }
    for(const dz of deadZones){
      const nx=this.x/this.W,ny=this.y/this.H;
      const nd=Math.sqrt(((nx-dz.x)/dz.rx)**2+((ny-dz.y)/dz.ry)**2);
      if(nd<1){const f=0.88+0.1*nd;this.vx*=f;this.vy*=f;this.heat=Math.min(1,this.heat+0.008);}
    }
    this.vx*=0.998; this.vy*=0.998;
    const lp=this.age/this.maxAge;
    if(lp>0.75) this.alpha=Math.max(0,0.9*(1-(lp-0.75)/0.25));
    return this.age<this.maxAge&&this.x>-10&&this.x<this.W+10&&this.y>-10&&this.y<this.H+10;
  }
  draw(ctx){
    ctx.globalAlpha=this.alpha;
    ctx.beginPath(); ctx.arc(this.x,this.y,this.r,0,Math.PI*2);
    ctx.fillStyle=particleColor(this.heat); ctx.fill(); ctx.globalAlpha=1;
  }
}

function particleColor(t){
  if(t<0.2){const k=t/0.2;return`rgb(${Math.round(100+k*80)},${Math.round(180+k*20)},255)`;}
  if(t<0.45){const k=(t-0.2)/0.25;return`rgb(${Math.round(180+k*60)},${Math.round(200-k*70)},${Math.round(255-k*180)})`;}
  if(t<0.7){const k=(t-0.45)/0.25;return`rgb(255,${Math.round(130-k*100)},${Math.round(75-k*60)})`;}
  const k=(t-0.7)/0.3;return`rgb(${Math.round(255-k*55)},${Math.round(30-k*20)},10)`;
}

function hiNorm(hi){return!hi?0:Math.max(0,Math.min(1,(hi-25)/65));}

function buildSensors(floor,W,H){
  if(!LATEST_CACHE)return[];
  const pins={...PREDEFINED_PINS[floor],...((LAYOUT_CONFIG.pins||{})[floor]||{})};
  return LATEST_CACHE.devices.filter(d=>d.status==="ok"&&pins[d.id]).map(d=>{
    const p=pins[d.id];
    return{cx:p.x/100*W,cy:p.y/100*H,radius:Math.min(W,H)*0.13,hiNorm:hiNorm(d.hi_c),hi_c:d.hi_c||0,name:d.name,short:d.short};
  });
}

function gateAct(gate){return Math.max(0,Math.cos((WIND.dir-gate.facing)*Math.PI/180));}

function pickGate(gates){
  const acts=gates.map(g=>gateAct(g));
  const total=acts.reduce((a,b)=>a+b,0);
  if(total<=0)return gates[0];
  let rand=Math.random()*total;
  for(let i=0;i<gates.length;i++){rand-=acts[i];if(rand<=0)return gates[i];}
  return gates[0];
}

function animLoop(){
  if(!animRunning)return;
  const canvas=document.getElementById("heatflowCanvas");
  if(!canvas){animFrameId=requestAnimationFrame(animLoop);return;}
  const ctx=canvas.getContext("2d"),W=canvas.width,H=canvas.height;
  if(!W||!H){animFrameId=requestAnimationFrame(animLoop);return;}

  const floor=document.getElementById("floorSelect")?.value||"ground";
  const gates=GATES[floor]||[];
  const deadZones=DEAD_ZONES[floor]||[];
  const sensors=buildSensors(floor,W,H);
  const showP=document.getElementById("showParticles")?.checked??true;
  const showB=document.getElementById("showHeatBlobs")?.checked??true;

  ctx.clearRect(0,0,W,H);
  if(document.getElementById("showOfficeZones")?.checked) drawOfficeZones(ctx,floor,W,H);
  if(showB) drawHeatBlobs(ctx,sensors);
  if(document.getElementById("showDeadZones")?.checked) drawDeadZones(ctx,deadZones,W,H);

  if(showP&&gates.length){
    spawnTick++;
    const rate=Math.max(1,Math.round(3/animSpeedMult));
    if(spawnTick%rate===0&&particles.length<MAX_PARTICLES){
      const g=pickGate(gates);
      if(gateAct(g)>0.02){
        particles.push(new HeatParticle(g,W,H));
        if(gateAct(g)>0.6&&particles.length<MAX_PARTICLES-2) particles.push(new HeatParticle(g,W,H));
      }
    }
    particles=particles.filter(p=>{const alive=p.update(sensors,deadZones);if(alive)p.draw(ctx);return alive;});
  }

  if(document.getElementById("showGates")?.checked) drawGates(ctx,gates,W,H);
  drawWindRose(ctx,W,H);
  animFrameId=requestAnimationFrame(animLoop);
}

function drawOfficeZones(ctx,floor,W,H){
  for(const z of(OFFICE_ZONES[floor]||[])){
    const x=z.x*W,y=z.y*H,zw=z.w*W,zh=z.h*H;
    ctx.fillStyle="rgba(147,197,253,0.22)";ctx.fillRect(x,y,zw,zh);
    ctx.strokeStyle="rgba(59,130,246,0.5)";ctx.lineWidth=1.5;
    ctx.setLineDash([5,4]);ctx.strokeRect(x,y,zw,zh);ctx.setLineDash([]);
    ctx.fillStyle="rgba(30,64,175,0.65)";ctx.font="bold 10px "+FONT;
    ctx.textAlign="left";ctx.fillText("❄ "+z.label,x+4,y+14);
  }
}

function drawHeatBlobs(ctx,sensors){
  ctx.save(); ctx.globalCompositeOperation="multiply";
  for(const s of sensors){
    if(s.hiNorm<=0)continue;
    const r=s.radius*1.4;
    const col=s.hiNorm<0.3?["rgba(251,191,36,0.7)","rgba(251,191,36,0.35)","rgba(251,191,36,0)"]:
               s.hiNorm<0.6?["rgba(249,115,22,0.75)","rgba(249,115,22,0.38)","rgba(249,115,22,0)"]:
               s.hiNorm<0.85?["rgba(220,38,38,0.8)","rgba(220,38,38,0.4)","rgba(220,38,38,0)"]:
               ["rgba(127,29,29,0.85)","rgba(127,29,29,0.42)","rgba(127,29,29,0)"];
    const g=ctx.createRadialGradient(s.cx,s.cy,0,s.cx,s.cy,r);
    g.addColorStop(0,col[0]);g.addColorStop(0.45,col[1]);g.addColorStop(1,col[2]);
    ctx.fillStyle=g;ctx.beginPath();ctx.ellipse(s.cx,s.cy,r,r*0.85,0,0,Math.PI*2);ctx.fill();
  }
  ctx.globalCompositeOperation="source-over";ctx.restore();
}

function drawDeadZones(ctx,deadZones,W,H){
  for(const dz of deadZones){
    ctx.save();ctx.setLineDash([6,4]);
    ctx.strokeStyle=dz.color+"aa";ctx.lineWidth=1.8;
    ctx.beginPath();ctx.ellipse(dz.x*W,dz.y*H,dz.rx*W,dz.ry*H,0,0,Math.PI*2);ctx.stroke();
    ctx.setLineDash([]);ctx.globalAlpha=0.12;ctx.fillStyle=dz.color;ctx.fill();ctx.globalAlpha=1;
    ctx.fillStyle=dz.color;ctx.font="bold 9px "+FONT;ctx.textAlign="center";
    dz.label.split("\n").forEach((ln,i)=>ctx.fillText(ln,dz.x*W,dz.y*H+3+i*11));
    ctx.restore();
  }
}

function drawGates(ctx,gates,W,H){
  const toRad=((WIND.dir+180)%360)*Math.PI/180;
  const vx=Math.sin(toRad),vy=-Math.cos(toRad);
  for(const g of gates){
    const act=gateAct(g),cx=g.x*W,cy=g.y*H;
    const len=20+act*20,col=act>0.5?"#22d3ee":act>0.1?"#86efac":"#94a3b8";
    ctx.save();ctx.strokeStyle=col;ctx.lineWidth=act>0.5?2.5:1.5;
    ctx.globalAlpha=0.4+act*0.6;ctx.setLineDash(act>0.3?[]:[3,3]);
    ctx.beginPath();ctx.moveTo(cx,cy);ctx.lineTo(cx+vx*len,cy+vy*len);ctx.stroke();
    ctx.setLineDash([]);
    if(act>0.05){
      const ex=cx+vx*len,ey=cy+vy*len,a=Math.atan2(vy,vx);
      ctx.fillStyle=col;ctx.beginPath();
      ctx.moveTo(ex,ey);ctx.lineTo(ex-Math.cos(a-.45)*7,ey-Math.sin(a-.45)*7);
      ctx.lineTo(ex-Math.cos(a+.45)*7,ey-Math.sin(a+.45)*7);ctx.closePath();ctx.fill();
    }
    ctx.fillStyle=col;ctx.font="bold 9px "+FONT;ctx.textAlign="center";
    ctx.globalAlpha=0.6+act*0.4;ctx.fillText(g.label,cx,cy-8);
    ctx.restore();
  }
}

function drawWindRose(ctx,W,H){
  const cx=W-68,cy=68,R=40;ctx.save();
  ctx.globalAlpha=0.88;ctx.fillStyle="rgba(15,23,42,0.8)";
  ctx.beginPath();ctx.arc(cx,cy,R+10,0,Math.PI*2);ctx.fill();
  ctx.strokeStyle="rgba(255,255,255,0.2)";ctx.lineWidth=0.5;
  for(let a=0;a<360;a+=45){const r=a%90===0?R+6:R+3,rad=a*Math.PI/180;ctx.beginPath();ctx.moveTo(cx+Math.sin(rad)*R,cy-Math.cos(rad)*R);ctx.lineTo(cx+Math.sin(rad)*r,cy-Math.cos(rad)*r);ctx.stroke();}
  ctx.globalAlpha=1;ctx.font="bold 9px "+FONT;ctx.fillStyle="rgba(255,255,255,0.75)";
  ctx.textAlign="center";ctx.fillText("N",cx,cy-R-2);ctx.fillText("S",cx,cy+R+11);
  ctx.textAlign="left";ctx.fillText("E",cx+R+4,cy+3);ctx.textAlign="right";ctx.fillText("W",cx-R-4,cy+3);
  const fromRad=WIND.dir*Math.PI/180;
  ctx.globalAlpha=0.85;ctx.fillStyle="#f97316";ctx.beginPath();ctx.moveTo(cx,cy);
  ctx.arc(cx,cy,R-4,fromRad-Math.PI/2-0.28,fromRad-Math.PI/2+0.28);ctx.closePath();ctx.fill();
  const toRad2=((WIND.dir+180)%360)*Math.PI/180;
  const ax=cx+Math.sin(toRad2)*(R-8),ay=cy-Math.cos(toRad2)*(R-8);
  ctx.strokeStyle="#22d3ee";ctx.lineWidth=2;ctx.globalAlpha=0.9;
  ctx.beginPath();ctx.moveTo(cx,cy);ctx.lineTo(ax,ay);ctx.stroke();
  const aa=Math.atan2(ay-cy,ax-cx);ctx.fillStyle="#22d3ee";ctx.beginPath();
  ctx.moveTo(ax,ay);ctx.lineTo(ax-Math.cos(aa-.45)*9,ay-Math.sin(aa-.45)*9);
  ctx.lineTo(ax-Math.cos(aa+.45)*9,ay-Math.sin(aa+.45)*9);ctx.closePath();ctx.fill();
  ctx.globalAlpha=1;ctx.fillStyle="#fff";ctx.font="700 11px "+FONT;ctx.textAlign="center";
  ctx.fillText(WIND.speed.toFixed(1),cx,cy+3);ctx.font="9px "+FONT;ctx.fillStyle="rgba(255,255,255,0.6)";
  ctx.fillText("m/s",cx,cy+14);ctx.font="bold 9px "+FONT;ctx.fillStyle="#f97316";
  ctx.fillText("From "+windDirText(WIND.dir),cx,cy+R+22);ctx.restore();
}

function startAnimation(){
  animRunning=true;particles=[];spawnTick=0;
  const btn=document.getElementById("animToggle");
  if(btn){btn.innerHTML='<svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor"><rect x="2" y="1" width="4" height="12"/><rect x="8" y="1" width="4" height="12"/></svg> Pause';btn.classList.replace("anim-play","anim-pause");}
  animLoop();
}
function stopAnimation(){
  animRunning=false;if(animFrameId){cancelAnimationFrame(animFrameId);animFrameId=null;}
  const btn=document.getElementById("animToggle");
  if(btn){btn.innerHTML='<svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor"><polygon points="3,1 13,7 3,13"/></svg> Play heat flow';btn.classList.replace("anim-pause","anim-play");}
}

document.getElementById("animToggle")?.addEventListener("click",()=>animRunning?stopAnimation():startAnimation());
document.getElementById("animSpeed")?.addEventListener("input",e=>{
  animSpeedMult=parseFloat(e.target.value);
  const el=document.getElementById("animSpeedLabel");if(el)el.textContent=animSpeedMult+"×";
});

/* ════ SIDEBAR ════ */
const sidebar=document.getElementById("sidebar"),pageRight=document.getElementById("pageRight");
const toggleBtn=document.getElementById("sidebarToggle"),toggleIcon=document.getElementById("toggleIcon");
toggleBtn?.addEventListener("click",()=>{
  const c=sidebar.classList.toggle("collapsed");
  pageRight.classList.toggle("sidebar-collapsed",c);
  toggleIcon.innerHTML=c?'<polyline points="7,5 13,10 7,15"/>':"<polyline points='13,5 7,10 13,15'/>";
});

document.querySelectorAll(".nav-item").forEach(btn=>{
  btn.addEventListener("click",()=>{
    document.querySelectorAll(".nav-item").forEach(b=>b.classList.remove("active"));
    document.querySelectorAll(".panel").forEach(p=>p.classList.remove("active"));
    btn.classList.add("active");
    const t=btn.dataset.tab;
    document.querySelector(`.panel[data-panel="${t}"]`)?.classList.add("active");
    if(t==="heatmap")  renderHeatmapTab();
    if(t==="trends")   renderTrendsTab();
    if(t==="hindex")   renderHeatIndexRef();
    if(t==="analysis") runAnalysis();
    if(t==="heatflow") initHeatflow();
  });
});

/* ════ DATE RANGE ════ */
document.getElementById("applyDateRange")?.addEventListener("click",()=>{
  const f=document.getElementById("dateFrom").value,t=document.getElementById("dateTo").value;
  if(f&&t&&f<=t){DATE_FROM=f;DATE_TO=t;refreshActive();}
});
document.getElementById("clearDateRange")?.addEventListener("click",()=>{
  DATE_FROM=DATE_TO=null;
  document.getElementById("dateFrom").value="";document.getElementById("dateTo").value="";
  refreshActive();
});
function refreshActive(){
  const p=document.querySelector(".panel.active")?.dataset.panel;
  if(p==="trends")renderTrendsTab();if(p==="heatmap")renderHeatmapTab();if(p==="analysis")runAnalysis();
}
function historyUrl(did,hours=168){
  if(DATE_FROM&&DATE_TO)return`/api/history/${did}?from_date=${DATE_FROM}&to_date=${DATE_TO}`;
  return`/api/history/${did}?hours=${hours}`;
}
function analysisUrl(){
  const period=document.getElementById("analysisPeriod").value;
  if(DATE_FROM&&DATE_TO)return`/api/analysis?from_date=${DATE_FROM}&to_date=${DATE_TO}`;
  return`/api/analysis?period=${period}`;
}

/* ════ UTILS ════ */
function fmt(n,d=1){if(n===null||n===undefined||Number.isNaN(Number(n)))return"—";return Number(n).toFixed(d);}
function fmtDT(iso){if(!iso)return"—";const d=new Date(iso);return d.toLocaleString("en-IN",{day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"});}
function valueClass(cat){if(cat==="Normal")return"v-safe";if(cat==="Caution")return"v-caution";if(cat==="Extreme Caution")return"v-danger";return"v-extreme";}
function badgeClass(cat){if(cat==="Normal")return"badge-safe";if(cat==="Caution")return"badge-caution";if(cat==="Extreme Caution")return"badge-danger";return"badge-extreme";}
function pinLevelClass(cat){if(cat==="Normal")return"l-safe";if(cat==="Caution")return"l-caution";if(cat==="Extreme Caution")return"l-danger";return"l-extreme";}
function catFromHI(hi){if(!hi)return"Normal";if(hi<27)return"Normal";if(hi<33)return"Caution";if(hi<40)return"Extreme Caution";if(hi<52)return"Danger";return"Extreme Danger";}

/* ════ LAYOUT CONFIG ════ */
async function loadLayoutConfig(){try{const r=await fetch("/api/config");LAYOUT_CONFIG=await r.json();}catch(e){}}
async function saveLayoutConfig(){try{await fetch("/api/config",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(LAYOUT_CONFIG)});}catch(e){}}

/* ════ LATEST READINGS ════ */
async function fetchLatest(){
  try{
    const r=await fetch("/api/latest");LATEST_CACHE=await r.json();
    renderOverview();populateDeviceSelectors();
    document.getElementById("lastUpdated").textContent="Updated: "+fmtDT(LATEST_CACHE.updated_at);
    if(document.querySelector(".panel.active")?.dataset.panel==="heatmap")renderHeatmapTab();
  }catch(e){console.error("fetchLatest:",e);}
}

function renderOverview(){
  if(!LATEST_CACHE)return;
  const devs=LATEST_CACHE.devices.filter(d=>d.status==="ok");if(!devs.length)return;
  const avgT=devs.reduce((s,d)=>s+d.temp_c,0)/devs.length;
  const avgH=devs.reduce((s,d)=>s+d.humidity,0)/devs.length;
  const avgHI=devs.reduce((s,d)=>s+(d.hi_c||0),0)/devs.length;
  const peak=devs.reduce((m,d)=>(d.hi_c||0)>(m.hi_c||0)?d:m,devs[0]);
  const pc=peak.category||"Normal";
  document.getElementById("kpiAvgTemp").innerHTML=`<div class="kpi-label">Avg. Temperature</div><div class="kpi-value ${avgT>35?"v-danger":avgT>30?"v-caution":"v-safe"}">${fmt(avgT)} °C</div><div class="kpi-sub">${devs.length} active sensors</div>`;
  document.getElementById("kpiAvgHum").innerHTML=`<div class="kpi-label">Avg. Relative Humidity</div><div class="kpi-value v-caution">${fmt(avgH)} %</div><div class="kpi-sub">Indoor RH</div>`;
  document.getElementById("kpiAvgHI").innerHTML=`<div class="kpi-label">Avg. Heat Index</div><div class="kpi-value ${valueClass(catFromHI(avgHI))}">${fmt(avgHI)} °C</div><div class="kpi-sub">Apparent temperature</div>`;
  document.getElementById("kpiPeakHI").innerHTML=`<div class="kpi-label">Peak Heat Index</div><div class="kpi-value ${valueClass(pc)}">${fmt(peak.hi_c)} °C</div><div class="kpi-sub">${peak.name} &nbsp;<span class="badge ${badgeClass(pc)}">${pc}</span></div>`;
  const tbody=document.querySelector("#readingsTable tbody");
  if(tbody){tbody.innerHTML="";for(const d of LATEST_CACHE.devices){if(d.status!=="ok")continue;const cat=d.category||"—";tbody.insertAdjacentHTML("beforeend",`<tr><td><code>${d.short}</code></td><td>${d.name}</td><td>${d.zone}</td><td>${fmt(d.temp_c)}</td><td>${fmt(d.humidity)}</td><td><strong>${fmt(d.hi_c)}</strong></td><td><span class="badge ${badgeClass(cat)}">${cat}</span></td></tr>`);}}
  const alerts=document.getElementById("alertsContainer");
  if(alerts){alerts.innerHTML="";let cnt=0;for(const d of LATEST_CACHE.devices){if(d.status!=="ok"||!d.hi_c||d.hi_c<33)continue;const cat=d.category||"—";alerts.insertAdjacentHTML("beforeend",`<div class="${d.hi_c>=52?"alert-box extreme":"alert-box"}"><strong>${d.name}</strong> (${d.short}) — HI <strong>${fmt(d.hi_c)} °C</strong> <span class="badge ${badgeClass(cat)}">${cat}</span></div>`);cnt++;}if(!cnt)alerts.innerHTML='<div class="alert-success">✓ No devices exceeding Caution (33 °C HI).</div>';}
  renderDevicesTab();
}

function populateDeviceSelectors(){
  const opts=Object.entries(DEVICES).map(([id,info])=>`<option value="${id}">${info.short} — ${info.name}</option>`).join("");
  ["trendDevice","exportDevice","pinDeviceSelect"].forEach(selId=>{const sel=document.getElementById(selId);if(sel&&!sel.dataset.populated){sel.innerHTML=opts;sel.dataset.populated="1";}});
}

/* ════ HEAT MAP ════ */
function renderHeatmapTab(){
  if(!LATEST_CACHE){setTimeout(renderHeatmapTab,500);return;}
  const devs=LATEST_CACHE.devices.filter(d=>d.status==="ok");if(!devs.length)return;
  devs.sort((a,b)=>(b.hi_c||0)-(a.hi_c||0));
  const CATS=["Normal","Caution","Extreme Caution","Danger","Extreme Danger"];
  const traces=CATS.flatMap(cat=>{
    const cd=devs.filter(d=>d.category===cat);if(!cd.length)return[];
    return[{type:"bar",name:cat,x:cd.map(d=>d.name),y:cd.map(d=>d.hi_c||0),
      marker:{color:CAT_FILL[cat],line:{color:"rgba(0,0,0,0.12)",width:0.5}},
      text:cd.map(d=>fmt(d.hi_c)+"°"),textposition:"outside",textfont:{size:10,color:"#333"},
      hovertemplate:"<b>%{x}</b><br>HI: %{y:.1f} °C<br>"+cat+"<extra></extra>"}];
  });
  const maxHI=Math.max(...devs.map(d=>d.hi_c||0),60);
  Plotly.newPlot("chartHeatBars",traces,{...PL,barmode:"group",height:500,margin:{l:60,r:20,t:30,b:175},
    xaxis:{...PL.xaxis,tickangle:-45,tickfont:{size:9},automargin:true},
    yaxis:{...PL.yaxis,title:"Heat Index (°C)",range:[0,maxHI*1.16]},
    shapes:[{type:"line",xref:"paper",x0:0,x1:1,y0:27,y1:27,line:{color:"#78350f",width:1,dash:"dot"}},{type:"line",xref:"paper",x0:0,x1:1,y0:33,y1:33,line:{color:"#c2410c",width:1,dash:"dot"}},{type:"line",xref:"paper",x0:0,x1:1,y0:40,y1:40,line:{color:"#dc2626",width:1.5,dash:"dot"}},{type:"line",xref:"paper",x0:0,x1:1,y0:52,y1:52,line:{color:"#7f1d1d",width:2,dash:"dash"}}],
    annotations:[{x:1,xref:"paper",y:27,text:"Caution 27°C",showarrow:false,xanchor:"right",font:{size:9,color:"#78350f"},bgcolor:"rgba(255,255,255,0.8)"},{x:1,xref:"paper",y:33,text:"Ext.Caution 33°C",showarrow:false,xanchor:"right",font:{size:9,color:"#c2410c"},bgcolor:"rgba(255,255,255,0.8)"},{x:1,xref:"paper",y:40,text:"Danger 40°C",showarrow:false,xanchor:"right",font:{size:9,color:"#dc2626"},bgcolor:"rgba(255,255,255,0.8)"},{x:1,xref:"paper",y:52,text:"Ext.Danger 52°C",showarrow:false,xanchor:"right",font:{size:9,color:"#7f1d1d"},bgcolor:"rgba(255,255,255,0.8)"}],
    showlegend:true,legend:{orientation:"h",y:1.09,font:{size:11}}},{responsive:true,displayModeBar:false});
  Plotly.newPlot("chartTempHum",[
    {type:"bar",name:"Temperature (°C)",x:devs.map(d=>d.name),y:devs.map(d=>d.temp_c),marker:{color:"#e8681c"},text:devs.map(d=>fmt(d.temp_c)+"°"),textposition:"outside",textfont:{size:9},hovertemplate:"<b>%{x}</b><br>%{y:.1f} °C<extra></extra>"},
    {type:"bar",name:"Rel. Humidity (%)",x:devs.map(d=>d.name),y:devs.map(d=>d.humidity),marker:{color:"#3b82f6"},text:devs.map(d=>fmt(d.humidity)+"%"),textposition:"outside",textfont:{size:9},hovertemplate:"<b>%{x}</b><br>%{y:.1f}%<extra></extra>"},
  ],{...PL,barmode:"group",height:420,margin:{l:60,r:20,t:30,b:175},
    xaxis:{...PL.xaxis,tickangle:-45,tickfont:{size:9}},yaxis:{...PL.yaxis,title:"Value",rangemode:"tozero"},
    legend:{orientation:"h",y:1.09}},{responsive:true,displayModeBar:false});
}

/* ════ TRENDS ════ */
async function renderTrendsTab(){
  const did=document.getElementById("trendDevice").value;
  const hours=document.getElementById("trendHours").value;
  if(!did)return;
  try{
    const r=await fetch(historyUrl(did,hours));const result=await r.json();
    HISTORY_CACHE[did]=result;const data=result.data||[];if(!data.length)return;
    const times=data.map(d=>d.time),temps=data.map(d=>d.temp_c),hums=data.map(d=>d.humidity),his=data.map(d=>d.hi_c);
    const base={mode:"lines",hovertemplate:"%{x|%d %b %H:%M}<br>%{y:.1f}<extra></extra>"};
    Plotly.newPlot("chartTrendTemp",[{...base,x:times,y:temps,name:"Temp (°C)",line:{color:"#e8681c",width:2},fill:"tozeroy",fillcolor:"rgba(232,104,28,0.08)"}],{...PL,height:200,margin:{l:56,r:16,t:16,b:40},yaxis:{...PL.yaxis,title:"Temp (°C)"},showlegend:false},{responsive:true,displayModeBar:false});
    Plotly.newPlot("chartTrendHum",[{...base,x:times,y:hums,name:"RH (%)",line:{color:"#3b82f6",width:2},fill:"tozeroy",fillcolor:"rgba(59,130,246,0.08)"}],{...PL,height:200,margin:{l:56,r:16,t:16,b:40},yaxis:{...PL.yaxis,title:"RH (%)"},showlegend:false},{responsive:true,displayModeBar:false});
    renderHIChart(times,his);
    const s=result.stats||{};
    document.getElementById("trendStats").innerHTML=`<div class="kpi-card"><div class="kpi-label">Min Temp</div><div class="kpi-value">${fmt(s.min_temp)} °C</div></div><div class="kpi-card"><div class="kpi-label">Max Temp</div><div class="kpi-value v-danger">${fmt(s.max_temp)} °C</div></div><div class="kpi-card"><div class="kpi-label">Avg Temp</div><div class="kpi-value v-caution">${fmt(s.avg_temp)} °C</div></div><div class="kpi-card"><div class="kpi-label">Max HI</div><div class="kpi-value v-extreme">${fmt(s.max_hi)} °C</div></div><div class="kpi-card"><div class="kpi-label">Avg HI</div><div class="kpi-value v-danger">${fmt(s.avg_hi)} °C</div></div>`;
  }catch(e){console.error("renderTrendsTab:",e);}
  await renderMultiDevice(hours);
}

/* ─ HEAT INDEX CHART FIX ─ */
function renderHIChart(times,his){
  const el=document.getElementById("chartTrendHI");if(!el)return;
  el.style.minHeight="260px";
  const valid=his.filter(v=>v!==null&&v!==undefined&&!isNaN(Number(v)));
  if(!valid.length){
    el.innerHTML='<div style="display:flex;align-items:center;justify-content:center;height:260px;color:#9ca3af;font-size:13px">Heat Index not available for this period — check sensor connectivity</div>';
    return;
  }
  const maxHI=Math.max(...valid),minHI=Math.min(...valid);
  const pad=Math.max((maxHI-minHI)*0.12,4);
  const yMax=maxHI+pad,yMin=Math.max(0,minHI-pad);
  const mc=his.map(v=>!v||isNaN(v)?"#94a3b8":v>=52?"#7f1d1d":v>=40?"#dc2626":v>=33?"#f97316":v>=27?"#fbbf24":"#3b82f6");
  const bds=[{y0:52,y1:yMax,c:"rgba(127,29,29,0.07)"},{y0:40,y1:52,c:"rgba(220,38,38,0.07)"},{y0:33,y1:40,c:"rgba(249,115,22,0.07)"},{y0:27,y1:33,c:"rgba(251,191,36,0.07)"},{y0:yMin,y1:27,c:"rgba(59,130,246,0.06)"}].filter(b=>b.y1>yMin&&b.y0<yMax);
  const shapes=[
    ...bds.map(b=>({type:"rect",xref:"paper",x0:0,x1:1,y0:Math.max(b.y0,yMin),y1:Math.min(b.y1,yMax),fillcolor:b.c,line:{width:0}})),
    {type:"line",xref:"paper",x0:0,x1:1,y0:52,y1:52,line:{color:"#7f1d1d",width:1.5,dash:"dash"}},
    {type:"line",xref:"paper",x0:0,x1:1,y0:40,y1:40,line:{color:"#dc2626",width:1,dash:"dot"}},
    {type:"line",xref:"paper",x0:0,x1:1,y0:33,y1:33,line:{color:"#f97316",width:1,dash:"dot"}},
    {type:"line",xref:"paper",x0:0,x1:1,y0:27,y1:27,line:{color:"#fbbf24",width:1,dash:"dot"}},
  ].filter(s=>!s.y0||(s.y0>=yMin&&s.y0<=yMax));
  Plotly.newPlot("chartTrendHI",[{
    x:times,y:his,mode:"lines+markers",name:"Heat Index (°C)",
    line:{color:"#dc2626",width:2.5,shape:"spline"},
    marker:{color:mc,size:5,line:{color:"rgba(255,255,255,0.6)",width:1}},
    connectgaps:true,
    hovertemplate:"<b>%{x|%d %b %H:%M}</b><br>Heat Index: <b>%{y:.1f} °C</b><extra></extra>",
  }],{...PL,height:260,margin:{l:60,r:120,t:16,b:50},
    yaxis:{...PL.yaxis,title:"Heat Index (°C)",range:[yMin,yMax]},
    shapes,showlegend:false,
    annotations:[
      {x:1,xref:"paper",y:52,text:"Ext. Danger",showarrow:false,xanchor:"left",xshift:5,font:{size:9,color:"#7f1d1d"},bgcolor:"rgba(255,255,255,0.85)"},
      {x:1,xref:"paper",y:40,text:"Danger",showarrow:false,xanchor:"left",xshift:5,font:{size:9,color:"#dc2626"},bgcolor:"rgba(255,255,255,0.85)"},
      {x:1,xref:"paper",y:33,text:"Ext. Caution",showarrow:false,xanchor:"left",xshift:5,font:{size:9,color:"#f97316"},bgcolor:"rgba(255,255,255,0.85)"},
      {x:1,xref:"paper",y:27,text:"Caution",showarrow:false,xanchor:"left",xshift:5,font:{size:9,color:"#ca8a04"},bgcolor:"rgba(255,255,255,0.85)"},
    ].filter(a=>a.y>=yMin&&a.y<=yMax),
  },{responsive:true,displayModeBar:false});
}

async function renderMultiDevice(hours){
  const ids=Object.keys(DEVICES);
  const palette=["#e8681c","#dc2626","#3b82f6","#16a34a","#9333ea","#0891b2","#db2777","#65a30d","#ca8a04","#7c3aed","#0369a1","#be123c","#15803d","#a16207"];
  const traces=[];
  await Promise.all(ids.map(async(did,i)=>{
    try{
      const url=DATE_FROM&&DATE_TO?historyUrl(did):`/api/history/${did}?hours=${hours}`;
      const r=await fetch(url);const res=await r.json();
      if(!res.data?.length)return;
      const vals=res.data.map(d=>d.hi_c);
      if(!vals.some(v=>v!==null))return;
      traces.push({x:res.data.map(d=>d.time),y:vals,mode:"lines",name:DEVICES[did].name,line:{color:palette[i%palette.length],width:1.5},connectgaps:true,hovertemplate:"<b>"+DEVICES[did].name+"</b><br>%{x|%d %b %H:%M}<br>HI: %{y:.1f} °C<extra></extra>"});
    }catch(e){}
  }));
  Plotly.newPlot("chartMulti",traces,{...PL,height:420,yaxis:{...PL.yaxis,title:"Heat Index (°C)"},legend:{font:{size:10}},
    shapes:[{type:"line",xref:"paper",x0:0,x1:1,y0:52,y1:52,line:{color:"#7f1d1d",dash:"dash",width:1.5}}]
  },{responsive:true,displayModeBar:false});
}

document.addEventListener("change",e=>{if(e.target.id==="trendDevice"||e.target.id==="trendHours")renderTrendsTab();});

/* ════ HEAT INDEX REF ════ */
function renderHeatIndexRef(){
  const tC=[],rh=[];for(let t=27;t<=44;t++)tC.push(t);for(let h=40;h<=100;h+=5)rh.push(h);
  const z=tC.map(t=>rh.map(h=>hiC(t,h)));const text=z.map(r=>r.map(v=>Math.round(v)));
  Plotly.newPlot("chartHIRef",[{type:"heatmap",z,x:rh.map(h=>h+"%"),y:tC.map(t=>t+" °C"),
    colorscale:[[0,"#e0f2fe"],[0.15,"#fefce8"],[0.40,"#fde047"],[0.65,"#f97316"],[0.85,"#dc2626"],[1,"#7f1d1d"]],
    zmin:25,zmax:85,text,texttemplate:"%{text}",textfont:{size:9,color:"#1c1c1c",family:FONT},
    colorbar:{title:{text:"HI (°C)",font:{family:FONT}},tickvals:[27,33,40,52,70],ticktext:["27 Caution","33 Ext.Caution","40 Danger","52 Ext.Danger","70+"]},
    hovertemplate:"Temp: %{y}<br>RH: %{x}<br>HI: %{z:.0f} °C<extra></extra>",
  }],{...PL,height:580,margin:{l:70,r:140,t:30,b:50},xaxis:{...PL.xaxis,title:"Relative Humidity (%)"},yaxis:{...PL.yaxis,title:"Air Temperature (°C)"}},{responsive:true,displayModeBar:false});
}
function hiC(tc,rh){
  const TF=tc*9/5+32,h0=0.5*(TF+61+(TF-68)*1.2+rh*0.094);if((h0+TF)/2<80)return(h0-32)*5/9;
  let HI=-42.379+2.04901523*TF+10.14333127*rh-0.22475541*TF*rh-6.83783e-3*TF*TF-5.481717e-2*rh*rh+1.22874e-3*TF*TF*rh+8.5282e-4*TF*rh*rh-1.99e-6*TF*TF*rh*rh;
  if(rh<13&&TF>=80&&TF<=112)HI-=((13-rh)/4)*Math.sqrt((17-Math.abs(TF-95))/17);
  if(rh>85&&TF>=80&&TF<=87)HI+=((rh-85)/10)*((87-TF)/5);return(HI-32)*5/9;
}

/* ════ DEVICES ════ */
function renderDevicesTab(){
  if(!LATEST_CACHE)return;const grid=document.getElementById("deviceGrid");if(!grid)return;
  grid.innerHTML="";
  for(const d of LATEST_CACHE.devices){
    const cat=d.category||"Normal";
    if(d.status!=="ok"){grid.insertAdjacentHTML("beforeend",`<div class="device-card no-data"><div class="device-head"><div><div class="device-id">${d.short}</div><div class="device-name">${d.name}</div></div></div><div style="font-size:11px;color:#888;margin-top:10px">No data</div></div>`);continue;}
    grid.insertAdjacentHTML("beforeend",`<div class="device-card"><div class="device-head"><div><div class="device-id">${d.short}</div><div class="device-name">${d.name}</div><span class="device-zone">${d.zone}</span></div><span class="badge ${badgeClass(cat)}">${cat}</span></div><div class="device-readings"><div><div class="label">Temp</div><div class="v-temp">${fmt(d.temp_c)} °C</div></div><div><div class="label">RH</div><div class="v-hum">${fmt(d.humidity)}%</div></div><div><div class="label">HI</div><div class="v-hi">${fmt(d.hi_c)} °C</div></div></div></div>`);
  }
}
document.getElementById("exportBtn")?.addEventListener("click",async()=>{
  const did=document.getElementById("exportDevice").value;if(!did)return;
  const r=await fetch(historyUrl(did,720));const result=await r.json();const rows=result.data||[];
  if(!rows.length){alert("No data.");return;}
  const cols=["time","temp_c","humidity","hi_c","category"];
  const csv=[cols.join(",")].concat(rows.map(r=>cols.map(c=>JSON.stringify(r[c]??"")).join(","))).join("\n");
  const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));
  a.download=`heat_${DEVICES[did].short}_${new Date().toISOString().slice(0,10)}.csv`;a.click();
});

/* ════ ANALYSIS ════ */
async function runAnalysis(){try{const r=await fetch(analysisUrl());renderAnalysis(await r.json());}catch(e){}}
document.getElementById("runAnalysis")?.addEventListener("click",runAnalysis);
document.getElementById("analysisPeriod")?.addEventListener("change",runAnalysis);
function renderAnalysis(a){
  const s=a.summary||{},flags=a.narrative_flags||{};
  const hl=document.getElementById("analysisHeadline");
  if(hl&&s.peak_hi!=null)hl.innerHTML=`<div class="headline-title">Peak finding · ${s.period_label}</div><div class="headline-value">${fmt(s.peak_hi)} °C at ${s.peak_location}</div><div class="headline-detail">${fmtDT(s.peak_time)} · ${fmt(s.peak_temp)} °C air · ${fmt(s.peak_humidity)}% RH${flags.peak_above_52?" · <strong style='color:#7f1d1d'>Above Extreme Danger (52°C)</strong>":""}</div>`;
  const el=(id,h)=>{const e=document.getElementById(id);if(e)e.innerHTML=h;};
  el("aStatReadings",`<div class="kpi-label">Total readings</div><div class="kpi-value">${(s.total_readings||0).toLocaleString()}</div><div class="kpi-sub">${s.period_label||""}</div>`);
  el("aStatPeak",`<div class="kpi-label">Peak Heat Index</div><div class="kpi-value ${valueClass(catFromHI(s.peak_hi))}">${fmt(s.peak_hi)} °C</div><div class="kpi-sub">${s.peak_location||"—"}</div>`);
  el("aStatExtPct",`<div class="kpi-label">Time Extreme Danger</div><div class="kpi-value v-extreme">${fmt(s.ext_danger_pct)}%</div><div class="kpi-sub">HI ≥ 52 °C</div>`);
  el("aStatDangerPct",`<div class="kpi-label">Time Danger</div><div class="kpi-value v-danger">${fmt(s.danger_pct)}%</div><div class="kpi-sub">HI 40–51 °C</div>`);
  const t3=document.getElementById("top3Grid");if(t3){t3.innerHTML="";(a.top3||[]).forEach((d,i)=>t3.insertAdjacentHTML("beforeend",`<div class="top3-card"><div class="top3-rank">${i+1}</div><div class="top3-name">${d.name}</div><div class="top3-zone">${d.zone}</div><div class="top3-stat-label">Peak HI</div><div class="top3-stat">${fmt(d.peak_hi)} °C</div><div class="top3-when">Avg ${fmt(d.avg_hi)} °C · ${fmtDT(d.peak_time)}</div></div>`));}
  if(a.daily_peaks?.length)Plotly.newPlot("chartDailyPeaks",[{x:a.daily_peaks.map(d=>d.date),y:a.daily_peaks.map(d=>d.peak_hi),type:"scatter",mode:"lines+markers",line:{color:"#dc2626",width:2.5},marker:{color:"#b91c1c",size:6},fill:"tozeroy",fillcolor:"rgba(220,38,38,0.1)",hovertemplate:"%{x}<br>%{y:.1f} °C<extra></extra>"}],{...PL,height:300,shapes:[{type:"line",xref:"paper",x0:0,x1:1,y0:52,y1:52,line:{color:"#7f1d1d",dash:"dash",width:1.5}}],yaxis:{...PL.yaxis,title:"Daily peak HI (°C)"}},{responsive:true,displayModeBar:false});
  const tbody=document.querySelector("#analysisTable tbody");if(tbody){tbody.innerHTML="";(a.by_device||[]).forEach(d=>tbody.insertAdjacentHTML("beforeend",`<tr><td><code>${d.short}</code></td><td>${d.name}</td><td><strong>${fmt(d.peak_hi)}</strong></td><td>${fmt(d.avg_hi)}</td><td>${d.ext_danger_hours}/${d.total_hours}</td><td>${fmt(d.ext_danger_pct)}%</td><td>${fmtDT(d.peak_time)}</td></tr>`));}
  const narr=document.getElementById("impactNarrative");
  if(narr){const L=[];
    if(s.peak_hi>=52)L.push(`<p>Peak heat index: <strong>${fmt(s.peak_hi)} °C</strong> at <strong>${s.peak_location}</strong> on ${fmtDT(s.peak_time)}.</p>`);
    if(a.top3?.length){L.push("<h4>Top 3 hot zones</h4><ul>");a.top3.forEach((d,i)=>L.push(`<li><strong>${i+1}. ${d.name}</strong> — peak ${fmt(d.peak_hi)} °C · avg ${fmt(d.avg_hi)} °C</li>`));L.push("</ul>");}
    if(flags.peak_above_52)L.push(`<h4>How a worker feels at extreme HI levels</h4><ul><li><strong>Severe heat-stroke risk within minutes</strong></li><li><strong>Cognitive impairment in 10–15 min</strong> — dangerous around machinery</li><li><strong>Organ damage possible</strong> above 50°C HI without prompt cooling</li></ul>`);
    if(!L.length)L.push("<p>Insufficient data. Narrative will populate once readings accumulate.</p>");
    narr.innerHTML=L.join("");
  }
}

/* ════ HEAT FLOW MAP ════ */
async function initHeatflow(){
  const floor=document.getElementById("floorSelect").value;
  const img=document.getElementById("floorplanImg"),ph=document.getElementById("floorplanPlaceholder");
  const fpUrl=(LAYOUT_CONFIG.floorplans||{})[floor]||FLOOR_MAPS[floor];
  if(fpUrl){if(img.getAttribute("data-src")!==fpUrl){img.src=fpUrl;img.setAttribute("data-src",fpUrl);}img.style.display="block";ph.style.display="none";}
  else{img.style.display="none";ph.style.display="flex";}
  await new Promise(res=>{if(!fpUrl)return res();if(img.complete&&img.naturalWidth>0)return res();img.onload=res;img.onerror=res;});
  sizeCanvas();renderStaticPins();
  if(!animRunning){startAnimation();}
}

function sizeCanvas(){
  const stage=document.getElementById("floorplanStage"),img=document.getElementById("floorplanImg"),canvas=document.getElementById("heatflowCanvas");
  const w=stage.clientWidth,h=(img.style.display!=="none"&&img.clientHeight>0)?img.clientHeight:Math.round(w*0.75);
  canvas.width=w;canvas.height=h;canvas.style.width=w+"px";canvas.style.height=h+"px";
}

function renderStaticPins(){
  if(!LATEST_CACHE)return;const layer=document.getElementById("pinLayer");if(!layer)return;
  layer.innerHTML="";const floor=document.getElementById("floorSelect")?.value||"ground";
  const pins={...PREDEFINED_PINS[floor],...((LAYOUT_CONFIG.pins||{})[floor]||{})};
  for(const d of LATEST_CACHE.devices){
    if(d.status!=="ok")continue;const pin=pins[d.id];if(!pin)continue;
    const cat=d.category||"Normal",el=document.createElement("div");
    el.className="heatpin "+pinLevelClass(cat);el.style.left=pin.x+"%";el.style.top=pin.y+"%";
    el.dataset.deviceId=d.id;
    el.innerHTML=`<span class="pin-id">${d.short.slice(-3)}</span><span class="pin-hi">${fmt(d.hi_c,0)}°</span><div class="pin-tooltip"><strong>${d.name}</strong><br>Temp ${fmt(d.temp_c)} °C · RH ${fmt(d.humidity)}%<br>HI ${fmt(d.hi_c)} °C — ${cat}</div>`;
    attachPinDrag(el);layer.appendChild(el);
  }
}

function attachPinDrag(pin){
  let drag=false;
  pin.addEventListener("mousedown",e=>{if(!EDIT_PIN_MODE)return;e.preventDefault();drag=true;pin.classList.add("dragging");});
  document.addEventListener("mousemove",e=>{if(!drag)return;const stage=document.getElementById("floorplanStage");const rect=stage.getBoundingClientRect();const xP=Math.max(0,Math.min(100,((e.clientX-rect.left)/rect.width)*100));const yP=Math.max(0,Math.min(100,((e.clientY-rect.top)/rect.height)*100));pin.style.left=xP+"%";pin.style.top=yP+"%";const fl=document.getElementById("floorSelect").value;if(!LAYOUT_CONFIG.pins[fl])LAYOUT_CONFIG.pins[fl]={};LAYOUT_CONFIG.pins[fl][pin.dataset.deviceId]={x:xP,y:yP};});
  document.addEventListener("mouseup",()=>{if(drag){drag=false;pin.classList.remove("dragging");}});
}

document.getElementById("floorplanUpload")?.addEventListener("change",async e=>{
  const file=e.target.files[0];if(!file)return;
  const fd=new FormData();fd.append("file",file);fd.append("kind","floorplan");
  const r=await fetch("/api/upload-floorplan",{method:"POST",body:fd});const res=await r.json();
  if(res.ok){const fl=document.getElementById("floorSelect").value;if(!LAYOUT_CONFIG.floorplans)LAYOUT_CONFIG.floorplans={};LAYOUT_CONFIG.floorplans[fl]=res.url;await saveLayoutConfig();initHeatflow();}
});
document.getElementById("floorSelect")?.addEventListener("change",()=>{stopAnimation();particles=[];setTimeout(initHeatflow,50);});
document.getElementById("toggleEditPins")?.addEventListener("click",e=>{EDIT_PIN_MODE=!EDIT_PIN_MODE;e.target.textContent=EDIT_PIN_MODE?"Lock pins":"Edit pins";e.target.classList.toggle("btn-primary",EDIT_PIN_MODE);e.target.classList.toggle("btn-secondary",!EDIT_PIN_MODE);});
document.getElementById("saveLayout")?.addEventListener("click",async()=>{await saveLayoutConfig();alert("Layout saved.");});
document.getElementById("floorplanStage")?.addEventListener("click",e=>{
  if(!EDIT_PIN_MODE||e.target.closest(".heatpin"))return;
  const did=document.getElementById("pinDeviceSelect").value;if(!did)return;
  const stage=document.getElementById("floorplanStage"),rect=stage.getBoundingClientRect();
  const xP=((e.clientX-rect.left)/rect.width)*100,yP=((e.clientY-rect.top)/rect.height)*100;
  const fl=document.getElementById("floorSelect").value;
  if(!LAYOUT_CONFIG.pins[fl])LAYOUT_CONFIG.pins[fl]={};LAYOUT_CONFIG.pins[fl][did]={x:xP,y:yP};
  renderStaticPins();
});

/* ════ MANUAL REFRESH + BOOTSTRAP ════ */
document.getElementById("manualRefresh")?.addEventListener("click",async()=>{
  await fetch("/api/refresh",{method:"POST"});await fetchLatest();refreshActive();
  if(document.querySelector(".panel.active")?.dataset.panel==="heatflow")renderStaticPins();
});

window.addEventListener("resize",()=>{
  const p=document.querySelector(".panel.active")?.dataset.panel;
  if(p==="heatflow")sizeCanvas();
  if(p==="heatmap")renderHeatmapTab();
});

async function bootstrap(){
  await loadLayoutConfig();
  await fetchLatest();
  await fetchWind();
  setInterval(fetchWind,600_000);
  setInterval(fetchLatest,REFRESH_MS);
  setInterval(()=>{
    const p=document.querySelector(".panel.active")?.dataset.panel;
    if(p==="trends")renderTrendsTab();if(p==="heatmap")renderHeatmapTab();
    if(p==="heatflow")renderStaticPins();
  },REFRESH_MS);
}

bootstrap();
