const test = require("node:test");
const assert = require("node:assert/strict");
const { createEnv } = require("./worker-fixture.cjs");
const { scan } = require("../scripts/catalog-archive.cjs");
const { listFiles } = require("../lib/auth/api.ts");
const list = require("../functions/api/files/index.ts").onRequestGet;
const download =
  require("../functions/api/files/[id]/download.ts").onRequestGet;
const { relay } = require("../live/protocol.ts");
const fs = require("node:fs");
const path = require("node:path");

test("disk image timestamps preserve the FAT wall clock and require a matching original", (t) => {
  const { execFileSync } = require("node:child_process");
  const dir = fs.mkdtempSync(
    path.join(require("node:os").tmpdir(), "notator-dates-"),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "disk_001"));
  // A minimal FAT12 root directory with three empty files.
  const image = Buffer.alloc(720 * 512);
  const root = 7 * 512;
  const day = ((1992 - 1980) << 9) | (2 << 5) | 29;
  const clock = (23 << 11) | (59 << 5) | 29;
  for (const [i, name] of ["ATARI", "LATER", "BROKEN"].entries()) {
    const start = root + i * 32;
    image.write(name.padEnd(8) + "SON", start);
    image.writeUInt16LE(day, start + 24);
    image.writeUInt16LE(i === 2 ? 0xffff : clock, start + 22);
    fs.writeFileSync(path.join(dir, "disk_001", name + ".SON"), "");
  }
  image[root + 32 + 13] = 100; // Optional odd creation second.
  image.writeUInt16LE(day - 1, root + 32 + 16);
  fs.writeFileSync(path.join(dir, "disk_001.ST"), image);
  const python = process.platform === "win32" ? "python" : "python3";
  let records;
  try {
    records = JSON.parse(
      execFileSync(python, ["-B", "scripts/disk-timestamps.py", dir]),
    );
  } catch (error) {
    if (error.code === "ENOENT") return t.skip("Python unavailable");
    throw error;
  }
  const [atari, broken, later] = scan(dir, records).map((v) => v.metadata);
  assert.equal(atari.diskModified, "1992-02-29T23:59:58");
  assert.equal(atari.diskCreated, undefined);
  assert.equal(later.diskCreated, "1992-02-28T00:00:01");
  assert.equal(broken.diskDate, "1992-02-29");
  assert.equal(broken.diskModified, undefined);
  const original = records["disk_001/ATARI.SON"];
  delete original.hash;
  assert.equal(scan(dir, records)[0].metadata.diskModified, undefined);
  original.hash = "0".repeat(64);
  assert.throws(() => scan(dir, records), /Disk image differs/);
});

test("catalog preserves floppy provenance and recognizes original setup tracks", (t) => {
  const dir = fs.mkdtempSync(
    path.join(require("node:os").tmpdir(), "notator-archive-"),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const disk of ["disk_001", "disk_002"]) {
    fs.mkdirSync(path.join(dir, disk));
    fs.copyFileSync(
      "crates/son-parser/tests/fixtures/DEADNITE.SON",
      path.join(dir, disk, "DEADNITE.SON"),
    );
  }
  fs.writeFileSync(path.join(dir, "disk_001", "empty.son"), "");
  fs.writeFileSync(
    path.join(dir, "disk_001", "blank.SON"),
    Buffer.alloc(1024, 0xe5),
  );
  const items = scan(dir);
  assert.equal(items.length, 4);
  const d = items.find((x) => x.metadata.disk === "disk_002").metadata;
  assert.equal(d.category, "Arrangement");
  assert.deepEqual(d.copies, ["disk_001/DEADNITE.SON"]);
  assert.ok(d.instruments.includes("Drums"));
  assert.ok(d.hardware.includes("Alesis HR-16"));
  assert.ok(d.sections.includes("SETUP"));
  assert.equal(d.programs, 4);
  assert.equal(d.sysex, 0);
  assert.equal(items.filter((i) => i.metadata.issue).length, 2);
});

