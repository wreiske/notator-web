// Short synthetic memory image for local tests and file-only capture.
function packet(edit) {
  const b = Buffer.alloc(0x443);
  b.set(
    [
      9, 1, 1, 34, 36, 38, 42, 44, 46, 39, 67, 68, 48, 45, 41, 63, 51, 49, 65,
      62,
    ],
    0xc8,
  );
  b[0xdd] = 1;
  b.set([0x27, 0xb5], 0xfe);
  b[0x2d8] = 120;
  b.writeUInt16BE(0x8600, 0x210);
  b.writeUInt16BE(0x863c, 0x302);
  b.writeUInt16LE(0x8200 + b.length, 0x2cd);
  b.writeUInt16LE(0x7d00 - b.length, 0x2d1);
  b.set([60, 0, 3, 0], 0x400);
  [4, 15, 23, 25, 26, 46, 45, 31, 20, 20, 19, 22, 28, 30, 30, 37].forEach(
    (n, i) => b.set([n, 227, 112], 0x404 + 3 * i),
  );
  b.set(
    [128, 112, 33, 224, 0, 224, 128, 255, 7, 0, 100, 8, 150, 8, 255],
    0x434,
  );
  edit?.(b);
  const data = [240, 0, 0, 14, 1, 0];
  let bits = 0,
    word = 0;
  for (const x of b) {
    word = (word << 8) | x;
    bits += 8;
    while (bits >= 7) {
      bits -= 7;
      data.push((word >> bits) & 127);
    }
  }
  if (bits) data.push((word << (7 - bits)) & 127);
  return [...data, 247];
}
module.exports = { packet };
