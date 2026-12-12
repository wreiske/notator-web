const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { createEnv } = require("./worker-fixture.cjs");
const { uploadFile } = require("../lib/auth/api.ts");
const files = require("../functions/api/files/index.ts");
const fileDownload = require("../functions/api/files/[id]/download.ts");
const share = require("../functions/api/files/[id]/share.ts");
const shared = require("../functions/api/files/shared/[token].ts");
const songs = require("../functions/api/songs/index.ts");
const song = require("../functions/api/songs/[id].ts");
const download = require("../functions/api/songs/[id]/download.ts");
const comments = require("../functions/api/songs/[id]/comments.ts");
const like = require("../functions/api/songs/[id]/like.ts");
const rate = require("../functions/api/songs/[id]/rate.ts");
const profile = require("../functions/api/users/[id].ts");

const bytes = readFileSync(join(__dirname, "../public/demos/EXAMPLE.SON"));
const MB = 1024 * 1024;
const free = 20 * MB;
const metadata = {
  title: "  A new mix  ", description: "  Recorded to tape. ",
  year: "1993", hardware: [" Roland D-50 ", "Atari 1040ST"], tags: ["Synth", " tape"],
};

async function setup(t) {
  const env = createEnv();
  t.after(() => env.DB.close());
  await env.DB.exec(`
    INSERT INTO users (id, email, display_name) VALUES
      ('owner', 'owner@example.test', 'Tape Room'),
      ('other', 'other@example.test', 'DJ');
  `);
  return env;
}

function multipart(fields) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    form.append(key, key === "metadata" ? JSON.stringify(value) : value);
  }
  return form;
}

function request(env, handler, { user = "owner", id, token, query = "", body } = {}) {
  const method = handler.name.replace("onRequest", "").toUpperCase();
  const request = new Request("https://example.test/api/" + query, {
    method,
    body: body instanceof FormData || body === undefined ? body : JSON.stringify(body),
  });
  return handler({ env, request, params: { id, token }, data: { user: user && { id: user } } });
}

const file = (name = "Example.SON", data = bytes) => new File([data], name);
const upload = (env, fields = {}) => request(env, files.onRequestPost, {
  body: multipart({ file: file(), ...fields }),
});
const publish = (env, source = file(), data = metadata, user = "owner") =>
  request(env, songs.onRequestPost, {
    user,
    body: multipart({ metadata: data, ...(typeof source === "string" ? { fileId: source } : { file: source }) }),
  });
const removeFile = (env, id, user) => request(env, files.onRequestDelete, { query: "?id=" + id, user });
const removeSong = (env, id, user) => request(env, song.onRequestDelete, { id, user });
const library = async (env, options) => json(request(env, files.onRequestGet, options));
const list = (env, query, user = null) => json(request(env, songs.onRequestGet, { query, user }));

async function json(response, status = 200) {
  const result = await response;
  const data = await result.json();
  assert.equal(result.status, status, JSON.stringify(data));
  return data;
}

test("private uploads retain source modification times independently of cloud dates", async t => {
  const env = await setup(t);
  t.mock.method(globalThis, "fetch", (path, { body }) => {
    assert.equal(path, "/api/files");
    return request(env, files.onRequestPost, { body });
  });
  const original = "1987-04-22T15:30:46.000Z";
  const source = new File([bytes], "Mix.SON", { lastModified: Date.parse(original) });
  const { file: item } = await uploadFile(source, "/archive");
  assert.equal(item.source_modified_at, original);
  assert.notEqual(item.created_at, original);
  const view = await library(env, { query: "?folder=/archive" });
  assert.deepEqual(view.files, [item]);

  // A generated copy and a legacy upload have no original timestamp.
  assert.equal((await uploadFile(file(), undefined, null)).file.source_modified_at, null);
  assert.equal((await json(upload(env), 201)).file.source_modified_at, null);
});