test("private listing and download require membership and never give editors link credentials", async (t) => {
  const env = createEnv();
  t.after(() => env.DB.close());
  await env.DB.exec(`
  INSERT INTO users (id,email) VALUES ('o','o@example.test'),('e','e@example.test'),('v','v@example.test');
  INSERT INTO user_files(id,user_id,filename,folder,file_size,r2_key,is_shared,share_token) VALUES ('id','o','Test.son','/',3,'key',1,'secret');
  INSERT INTO file_catalog VALUES('id','disk_001/Test.son',lower(hex(zeroblob(32))),'{"category":"Patterns"}');
  INSERT INTO drive_members(owner_id,email,role) VALUES ('o','e@example.test','editor'),('o','v@example.test','viewer');
  `);
  await env.R2.put("key", "abc");
  const as = (id, handler) =>
    handler({
      env,
      request: new Request("https://notator.online/api/files?drive=o"),
      params: { id: "id" },
      data: { user: id ? { id, email: id + "@example.test" } : null },
    });
  assert.equal((await as(null, list)).status, 401);
  assert.equal((await as("stranger", list)).status, 404);
  assert.equal((await as("stranger", download)).status, 404);
  for (const id of ["v", "e", "o"]) {
    const data = await (await as(id, list)).json();
    assert.equal(data.files[0].catalog.category, "Patterns");
    assert.equal("share_token" in data.files[0], id === "o");
    assert.equal("storage" in data, id === "o");
    assert.ok(!JSON.stringify(data).includes("r2_key"));
    const downloaded = await as(id, download);
    assert.equal(downloaded.status, 200);
    assert.equal(downloaded.headers.get("X-Drive-Role"), data.role);
    assert.equal(downloaded.headers.get("X-File-Revision"), "1");
  }
  await env.DB.exec("DELETE FROM drive_members WHERE owner_id='o'");
  assert.equal((await as("e", list)).status, 404);
  assert.equal((await as("e", download)).status, 404);
});
test("all folders is opt-in and stays inside the selected private drive", async (t) => {
  const env = createEnv();
  t.after(() => env.DB.close());
  await env.DB.exec(`
    INSERT INTO users (id,email) VALUES ('o','o@example.test'),('v','v@example.test');
    INSERT INTO user_files(id,user_id,filename,folder,file_size,r2_key,share_token) VALUES
      ('root','o','A.son','/',3,'key1',NULL),
      ('child','o','B.son','/Mixes & demos',3,'key2','secret'),
      ('other','v','C.son','/Elsewhere',3,'key3',NULL);
    INSERT INTO drive_members(owner_id,email,role) VALUES ('o','v@example.test','viewer');
  `);
  let user = { id: "v", email: "v@example.test" };
  t.mock.method(globalThis, "fetch", (path) =>
    list({
      env,
      request: new Request(new URL(path, "https://notator.online")),
      data: { user },
    }),
  );
  const ids = (data) => data.files.map((file) => file.id);
  assert.deepEqual(ids(await listFiles(undefined, "o")), ["root"]);
  assert.deepEqual(ids(await listFiles("/Mixes & demos", "o")), ["child"]);
  assert.deepEqual(ids(await listFiles(null)), ["other"]);
  const all = await listFiles(null, "o");
  assert.deepEqual(ids(all), ["root", "child"]);
  assert.deepEqual(all.folders, ["/", "/Mixes & demos"]);
  assert.equal(all.role, "viewer");
  assert.ok(all.files.every((file) => !("share_token" in file)));
  assert.equal("storage" in all, false);
  await env.DB.exec("DELETE FROM drive_members");
  await assert.rejects(listFiles(null, "o"), { status: 404 });
  user = null;
  await assert.rejects(listFiles(null, "o"), { status: 401 });
});

test("presence relay replaces forged identities and refuses arbitrary commands", () => {
  const peer = { id: "one", name: "Peer", role: "viewer" };
  const cursor = relay(
    peer,
    JSON.stringify({
      type: "cursor",
      x: 0.3,
      y: 0.5,
      id: "other",
      name: "Other",
      token: "hidden",
    }),
  );
  assert.deepEqual(cursor, {
    type: "cursor",
    x: 0.3,
    y: 0.5,
    id: "one",
    name: "Peer",
  });
  const play = JSON.stringify({
    type: "transport",
    action: "play",
    tick: 13,
    tempo: 120,
  });
  assert.equal(relay(peer, play), undefined);
  assert.equal(relay({ ...peer, role: "editor" }, play).tick, 13);
  for (const command of [
    { type: "revision", revision: 2 },
    { type: "cursor", x: 1.1, y: 1 },
    { type: "sysex", data: [1, 2] },
    { type: "transport", action: "stop", tick: -1, tempo: 123 },
  ]) {
    assert.equal(
      relay({ ...peer, role: "owner" }, JSON.stringify(command)),
      undefined,
    );
  }
});
