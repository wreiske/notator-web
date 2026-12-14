import type { EngravedItem, EngravedMeasure, StaffId } from "./engraver";
import type { PrintBar } from "./print-spacing";

/** F:27494..27568. The first column whose right bearing reaches the
 * edge is already too far. If the first beat cannot finish, rounding
 * its last fitted tick down leaves the source position unchanged.
 * Keep the natural columns that are at least partially on the page.
 * Only the optional opening IMG sheet uses this non-advancing pass. */
export function stalledBeat(
  bar: PrintBar,
  from: number,
  budget: number,
  unit: number,
  pen: number,
) {
  const a = bar.anchors;
  const first = a.findIndex((p) => p.tick === from);
  const beat = a.find((p) => p.tick === from + 192);
  if (first < 0 || !beat || from % 192) return;
  const origin = from ? a[first].x - 1.5 * unit : 0;
  // A complete bar also reserves the space before its closing rule.
  const extent = beat === a.at(-1) ? bar.width : beat.x - 1.5 * unit;
  if (extent - origin < budget - 1e-6) return;
  let stop = first + 1;
  // Even the three reserved dots at the right of a 300 dpi sheet
  // can carry the edge of a notehead from the following column.
  while (stop < a.length - 1 && a[stop].x - origin - unit / 2 < budget + pen)
    stop++;
  const anchors = a.slice(first, stop + 1).map((p) => ({
    tick: p.tick - from,
    x: p.x - origin,
  }));
  return { bar: { anchors, width: budget }, next: a[stop].tick };
}

/** Automatic Page Preview can continue a single over-wide bar. A forced
 * number of bars instead sets the whole line's justification. The extra
 * column before the closing barline is charged only on the final piece. */
export function fitFirstBar(
  bar: PrintBar,
  from: number,
  budget: number,
  unit: number,
) {
  const a = bar.anchors;
  const first = from ? a.findIndex((p) => p.tick === from) : 0;
  if (first < 0) throw Error("Missing continuation column.");
  const final = a.length - 1;
  const origin = first ? a[first].x - 1.5 * unit : 0;
  const remaining = bar.width - origin;
  let stop = final;
  let width = remaining;
  if (remaining > budget + 1e-6 && first + 1 < final) {
    let beat = 0,
      halfBeat = 0,
      latest = 0;
    for (let j = first + 1; j < final; j++) {
      if (a[j].x - origin - 1.5 * unit > budget + 1e-6) break;
      latest = j;
      if (a[j].tick % 192 === 0) beat = j;
      else if (a[j].tick % 96 === 0) halfBeat = j;
    }
    // A sub-beat sheet can be too small for even one quarter. Advance
    // at least one actual column so no attack is repeated indefinitely.
    stop = beat || halfBeat || latest || first + 1;
    width = Math.max(unit * 2, a[stop].x - origin - 1.5 * unit);
  }
  const next = stop === final ? 0 : a[stop].tick;
  if (!from && !next) return { bar, next };
  const anchors = a
    .slice(first, stop)
    .map((c) => ({ tick: c.tick - from, x: c.x - origin }));
  anchors.push({ tick: a[stop].tick - from, x: width });
  return { bar: { width, anchors }, next };
}

/** Items and beam references are indexed inside a measure, by voice.
 * Do not drop a second voice when it begins before a later voice's tail. */
function staffSection(
  staff: EngravedMeasure["staves"][StaffId],
  from: number,
  to: number,
) {
  const indices = new Map<number, number>();
  const items: EngravedItem[] = [];
  for (const [i, item] of staff.items.entries()) {
    if (item.tickInMeasure < from || item.tickInMeasure >= to) continue;
    indices.set(i, items.length);
    const tickInMeasure = item.tickInMeasure - from;
    items.push(
      item.kind === "chord"
        ? { ...item, tickInMeasure, beamGroupId: -1 }
        : { ...item, tickInMeasure },
    );
  }
  const beams: typeof staff.beams = [];
  for (const b of staff.beams) {
    const itemIndices = b.itemIndices.flatMap((i) =>
      indices.has(i) ? [indices.get(i)!] : [],
    );
    if (itemIndices.length < 2) continue;
    const id = beams.length;
    for (const i of itemIndices) {
      const item = items[i];
      if (item.kind === "chord") item.beamGroupId = id;
    }
    beams.push({ ...b, id, itemIndices });
  }
  const tuplets = staff.tuplets?.flatMap((t) => {
    const start = indices.get(t.startItemIdx),
      end = indices.get(t.endItemIdx);
    return start == null || end == null
      ? []
      : [{ ...t, startItemIdx: start, endItemIdx: end }];
  });
  return { items, beams, tuplets };
}

export function barSection(
  m: EngravedMeasure,
  from: number,
  to: number,
  ids: StaffId[],
): EngravedMeasure {
  if (!from && !to) return m;
  const stop = to || m.lengthTicks;
  const staves = { ...m.staves };
  for (const id of ids) staves[id] = staffSection(staves[id], from, stop);
  const startTick = m.startTick + from;
  return {
    ...m,
    startTick,
    lengthTicks: stop - from,
    showTimeSig: !from && m.showTimeSig,
    continued: !!from,
    openEnd: !!to,
    staves,
    symbols: m.symbols.filter(
      (s) => s.tick >= startTick && (!to || s.tick < m.startTick + stop),
    ),
  };
}
