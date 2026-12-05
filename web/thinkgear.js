// ThinkGear packet parser and a fake headset, shared by the web app and tests.
// Packet: 0xAA 0xAA PLENGTH PAYLOAD CHECKSUM, checksum = ~sum(payload) & 0xFF.

export const BANDS = ["delta", "theta", "lowAlpha", "highAlpha",
  "lowBeta", "highBeta", "lowGamma", "midGamma"];

export function checksum(payload) {
  let s = 0;
  for (const b of payload) s += b;
  return (~s) & 0xff;
}

export function parsePayload(p) {
  const out = {};
  let i = 0;
  while (i < p.length) {
    let ex = 0;
    while (i < p.length && p[i] === 0x55) { ex++; i++; }
    if (i >= p.length) break;
    const code = p[i++];
    let v;
    if (code >= 0x80) {
      if (i >= p.length) break;
      const len = p[i++];
      if (i + len > p.length) break;
      v = p.subarray(i, i + len);
      i += len;
    } else {
      if (i >= p.length) break;
      v = p.subarray(i, i + 1);
      i++;
    }
    if (ex) continue;
    switch (code) {
      case 0x02: out.poorSignal = v[0]; break;
      case 0x04: out.attention = v[0]; break;
      case 0x05: out.meditation = v[0]; break;
      case 0x16: out.blink = v[0]; break;
      case 0x80:
        if (v.length === 2) out.raw = ((v[0] << 8) | v[1]) << 16 >> 16;
        break;
      case 0x83:
        if (v.length === 24) {
          out.bands = {};
          BANDS.forEach((b, k) => {
            out.bands[b] = (v[k * 3] << 16) | (v[k * 3 + 1] << 8) | v[k * 3 + 2];
          });
        }
        break;
    }
  }
  return out;
}

export class Parser {
  constructor() {
    this.buf = new Uint8Array(0);
    this.good = 0;
    this.bad = 0;
  }

  // Returns an array of decoded packets.
  feed(chunk) {
    const merged = new Uint8Array(this.buf.length + chunk.length);
    merged.set(this.buf);
    merged.set(chunk, this.buf.length);
    const b = merged;
    const out = [];
    let pos = 0;
    while (true) {
      let s = pos;
      while (s + 1 < b.length && !(b[s] === 0xaa && b[s + 1] === 0xaa)) s++;
      if (s + 1 >= b.length) { pos = b[b.length - 1] === 0xaa ? b.length - 1 : b.length; break; }
      let j = s + 2;
      while (j < b.length && b[j] === 0xaa) j++;
      if (j >= b.length) { pos = s; break; }
      const plen = b[j];
      if (plen > 169) { pos = j; continue; }
      const end = j + 1 + plen + 1;
      if (end > b.length) { pos = s; break; }
      const payload = b.subarray(j + 1, j + 1 + plen);
      pos = end;
      if (checksum(payload) !== b[end - 1]) { this.bad++; continue; }
      this.good++;
      out.push(parsePayload(payload));
    }
    this.buf = b.slice(pos);
    return out;
  }
}

export function buildPacket(payload) {
  return Uint8Array.from([0xaa, 0xaa, payload.length, ...payload, checksum(payload)]);
}

// Fake headset: 512 raw samples/s plus a once-a-second summary packet.
export class SimulatedHeadset {
  constructor() {
    this.t = 0;
    this.att = 50;
    this.med = 50;
  }

  gauss() {
    return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  }

  // Bytes for the next `n` raw samples.
  next(n) {
    const parts = [];
    for (let k = 0; k < n; k++) {
      const s = this.t / 512;
      let v = 300 * Math.sin(2 * Math.PI * 10 * s) + 150 * Math.sin(2 * Math.PI * 3 * s) + 60 * this.gauss();
      v = Math.max(-2048, Math.min(2047, Math.round(v))) & 0xffff;
      parts.push(buildPacket([0x80, 2, v >> 8, v & 0xff]));
      this.t++;
      if (this.t % 512 === 0) {
        // Drift slowly between relaxed and restless (40 s cycle) so the demo rises and falls.
        const clamp = (x) => Math.max(1, Math.min(100, x));
        const goal = 50 + 40 * Math.sin((2 * Math.PI * this.t) / (512 * 40));
        this.att = clamp(Math.round(this.att + (goal - this.att) * 0.25 + (Math.random() - 0.5) * 12));
        this.med = clamp(Math.round(this.med + (goal + 5 - this.med) * 0.25 + (Math.random() - 0.5) * 12));
        const bands = [];
        for (const base of [400000, 80000, 30000, 20000, 15000, 12000, 6000, 3000]) {
          const x = Math.min(0xffffff, Math.round(base * Math.exp(0.5 * this.gauss())));
          bands.push(x >> 16, (x >> 8) & 0xff, x & 0xff);
        }
        parts.push(buildPacket([0x02, 0, 0x83, 24, ...bands, 0x04, this.att, 0x05, this.med]));
      }
      if (Math.random() < 1 / 2000) parts.push(buildPacket([0x16, 40 + Math.floor(Math.random() * 160)]));
    }
    const len = parts.reduce((a, p) => a + p.length, 0);
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
}
