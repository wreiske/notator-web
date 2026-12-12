/**
 * Offline inventory. Redirect its JSON to a private, ignored file.
 * python3 scripts/disk-timestamps.py /path/to/floppy_archive > disk-records.json
 * node scripts/catalog-archive.cjs /path/to/floppy_archive [disk-records.json]
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
require("../tests/register.cjs");
const {
  initSync,
  SonDocument,
} = require("../lib/son-parser-wasm/son_parser.js");
const { catalogSong } = require("../lib/archive/catalog.ts");

function diskTimestamp(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(value)
  )
    return;
  // Validate without shifting the machine's clock into the importer's zone.
  const time = Date.parse(value + "Z");
  if (Number.isFinite(time) && new Date(time).toISOString().startsWith(value))
    return value;
}

function scan(root, diskIndex = {}) {
  initSync({
    module: fs.readFileSync(
      path.join(__dirname, "../lib/son-parser-wasm/son_parser_bg.wasm"),
    ),
  });
  const paths = fs
    .readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((item) => item.isFile() && /\.son$/i.test(item.name))
    .map((item) => path.relative(root, path.join(item.parentPath, item.name)))
    .sort();
  const items = [];
  for (const source of paths) {
    const data = fs.readFileSync(path.join(root, source));
    const sha256 = crypto.createHash("sha256").update(data).digest("hex");
    const disk = diskIndex[source] ?? diskIndex[source.split(path.sep).join("/")];
    if (disk?.hash && disk.hash !== sha256)
      throw new Error("Disk image differs from " + source);
    // Only attach new timestamp evidence to a byte-for-byte match.
    const verified = disk?.hash === sha256 ? disk : undefined;
    const diskModified = diskTimestamp(verified?.diskModified);
    const origin = {
      disk: path.dirname(source),
      diskDate: diskModified?.slice(0, 10) ?? (disk?.date || undefined),
      diskModified,
      diskCreated: diskTimestamp(verified?.diskCreated),
    };
    let metadata;
    if (!data.length || data.every((b) => b === 0xe5)) {
      metadata = {
        ...origin,
        category: "Needs recovery",
        issue: !data.length
          ? "Empty file"
          : "Contains only 0xE5 disk fill bytes",
      };
    } else {
      // Stop on any unexpected parse failure so a corrupt input cannot be
      // silently reclassified or replaced with a different song.
      const doc = new SonDocument(data);
      try {
        metadata = catalogSong(
          doc.songData(),
          origin,
          !!doc.notepad()?.lines.some((s) => s.trim()),
        );
      } finally {
        doc.free();
      }
    }
    items.push({
      source,
      filename: path.basename(source),
      size: data.length,
      sha256,
      metadata,
    });
  }
  for (const item of items) {
    if (item.metadata.issue) {
      item.metadata.alternate = items.find(
        (v) =>
          !v.metadata.issue &&
          v.filename.toLowerCase() === item.filename.toLowerCase(),
      )?.metadata.disk;
    } else {
      const copies = items
        .filter((v) => v !== item && v.sha256 === item.sha256)
        .map((v) => v.source);
      if (copies.length) item.metadata.copies = copies;
    }
  }
  return items;
}
if (require.main === module) {
  const [root, record] = process.argv.slice(2);
  if (!root) throw Error("Provide an archive directory");
  console.log(
    JSON.stringify(
      scan(
        path.resolve(root),
        record ? JSON.parse(fs.readFileSync(record, "utf8")) : {},
      ),
    ),
  );
}
module.exports = { scan };
