const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, existsSync } = require("node:fs");
require("./register.cjs");
const { guides, guidePaths, guideCards } = require("../lib/site/guides.ts");
const {
  paths,
  searchIndex,
  fullDocs,
  guideDirectory,
  readGuide,
} = require("../lib/site/discovery.ts");
const { features, rhythms } = require("../lib/site/tour.ts");
const { search } = require("../lib/site/search.ts");
const { definitions } = require("../lib/site/glossary.ts");
const { questions } = require("../lib/site/faq.ts");
const { slugify, topics } = require("../lib/site/types.ts");
const { absolute, shareImage, source } = require("../lib/site/meta.ts");
const { checklist, checkId, statusNames, checkCount } = require("../lib/site/checklist.ts");
const { demos } = require("../lib/site/demos.ts");
const { DEMO_FILES } = require("../lib/notator/demos.ts");

function unique(values) {
  const seen = new Set();
  for (const v of values) {
    assert.ok(v);
    assert(!seen.has(v), "duplicate " + v);
    seen.add(v);
  }
}

test("small transport and dock labels retain contrast on tinted surfaces in both themes", () => {
  // Relative luminance and contrast from WCAG 2.2, Understanding SC 1.4.3.
  const css = readFileSync("app/globals.css", "utf8");
  const luminance = (rgb) => {
    const [r, g, b] = rgb.map((c) => c / 255).map((s) =>
      s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const selector of ["@theme static", ':root[data-theme="light"]']) {
    const block = css.split(selector)[1].split("}")[0];
    const colors = Object.fromEntries(
      [...block.matchAll(/--color-notator-([\w-]+):\s*#([0-9a-f]{6});/gi)].map(([, name, hex]) => [
        name,
        hex.match(/../g).map((v) => parseInt(v, 16)),
      ]),
    );
    for (const name of ["accent", "red", "green", "amber", "cyan"]) {
      const fg = colors[name];
      // Active states use the label color for up to 25% of the background.
      const bg = colors.surface.map((v, i) => Math.round(0.75 * v + 0.25 * fg[i]));
      const [a, b] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
      const contrast = (a + 0.05) / (b + 0.05);
      assert(contrast >= 4.5, `${selector} ${name} has only ${contrast.toFixed(2)}:1 contrast`);
    }
  }
});

test("public editorial routes, links, metadata art and section anchors stay in sync", () => {
  unique(paths);
  unique(guideCards.map((c) => c.path));
  unique(questions.map((q) => q.id));
  unique(definitions.map((d) => d.id));
  const links = new Set([...paths, "/files", "/profile"]);
  for (const path of paths) {
    assert.match(path, /^\/[a-z0-9/-]*$/);
    assert(existsSync("public" + shareImage(path)), path);
  }
  function valid(path) {
    const u = new URL(absolute(path));
    if (u.origin === new URL(absolute("/")).origin) {
      assert(links.has(u.pathname), path);
      if (u.searchParams.has("demo"))
        assert(
          DEMO_FILES.some((f) => f.id === u.searchParams.get("demo")),
          path,
        );
    } else assert.equal(u.protocol, "https:");
  }
  for (const g of guides) {
    assert.equal(g.slug, slugify(g.slug));
    assert(topics.includes(g.topic));
    unique(g.parts.map((p) => slugify(p.title)));
    unique([g.slug, ...g.related]);
    for (const id of g.related) assert(guidePaths.has(id), id);
    for (const p of g.parts) {
      assert(p.body.trim(), g.slug);
      if (p.table) for (const row of p.table) assert.equal(row.length, p.table[0].length, g.slug);
    }
    valid(g.action[1]);
    for (const [, href] of JSON.stringify(g).matchAll(/\]\(([^)]+)\)/g)) valid(href);
    const guide = readGuide(g);
    assert(guide.includes(g.title));
    assert(!guide.includes("](/"));
  }
  for (const feature of features) {
    valid(feature.action[1]);
    for (const [, , slug] of feature.examples) assert(guidePaths.has(slug), slug);
  }
  for (const { guide } of [...demos, ...questions, ...definitions, ...checklist])
    assert(guidePaths.has(guide), guide);
});

test("public search and text exports contain editorial material only", () => {
  const index = searchIndex();
  unique(index.map((c) => c.path));
  for (const { path } of index) assert(paths.includes(path.split("#")[0]), path);
  const directory = guideDirectory(),
    docs = fullDocs();
  for (const path of paths) {
    assert(directory.includes(absolute(path)), path);
    assert(!/^\/(?:api|profile|shared|files)(?:\/|$)/.test(path));
  }
  for (const g of guides) assert(docs.includes(readGuide(g)), g.slug);
  for (const q of questions) assert(docs.includes(q.answer), q.id);
  for (const term of definitions) assert(docs.includes(term.description));
  for (const a of checklist) for (const row of a.rows) assert(docs.includes(row.reference));
  for (const text of [docs, directory, JSON.stringify(index)]) {
    assert.doesNotMatch(
      text,
      /\b[\w.+-]+@[\w.-]+\.\w+\b|[?&](?:file|shared|token|drive|song)=|\/api\/(?:files|users|drives)|\/Users\/|undefined|\[object Object\]/,
    );
  }
});

