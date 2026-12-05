import assert from "node:assert/strict";
import { Parser, buildPacket, checksum, SimulatedHeadset } from "./thinkgear.js";

assert.equal(checksum([0x02, 0x20, 0x01, 0x7E, 0x04, 0x12, 0x05, 0x60]), 0xE3);
let p = new Parser().feed(Uint8Array.from([0xAA,0xAA,0x08,0x02,0x20,0x01,0x7E,0x04,0x12,0x05,0x60,0xE3]));
assert.deepEqual([p[0].poorSignal, p[0].attention, p[0].meditation], [0x20, 0x12, 0x60]);
assert.equal(new Parser().feed(buildPacket([0x80, 2, 0xFF, 0x38]))[0].raw, -200);
const bands = []; for (let v = 1; v <= 8; v++) bands.push(0, 0, v);
assert.deepEqual(Object.values(new Parser().feed(buildPacket([0x83, 24, ...bands]))[0].bands), [1,2,3,4,5,6,7,8]);
// garbage, bad checksum, byte-by-byte feeding
const good = buildPacket([0x04, 77]); const bad = buildPacket([0x04, 10]); bad[bad.length - 1] ^= 0xff;
const stream = Uint8Array.from([0, 0x13, 0xaa, ...bad, ...good, ...good]);
const parser = new Parser(); const out = [];
for (const b of stream) out.push(...parser.feed(Uint8Array.of(b)));
assert.deepEqual(out.map((x) => x.attention), [77, 77]); assert.equal(parser.bad, 1);
// simulator
const sp = new Parser(); const pk = sp.feed(new SimulatedHeadset().next(1536));
assert.equal(sp.bad, 0); assert.ok(pk.filter((x) => x.raw !== undefined).length === 1536);
assert.ok(pk.some((x) => x.bands)); assert.ok(pk.some((x) => x.attention !== undefined));
console.log("all JS parser tests passed");
