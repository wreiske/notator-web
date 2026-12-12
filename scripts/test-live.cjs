// Run in the repository root with Wrangler 4, Miniflare, esbuild and ws installed.
// Alternatively set WRANGLER_MODULES to the package manager's node_modules path.
// Copies only application code and fixtures. All workers are local and have
// outbound HTTP disabled. No email binding, production metadata or real tokens.
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const root = process.cwd();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "notator-local-live-"));
const modules = process.env.WRANGLER_MODULES || path.join(root, "node_modules");
const load = createRequire(path.resolve(modules, "wrangler/package.json"));
const data = fs.readFileSync("public/demos/EXAMPLE.SON");
const port = Number(process.env.LIVE_TEST_PORT || 3275);
const base = "http://127.0.0.1:" + port;
const sockets = [];
const denied = () => {
  throw Error("Unexpected outbound request");
};

async function run() {
  for (const name of ["functions", "migrations", "live"]) {
    fs.cpSync(path.join(root, name), path.join(scratch, name), {
      recursive: true,
      filter: (file) =>
        fs.statSync(file).isDirectory()
          ? !path.basename(file).startsWith(".")
          : /\.(sql|ts)$/.test(file),
    });
  }
  fs.symlinkSync(
    path.join(root, "node_modules"),
    path.join(scratch, "node_modules"),
    "junction",
  );
  process.chdir(scratch);
  process.env.CI = "true";
  process.env.WRANGLER_LOG_PATH = path.join(scratch, "logs");
  process.env.WRANGLER_SEND_METRICS = "false";
  const { unstable_splitSqlQuery } = load("wrangler");
  const { Miniflare, convertV4MiniflareOptions = (v) => v } = load("miniflare");
  const { WebSocket } = load("ws");
  const esbuild = load("esbuild");
  execFileSync(
    process.execPath,
    [
      path.resolve(modules, "wrangler/bin/wrangler.js"),
      "pages",
      "functions",
      "build",
      "--compatibility-date=2025-01-01",
      "--outdir",
      "pages",
    ],
    { stdio: "inherit" },
  );
  esbuild.buildSync({
    entryPoints: ["live/index.ts"],
    bundle: true,
    format: "esm",
    external: ["cloudflare:workers"],
    outfile: "room.mjs",
  });
  esbuild.buildSync({
    entryPoints: ["functions/lib/auth.ts"],
    bundle: true,
    format: "cjs",
    platform: "node",
    outfile: "auth.cjs",
  });
  const { createToken } = require(path.join(scratch, "auth.cjs"));
  const secret = crypto.randomBytes(48).toString("hex");
  const auth = {
    owner: await createToken({ id: "owner" }, secret),
    guest: await createToken({ id: "guest" }, secret),
  };
  const db = { DB: "local-dummy" };
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      host: "127.0.0.1",
      port,
      workers: [
        {
          name: "notator",
          modules: true,
          scriptPath: "pages/index.js",
          compatibilityDate: "2025-01-01",
          d1Databases: db,
          r2Buckets: { R2: "local-dummy" },
          outboundService: denied,
          bindings: { JWT_SECRET: secret },
          durableObjects: {
            LIVE: {
              className: "SongRoom",
              scriptName: "notator-live",
              useSQLite: true,
            },
          },
          serviceBindings: {
            EMAIL: "notator-live",
            ASSETS: () => new Response("Unknown route", { status: 404 }),
          },
        },
        {
          name: "notator-live",
          modules: true,
          scriptPath: "room.mjs",
          compatibilityDate: "2026-11-30",
          d1Databases: db,
          outboundService: denied,
          durableObjects: { LIVE: { className: "SongRoom", useSQLite: true } },
        },
      ],
    }),
  );
  try {
    await mf.ready;
    const DB = await mf.getD1Database("DB", "notator");
    for (const file of fs
      .readdirSync("migrations")
      .filter((n) => n.endsWith(".sql"))
      .sort()) {
      const sql = fs.readFileSync("migrations/" + file, "utf8");
      await DB.batch(
        unstable_splitSqlQuery(sql).map((statement) => DB.prepare(statement)),
      );
    }
    await DB.prepare(
      "INSERT INTO users(id,email,display_name) VALUES ('owner','owner@example.test','Keyboardist'),('guest','guest@example.test','Member abcdef00')",
    ).run();
    console.log("Local D1 migrations applied.");
    async function api(who, route, method = "GET", body, status = 200) {
      const headers = { Authorization: "Bearer " + auth[who], Origin: base };
      if (typeof body === "string")
        headers["Content-Type"] = "application/json";
      const result = await fetch(base + "/api/" + route, {
        method,
        headers,
        body,
      });
      const value = await result.json();
      assert.equal(result.status, status, JSON.stringify(value));
      return value;
    }
    const form = new FormData();
    form.set("file", new File([data], "Test.SON"));
    const { file } = await api("owner", "files", "POST", form, 201);
    const route = "files/" + file.id;
    const wsUrl = base.replace("http:", "ws:") + "/api/" + route + "/live";
    function open(user, rejectStatus) {
      return new Promise((resolve, reject) => {
        const soc = new WebSocket(wsUrl, ["notator", "bearer." + auth[user]], {
          origin: base,
          handshakeTimeout: 4000,
        });
        sockets.push(soc);
        const messages = [];
        const close = new Promise((done) =>
          soc.once("close", (code) => done(code)),
        );
        soc.on("message", (msg) => messages.push(JSON.parse(msg)));
        soc.once("unexpected-response", (_request, response) => {
          response.resume();
          if (rejectStatus === response.statusCode) resolve();
          else
            reject(Error("Unexpected handshake HTTP " + response.statusCode));
        });
        soc.on("error", reject);
        soc.once("open", () => {
          if (rejectStatus || soc.protocol !== "notator")
            return reject(Error("Unexpected accepted handshake"));
          async function read(type, where = () => true) {
            for (let i = 0; i < 160; i++) {
              const n = messages.findIndex((m) => m.type === type && where(m));
              if (n >= 0) return messages.splice(n, 1)[0];
              await new Promise((done) => setTimeout(done, 25));
            }
            throw Error(
              "Missing " +
                type +
                " from " +
                user +
                " " +
                JSON.stringify(messages),
            );
          }
          resolve({
            soc,
            read,
            close,
            messages,
            send: (m) => soc.send(JSON.stringify(m)),
          });
        });
      });
    }
    await open("guest", 404);
    const grant = (role) =>
      DB.prepare(
        "INSERT INTO drive_members(owner_id,email,role) VALUES ('owner','guest@example.test',?)",
      )
        .bind(role)
        .run();
    await grant("editor");
    const a = await open("owner");
    const b = await open("guest");
    const user = await a.read("welcome");
    const guest = await b.read("welcome");
    assert.equal(user.role, "owner");
    assert.equal(guest.role, "editor");
    assert.equal(guest.revision, 1);
    const presence = await a.read("presence", (m) => m.members.length === 2);
    assert.deepEqual(presence.members.map((p) => p.name).sort(), [
      "Keyboardist",
      "guest@example.test",
    ]);
    console.log(
      "Unauthorised blocked. Owner and editor joined, names and email fallback verified.",
    );
    b.send({ type: "cursor", x: 0.2, y: 0.75, id: "bad", name: "spoof" });
    assert.deepEqual(await a.read("cursor"), {
      type: "cursor",
      x: 0.2,
      y: 0.75,
      id: guest.id,
      name: "guest@example.test",
    });
    const transport = {
      type: "transport",
      tick: 256,
      tempo: 115,
      action: "play",
    };
    a.send(transport);
    assert.equal((await b.read("transport")).tick, 256);
    b.send({ ...transport, action: "pause" });
    assert.equal((await a.read("transport")).action, "pause");
    console.log("Both directions of playback and cursor verified.");
    function edit(baseRevision) {
      const f = new FormData();
      f.set("file", new File([data, Buffer.from([33])], "Test.SON"));
      f.set("revision", String(baseRevision));
      return f;
    }
    const rev = await api("guest", route + "/revisions", "POST", edit(1));
    assert.equal(rev.revision, 2);
    assert.equal((await a.read("revision")).revision, 2);
    assert.equal((await b.read("revision")).revision, 2);
    assert.equal(
      (await api("owner", route + "/revisions", "POST", edit(1), 409)).code,
      "REVISION_CONFLICT",
    );
    console.log(
      "Revision committed and delivered to both sockets. Stale write refused.",
    );
    b.soc.close();
    await b.close;
    const c = await open("guest");
    assert.equal((await c.read("welcome")).revision, 2);
    console.log("Reconnected to revision 2.");
    const revoke = () =>
      api(
        "owner",
        "drives",
        "DELETE",
        JSON.stringify({ email: "guest@example.test" }),
      );
    await revoke();
    await open("guest", 404);
    await api("guest", route + "/revisions", "GET", undefined, 404);
    c.send({ ...transport, action: "stop" });
    async function waitRevoked(peer, timeout) {
      let timer;
      try {
        const code = await Promise.race([
          peer.close,
          new Promise(
            (_, fail) =>
              (timer = setTimeout(
                () => fail(Error("Did not disconnect")),
                timeout,
              )),
          ),
        ]);
        assert.equal(code, 4403);
      } finally {
        clearTimeout(timer);
      }
    }
    await waitRevoked(c, 3500);
    assert.equal(
      a.messages.some((m) => m.type === "transport"),
      false,
    );
    console.log(
      "Revocation blocked active playback, history and reconnection.",
    );
    await grant("viewer");
    const d = await open("guest");
    assert.equal((await d.read("welcome")).role, "viewer");
    await api("guest", route + "/revisions", "POST", edit(2), 403);
    d.send(transport);
    d.send({ type: "cursor", x: 0.8, y: 0.7 });
    await a.read("cursor", (m) => m.x === 0.8);
    assert.equal(
      a.messages.some((m) => m.type === "transport"),
      false,
    );
    await revoke();
    await waitRevoked(d, 19000);
    console.log(
      "Viewer playback and write blocked. Idle revocation closed socket via alarm.",
    );
  } finally {
    for (const s of sockets) if (s.readyState === 1) s.close();
    await mf.dispose();
  }
}

run()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => {
    process.chdir(root);
    fs.rmSync(scratch, { recursive: true, force: true });
  });
