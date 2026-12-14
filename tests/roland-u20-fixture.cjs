// Synthetic, checksummed DT1 images for file-only testing.
const area = 128 * 128;
function blocks(address, bytes, step = 128, unit = 16) {
  const result = [];
  const n = [...bytes].flatMap((x) => [x & 15, x >> 4]);
  for (let i = 0; i < n.length; i += step) {
    const a = address + i;
    const body = [a >> 14, (a >> 7) & 127, a & 127, ...n.slice(i, i + step)];
    result.push(
      Buffer.from([
        240,
        65,
        unit,
        43,
        18,
        ...body,
        -body.reduce((a, b) => a + b) & 127,
        247,
      ]),
    );
  }
  return result;
}
function packets({ temp = false, control = true, card = false, edit } = {}) {
  const offset = card ? 64 : 0;
  const patch = Buffer.alloc(80);
  patch.write("Night Set");
  patch[27] = 16;
  for (let i = 0; i < 6; i++) patch[32 + i * 8] = 16;
  patch.set([1, 1, 224, 127, 128, 59, 1, 127], 30);
  patch.set([2, 2, 224, 15, 60, 127, 32, 111], 38);
  const timbres = Buffer.alloc(64);
  timbres.write("Low End");
  timbres.set([46, 0, 0, 127, 136, 136, 60, 20, 78], 12);
  timbres.write("Horns", 32);
  timbres.set([22, 3, 0, 96, 136, 136, 69, 32, 78], 44);
  edit?.(patch, timbres);
  return [
    ...(control ? blocks(0, [125, 48, 0, 0, 0, 16]) : []),
    ...blocks(temp ? 6 * 128 : 3 * area + (offset + 2) * 160, patch, 97),
    ...(temp
      ? [
          ...blocks(16 * 128, timbres.slice(0, 32)),
          ...blocks(17 * 128, timbres.slice(32)),
        ]
      : blocks(2 * area + (1 + offset * 2) * 64, timbres, 113)),
  ];
}
module.exports = { area, blocks, packets };
