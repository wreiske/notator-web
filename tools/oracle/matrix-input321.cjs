// Compare the pointer-to-event conversion separately from our prediction
// of when GEM polls. Every replay uses just the original synthetic track,
// held buttons and mouse positions. No note identity or edit result.
const { readFileSync, existsSync } = require("node:fs");
const { join, resolve } = require("node:path");
const assert = require("node:assert/strict");
const { openSonDocument } = require("./midi-corpus.cjs");
const { editorSession, body } = require("./mark321.cjs");
const matrix = require("./matrix321.cjs");
const { cases, lags } = require("./mouse321.cjs");
const g = require("../../lib/notator/event-graphics.ts");
const m = require("../../lib/notator/matrix-mouse.ts");
async function inputEdit(p, trail, bytes, observe) {
  const d = await openSonDocument(bytes ?? await matrix.source(p));
  try {
    const s = d.eventSnapshot(1, 0);
    const { events, fileTickScale: scale } = s;
    const zoom = g.matrixZoom[4 + (p.z ?? 0)];
    const step = g.matrixStep(zoom);
    const snap = p.fine || !s.formatDivision ? 1 : 768 * scale / s.formatDivision;
    const notes = events
      .filter(g.attack)
      .map((e) => g.matrixSource(events, e.index))
      .filter(Boolean);
    let brush, motion, initialY, original;
    let stamp = g.stampDefaults(scale, 0);
    const view = { top: 0, step, notes, events, other: events.filter(e => !e.note), scale, signatures: [], rows: p.rows };
    for (const [cx, cy, buttons] of trail) {
      const x = cx - 65,
        y = cy - (372 - (p.rows ?? m.matrixHeight.normal));
      const key = g.matrixPoint(36, 0, x, y, zoom, snap, true);
      const tick = y * step;
      const cursor = { point: key, top: 0, tick };
      if (brush) {
        brush = m.sampleRightButton(brush, cursor);
      } else if (motion) {
        motion = m.mouseMotion(
          motion,
          original,
          initialY,
          x,
          y,
          buttons,
          36,
          0,
          step,
          snap,
        );
      } else {
        const grab = m.matrixGrab(notes, key.key, tick, 0, step);
        if (buttons === 2) {
          // The second Ctrl dispatch is itself an input here. Don't
          // synthesize an extra one as the browser's quick-click path does.
          brush = m.pressRightButton(cursor, stamp, grab?.note, false, view);
        } else if (grab && p.right) {
          stamp = grab.note;
        } else if (grab) {
          initialY = y;
          original = grab.note;
          motion = {
            x,
            y,
            note: original,
            axis: grab.handle === "length" ? "length" : undefined,
          };
        } else if (!p.right) break;
      }
      if (brush) observe?.(brush, cursor);
    }
    const op =
      brush?.edit ??
      (motion && motion.note !== original ? g.stroke(motion.note) : g.stroke());
    if (op.notes.length || op.erase.length)
      d.applyEventEdit(
        1,
        0,
        s,
        brush ? m.stampCommand(op, stamp.index ?? 0) : op,
      );
    return body(Buffer.from(d.toBytes()));
  } finally {
    d.close();
  }
}
function sampled(p, input) {
  const samples = input
    .filter((a) => a[2] === "matrix")
    .map(([, , , button, , x, y]) => [x, y, button]);
  if (p.beam != null) return [];
  if (!p.right) {
    // The active left drag polls the IKBD directly after the press.
    // Its destinations are given by the controlled pointer trail.
    // Ctrl can enter the handler while the button is still up.
    if (samples.length) assert.deepEqual(samples, [[...p.points[0], 1]]);
    return p.points.map((pt) => [...pt, 1]);
  }
  assert(samples.some(([, , button]) => button === 2));
  return samples;
}
async function replay(p, samples) {
  if (p.beam != null) return matrix.actual(p);
  return inputEdit(p, samples);
}
async function main() {
  const [folder, mode] = process.argv.slice(2);
  assert(folder && ["compare", "export", "progress"].includes(mode));
  const root = resolve(folder);
  let matrixRight = 0,
    matrixLeft = 0,
    beams = 0,
    dispatches = 0,
    variants = 0,
    differs = 0,
    errors = 0,
    first = 0;
  const data = {};
  for (const [key, p] of Object.entries(cases)) {
    const unique = new Map();
    let forecast, firstHash;
    for (const lag of lags(p, key)) {
      const name = lag ? key + "_lag" + lag : key;
      try {
        if (mode === "progress" && !existsSync(join(root, name, "result.SON")))
          continue;
        const ref = editorSession(
          root,
          name,
          await matrix.source(p),
          matrix.actions({ ...p, lag }),
          false,
        );
        const hash = matrix.digest(ref);
        const input = JSON.parse(
          readFileSync(join(root, name, "pointer.json"), "utf8"),
        );
        const samples = sampled(p, input);
        if (p.beam != null) beams++;
        else if (p.right) {
          matrixRight++;
          dispatches += samples.filter((a) => a[2] === 2).length;
        } else matrixLeft++;
        forecast ??= matrix.digest(await matrix.actual(p));
        if (hash !== forecast) differs++;
        firstHash ??= hash;
        const k = JSON.stringify(samples);
        if (unique.has(k)) {
          const item = unique.get(k);
          assert.equal(
            item[1],
            hash,
            "same pointer input yielded different saved bytes",
          );
          item[2]++;
        } else {
          variants++;
          unique.set(k, [samples, hash, 1]);
        }
        assert.equal(matrix.digest(await replay(p, samples)), hash);
      } catch (e) {
        if (errors++ < 35) console.error(name, e.message.slice(0, 179));
      }
    }
    if (firstHash && forecast === firstHash) first++;
    data[key] = [...unique.values()];
  }
  console.error({
    matrixRight,
    matrixLeft,
    beams,
    dispatches,
    variants,
    first,
    differs,
    errors,
  });
  if (mode === "export" && !errors) {
    console.log(
      "{\n" +
        Object.entries(data)
          .map(([k, v]) => "  " + JSON.stringify(k) + ": " + JSON.stringify(v))
          .join(",\n") +
        "\n}",
    );
  }
  if (errors) process.exitCode = 1;
}
if (require.main === module) main();
module.exports = { inputEdit, replay };
