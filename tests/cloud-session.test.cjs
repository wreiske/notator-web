const assert = require("node:assert/strict");
const test = require("node:test");
require("./register.cjs");
const { CloudSession } = require("../lib/cloud/session.ts");
const { followTransport, joinRoom } = require("../lib/cloud/live.ts");

const bytes = (n) => new Uint8Array([n]).buffer;
const snapshot = (n) =>
  new Response(bytes(n), {
    headers: {
      "X-Drive-Role": "editor",
      "X-File-Revision": String(n),
    },
  });

function setup(t, respond, role = "editor") {
  let key = "current";
  const previous = globalThis.window;
  globalThis.window = {
    localStorage: { getItem: () => key },
    location: { origin: "https://example.test" },
  };
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, options });
    return respond(url, options);
  });
  const events = [];
  const file = new CloudSession("private-id", "Piece.SON", 1, role, key, {
    onRevoked: () => events.push("revoked"),
    onSaved: () => events.push("saved"),
    async apply(data, current) {
      if (!current()) return false;
      events.push(new Uint8Array(data)[0]);
      return true;
    },
  });
  t.after(() => {
    file.dispose();
    globalThis.window = previous;
  });
  return {
    file,
    events,
    requests,
    changeAccount: () => {
      key = "other";
    },
  };
}

test("autosave batches repeated edits, preserving changes while a save is in flight", async (t) => {
  const first = Promise.withResolvers();
  const { file, events, requests } = setup(t, (_url, { body }) => {
    const rev = Number(body.get("revision"));
    return rev === 1 ? first.promise : Response.json({ revision: rev + 1 });
  });
  file.edit(bytes(5));
  file.edit(bytes(9));
  const saving = file.save();
  file.notice(2); // socket echo before POST's HTTP response
  file.edit(bytes(11));
  await file.save();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/files/private-id/revisions");
  assert.deepEqual(
    await requests[0].options.body.get("file").arrayBuffer(),
    bytes(9),
  );
  first.resolve(Response.json({ revision: 2 }));
  await saving;
  assert.equal(file.snapshot().pending, true);
  assert.deepEqual(events, []);
  await file.save();
  assert.equal(requests[1].options.body.get("revision"), "2");
  assert.deepEqual(
    await requests[1].options.body.get("file").arrayBuffer(),
    bytes(11),
  );
  assert.equal(file.snapshot().revision, 3);
  assert.equal(file.snapshot().pending, false);
  assert.deepEqual(events, ["saved"]);
});

test("a competing save never silently replaces a local edit", async (t) => {
  const { file, requests, events } = setup(t, (url) =>
    url.endsWith("/download")
      ? snapshot(3)
      : Response.json({ error: "Conflict" }, { status: 409 }),
  );
  file.edit(bytes(2));
  await file.save();
  assert.equal(file.snapshot().phase, "conflict");
  file.notice(3);
  await file.save();
  await file.reload();
  assert.equal(requests.length, 1);
  assert.deepEqual(events, []);
  await file.reload(true);
  assert.deepEqual(events, [3]);
  assert.equal(file.snapshot().pending, false);
  assert.equal(file.snapshot().revision, 3);
});

test("an open note editor defers incoming changes, even during a download", async (t) => {
  const arriving = Promise.withResolvers();
  const { file, requests, events } = setup(t, () => arriving.promise);
  file.block(true);
  file.notice(3);
  assert.equal(requests.length, 0);
  file.block(false);
  assert.equal(requests.length, 1);
  file.edit(bytes(9));
  arriving.resolve(snapshot(3));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(file.snapshot().phase, "conflict");
  assert.deepEqual(events, []);
});

test("restore submits the expected head then opens the restored content", async (t) => {
  const { file, requests, events } = setup(t, (url) =>
    url.endsWith("/download") ? snapshot(3) : Response.json({ revision: 3 }),
  );
  file.edit(bytes(2));
  await file.save(1);
  assert.equal(requests.length, 0);
  file.notice(2);
  t.mock.method(globalThis, "fetch", async () => snapshot(2));
  await file.reload(true);
  t.mock.restoreAll();
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    if (url.endsWith("/download")) return snapshot(3);
    assert.equal(opts.body.get("revision"), "2");
    assert.equal(opts.body.get("restore"), "1");
    assert.equal(opts.body.has("file"), false);
    return Response.json({ revision: 3 });
  });
  await file.save(1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(file.snapshot().revision, 3);
  assert.deepEqual(events, [2, 3]);
});

