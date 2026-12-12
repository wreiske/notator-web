const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { createEnv } = require("./worker-fixture.cjs");
const { getStorage, collectStorage } = require("../functions/lib/storage.ts");
const route = require("../functions/api/files/[id]/revisions.ts");

const bytes = readFileSync(join(__dirname, "../public/demos/EXAMPLE.SON"));
const capacity = 20 * 1024 * 1024;

function edited(n) {
  const copy = Buffer.from(bytes);
  copy[16] = n;
  return copy;
}

async function setup(t) {
  const env = createEnv();
  const { DB, R2 } = env;
  t.after(() => DB.close());
  await DB.exec(`
    INSERT INTO users(id, email, display_name) VALUES
      ('owner', 'owner@example.test', 'Artist'),
      ('editor', 'editor@example.test', 'Guest Player'),
      ('viewer', 'viewer@example.test', 'Listener'),
      ('other', 'other@example.test', 'Stranger');
    INSERT INTO drive_members(owner_id, email, role) VALUES
      ('owner', 'editor@example.test', 'editor'),
      ('owner', 'viewer@example.test', 'viewer');
  `);
  await DB.prepare(`INSERT INTO user_files
      (id, user_id, filename, r2_key, file_size, is_shared, share_token)
    VALUES ('song','owner','Example.SON','original', ?, 1, 'public-link')`)
    .bind(bytes.length).run();
  await R2.put("original", bytes);
  function call(method, id, query, body) {
    const user = id ? { id, email: id + "@example.test" } : null;
    const request = new Request("https://example.test/api/files/song/revisions" + query, { method, body });
    const handler = method === "GET" ? route.onRequestGet : route.onRequestPost;
    return handler({ env, params: { id: "song" }, data: { user }, request });
  }
  const get = (id = "owner", query = "") => call("GET", id, query);
  const post = (id, pairs) => {
    const form = new FormData();
    for (const [key, value] of pairs) form.append(key, value);
    return call("POST", id, "", form);
  };
  const save = (id, base, contents = edited(base)) =>
    post(id, [["revision", base], ["file", new File([contents], "Edit.SON")]]);
  const restore = (id, base, rev) => post(id, [["revision", base], ["restore", rev]]);
  const usage = async (id = "owner") => (await getStorage(env, id)).usedBytes;
  const pending = () => DB.prepare("SELECT COUNT(*) AS n FROM storage_pending").first("n");
  return { env, DB, R2, get, post, save, restore, usage, pending };
}

async function json(promise, status = 200) {
  const response = await promise;
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
}

test("library history is private to current drive members and viewers are read-only", async t => {
  const { get, save, restore, DB, R2 } = await setup(t);
  for (const [user, status] of [[null, 401], ["other", 404]]) {
    assert.equal((await get(user, "?token=public-link")).status, status);
    assert.equal((await get(user, "?revision=1")).status, status);
    assert.equal((await save(user, 1)).status, status);
  }
  for (const role of ["owner", "editor", "viewer"]) {
    const state = await json(get(role));
    assert.equal(state.role, role);
    assert.equal(state.revision, 1);
    assert.equal(state.revisions.length, 1);
    assert.equal(state.revisions[0].author_name, "Artist");
    assert.equal(JSON.stringify(state).includes("public-link"), false);
    assert.equal("r2_key" in state.revisions[0], false);
    assert.equal("email" in state.revisions[0], false);
  }
  assert.equal((await save("viewer", 1)).status, 403);
  assert.equal((await restore("viewer", 1, 1)).status, 403);
  await DB.exec("DELETE FROM drive_members WHERE email = 'editor@example.test'");
  assert.equal((await get("editor")).status, 404);
  assert.equal((await save("editor", 1)).status, 404);
  assert.equal(R2.objects.size, 1);
});

test("edits create immutable owner-funded snapshots and restore preserves the intervening changes", async t => {
  const { get, save, restore, usage, R2 } = await setup(t);
  assert.deepEqual(await json(save("editor", 1)), { revision: 2 });
  assert.equal(await usage(), 2 * bytes.length);
  assert.equal(await usage("editor"), 0);
  assert.deepEqual(await json(restore("owner", 2, 1)), { revision: 3 });
  const { revisions } = await json(get("viewer"));
  assert.deepEqual(revisions.map(r => [r.revision, r.author_name, r.restored_from]), [
    [3, "Artist", 1], [2, "Guest Player", null], [1, "Artist", null],
  ]);
  assert.equal(await usage(), 2 * bytes.length);
  assert.equal(R2.objects.size, 2);
  for (const [n, data] of [[1, bytes], [2, edited(1)], [3, bytes]]) {
    const response = await get("viewer", "?revision=" + n);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), data);
  }
  assert.deepEqual(await json(restore("editor", 3, 2)), { revision: 4 });
  assert.equal((await json(get())).revisions[1].restored_from, 1);
});