test("invalid or ambiguous upload dates are rejected before writing an object", async t => {
  const env = await setup(t);
  for (const sourceModifiedAt of ["", "1987-02-30T11:00:00.000Z", "foo", file()]) {
    assert.equal((await upload(env, { sourceModifiedAt })).status, 400);
  }
  const body = multipart({ file: file(), sourceModifiedAt: "1987-04-22T15:30:46.000Z" });
  body.append("sourceModifiedAt", "1987-04-22T15:31:46.000Z");
  assert.equal((await request(env, files.onRequestPost, { body })).status, 400);
  assert.equal(env.R2.objects.size, 0);
});

test("private files and published songs compete for one atomic quota, including legacy files", async t => {
  const env = await setup(t);
  await env.DB.prepare(`INSERT INTO user_files (id, user_id, filename, folder, r2_key, file_size)
    VALUES ('legacy', 'owner', 'archive.son', '/old', 'legacy-key', ?)`)
    .bind(free - bytes.length).run();

  const responses = await Promise.all([upload(env), publish(env)]);
  assert.deepEqual(responses.map(r => r.status).sort(), [201, 413]);
  const denied = await json(responses.find(r => r.status === 413), 413);
  assert.equal(denied.code, "STORAGE_LIMIT");
  assert.deepEqual(denied.storage, { usedBytes: free, limitBytes: free });
  assert.equal(env.R2.objects.size, 1);
  assert.deepEqual((await library(env)).storage, denied.storage);
  assert.deepEqual((await library(env, { user: "other" })).storage, { usedBytes: 0, limitBytes: free });

  await env.DB.exec(`INSERT INTO billing_customers (user_id, customer_id, status, valid_until)
    VALUES ('owner', 'cus_local', 'active', unixepoch() + 600)`);
  const { song: extra } = await json(publish(env), 201);
  assert.deepEqual((await library(env)).storage, { usedBytes: free + bytes.length, limitBytes: 200 * MB });
  env.UPGRADED_STORAGE_MB = "80";
  assert.equal((await library(env)).storage.limitBytes, 80 * MB);
  await env.DB.exec("UPDATE billing_customers SET valid_until = unixepoch() - 1");
  assert.equal((await upload(env)).status, 413);
  assert.equal((await request(env, download.onRequestGet, { id: extra.id })).status, 200);
  await json(removeSong(env, extra.id));
  assert.deepEqual((await library(env)).storage, { usedBytes: free, limitBytes: free });
});

test("a single 20 MiB song fits, while one extra byte is rejected even on a paid account", async t => {
  const env = await setup(t);
  const full = new File([bytes, new Uint8Array(free - bytes.length)], "full.SON");
  const { song: entry } = await json(publish(env, full, { title: "Full", isPublic: false }), 201);
  assert.equal(entry.file_size, free);
  assert.equal(entry.is_public, 0);
  assert.deepEqual((await library(env)).storage, { usedBytes: free, limitBytes: free });
  assert.equal((await upload(env)).status, 413);
  await env.DB.exec(`INSERT INTO billing_customers (user_id, customer_id, status, valid_until)
    VALUES ('owner', 'cus_big', 'trialing', unixepoch() + 600)`);
  assert.equal((await upload(env, { file: new File([full, "x"], "over.SON") })).status, 413);
  assert.equal((await library(env)).storage.usedBytes, free);
  assert.equal(env.R2.objects.size, 1);
});

test("a very late R2 write cannot revive a collected reservation or leave an orphan", async t => {
  const env = await setup(t);
  const put = env.R2.put;
  env.R2.put = async (...args) => {
    await env.DB.exec("UPDATE storage_pending SET expires_at = 0");
    assert.equal((await library(env)).storage.usedBytes, 0);
    return put(...args);
  };
  assert.equal((await upload(env)).status, 409);
  assert.equal((await library(env)).files.length, 0);
  assert.equal(env.R2.objects.size, 0);
});

