const test = require("node:test");
const assert = require("node:assert/strict");
require("./register.cjs");
const { downloadPublicSong, downloadUserFile } = require("../lib/auth/api.ts");

test("community links and private files use their own download endpoints", async t => {
  const urls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    urls.push(url);
    if (url.includes("/songs/")) assert.equal(options.headers.Authorization, undefined);
    return new Response(new Uint8Array([1, 2]), {
      headers: { "Content-Disposition": 'attachment; filename="DEMO.SON"' },
    });
  });
  const song = await downloadPublicSong("abcd-45");
  assert.equal(song.filename, "DEMO.SON");
  assert.deepEqual([...new Uint8Array(song.buffer)], [1, 2]);
  await downloadUserFile("my_file");
  await assert.rejects(downloadPublicSong(".."), /Invalid song link/);
  assert.deepEqual(urls, ["/api/songs/abcd-45/download", "/api/files/my_file/download"]);
});