test("search handles natural tasks, model spellings and common music vocabulary", () => {
  const index = searchIndex();
  for (const [query, slug] of Object.entries({
    "i have no sound": "no-sound",
    "recover files": "recover-damaged-songs",
    "how to upload old .SON files": "upload-son-files",
    "share my songs": "publish-song",
    "hr-16": "hr16",
    HR16: "hr16",
    "k-1": "kawai-k1",
    "Roland U220": "roland-u20",
    "PC 108": "sysex-and-banks",
    "record MIDI": "record-midi",
    "piano roll": "edit-piano-roll",
    "auto map": "auto-map",
    "how to convert MIDI to .SON": "import-midi",
    "MIDI file to SON": "import-midi",
    "revision control": "revision-history",
    "mount disk": "atari-disk-images",
    "what is a .SON file": "son-file-format",
    "how to use MIDI": "connect-midi",
    "real time collaboration": "collaborate",
    "play MIDI file": "import-midi",
    "convert .SON to MIDI": "export-midi",
    QUANTISE: "quantize-groove",
  }))
    assert.equal(search(index, query)[0]?.path, "/guides/" + slug, query);
  assert.equal(search(index, "what is auto map")[0].path, "/glossary#auto-map");
  assert.equal(search(index, "how does MIDI work")[0].path, "/glossary#midi");
  assert.equal(search(index, "what’s improved")[0].path, "/whats-new");
  assert.equal(search(index, "can I use on mobile")[0].path, "/faq#phone");
  assert.equal(search(index, "convert .SON to .MID")[0].path, "/faq#convert");
  assert.equal(search(guideCards, "convert .SON to .MID")[0].path, "/guides/export-midi");
  assert.equal(search(index, "create free account")[0].path, "/faq#login");
  assert(paths.includes("/son-to-midi"));
  assert(search(index, "atari st son to midi converter").some((c) => c.path === "/son-to-midi"));
  assert(fullDocs().includes(absolute("/son-to-midi")));
  assert.equal(search(index, "  "), index);
  assert.equal(search(index, "zxqq zzqz").length, 0);
  assert(search(guideCards, "floppy disk").some((c) => c.path.endsWith("atari-disk-images")));
  assert(search(index, "MIDI").some((c) => c.path === "/compatibility#hardware"));
});

test("each comparison points to the correct heading in its supporting test report", () => {
  assert.deepEqual(
    checklist.map((c) => c.id),
    ["playback", "editing", "groove", "score", "hardware"],
  );
  const rows = checklist.flatMap((a) => a.rows);
  assert.equal(rows.length, checkCount);
  unique(rows.map((r) => r.name));
  unique(rows.map(checkId));
  const index = searchIndex();
  for (const row of rows) assert(index.some((r) => r.path === "/compatibility#" + checkId(row)));
  for (const row of rows) {
    assert(Object.hasOwn(statusNames, row.status));
    assert(row.reference.startsWith(source + "/blob/main/"));
    const [file, anchor] = row.reference.slice((source + "/blob/main/").length).split("#");
    const headings = [...readFileSync(file, "utf8").matchAll(/^#+ (.+)$/gm)].map((m) =>
      m[1]
        .toLowerCase()
        .replace(/[^a-z0-9- ]/g, "")
        .replaceAll(" ", "-"),
    );
    assert(headings.includes(anchor), row.reference);
  }
});

test("mixer onsets are the actual attacks in bars 6–9 of the bundled song", async (t) => {
  const { playback, openSonDocument, sequence } = require("../tools/oracle/midi-corpus.cjs");
  const mix = require("../lib/site/mix.json");
  const doc = await openSonDocument(readFileSync("public" + demos[0].path));
  t.after(() => doc.close());
  const song = doc.songData(),
    { start, end } = sequence(song, doc);
  assert.equal(song.tempo, 93);
  const bar = 240 / song.tempo;
  const trace = [];
  await playback(doc, song, start, end, trace);
  const notes = trace.filter(
    ({ time, bytes: [s, , v] }) =>
      time / 1000 > 5 * bar - 0.001 && time / 1000 < 9 * bar - 0.001 && s >> 4 === 9 && v,
  );
  for (const { channels, hits, name } of mix) {
    const expected = notes
      .filter(({ bytes: [s] }) => channels.includes((s & 15) + 1))
      .map(({ time, bytes: [, key, velocity] }) => [
        Math.round(((time / 1000 - 5 * bar) * 10000) / (4 * bar)),
        key,
        velocity,
      ]);
    assert.deepEqual(hits, expected, name);
    assert(existsSync("public/listen/mix/" + name + ".mp3"));
  }
  assert.equal(notes.length, mix.flatMap((row) => row.hits).length);
  assert.deepEqual(demos.map((s) => s.id).sort(), DEMO_FILES.map((s) => s.id).sort());
  for (const demo of demos) if (demo.preview) assert(existsSync("public" + demo.preview));
});

test("the interactive groove lesson uses the Rust timing preview for each beat", async (t) => {
  require("../lib/son-parser-wasm/son_parser.js").initSync({
    module: readFileSync("lib/son-parser-wasm/son_parser_bg.wasm"),
  });
  const { newSonDocument } = require("../lib/son-parser/wasm-adapter.ts");
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(
    1,
    1,
    rhythms[0].ticks.map((start) => ({ start, end: start + 10, key: 42, velocity: 100 })),
  );
  const cases = [
    { kind: "quantize", mode: 0, index: 4, range: 20, strength: 100 },
    { kind: "groove", index: -3 },
    { kind: "groove", index: -5 },
  ];
  cases.forEach((cmd, i) => {
    const { after } = doc.timingEdit(1, 1, cmd);
    assert.deepEqual(
      after.map((n) => n[0]),
      rhythms[i + 1].ticks,
      rhythms[i + 1].label,
    );
  });
});