test("publishing an existing file at capacity never duplicates or prematurely deletes its R2 data", async t => {
  const env = await setup(t);
  const { file: item } = await json(upload(env, { folder: "/archive" }), 201);
  assert.equal("r2_key" in item, false);
  await env.DB.prepare(`INSERT INTO songs (id, user_id, title, r2_key, file_size, is_public)
    VALUES ('old', 'owner', 'Legacy', 'old-key', ?, 0)`).bind(free - bytes.length).run();
  assert.equal((await publish(env, item.id, metadata, "other")).status, 404);
  const { song: first } = await json(publish(env, item.id), 201);
  assert.equal((await publish(env, file(), { ...metadata, parentSongId: first.id }, "other")).status, 404);
  const { song: second } = await json(publish(env, item.id, { ...metadata, parentSongId: first.id }), 201);
  assert.equal(second.version, 2);
  assert.equal(second.parent_song_id, first.id);
  assert.equal(env.R2.objects.size, 1);
  const view = await library(env, { query: "?folder=/archive" });
  assert.deepEqual(view.folders, ["/archive"]);
  assert.deepEqual(view.files, [item]);
  assert.equal(view.storage.usedBytes, free);
  assert.equal((await removeFile(env, item.id, "other")).status, 404);
  assert.equal((await removeSong(env, first.id, "other")).status, 404);
  await json(removeSong(env, first.id));
  assert.equal((await json(request(env, song.onRequestGet, { id: second.id }))).song.parent_song_id, null);
  assert.equal((await request(env, fileDownload.onRequestGet, { id: item.id })).status, 200);
  await json(removeFile(env, item.id));
  assert.equal((await library(env)).storage.usedBytes, free);
  const audio = await request(env, download.onRequestGet, { id: second.id, user: null });
  assert.deepEqual(Buffer.from(await audio.arrayBuffer()), bytes);
  await json(removeSong(env, second.id));
  assert.equal(env.R2.objects.size, 0);
  assert.equal((await library(env)).storage.usedBytes, free - bytes.length);
});

test("library publish cannot restore a deleted source during a concurrent read", async t => {
  const env = await setup(t);
  const { file: item } = await json(upload(env), 201);
  const read = env.R2.get;
  env.R2.get = async (...args) => {
    const stale = await read(...args);
    await json(removeFile(env, item.id));
    return stale;
  };
  assert.equal((await publish(env, item.id)).status, 404);
  assert.equal((await list(env)).pagination.total, 0);
  assert.equal(env.R2.objects.size, 0);
});

test("library links require a live token and downloads preserve Unicode filenames safely", async t => {
  const env = await setup(t);
  const { file: { id } } = await json(upload(env, { file: file("Café; 夏.SON") }), 201);
  assert.equal((await request(env, fileDownload.onRequestGet, { id, user: null })).status, 401);
  assert.equal((await request(env, fileDownload.onRequestGet, { id, user: "other" })).status, 404);
  assert.equal((await request(env, share.onRequestPost, { id, user: "other" })).status, 404);
  const { token, shareUrl } = await json(request(env, share.onRequestPost, { id }));
  assert.equal(shareUrl, "https://example.test/shared?token=" + token);
  const get = () => request(env, shared.onRequestGet, { token, user: null });
  const response = await get();
  assert.match(response.headers.get("Content-Disposition"), /filename\*=UTF-8''Caf%C3%A9%3B%20%E5%A4%8F.SON/);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  assert.deepEqual(await json(request(env, share.onRequestPost, { id })), { shared: false });
  assert.equal((await get()).status, 404);
  const next = await json(request(env, share.onRequestPost, { id }));
  assert.notEqual(next.token, token);
  assert.equal((await get()).status, 404);
  await json(removeFile(env, id));
  assert.equal((await request(env, shared.onRequestGet, { token: next.token, user: null })).status, 404);
});

test("repeated create and revoke requests from multiple tabs preserve the requested state", async t => {
  const env = await setup(t);
  const { file: { id } } = await json(upload(env), 201);
  const set = shared => request(env, share.onRequestPost, { id, body: { shared } });
  const { token } = await json(set(true));
  assert.ok(token);
  assert.equal((await json(set(true))).token, token);
  assert.equal((await set("false")).status, 400);
  assert.deepEqual(await json(set(false)), { shared: false });
  assert.deepEqual(await json(set(false)), { shared: false });
  assert.equal((await library(env)).files[0].share_token, null);
  assert.notEqual((await json(set(true))).token, token);
  assert.equal((await request(env, shared.onRequestGet, { token, user: null })).status, 404);
});

