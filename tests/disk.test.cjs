const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const {
  newSonDocument,
  scanAtariDisk,
} = require("../lib/son-parser/wasm-adapter.ts");
const {
  diskFilename,
  DiskSongs,
} = require("../components/files/DiskSongs.tsx");

test("Local disk results label each recovery and export only selected .SON bytes", async () => {
  const d = await newSonDocument();
  try {
    d.createTrack(1, 0);
    d.setTrackNotes(1, 0, [{ key: 36, start: 0, end: 48, velocity: 106 }]);
    const src = d.toBytes();
    const b = Buffer.alloc(512 * 300);
    for (const [at, v] of [
      [11, 512],
      [14, 1],
      [17, 32],
      [19, 300],
      [22, 1],
    ])
      b.writeUInt16LE(v, at);
    b[13] = 1;
    b[16] = 2;
    b.set(src, 5 * 512);
    const initial = Buffer.from(b);
    const file = new File([b], "Disk 1.ST");
    const direct = await scanAtariDisk(await file.arrayBuffer());
    assert.deepEqual(direct.songs, []);
    const recovered = await scanAtariDisk(await file.arrayBuffer(), true);
    assert.equal(recovered.songs.length, 1);
    assert.equal(recovered.songs[0].origin, "contiguous");
    assert.equal(diskFilename(file.name, recovered.songs[0]), "Disk_1-C2.SON");
    assert.deepEqual(recovered.songs[0].bytes, src);
    const reopened = await openSonDocument(recovered.songs[0].bytes);
    assert.equal(reopened.eventSnapshot(1, 0).events[0].data1, 36);
    reopened.close();
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), initial);
    for (const index of [direct, recovered]) {
      const isRecovery = index === recovered;
      const html = renderToStaticMarkup(
        createElement(DiskSongs, {
          disk: { file, index, recovered: isRecovery },
          scanning: false,
          back() {},
          recover() {},
          onOpen() {},
        }),
      );
      assert.match(
        html,
        isRecovery ? /Recovered file/ : /Search for lost songs/,
      );
      assert.doesNotMatch(html, /upload/i);
    }
    await assert.rejects(scanAtariDisk(new ArrayBuffer(77), true), /FAT12/);
  } finally {
    d.close();
  }
});
