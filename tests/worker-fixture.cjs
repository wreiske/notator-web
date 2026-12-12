// Local Pages bindings backed by SQLite and in-memory object storage.
const { DatabaseSync } = require("node:sqlite");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
require("./register.cjs");

function createEnv() {
  const db = new DatabaseSync(":memory:");
  const migrations = join(__dirname, "../migrations");
  for (const name of readdirSync(migrations)
    .filter((s) => s.endsWith(".sql"))
    .sort()) {
    db.exec(readFileSync(join(migrations, name), "utf8"));
  }
  const DB = {
    prepare(query) {
      function bind(...params) {
        const exec = () => {
          const stm = db.prepare(query);
          const results = stm.all(...params).map((row) => ({ ...row }));
          const changes = /^(SELECT|PRAGMA)\b/i.test(query.trim())
            ? 0
            : db.prepare("SELECT changes() n").get().n;
          return { success: true, results, meta: { changes } };
        };
        return {
          bind,
          exec,
          async first(col) {
            const row = exec().results[0];
            return (col ? row?.[col] : row) ?? null;
          },
          async all() {
            return exec();
          },
          async run() {
            return exec();
          },
        };
      }
      return bind();
    },
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const results = statements.map((s) => s.exec());
        db.exec("COMMIT");
        return results;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
    async exec(sql) {
      db.exec(sql);
    },
    close() {
      db.close();
    },
  };
  const objects = new Map();
  const R2 = {
    objects,
    async put(key, body, options) {
      const bytes = await new Response(body).arrayBuffer();
      objects.set(key, { bytes, ...options });
      return { key, size: bytes.byteLength };
    },
    async get(key, options) {
      const entry = objects.get(key);
      if (!entry) return null;
      const { bytes, ...metadata } = entry;
      const { offset = 0, length = bytes.byteLength } = options?.range ?? {};
      const range = bytes.slice(offset, offset + length);
      return {
        key,
        ...metadata,
        size: bytes.byteLength,
        body: new Response(range).body,
        async arrayBuffer() {
          return range;
        },
      };
    },
    async head(key) {
      return this.get(key);
    },
    async delete(keys) {
      for (const key of [keys].flat()) objects.delete(key);
    },
  };
  return {
    DB,
    R2,
    JWT_SECRET: "offline-test-secret-" + crypto.randomUUID(),
    MAILGUN_API_KEY: "offline-test-key",
    MAILGUN_DOMAIN: "example.test",
  };
}
module.exports = { createEnv };