test("public metadata is searchable, editable, and visibility governs every community interaction", async t => {
  const env = await setup(t);
  const { song: entry } = await json(publish(env), 201);
  const id = entry.id;
  assert.equal("r2_key" in entry, false);
  assert.equal(entry.title, "A new mix");
  assert.equal(entry.description, "Recorded to tape.");
  assert.equal(entry.year, "1993");
  assert.deepEqual(JSON.parse(entry.hardware), ["Roland D-50", "Atari 1040ST"]);
  assert.deepEqual(JSON.parse(entry.tags), ["Synth", "tape"]);
  for (const query of ["?q=roland", "?q=1993", "?tag=SYNTH", "?q=Room"]) {
    const result = await list(env, query);
    assert.deepEqual(result.songs, [entry]);
    assert.equal(result.pagination.total, 1);
  }
  for (const query of ["?tag=syn", "?q=%25", "?q=_", "?q=unavailable"]) {
    assert.equal((await list(env, query)).pagination.total, 0);
  }
  const publicProfile = async () => json(request(env, profile.onRequestGet, { id: "owner", user: null }));
  assert.deepEqual((await publicProfile()).songs, [entry]);
  const other = (handler, body) => request(env, handler, { id, user: "other", body });
  assert.equal((await other(song.onRequestPatch, { title: "unsafe" })).status, 404);
  assert.equal((await other(comments.onRequestPost, { body: "   Test" })).status, 201);
  assert.equal((await json(other(comments.onRequestGet))).comments[0].body, "Test");
  for (const liked of [true, false, true]) {
    assert.deepEqual(await json(other(like.onRequestPost)), { liked, likeCount: Number(liked) });
  }
  for (const score of [4, 5]) {
    assert.deepEqual(await json(other(rate.onRequestPost, { score })), {
      userRating: score, avgRating: score, ratingCount: 1,
    });
  }
  const detail = await json(other(song.onRequestGet));
  assert.equal(detail.userLiked, true);
  assert.equal(detail.userRating, 5);
  assert.equal(detail.song.play_count, 0);
  assert.equal((await request(env, download.onRequestGet, { id })).status, 200);
  assert.equal((await json(other(song.onRequestGet))).song.play_count, 0);
  assert.equal((await other(download.onRequestGet)).status, 200);
  const { song: edited } = await json(request(env, song.onRequestPatch, { id, body: {
    title: "Final", hardware: [" Korg M1 "], year: "", tags: [], isPublic: false,
  } }));
  assert.equal(edited.play_count, 1);
  assert.deepEqual(JSON.parse(edited.hardware), ["Korg M1"]);
  assert.equal(edited.year, null);
  assert.equal((await list(env)).pagination.total, 0);
  assert.deepEqual((await publicProfile()).songs, []);
  assert.equal((await request(env, songs.onRequestGet, { query: "?mine=1", user: null })).status, 401);
  assert.deepEqual((await list(env, "?mine=1&q=korg", "owner")).songs, [edited]);
  assert.deepEqual((await list(env, "?mine=1", "other")).songs, []);
  assert.equal((await request(env, download.onRequestGet, { id })).status, 200);
  assert.equal((await request(env, song.onRequestGet, { id })).status, 200);
  assert.equal((await request(env, comments.onRequestGet, { id })).status, 200);
  for (const [handler, body] of [
    [download.onRequestGet], [song.onRequestGet], [comments.onRequestGet],
    [comments.onRequestPost, { body: "Private?" }], [like.onRequestPost], [rate.onRequestPost, { score: 1 }],
  ]) {
    assert.equal((await other(handler, body)).status, 404);
  }
  const owner = await json(request(env, song.onRequestGet, { id }));
  assert.equal(owner.song.like_count, 1);
  assert.equal(owner.song.avg_rating, 5);
  await json(removeSong(env, id));
  for (const table of ["ratings", "likes", "comments"]) {
    assert.equal(await env.DB.prepare(`SELECT COUNT(*) n FROM ${table}`).first("n"), 0);
  }
});

