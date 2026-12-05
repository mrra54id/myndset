import { BANDS, Parser, SimulatedHeadset } from "./thinkgear.js?v=4";
import { BAND_INFO, bandShares, drawStar } from "./star.js?v=4";

const SPP_UUID = "00001101-0000-1000-8000-00805f9b34fb"; // Bluetooth Serial Port Profile
const BAUD = 57600;
const $ = (id) => document.getElementById(id);

const state = {
  raw: new Float32Array(1024), rawPos: 0, rawCount: 0,
  att: null, med: null, poorSignal: null, bands: null, blinks: 0,
  trend: [], // [att, med] once per second
  parser: new Parser(),
  port: null, reader: null, demoTimer: null,
  recording: null, // array of CSV rows
};

// ---------- connection ----------

if (!("serial" in navigator)) {
  const n = $("note");
  n.hidden = false;
  n.textContent = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
    ? "iPhone and iPad browsers can't talk to Bluetooth serial devices. Demo mode still works here."
    : "This browser can't reach serial or Bluetooth devices. Use Chrome or Edge on a PC, or Chrome on Android. Demo mode still works.";
  $("connect").disabled = true;
}

function setStatus(text, color) {
  $("statusText").textContent = text;
  $("dot").style.background = color || "var(--muted)";
}

function setConnected(on) {
  $("connect").hidden = on;
  $("demo").hidden = on;
  $("disconnect").hidden = !on;
  $("record").hidden = !on;
}

function resetData() {
  state.parser = new Parser();
  Object.assign(state, { att: null, med: null, poorSignal: null, bands: null, blinks: 0, trend: [], rawCount: 0 });
  state.raw.fill(0);
}

$("connect").onclick = async () => {
  let port;
  try {
    // On a PC a paired headset shows up as a COM / tty port. On Android (and
    // on PCs, as a second route) it is listed as a Bluetooth device offering SPP.
    port = await navigator.serial.requestPort({ allowedBluetoothServiceClassIds: [SPP_UUID] });
  } catch (e) {
    if (e.name !== "NotFoundError") setStatus("Could not choose a device: " + e.message, "var(--bad)");
    return; // user closed the picker
  }
  try {
    setStatus("Opening connection…", "var(--warn)");
    await port.open({ baudRate: BAUD, bufferSize: 8192 });
  } catch (e) {
    setStatus("Could not open the headset: " + e.message + ". Is it switched on and paired?", "var(--bad)");
    return;
  }
  resetData();
  state.port = port;
  setConnected(true);
  setStatus("Connected, waiting for data…", "var(--warn)");
  readLoop(port);
};

async function readLoop(port) {
  try {
    while (port.readable && state.port === port) {
      state.reader = port.readable.getReader();
      try {
        while (true) {
          const { value, done } = await state.reader.read();
          if (done) break;
          handleBytes(value);
        }
      } finally {
        state.reader.releaseLock();
      }
    }
  } catch (e) {
    if (state.port === port) setStatus("Connection lost: " + e.message, "var(--bad)");
  }
  if (state.port === port) await disconnect();
}

async function disconnect() {
  const port = state.port;
  state.port = null;
  if (state.demoTimer) { clearInterval(state.demoTimer); state.demoTimer = null; }
  if (state.reader) { try { await state.reader.cancel(); } catch {} }
  if (port) { try { await port.close(); } catch {} }
  if (state.recording) stopRecording();
  setConnected(false);
  setStatus("Not connected");
}
$("disconnect").onclick = disconnect;

$("demo").onclick = () => {
  resetData();
  const sim = new SimulatedHeadset();
  state.port = "demo";
  setConnected(true);
  setStatus("Demo mode (simulated headset)", "var(--good)");
  let last = performance.now(), owed = 0;
  state.demoTimer = setInterval(() => {
    const now = performance.now();
    owed += (now - last) * 512 / 1000;
    last = now;
    const n = Math.floor(owed);
    owed -= n;
    if (n) handleBytes(sim.next(n));
  }, 20);
};

// ---------- data ----------

