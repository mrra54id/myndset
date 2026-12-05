// "Brainwave starburst": one glowing ray per EEG band radiating from a core.
// Ray length follows band power (log scale); particles stream outward at a
// speed that rises with the band's frequency; a ring expands from the core
// each time the headset sends a new set of band powers (about once a second).

export const BAND_INFO = [
  { key: "delta",     name: "Delta",      sym: "δ",  hz: "0.5–2.75 Hz",  note: "Deep sleep; also eye and head movement",                color: "#6c7bff" },
  { key: "theta",     name: "Theta",      sym: "θ",  hz: "3.5–6.75 Hz",  note: "Drowsy, daydreaming",       color: "#b07cff" },
  { key: "lowAlpha",  name: "Low Alpha",  sym: "αL", hz: "7.5–9.25 Hz",  note: "Relaxed, calm",             color: "#3fc8ff" },
  { key: "highAlpha", name: "High Alpha", sym: "αH", hz: "10–11.75 Hz",  note: "Relaxed alertness",         color: "#3fe6c4" },
  { key: "lowBeta",   name: "Low Beta",   sym: "βL", hz: "13–16.75 Hz",  note: "Focused thinking",          color: "#97f06a" },
  { key: "highBeta",  name: "High Beta",  sym: "βH", hz: "18–29.75 Hz",  note: "Alert, busy, tense",        color: "#ffd84a" },
  { key: "lowGamma",  name: "Low Gamma",  sym: "γL", hz: "31–39.75 Hz",  note: "Complex processing",        color: "#ff9a4a" },
  { key: "midGamma",  name: "Mid Gamma",  sym: "γM", hz: "41–49.75 Hz",  note: "Higher-level processing",   color: "#ff5d7a" },
];
const CENTER_HZ = [1.6, 5, 8.4, 10.9, 14.9, 23.9, 35.4, 45.4];
const LOG_MIN = 2, LOG_MAX = Math.log10(0xffffff);

const sim = {
  frac: new Array(8).fill(0),   // smoothed ray length 0..1
  share: new Array(8).fill(0),  // smoothed share of total power 0..1
  particles: [],
  rings: [],
  lastBands: null,
  core: 0,
  last: performance.now(),
};

export function bandShares(bands) {
  if (!bands) return null;
  const vals = BAND_INFO.map((b) => bands[b.key] || 0);
  const total = vals.reduce((a, v) => a + v, 0) || 1;
  return vals.map((v) => v / total);
}