test("upload and metadata validation rejects invalid .SON headers, legacy objects and malformed requests", async t => {
  const env = await setup(t);
  const broken = Buffer.from(bytes);
  broken.writeUInt32BE(2, 0x404);
  for (const source of [file("bad.txt"), file("bad.son", "x"), file("x.son", broken), ""]) {
    assert.equal((await upload(env, { file: source })).status, 400);
    assert.equal((await publish(env, source)).status, 400);
  }
  assert.equal((await upload(env, { folder: "/../outside" })).status, 400);
  assert.equal((await request(env, songs.onRequestPost, {
    body: multipart({ file: file(), fileId: "id", metadata }),
  })).status, 400);
  const oversized = new Request("https://example.test/api/files", {
    method: "POST", body: multipart({ file: file() }), headers: { "Content-Length": String(21 * MB) },
  });
  assert.equal((await files.onRequestPost({ env, request: oversized, data: { user: { id: "owner" } } })).status, 413);
  assert.equal((await request(env, song.onRequestPatch, { id: "test", body: { title: "x".repeat(33000) } })).status, 413);
  for (const invalid of [
    { title: 1 }, { title: " " }, { title: "x".repeat(101) }, { year: 1993 }, { year: "93" },
    { tags: ["x".repeat(31)] }, { hardware: 7 }, { hardware: ["x".repeat(61)] },
    { hardware: Array(21).fill("x") }, { hardware: [null] }, { isPublic: "false" },
  ]) {
    assert.equal((await publish(env, file(), { ...metadata, ...invalid })).status, 400);
    assert.equal((await request(env, song.onRequestPatch, { id: "test", body: invalid })).status, 400);
  }
  assert.equal(env.R2.objects.size, 0);
  await env.DB.prepare(`INSERT INTO user_files (id, user_id, filename, r2_key, file_size)
    VALUES ('legacy', 'owner', 'file.son', 'legacy', ?)`).bind(bytes.length).run();
  await env.R2.put("legacy", broken);
  assert.equal((await publish(env, "legacy")).status, 400);
  assert.equal((await list(env)).pagination.total, 0);
});

test("failed uploads release reservations, while failed object deletes stay revoked and retry", async t => {
  const env = await setup(t);
  const put = env.R2.put;
  env.R2.put = async () => { throw Error("put failed"); };
  assert.equal((await upload(env)).status, 503);
  assert.equal((await library(env)).storage.usedBytes, 0);
  env.R2.put = put;
  const batch = env.DB.batch;
  env.DB.batch = async () => { throw Error("D1 failed"); };
  assert.equal((await publish(env)).status, 503);
  assert.equal((await library(env)).storage.usedBytes, 0);
  assert.equal(env.R2.objects.size, 0);

  env.DB.batch = async statements => {
    await batch(statements);
    throw Error("D1 response lost after commit");
  };
  const { file: saved } = await json(upload(env), 201);
  env.DB.batch = batch;
  const view = await library(env);
  assert.equal(view.storage.usedBytes, bytes.length);
  const id = view.files[0].id;
  assert.equal(id, saved.id);
  assert.equal((await request(env, fileDownload.onRequestGet, { id })).status, 200);

  const { token } = await json(request(env, share.onRequestPost, { id }));
  const del = env.R2.delete;
  const log = t.mock.method(console, "error", () => {});
  env.R2.delete = async () => { throw Error("deletion failed"); };
  await json(removeFile(env, id));
  assert.equal(log.mock.callCount(), 1);
  assert.equal(env.R2.objects.size, 1);
  assert.equal((await request(env, shared.onRequestGet, { token })).status, 404);
  env.R2.delete = del;
  assert.equal((await library(env)).storage.usedBytes, 0);
  assert.equal(env.R2.objects.size, 0);
});