function handleBytes(bytes) {
  for (const p of state.parser.feed(bytes)) {
    if (p.raw !== undefined) {
      state.raw[state.rawPos] = p.raw;
      state.rawPos = (state.rawPos + 1) % state.raw.length;
      state.rawCount++;
      if (state.recording) state.recording.raw.push(`${Date.now()},${p.raw}`);
    }
    if (p.poorSignal !== undefined) state.poorSignal = p.poorSignal;
    if (p.blink !== undefined) state.blinks++;
    if (p.bands) state.bands = p.bands;
    if (p.attention !== undefined) state.att = p.attention;
    if (p.meditation !== undefined) state.med = p.meditation;
    if (p.attention !== undefined || p.meditation !== undefined) {
      state.trend.push([state.att, state.med]);
      if (state.trend.length > 120) state.trend.shift();
    }
    if (state.recording && (p.bands || p.attention !== undefined || p.blink !== undefined)) {
      const b = p.bands;
      state.recording.summary.push([
        new Date().toISOString(), p.poorSignal ?? "", p.attention ?? "", p.meditation ?? "", p.blink ?? "",
        ...BANDS.map((k) => (b ? b[k] : "")),
      ].join(","));
    }
  }
}

// ---------- recording ----------

function stopRecording() {
  const r = state.recording;
  state.recording = null;
  $("record").textContent = "⏺ Record session";
  $("recInfo").textContent = "off";
  const stamp = r.started.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  download(`myndset-${stamp}.csv`,
    ["time,poor_signal,attention,meditation,blink," + BANDS.join(","), ...r.summary].join("\n"));
  download(`myndset-${stamp}-raw.csv`, ["unix_ms,raw", ...r.raw].join("\n"));
}

