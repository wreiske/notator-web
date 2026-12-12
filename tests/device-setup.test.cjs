const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
require("./register.cjs");
const { initSync, SonDocument } = require("../lib/son-parser-wasm/son_parser.js");
const { analyzeDeviceSetup } = require("../lib/midi/device-setup.ts");
initSync({ module: readFileSync(join(__dirname, "../lib/son-parser-wasm/son_parser_bg.wasm")) });

const sysex = data => ({ type: "sysex", tick: 0, data });
const pc = program => ({ type: "program_change", tick: 0, program });
const track = (played, extra = {}) => ({ trackIndex: 0, name: "", channel: 0, played, ...extra });
const inspect = (...tracks) => analyzeDeviceSetup({ patterns: [{ index: 1, tracks }] });

function dt1(model, address, body, unit = 2) {
  const bytes = [...address, ...body];
  const checksum = -bytes.reduce((a, b) => a + b) & 127;
  return sysex(Uint8Array.from([0xf0, 0x41, unit, model, 0x12, ...bytes, checksum, 0xf7]));
}

test("DEADNITE identifies labeled program selects without inventing SysEx or GM patches", t => {
  const bytes = readFileSync(join(__dirname, "../crates/son-parser/tests/fixtures/DEADNITE.SON"));
  const doc = new SonDocument(bytes);
  t.after(() => doc.free());
  const setup = analyzeDeviceSetup(doc.songData());
  assert.equal(setup.sysexCount, 0);
  assert.equal(setup.programCount, 4);
  assert.deepEqual(setup.devices.map(d => [d.displayName, d.source, d.channels, d.messageCount]), [
    ["Alesis HR-16", "name", [8], 1], ["Roland U-20", "name", [10], 1], ["Kawai K1", "name", [15], 2],
  ]);
  assert.equal(setup.channels.length, 16);
  assert.deepEqual(setup.channels[8].programs, [8]);
  assert.equal(setup.channels[8].drum, true);
  assert.equal(setup.channels[8].confidence, "medium");
  assert.deepEqual(setup.channels[10].programs, [2]);
  assert.deepEqual(setup.channels[15].programs, [108]);
  assert.equal(setup.channels[15].patchName, "Multi B-5");
  assert.match(setup.devices[2].evidence[0], /P16 T5 · SETUP/);
  assert.ok(setup.channels.every(c => c.program === null));
});

test("original channels, lead-ins, neutral labels, physical slots and program bytes take precedence", () => {
  const a = track([pc(107)], {
    name: "K-1 108", playedChannels: [3], leadIn: [pc(1)], leadInChannels: [7], slot: 23,
  });
  const setup = inspect(a, a, track([pc(0)], { name: "K-10" }));
  assert.equal(setup.programCount, 3);
  assert.deepEqual(setup.devices[0].channels, [3, 7]);
  assert.equal(setup.channels[3].patchName, "Multi B-4");
  assert.equal(setup.channels[7].patchName, "Single A-2");
  assert.deepEqual(setup.channels[0].programs, [0]);
  assert.deepEqual(setup.channels[0].devices, []);
  assert.equal(setup.channels[0].program, null);
});

function hr16(channel, receive) {
  const memory = new Uint8Array(800);
  memory.set([channel, receive, 0, 34, 36, 38, 42], 0xc8);
  const bits = Array.from(memory, x => x.toString(2).padStart(8, "0")).join("");
  const body = bits.match(/.{1,7}/g).map(v => parseInt(v.padEnd(7, "0"), 2));
  return sysex([0xf0, 0, 0, 14, 1, 0, ...body, 0xf7]);
}

test("HR-16 memory uses its own receive channel and reports trigger assignments", () => {
  const setup = inspect(track([hr16(9, 1)]), track([pc(8)], { name: "HR-16", channel: 8 }));
  assert.equal(setup.devices[0].source, "both");
  assert.equal(setup.devices[0].sysexCount, 1);
  assert.equal(setup.channels[8].confidence, "high");
  assert.equal(setup.channels[8].drum, true);
  assert.match(setup.channels[8].evidence[0], /Kick 36 · snare 38 · closed hat 42/);
  assert.deepEqual(setup.channels[0].devices, []);
  for (const event of [hr16(0, 1), hr16(8, 0), hr16(17, 1)]) {
    assert.ok(inspect(track([event])).channels.every(c => !c.drum));
  }
});

test("GS DT1 distinguishes receive channel, part and device, honors bank and validates checksum", () => {
  const first = dt1(0x42, [64, 17, 0], [0, 0, 3]);
  const variation = dt1(0x42, [64, 18, 0], [8, 5, 8]);
  const invalid = dt1(0x42, [64, 19, 0], [0, 44, 6]);
  invalid.data[9] ^= 1;
  const setup = inspect(track([first, variation, invalid]));
  assert.equal(setup.devices[0].source, "sysex");
  assert.deepEqual(setup.devices[0].channels, [3, 8]);
  assert.equal(setup.channels[3].program, 0);
  assert.equal(setup.channels[8].program, null);
  assert.match(setup.channels[8].patchName, /variation 8/);
  assert.equal(setup.channels[6].program, null);
  assert.match(setup.warnings[0], /checksum/);
});

