// Original Atari pointer tests for the event-list beams and vertical Matrix.
// All inputs are synthetic. Store hashes of the complete saved event stream.
const { resolve } = require("node:path");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { openSonDocument } = require("./midi-corpus.cjs");
const { source: base, body, editorSession } = require("./mark321.cjs");
const { plan } = require("./gesture321.cjs");
const plain = [
  [0, 65, 192],
  [389, 62, 100],
  [780, 67, 120],
];
const chord = [
  [0, 60, 178],
  [0, 62, 90],
  [0, 67, 120],
  [0, 68, 50],
  [96, 70, 72],
  [192, 66, 120],
];
const cases = {};
function add(name, points, options = {}) {
  cases[name] = { points, ...options };
}
for (const d of [6, 10, 12, 14, 16, 18, 22, 24, 30, 38, 48]) {
  add("move" + d, [
    [300, 238],
    [300, 238 + d],
  ]);
  add(
    "graphic" + d,
    [
      [72, 152],
      [72 + d, 152],
    ],
    { beam: 0 },
  );
}
for (const d of [-18, -12, -8, -4, 6, 12, 14, 18, 24]) {
  add(
    "offGrid" + d,
    [
      [276, 280],
      [276, 280 + d],
    ],
    { index: 2 },
  );
  add(
    "length" + d,
    [
      [300, 248],
      [300, 248 + d],
    ],
    { tip: true },
  );
  add(
    "beamLength" + d,
    [
      [86, 158],
      [86 + d, 158],
    ],
    { beam: 0, tip: true },
  );
}
for (const d of [-32, -8, 8, 16, 22, 30]) {
  add("pitch" + d, [
    [300, 238],
    [300 + d, 256],
  ]);
  add(
    "deposit" + d,
    [
      [300, 238],
      [300 + d, 268],
    ],
    { right: true },
  );
}
add("pitchThenTime", [
  [300, 238],
  [318, 238],
  [334, 270],
]);
add("timeThenPitch", [
  [300, 238],
  [300, 248],
  [334, 270],
]);
add(
  "fine",
  [
    [300, 238],
    [300, 266],
  ],
  { fine: true },
);
add(
  "fineOffGrid",
  [
    [276, 280],
    [276, 294],
  ],
  { index: 2, fine: true },
);
add("erase", [[300, 238]], { right: true });
add("eraseSecond", [[276, 280]], { right: true, index: 2 });
add(
  "paint",
  [
    [330, 266],
    [370, 294],
  ],
  { right: true, index: null },
);
add(
  "sweep",
  [
    [330, 262],
    [330, 268],
    [330, 274],
    [330, 280],
  ],
  { right: true, index: null },
);
add(
  "chord",
  [
    [330, 266],
    [346, 266],
  ],
  { right: true, index: null },
);
add(
  "second",
  [
    [276, 280],
    [326, 306],
  ],
  { right: true, index: 2 },
);
add("sample", [[346, 320]], { right: true, index: null, pick: 2 });
add("sampleFirst", [[334, 256]], { right: true, index: null, pick: 0 });
add(
  "carry",
  [
    [300, 238],
    [318, 266],
    [350, 278],
  ],
  { right: true },
);
add(
  "repeat",
  [
    [300, 238],
    [330, 280],
  ],
  { right: true, control: true },
);
for (const y of [
  238, 244, 256, 260, 264, 266, 268, 270, 274, 280, 292, 316, 342,
]) {
  add("draw" + y, [[330, y]], { right: true, index: null });
}
for (const hi of [false, true]) {
  const flag = hi ? "hi" : "low";
  add(
    flag + "Move",
    [
      [300, 238],
      [300, 258],
    ],
    { hi },
  );
  add(
    flag + "Pitch",
    [
      [300, 238],
      [324, 238],
    ],
    { hi },
  );
  add(
    flag + "Graphic",
    [
      [72, 152],
      [100, 152],
    ],
    { beam: 0, hi },
  );
  add(
    flag + "Length",
    [
      [86, 158],
      [100, 158],
    ],
    { beam: 0, tip: true, hi },
  );
  add(
    flag + "Control",
    [
      [72, 168],
      [106, 168],
    ],
    { beam: 1, cc: true, hi },
  );
  add(flag + "Draw", [[336, 264]], { hi, right: true, index: null });
  add(flag + "Fine", [[330, 266]], {
    right: true,
    index: null,
    fine: true,
    hi,
  });
}
for (const z of [-3, -2, -1, 1, 2, 3, 4, 5]) {
  add("zoom" + z, [[334, 278]], { right: true, index: null, z });
}
for (const n of [2, 3, 4]) {
  add(
    "lasso" + n,
    [
      [86, 156],
      [96, 156],
      [96, 156 + (n - 1) * 16],
    ],
    { beam: 0, tip: true, group: n },
  );
}
for (const off of [0, 5, 9, 16, 21, 24, 27, 31, 36, 41, 47]) {
  const y = 280 + 2 * Math.floor(off / 16);
  for (const d of [-10, -8, -4, 4, 8, 10]) {
    add(
      "offset" + off + "by" + d,
      [
        [276, y],
        [276, y + d],
      ],
      { index: 2, off },
    );
  }
}
for (const off of [
  1, 2, 3, 4, 12, 15, 17, 18, 19, 20, 23, 32, 33, 34, 35, 37, 39, 40, 44,
]) {
  const y = 280 + 2 * Math.floor(off / 16);
  for (const d of [4, 6, 8]) {
    add(
      "edge" + off + "by" + d,
      [
        [276, y],
        [276, y + d],
      ],
      { index: 2, off },
    );
  }
  add(
    "edgeG" + off,
    [
      [118 + 2 * Math.floor(off / 16), 168],
      [122 + 2 * Math.floor(off / 16), 168],
    ],
    { beam: 1, off },
  );
}
for (const off of [
  5, 6, 7, 8, 9, 10, 11, 16, 24, 25, 27, 28, 29, 30, 31, 36, 38, 41, 45, 47,
]) {
  const x = 118 + 2 * Math.floor(off / 16);
  add(
    "otherG" + off,
    [
      [x, 168],
      [x + 4, 168],
    ],
    { beam: 1, off },
  );
  add(
    "otherGLeft" + off,
    [
      [x, 168],
      [x - 4, 168],
    ],
    { beam: 1, off },
  );
}
// Release times in 71 Hz monochrome frames. Derive the number of
// dispatches from the duration, using the same timing as the player.
for (const name of ["draw280", "erase", "eraseSecond", "sample", "hiDraw", "hiFine"]) {
  const frames = name === "sample"
    ? [23, 46, 72, 96, 120, 144]
    : cases[name].hi
      ? [32, 60, 88, 110, 139, 166]
      : [32, 58, 80, 106, 131, 153];
  for (const held of frames) {
    cases["hold_" + name + "_" + held] = { ...cases[name], held };
  }
}
async function source(p) {
  // The follow probes start with the standard test track in the Undo slot.
  const d = await openSonDocument(
    p.next == null ? await base(p) : await source({ hi: p.hi }),
  );
  try {
    const events = p.next != null
      ? [plain[0], [p.next, 62, 100], [p.third ?? p.next + 172, 67, 120]]
      : p.off == null ? plain : [plain[0], [384 + p.off, 62, 100], plain[2]];
    d.setTrackNotes(
      1,
      0,
      (p.group ? chord : events).map(([start, key, len], i) => ({
        start,
        key,
        end: start + len,
        velocity: 55 + i * 5,
      })),
    );
    if (p.cc) d.insertEvent(1, 0, 11, 48, 7, 55, 0);
    return Buffer.from(d.toBytes());
  } finally {
    d.close();
  }
}
function actions(p) {
  const [first, ...moves] = p.points;
  const script = ["28 @55 18 @130 37 @90"];
  if (p.fine) script.push("28,302 l @8 L @45");
  if (p.pick != null)
    script.push(p.pick === 2 ? (p.aim && p.hi ? "276,330" : "276,280") : "300,238",
      p.aim ? "l @16 L @65" : "l @12 L @40");
  for (let i = 0; i < Math.abs(p.z); i++)
    script.push(p.z > 0 ? "24,336 l L @52" : "24,336 r R @52");
  if (p.via) script.push(p.via.join(","));
  script.push(first.join(","));
  const modifiers = [42, 29, 56].filter((k, i) => (k === 29 && p.control) || (p.mask & (1 << i)));
  for (const key of modifiers) script.push("d" + key);
  // The gesture adapter already waits four frames after button down.
  const dwell = p.right ? "@" + ((p.held ?? 16) - 4) : "@36";
  if (p.lag) script.push("@" + p.lag);
  script.push(p.right ? "r" : "l", dwell);
  for (const pt of moves) script.push(pt.join(","), dwell);
  script.push(p.right ? "R" : "L");
  for (const key of modifiers.reverse()) script.push("u" + key);
  script.push("@50 c 18 @90");
  return Buffer.from(plan({ actions: script.join(" "), capture: false }));
}
async function reference(root, name, capture = false) {
  const p = cases[name];
  return editorSession(root, name, await source(p), actions(p), capture);
}
const digest = (b) => createHash("sha256").update(b).digest("hex");
// Translate the pointer trail using the same grid conversions and stroke
// builder as the event editor. 3.21 starts with C1 at x=65, row 0 at y=228.
function gesture(p, snapshot) {
  const { events, fileTickScale: scale } = snapshot;
  const g = require("../../lib/notator/event-graphics.ts");
  const mouse = require("../../lib/notator/matrix-mouse.ts");
  const [[x, y], ...moves] = p.points;
  const [to, dy] = moves.at(-1) ?? [x, y];
  const snap = p.fine ? 1 : 48 * scale;
  let window = { first: 36, top: 0, zoom: 4 + (p.z ?? 0) };
  for (const [key, shift] of p.navigation ?? []) {
    window = mouse.matrixNavigation(window, key, shift, scale, []) ?? window;
  }
  const { first, top } = window;
  const zoom = g.matrixZoom[window.zoom];
  const source = g.matrixSource(events, p.index ?? 0);
  if (p.beam != null) {
    const rows = events.filter((e) => !e.note || g.attack(e));
    const row = rows[p.beam];
    if (!p.tip) return g.beamMove(row, to - x, scale, snap);
    const length = g.beamGate(
      g.matrixSource(events, row.index),
      to - 66,
      0,
      scale,
    );
    return g.beamLasso(
      events,
      rows.slice(p.beam, p.beam + (p.group ?? 1)),
      length,
    );
  }
  if (p.right) {
    const lift = p.index === null ? undefined : source;
    const position = ([cx, cy]) => ({
      point: g.matrixPoint(first, top, cx - 65, cy - 228, zoom, snap, true),
      tick: top + (cy - 228) * g.matrixStep(zoom),
      top,
    });
    // At high resolution the second note is at y=325. An unscaled
    // click at y=280 hits a blank, so no template was sampled.
    const sampled = p.pick != null && !(p.hi && p.pick === 2 && !p.aim);
    const picked = sampled
        ? g.matrixSource(events, p.pick)
        : g.stampDefaults(scale, 0);
    const notes = events.filter(g.attack).map((e) => g.matrixSource(events, e.index));
    const view = { first, top, scale, step: g.matrixStep(zoom), signatures: [], notes, events, other: events.filter(e => !e.note) };
    let brush = mouse.pressRightButton(position([x, y]), picked, lift, p.control, view);
    const list = JSON.parse(actions(p));
    // Zoom out also uses a right click, before the actual gesture.
    const press = list.findLastIndex(([, action]) => action === "rightdown");
    const release = list.findLastIndex(([, action]) => action === "rightup");
    const ms = (i) => ((list[i][0] - list[press][0]) * 224 * 501 * 1000) / 8021247;
    let cx = x, cy = y;
    let due = mouse.repeatDelay(scale, sampled, p.control, !!lift, view, position([x, y]), brush.stamp.length);
    for (let i = press + 1; due < ms(release);) {
      // Long moves can arrive in several IKBD packets.
      while (i < release && ms(i) <= due) {
        const [, dx, dy] = list[i++][1].split(" ");
        cx += 2 * Number(dx);
        cy += 2 * Number(dy);
      }
      const cursor = position([cx, cy]);
      brush = mouse.sampleRightButton(brush, cursor);
      due += mouse.repeatInterval(scale, p.control, brush, cursor);
    }
    return brush.edit;
  }
  const [a, b] = moves[0];
  const axis = mouse.velocityDrag(false, !!(p.mask & 4), true)
    ? "velocity" : p.tip ? "length" : g.axisFor(a - x, b - y);
  return g.stroke(
    g.matrixDrag(
      source,
      axis,
      axis === "pitch" ? to - x : dy - y,
      g.matrixStep(zoom),
      snap,
    ),
  );
}
async function actual(p) {
  const d = await openSonDocument(await source(p));
  try {
    const s = d.eventSnapshot(1, 0);
    const cmd = gesture(p, s);
    if (cmd.kind !== "matrix" || cmd.notes.length || cmd.erase.length)
      d.applyEventEdit(1, 0, s, p.right
        ? require("../../lib/notator/matrix-mouse.ts").stampCommand(cmd, p.pick ?? 0)
        : cmd);
    return body(Buffer.from(d.toBytes()));
  } finally {
    d.close();
  }
}
async function main() {
  const [folder, cmd, ...list] = process.argv.slice(2);
  assert(folder && ["compare", "record", "export"].includes(cmd));
  const hashes = {};
  let count = 0,
    errors = 0;
  for (const name of list.length ? list : Object.keys(cases)) {
    try {
      const ref = await reference(resolve(folder), name, cmd === "record");
      if (cmd === "export") hashes[name] = digest(ref);
      else if (cmd === "compare")
        assert.deepEqual(await actual(cases[name]), ref);
      count++;
    } catch (e) {
      console.error(name, e.message.slice(0, 260));
      errors++;
    }
  }
  if (cmd === "export" && !errors) console.log(JSON.stringify(hashes, null, 2));
  else console.error(count, "Matrix and graphic edits,", errors, "failures");
  if (errors) process.exitCode = 1;
}
if (require.main === module) main();
module.exports = { cases, source, actions, reference, digest, actual, gesture };
