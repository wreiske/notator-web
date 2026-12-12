import { imgName } from "./img";

const sums = Uint32Array.from({ length: 256 }, (_, i) => {
  let n = i;
  for (let bit = 0; bit < 8; bit++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});

function crc32(file: Uint8Array) {
  let sum = 0xffffffff;
  for (const byte of file) sum = (sum >>> 8) ^ sums[(sum ^ byte) & 255];
  return (sum ^ 0xffffffff) >>> 0;
}

/** Store already-compressed GEM pages together for a single download.
 * No input filename or printer path is copied into a ZIP entry. */
export function imageArchive(title: string, pages: Uint8Array[]) {
  if (!pages.length || pages.length > 65534)
    throw new Error("Too many pages for a single ZIP.");
  const names = pages.map((_, i) =>
    new TextEncoder().encode(imgName(title, i, pages.length)),
  );
  const index = pages.reduce(
    (sum, page, i) => sum + page.length + 30 + names[i].length,
    0,
  );
  const size = names.reduce((sum, name) => sum + 46 + name.length, 0);
  if (index + size > 128 * 1024 * 1024)
    throw new Error("Choose a shorter print range for this ZIP.");
  const zip = new Uint8Array(index + size + 22);
  const data = new DataView(zip.buffer);
  function word(offset: number, n: number) {
    data.setUint16(offset, n, true);
  }
  function long(offset: number, n: number) {
    data.setUint32(offset, n, true);
  }

  let pos = 0,
    dir = index;
  for (const [i, page] of pages.entries()) {
    long(pos, 0x04034b50);
    word(pos + 4, 10); // version 1.0, method 0 (stored)
    word(pos + 12, 33); // DOS epoch
    long(pos + 14, crc32(page));
    long(pos + 18, page.length);
    long(pos + 22, page.length);
    word(pos + 26, names[i].length);
    zip.set(names[i], pos + 30);
    zip.set(page, pos + 30 + names[i].length);

    long(dir, 0x02014b50);
    word(dir + 4, 10);
    zip.copyWithin(dir + 6, pos + 4, pos + 30);
    long(dir + 42, pos);
    zip.set(names[i], dir + 46);
    pos += 30 + names[i].length + page.length;
    dir += 46 + names[i].length;
  }
  long(dir, 0x06054b50);
  word(dir + 8, pages.length);
  word(dir + 10, pages.length);
  long(dir + 12, size);
  long(dir + 16, index);
  return zip;
}