test("GS separate receive channel and rhythm writes apply only to their addressed unit", () => {
  const events = [
    dt1(0x42, [64, 18, 0], [0, 16]), dt1(0x42, [64, 18, 2], [5]),
    dt1(0x42, [64, 18, 21], [2]), dt1(0x42, [64, 18, 2], [4], 3),
  ];
  const filtered = inspect(track([], { events, params: { eventFilter: 128 } }));
  assert.equal(filtered.channels[5].drum, true);
  assert.match(filtered.channels[5].evidence[0], /filtered/);
  assert.deepEqual(filtered.devices[0].channels, [5]);
  const changed = inspect(track([...events, dt1(0x42, [64, 18, 0], [0, 32])]));
  assert.equal(changed.channels[5].drum, false);
  assert.match(changed.warnings[0], /changes/);
});

function gsBlock(block, channel, tone, drum) {
  const memory = new Uint8Array(112);
  memory.set([0, tone, 255, 255, channel, drum ? 0xb0 : 0x81]);
  const data = [...memory].flatMap(v => [v >> 4, v & 15]);
  const offset = 144 + block * 224;
  return [0, 128].map(i => dt1(0x42, [72, (offset + i) >> 7, (offset + i) & 127], data.slice(i, i + 128)));
}

test("SC-55 bulk addresses reassemble out of order, across lead-ins, including muted backups", () => {
  const [first, last] = gsBlock(1, 4, 39, false);
  const kit = gsBlock(0, 8, 16, true);
  const setup = inspect(track([first, ...kit], { leadIn: [last], params: { muted: true } }));
  assert.deepEqual(setup.devices[0].channels, [4, 8]);
  assert.equal(setup.sysexCount, 4);
  assert.equal(setup.channels[4].program, 39);
  assert.equal(setup.channels[4].confidence, "medium");
  assert.equal(setup.channels[8].drum, true);
  assert.match(setup.channels[8].evidence[0], /muted/);
  assert.equal(inspect(track([first]), track([last])).channels[4].program, null);
  assert.equal(inspect(track([first, last, pc(99)], { channel: 4 })).channels[4].program, null);
});

test("U-20 links the temporary patch and internal tone, skipping disabled parts and PCM cards", () => {
  const patch = new Uint8Array(80);
  patch[0x1b] = 8;
  for (let i = 0; i < 6; i++) patch[0x20 + i * 8] = i ? 16 : 5;
  const timbre = new Uint8Array(32);
  timbre.set(Buffer.from("Solo Bass"));
  timbre[12] = 46;
  const split = bytes => [...bytes].flatMap(v => [v & 15, v >> 4]);
  const setup = () => inspect(track([
    dt1(0x2b, [0, 6, 0], split(patch).slice(0, 128)), dt1(0x2b, [0, 7, 0], split(patch).slice(128)),
    dt1(0x2b, [0, 16, 0], split(timbre)),
  ]));
  const result = setup();
  assert.deepEqual(result.devices[0].channels, [5, 8]);
  assert.equal(result.channels[8].drum, true);
  assert.equal(result.channels[5].program, 33);
  assert.equal(result.channels[5].patchName, "Solo Bass");
  timbre[12] |= 128;
  assert.equal(setup().channels[5].program, null);
});

test("K1 stored Multi reports section routing without guessing the sound of a user patch", () => {
  const memory = new Uint8Array(75);
  memory.set(Buffer.from("My Patch  "));
  memory[11] = 4;
  memory[11 + 16] = 127;
  memory[11 + 24] = 0x40;
  memory[11 + 32] = 6;
  memory[11 + 56] = 90;
  const checksum = memory.reduce((a, b) => a + b, 0xa5) & 127;
  const packet = sysex([0xf0, 0x40, 15, 0x20, 0, 3, 0, 76, ...memory, checksum, 0xf7]);
  const setup = inspect(track([packet]));
  assert.deepEqual(setup.devices[0].channels, [6]);
  assert.match(setup.channels[6].patchName, /Multi B-5 My Patch/);
  assert.match(setup.channels[6].evidence[0], /Single A-5/);
  assert.equal(setup.channels[6].program, null);
  packet.data[9] ^= 1;
  assert.match(inspect(track([packet])).warnings[0], /checksum/);
});

test("unknown, malformed and oversized messages are bounded and never create GM mappings", () => {
  const unknown = sysex([0xf0, 0x7f, 0x7f, 4, 1, 0, 82, 0xf7]);
  const setup = inspect(track([
    sysex([0xf0, 0x41, 0xf7]), sysex([0xf0, 0x41, 0xff, 0xf7]),
    sysex(new Uint8Array(65537)), ...Array(1100).fill(unknown),
  ]));
  assert.equal(setup.sysexCount, 1103);
  assert.equal(setup.devices.length, 0);
  assert.ok(setup.warnings.length <= 6);
  assert.ok(setup.warnings.some(w => /limit/.test(w)));
  assert.ok(setup.channels.every(c => c.program === null && !c.drum));
});

test("Auto Map combines audible tracks with decoded parts and preserves changing MIDI voices", () => {
  const { suggestChannelMap }=require("../lib/midi/auto-map.ts");
  const note={type:"note_on",tick:0,note:60,velocity:90};
  const data={
    arrangement:[], instrumentNames:[],
    patterns:[{index:1,tracks:[
      track([dt1(0x42,[64,17,0],[0,39,3]),hr16(9,1)]),
      track([note],{name:"Seq",channel:3}),
      track([note],{name:"Part A",channel:8}),
      track([pc(4),note,pc(6)],{name:"piano",channel:2}),
    ]}]
  };
  const suggestions=suggestChannelMap(data);
  assert.equal(suggestions[3].program,39);
  assert.equal(suggestions[3].fromSetup,true);
  assert.equal(suggestions[8].drum,true);
  assert.equal(suggestions[2].program,null);
  assert.equal(suggestions[2].conflict,true);
});