test("a concurrent edit wins only once and stale saves never overwrite the winning version", async t => {
  const { get, save, restore, usage, R2, pending } = await setup(t);
  const responses = await Promise.all([save("owner", 1, edited(2)), save("editor", 1, edited(3))]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  const loser = await responses.find(r => r.status === 409).json();
  assert.equal(loser.code, "REVISION_CONFLICT");
  assert.equal(loser.revision, 2);
  assert.equal((await json(get())).revisions.length, 2);
  const winning = Buffer.from(await (await get("owner", "?revision=2")).arrayBuffer());
  assert.deepEqual(winning, responses[0].ok ? edited(2) : edited(3));
  assert.equal((await json(save("owner", 1), 409)).revision, 2);
  assert.equal((await json(restore("editor", 1, 1), 409)).revision, 2);
  assert.equal(R2.objects.size, 2);
  assert.equal(await pending(), 0);
  assert.equal(await usage(), 2 * bytes.length);
});

test("revocation during a pending R2 put or a restore prevents the database change", async t => {
  const { save, get, restore, R2, DB, pending } = await setup(t);
  const put = R2.put;
  R2.put = async (...args) => {
    await DB.exec("DELETE FROM drive_members WHERE email = 'editor@example.test'");
    return put(...args);
  };
  assert.equal((await save("editor", 1)).status, 404);
  assert.equal((await json(get())).revision, 1);
  assert.equal(R2.objects.size, 1);
  assert.equal(await pending(), 0);
  R2.put = put;
  await json(save("owner", 1));
  await DB.exec(`INSERT INTO drive_members(owner_id, email, role)
    VALUES ('owner', 'editor@example.test', 'editor')`);
  const head = R2.head;
  R2.head = async key => {
    await DB.exec("UPDATE drive_members SET role = 'viewer' WHERE email = 'editor@example.test'");
    return head.call(R2, key);
  };
  assert.equal((await restore("editor", 2, 1)).status, 403);
  assert.equal((await json(get())).revision, 2);
});

test("rolling history retains the original, respects quota at rotation, and never deletes a published version", async t => {
  const { env, get, save, restore, R2, DB, usage, pending } = await setup(t);
  for (let n = 1; n <= 10; n++) await json(save("editor", n));
  assert.equal(await usage(), bytes.length * 11);
  await DB.prepare(`INSERT INTO user_files(id, user_id, filename, r2_key, file_size)
    VALUES ('other-file', 'owner', 'Other.son', 'other', ?)`).bind(capacity - bytes.length * 11).run();
  assert.equal(await usage(), capacity);
  // Snapshot 2 is pinned by a published song, so it cannot be credited.
  await DB.exec(`INSERT INTO songs(id, user_id, title, r2_key, file_size)
    SELECT 'pub', user_id, 'Published', r2_key, file_size FROM file_revisions WHERE revision=2`);
  assert.equal((await json(save("owner", 11), 413)).code, "STORAGE_LIMIT");
  assert.equal((await json(get())).revision, 11);
  await DB.exec("DELETE FROM songs WHERE id='pub'");
  assert.deepEqual(await json(save("editor", 11)), { revision: 12 });
  assert.equal(await usage(), capacity);
  assert.equal(R2.objects.size, 11);
  assert.equal((await get("owner", "?revision=2")).status, 404);
  assert.deepEqual((await json(get())).revisions.map(r => r.revision),
    [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 1]);
  // Restore at capacity can reuse the very object due to be pruned.
  await json(restore("editor", 12, 3));
  assert.deepEqual(Buffer.from(await (await get("owner", "?revision=13")).arrayBuffer()), edited(2));
  assert.equal(await usage(), capacity);
  await DB.exec(`INSERT INTO songs(id, user_id, title, r2_key, file_size)
    SELECT 'preserved', user_id, 'Published', r2_key, file_size FROM file_revisions WHERE revision=1`);
  await DB.exec("DELETE FROM user_files WHERE id='song'");
  await collectStorage(env, "owner");
  assert.equal((await get("editor")).status, 404);
  assert.deepEqual([...R2.objects.keys()], ["original"]);
  assert.equal(await pending(), 0);
  await DB.exec("DELETE FROM songs WHERE id='preserved'");
  await collectStorage(env, "owner");
  assert.equal(R2.objects.size, 0);
});

test("malformed requests, provider errors and missing objects leave the current version intact", async t => {
  const { get, post, save, restore, R2, pending } = await setup(t);
  const file = new File([bytes], "Edit.SON");
  for (const pairs of [
    [["file", file]], [["revision", "0"], ["file", file]],
    [["revision", "1"], ["revision", "2"], ["file", file]],
    [["revision", "1"], ["file", file], ["restore", "1"]],
    [["revision", "1"], ["restore", "1"]],
    [["revision", "1"], ["restore", "1e0"]],
  ]) assert.equal((await post("owner", pairs)).status, 400);
  assert.equal((await save("owner", 1, "wrong file")).status, 400);
  assert.equal((await get("owner", "?revision=0")).status, 400);
  const put = R2.put;
  R2.put = async () => { throw Error("unavailable"); };
  assert.equal((await save("owner", 1)).status, 503);
  assert.equal((await json(get())).revision, 1);
  assert.equal(await pending(), 0);
  R2.put = put;
  await json(save("owner", 1));
  await R2.delete("original");
  assert.equal((await restore("owner", 2, 1)).status, 404);
  assert.equal((await json(get())).revision, 2);
});
