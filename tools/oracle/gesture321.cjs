// Hatari key and pointer gestures. Move in increments of at most 48 mouse
// counts per axis, with time for the IKBD to deliver each packet.
function plan({ actions, hold = 4, capture = true }) {
  const list = [];
  let x = 320,
    y = 200,
    t = -960;
  function add(s, d = 22) {
    // Frame zero is reserved for the MIDI adapter's own entry key.
    if (t === 0) t++;
    list.push([t, s]);
    t += d;
  }
  for (const a of actions.split(" ")) {
    if (a.startsWith("@")) {
      t += +a.slice(1);
      continue;
    }
    if (a.includes(",")) {
      const [tx, ty] = a.split(",").map(Number);
      for (
        let n =
          1 + Math.floor(Math.max(Math.abs(tx - x), Math.abs(ty - y)) / 96);
        n;
        n--
      ) {
        const dx = Math.round((tx - x) / (2 * n)),
          dy = Math.round((ty - y) / (2 * n));
        add("relmouse " + dx + " " + dy, n === 1 ? 22 : 11);
        x += dx * 2;
        y += dy * 2;
      }
    } else if (a === "c") add("capture");
    else if (/^[du]/.test(a))
      add((a[0] === "d" ? "keydown " : "keyup ") + a.slice(1));
    else if (/^\d+$/.test(a)) add("keypress " + a);
    else
      add(
        { l: "leftdown", L: "leftup", r: "rightdown", R: "rightup" }[a],
        hold,
      );
  }
  if (capture) add("capture");
  return JSON.stringify(list);
}
module.exports = { plan };