export function drawStar(canvas, state, now) {
  const dt = Math.min(0.1, (now - sim.last) / 1000);
  sim.last = now;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const topPad = w < 520 ? 96 : 128, botPad = 30; // room for the "strongest band" header and readouts
  const cx = w / 2, cy = topPad + (h - topPad - botPad) / 2;
  const small = w < 520;
  const labelW = small ? 64 : 120;
  const R = Math.max(60, Math.min(cx - labelW - 10, (h - topPad - botPad) / 2 - 40)); // max ray length
  const live = state.bands && state.poorSignal != null && state.poorSignal < 200;

  // Targets.
  const shares = live ? bandShares(state.bands) : null;
  BAND_INFO.forEach((b, i) => {
    const v = live ? state.bands[b.key] : 0;
    const f = v > 0 ? Math.max(0, Math.min(1, (Math.log10(v) - LOG_MIN) / (LOG_MAX - LOG_MIN))) : 0;
    const k = Math.min(1, dt * 3);
    sim.frac[i] += (f - sim.frac[i]) * k;
    sim.share[i] += ((shares ? shares[i] : 0) - sim.share[i]) * k;
  });
  if (live && state.bands !== sim.lastBands) {
    sim.lastBands = state.bands;
    sim.rings.push({ r: 10, a: 0.7 });
  }
  // Core glow follows how big the raw signal is right now.
  let amp = 0;
  if (state.raw && state.raw.length) {
    const n = state.raw.length;
    for (let k = 1; k <= 32; k++) amp += Math.abs(state.raw[(state.rawPos - k + n) % n]);
    amp /= 32;
  }
  sim.core += (Math.min(1, amp / 400) - sim.core) * Math.min(1, dt * 6);

  // Background.
  ctx.fillStyle = "#070a18";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(140,160,255,.10)";
  ctx.lineWidth = 1;
  for (const q of [0.25, 0.5, 0.75, 1]) {
    ctx.beginPath(); ctx.arc(cx, cy, R * q, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.fillStyle = "rgba(160,175,255,.35)";
  ctx.font = `${small ? 9 : 10}px ui-monospace, Menlo, Consolas, monospace`;
  ctx.textAlign = "left";
  ctx.fillText("10²", cx + 3, cy - R * 0.25 + 10);
  ctx.fillText("10⁷", cx + 3, cy - R + 10);

  // Expanding rings.
  ctx.lineWidth = 2;
  sim.rings = sim.rings.filter((g) => g.a > 0.02);
  for (const g of sim.rings) {
    g.r += dt * R * 0.9;
    g.a *= Math.pow(0.25, dt);
    ctx.strokeStyle = `rgba(200,215,255,${g.a.toFixed(3)})`;
    ctx.beginPath(); ctx.arc(cx, cy, g.r, 0, Math.PI * 2); ctx.stroke();
  }

  ctx.globalCompositeOperation = "lighter";
  BAND_INFO.forEach((b, i) => {
    const ang = -Math.PI / 2 + (i * Math.PI * 2) / 8;
    const len = 20 + sim.frac[i] * (R - 20);
    const ux = Math.cos(ang), uy = Math.sin(ang), px = -uy, py = ux;
    const half = 4 + sim.share[i] * 26; // wider ray = bigger share of total power

    // Ray (tapered wedge with a glow).
    const grad = ctx.createLinearGradient(cx, cy, cx + ux * len, cy + uy * len);
    grad.addColorStop(0, b.color + "ee");
    grad.addColorStop(1, b.color + "10");
    ctx.fillStyle = grad;
    ctx.shadowColor = b.color;
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.moveTo(cx + px * half, cy + py * half);
    ctx.lineTo(cx + ux * len, cy + uy * len);
    ctx.lineTo(cx - px * half, cy - py * half);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;

    // Particles flowing outward; faster for higher frequencies.
    if (live && Math.random() < dt * (4 + sim.share[i] * 60)) {
      sim.particles.push({ i, d: 6, off: (Math.random() - 0.5) * half * 1.2, speed: 30 + Math.log2(CENTER_HZ[i] + 1) * 28 });
    }
  });

  sim.particles = sim.particles.filter((p) => {
    const b = BAND_INFO[p.i];
    const ang = -Math.PI / 2 + (p.i * Math.PI * 2) / 8;
    const len = 20 + sim.frac[p.i] * (R - 20);
    p.d += p.speed * dt;
    if (p.d > len + 10) return false;
    const t = p.d / (len + 10);
    const ux = Math.cos(ang), uy = Math.sin(ang);
    const x = cx + ux * p.d - uy * p.off * (1 - t), y = cy + uy * p.d + ux * p.off * (1 - t);
    ctx.fillStyle = b.color;
    ctx.globalAlpha = 1 - t;
    ctx.beginPath(); ctx.arc(x, y, 1.8, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
    return true;
  });

  // Core.
  const att = state.att ?? 0, med = state.med ?? 0;
  const coreR = 8 + sim.core * 6 + (live ? (att + med) / 200 : 0) * 6;
  const cg = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR * 2.2);
  cg.addColorStop(0, "rgba(255,255,255,1)");
  cg.addColorStop(0.35, `rgba(190,210,255,${live ? 0.75 : 0.3})`);
  cg.addColorStop(1, "rgba(120,140,255,0)");
  ctx.fillStyle = cg;
  ctx.beginPath(); ctx.arc(cx, cy, coreR * 2.2, 0, Math.PI * 2); ctx.fill();
  ctx.globalCompositeOperation = "source-over";

  // Labels on a fixed outer ring so they never overlap the rays.
  const LR = R + 12;
  BAND_INFO.forEach((b, i) => {
    const ang = -Math.PI / 2 + (i * Math.PI * 2) / 8;
    const ux = Math.cos(ang), uy = Math.sin(ang);
    const tipLen = 20 + sim.frac[i] * (R - 20);
    const lx = cx + ux * LR, ly = cy + uy * LR;
    ctx.strokeStyle = b.color + "55";
    ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(cx + ux * tipLen, cy + uy * tipLen); ctx.lineTo(lx - ux * 4, ly - uy * 4); ctx.stroke();
    ctx.setLineDash([]);

    const align = Math.abs(ux) < 0.2 ? "center" : ux > 0 ? "left" : "right";
    const top = uy < -0.9 ? -22 : uy > 0.9 ? 10 : -6;
    const pct = live ? `${(sim.share[i] * 100).toFixed(0)}%` : "--";
    const l1 = `${b.sym} ${b.name}`, l2 = `${b.hz} ${pct}`;
    const f1 = `700 ${small ? 11 : 13}px ui-sans-serif, system-ui, sans-serif`;
    const f2 = `${small ? 9.5 : 11}px ui-monospace, Menlo, Consolas, monospace`;
    ctx.font = f1; const w1 = ctx.measureText(l1).width;
    ctx.font = f2; const w2 = ctx.measureText(l2).width;
    const bw = Math.max(w1, w2);
    // Left edge of the label block, kept inside the canvas.
    let x0 = align === "left" ? lx : align === "right" ? lx - bw : lx - bw / 2;
    x0 = Math.max(4, Math.min(w - 4 - bw, x0));
    ctx.textAlign = "left";
    ctx.font = f1; ctx.fillStyle = b.color;
    ctx.fillText(l1, x0 + (align === "right" ? bw - w1 : align === "center" ? (bw - w1) / 2 : 0), ly + top);
    ctx.font = f2; ctx.fillStyle = "rgba(220,228,255,.75)";
    ctx.fillText(l2, x0 + (align === "right" ? bw - w2 : align === "center" ? (bw - w2) / 2 : 0), ly + top + (small ? 13 : 15));
  });
}