function download(name, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

$("record").onclick = () => {
  if (state.recording) return stopRecording();
  state.recording = { started: new Date(), summary: [], raw: [] };
  $("record").textContent = "⏹ Stop and save";
};

// ---------- drawing ----------

function fitCanvas(c) {
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth, h = c.clientHeight;
  if (!w || !h) return [null, 0, 0];
  if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const ctx = c.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return [ctx, w, h];
}

const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

function drawRaw() {
  if (!$("details").open) return;
  const [ctx, w, h] = fitCanvas($("raw"));
  if (!ctx) return;
  const n = state.raw.length;
  let lo = Infinity, hi = -Infinity;
  for (const v of state.raw) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (hi - lo < 50) { lo -= 25; hi += 25; }
  ctx.strokeStyle = css("--good");
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const v = state.raw[(state.rawPos + i) % n];
    const x = (i / (n - 1)) * w, y = h - ((v - lo) / (hi - lo)) * (h - 8) - 4;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();
}

function drawTrend() {
  if (!$("details").open) return;
  const [ctx, w, h] = fitCanvas($("trend"));
  if (!ctx) return;
  ctx.strokeStyle = "#2c3147";
  for (const g of [25, 50, 75]) { const y = h - g / 100 * h; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
  [[0, "--att"], [1, "--med"]].forEach(([k, color]) => {
    ctx.strokeStyle = css(color);
    ctx.lineWidth = 2;
    ctx.beginPath();
    state.trend.forEach((pt, i) => {
      if (pt[k] == null) return;
      const x = (i / 119) * w, y = h - (pt[k] / 100) * (h - 4) - 2;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.stroke();
  });
}

function drawBands() {
  if (!$("details").open) return;
  const [ctx, w, h] = fitCanvas($("bands"));
  if (!ctx) return;
  const labels = ["δ", "θ", "αL", "αH", "βL", "βH", "γL", "γM"];
  const bw = w / BANDS.length;
  ctx.font = "12px system-ui";
  ctx.textAlign = "center";
  BANDS.forEach((b, i) => {
    const v = state.bands ? state.bands[b] : 0;
    const frac = v > 0 ? Math.log10(v) / Math.log10(0xffffff) : 0;
    const bh = frac * (h - 20);
    ctx.fillStyle = css("--med");
    ctx.fillRect(i * bw + bw * 0.15, h - 16 - bh, bw * 0.7, bh);
    ctx.fillStyle = css("--muted");
    ctx.fillText(labels[i], i * bw + bw / 2, h - 2);
  });
}

let lastRate = { t: performance.now(), n: 0, rate: 0 };

// ---------- the floating buddy ----------

const root = document.documentElement;
const scene = $("scene");
const buddy = { lift: 0, last: performance.now(), lastSparkle: 0 };

// A few stars for the night sky at low levels.
for (let i = 0; i < 28; i++) {
  const s = document.createElement("div");
  s.className = "star";
  s.style.left = Math.random() * 100 + "%";
  s.style.top = Math.random() * 55 + "%";
  s.style.animationDelay = -Math.random() * 3 + "s";
  $("stars").appendChild(s);
}

const SKY_LOW = [[0x2a, 0x23, 0x50], [0x5a, 0x3f, 0x7a], [0xc7, 0x7d, 0x8e]];   // dusk
const SKY_HIGH = [[0x6f, 0xb6, 0xf2], [0xa9, 0xd8, 0xf7], [0xff, 0xd9, 0xa8]];  // bright morning
const mix = (a, b, t) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(",")})`;

// What the buddy should say, and the target height (0..1), from the latest data.
function mood() {
  const ps = state.poorSignal;
  if (!state.port) return [0, "Hello!", "Connect your headset, or try the demo."];
  if (state.port !== "demo" && state.parser.good === 0) return [0, "Connecting…", "Make sure the headset is switched on."];
  if (ps == null || ps >= 200) return [0, "Put the headset on", "Sensor on your forehead, clip on your left earlobe."];
  if (ps > 50) return [0, "Almost there", "Adjust the forehead sensor for a clearer signal."];
  if (state.att == null && state.med == null) return [0, "Getting to know you…", "Sit still and breathe for a few seconds."];
  const level = ((state.att ?? 0) + (state.med ?? 0)) / 200;
  if (level < 0.35) return [level, "Breathe slowly…", "Relax your face and shoulders to float higher."];
  if (level < 0.6) return [level, "You're lifting off", "Keep your breathing slow and steady."];
  if (level < 0.8) return [level, "Floating nicely", "Lovely. Stay with your breath."];
  return [level, "Above the clouds ✨", "Deep calm and focus."];
}

function sparkle() {
  const r = $("buddy").getBoundingClientRect(), sr = scene.getBoundingClientRect();
  const s = document.createElement("div");
  s.className = "sparkle";
  s.style.left = r.left - sr.left + 20 + Math.random() * (r.width - 40) + "px";
  s.style.top = r.top - sr.top + r.height * (0.3 + Math.random() * 0.6) + "px";
  scene.appendChild(s);
  setTimeout(() => s.remove(), 2500);
}

function animateBuddy(now) {
  const dt = Math.min(0.1, (now - buddy.last) / 1000);
  buddy.last = now;
  const [target, big, small] = mood();
  // Ease toward the target so it glides rather than jumps.
  buddy.lift += (target - buddy.lift) * Math.min(1, dt * 0.9);
  const lift = buddy.lift;

  const H = scene.clientHeight;
  const maxY = Math.max(0, H - 70 - $("buddy").clientHeight - 90);
  const bob = Math.sin(now / 900) * 6 * Math.min(1, lift * 8);
  $("buddy").style.setProperty("--y", (lift * maxY + bob).toFixed(1));
  root.style.setProperty("--lift", lift.toFixed(3));
  scene.style.setProperty("--sky1", mix(SKY_LOW[0], SKY_HIGH[0], lift));
  scene.style.setProperty("--sky2", mix(SKY_LOW[1], SKY_HIGH[1], lift));
  scene.style.setProperty("--sky3", mix(SKY_LOW[2], SKY_HIGH[2], lift));

  // Brighter aura with more calm; bigger smile as it rises.
  $("aura").setAttribute("opacity", (0.15 + ((state.med ?? 0) / 100) * 0.85 * (target > 0 ? 1 : 0.3)).toFixed(2));
  $("mouth").setAttribute("d", `M90 86 Q100 ${(90 + lift * 10).toFixed(1)} 110 86`);

  if (lift > 0.7 && now - buddy.lastSparkle > 350 - lift * 200) {
    buddy.lastSparkle = now;
    sparkle();
  }

  if ($("msgBig").textContent !== big) $("msgBig").textContent = big;
  if ($("msgSmall").textContent !== small) $("msgSmall").textContent = small;
  $("scoreTag").hidden = target === 0;
  $("score").textContent = Math.round(target * 100);
}

// ---------- view switch and technical view ----------

$("legend").innerHTML = BAND_INFO.map((b) => `
  <div class="row" style="color:${b.color}">
    <span class="sw"></span>
    <span class="nm">${b.sym} ${b.name}<span class="hz">${b.hz}</span></span>
    <span class="pc" id="pc-${b.key}">--</span>
    <span class="nt">${b.note}</span>
    <span class="bar"><div id="bar-${b.key}"></div></span>
  </div>`).join("");

function setView(v) {
  const tech = v === "tech";
  document.body.classList.toggle("tech", tech);
  $("scene").hidden = tech;
  $("tech").hidden = !tech;
  $("viewBuddy").setAttribute("aria-pressed", String(!tech));
  $("viewTech").setAttribute("aria-pressed", String(tech));
  try { localStorage.setItem("myndset-view", v); } catch {}
}
$("viewBuddy").onclick = () => setView("buddy");
$("viewTech").onclick = () => setView("tech");
setView((() => { try { return localStorage.getItem("myndset-view"); } catch { return null; } })() || "buddy");

function updateTech(now) {
  drawStar($("star"), state, now);
  const ps = state.poorSignal;
  const live = state.bands && ps != null && ps < 200;
  const shares = live ? bandShares(state.bands) : null;
  BAND_INFO.forEach((b, i) => {
    $("pc-" + b.key).textContent = shares ? (shares[i] * 100).toFixed(1) + "%" : "--";
    $("bar-" + b.key).style.width = shares ? Math.min(100, shares[i] * 100 * 1.5) + "%" : "0";
  });
  if (shares) {
    const i = shares.indexOf(Math.max(...shares));
    $("dominant").textContent = `${BAND_INFO[i].sym} ${BAND_INFO[i].name} · ${BAND_INFO[i].note.split(";")[0].toLowerCase()}`;
    $("dominant").style.color = BAND_INFO[i].color;
  } else {
    $("dominant").textContent = !state.port ? "Connect or try the demo" : "Waiting for signal";
    $("dominant").style.color = "";
  }
  $("tAtt").textContent = state.att ?? "--";
  $("tMed").textContent = state.med ?? "--";
  $("tSig").textContent = ps == null ? "--" : ps === 0 ? "OK" : ps >= 200 ? "NO CONTACT" : ps;
  $("tRate").textContent = state.port ? Math.round(lastRate.rate) : 0;
}

function render() {
  const now = performance.now();
  if (now - lastRate.t >= 1000) {
    lastRate = { t: now, n: state.rawCount, rate: (state.rawCount - lastRate.n) * 1000 / (now - lastRate.t) };
  }
  $("att").textContent = state.att ?? "–";
  $("med").textContent = state.med ?? "–";
  $("attBar").style.width = (state.att ?? 0) + "%";
  $("medBar").style.width = (state.med ?? 0) + "%";
  const ps = state.poorSignal;
  $("signal").textContent = ps == null ? "–" : ps === 0 ? "Good" : ps >= 200 ? "No contact" : `Noisy (${ps})`;
  $("signal").style.color = ps == null ? "" : ps === 0 ? css("--good") : ps >= 200 ? css("--bad") : css("--warn");
  $("rate").textContent = state.port ? `${Math.round(lastRate.rate)} samples/s` : "–";
  $("blinks").textContent = state.blinks;
  $("packets").textContent = `${state.parser.good} ok, ${state.parser.bad} bad`;
  if (state.recording) $("recInfo").textContent = `${Math.round((Date.now() - state.recording.started) / 1000)} s`;
  if (state.port && state.port !== "demo" && state.parser.good > 0) {
    setStatus(ps === 0 ? "Headset connected, good signal" : "Headset connected, adjust the fit", ps === 0 ? css("--good") : css("--warn"));
  }
  if (document.body.classList.contains("tech")) updateTech(now); else animateBuddy(now);
  drawRaw(); drawTrend(); drawBands();
  requestAnimationFrame(render);
}
requestAnimationFrame(render);

if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
