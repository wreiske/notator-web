function packet(area, offset, bytes, unit = 16) {
  const body = [area, offset >> 7, offset & 127, ...bytes];
  return Buffer.from([
    240,
    65,
    unit,
    66,
    18,
    ...body,
    -body.reduce((s, b) => s + b) & 127,
    247,
  ]);
}
function voice(block, program = 33, ch = 0, bank = 0) {
  const b = Buffer.alloc(35);
  b.set([bank, program, ch]);
  b.fill(1, 3, 21);
  b.set([0, 52, 8, 2, 84, 91, 69, 34, 34, 82, 16, 17, 88, 111], 21);
  return packet(64, (16 + block) * 128, b);
}
function drum() {
  const b = Buffer.alloc(908);
  b.write("POWER", 896);
  [55, 106, 3, 119, 100, 22, 17].forEach((v, row) => (b[row * 128 + 38] = v));
  const bytes = [...b].flatMap((x) => [x >> 4, x & 15]),
    out = [];
  for (let i = 0; i < bytes.length; i += 121)
    out.push(packet(73, 2048 + i, bytes.slice(i, i + 121)));
  return out;
}
module.exports = { packet, voice, drum };