test("a viewer, revoked editor, or different account cannot autosave this document", async (t) => {
  const { file, requests, events, changeAccount } = setup(
    t,
    () => Response.json({ error: "No access" }, { status: 403 }),
    "viewer",
  );
  file.edit(bytes(4));
  await file.save();
  assert.equal(requests.length, 0);
  file.notice(1, "editor");
  await file.save();
  assert.deepEqual(events, ["revoked"]);
  file.edit(bytes(8));
  await file.save();
  assert.equal(requests.length, 1);
  changeAccount();
  await assert.rejects(file.history());
  assert.equal(requests.length, 1);
});

test("a save failure retains the local revision and can be retried", async (t) => {
  let fail = true;
  const { file, events } = setup(t, () =>
    fail
      ? Response.json({ error: "Drive full" }, { status: 413 })
      : Response.json({ revision: 2 }),
  );
  file.edit(bytes(9));
  await file.save();
  assert.equal(file.snapshot().message, "Drive full");
  assert.equal(file.snapshot().pending, true);
  fail = false;
  await file.save();
  assert.deepEqual(events, ["saved"]);
  assert.equal(file.snapshot().revision, 2);
});

test("live room authenticates by subprotocol, separates peers and closes cleanly", async (t) => {
  const { file, events } = setup(t, () => snapshot(2));
  const before = globalThis.WebSocket;
  let socket;
  function capture(value) {
    socket = value;
  }
  globalThis.WebSocket = class FakeSocket {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    constructor(url, protocols) {
      this.url = url;
      this.protocols = protocols;
      capture(this);
    }
    close() {
      this.readyState = 3;
    }
    send(data) {
      this.sent = JSON.parse(data);
    }
    receive(data) {
      this.onmessage({ data: JSON.stringify(data) });
    }
  };
  t.after(() => {
    globalThis.WebSocket = before;
  });
  const people = [],
    positions = [],
    commands = [];
  const room = joinRoom(file, {
    roster: (m) => people.push(m),
    cursor: (p) => positions.push(p),
    transport: (e) => commands.push(e),
  });
  assert.equal(socket.url.href, "wss://example.test/api/files/private-id/live");
  assert.deepEqual(socket.protocols, ["notator", "bearer.current"]);
  socket.receive({ type: "welcome", id: "self", revision: 2, role: "editor" });
  socket.receive({
    type: "presence",
    members: [
      { id: "self", name: "Me" },
      { id: "another", name: "You" },
    ],
  });
  socket.receive({ type: "cursor", id: "self", x: 0.4, y: 0.5 });
  socket.receive({ type: "cursor", id: "another", x: 0.2, y: 0.5 });
  socket.receive({
    type: "transport",
    id: "another",
    action: "play",
    tick: 96,
    tempo: 125,
  });
  assert.deepEqual(people, [[{ id: "another", name: "You" }]]);
  assert.equal(positions.length, 1);
  assert.equal(commands.length, 1);
  room.send({ type: "cursor", x: 0.1, y: 0.2 });
  assert.deepEqual(socket.sent, { type: "cursor", x: 0.1, y: 0.2 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, [2]);
  socket.onclose({ code: 4403 });
  assert.deepEqual(events, [2, "revoked"]);
  room.close();
  assert.equal(socket.readyState, 3);
});

test("transport follows a valid play command without touching an armed recording", () => {
  const calls = [];
  const engine = {
    getState: () => "stopped",
    getRecordArmed: () => false,
    getPunchActive: () => false,
    isRecordingActive: () => false,
    setTempo: (n) => calls.push(["tempo", n]),
    seekSongTick: (n) => calls.push(["seek", n]),
    play: () => calls.push(["play"]),
  };
  const play = { action: "play", tick: 192, tempo: 96 };
  followTransport(engine, {}, play);
  followTransport(engine, {}, { ...play, tick: -1 });
  followTransport({ ...engine, getSongTick: () => 0 }, {}, { ...play, tick: 0x7fffffff });
  followTransport({ ...engine, getRecordArmed: () => true }, {}, play);
  assert.deepEqual(calls, [["tempo", 96], ["seek", 192], ["play"]]);
});
