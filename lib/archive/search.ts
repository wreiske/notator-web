import type { FileRecord } from "../auth/api";

export type FileSort = {
  by: "name" | "date" | "size" | "bpm" | "disk" | "relevance";
  direction: "asc" | "desc";
};

const natural = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

// Keep word boundaries for quoted phrases. Unquoted queries also match
// compact spellings, e.g. HR16, HR-16 and HR 16.
function words(text: string) {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}+/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function flags({ catalog: c, revision }: FileRecord) {
  return [
    c?.copies?.length && "duplicate",
    (c?.issue || c?.category === "Needs recovery") && "damaged",
    c?.sysex && "sysex",
    c?.notepad && "notepad",
    revision > 1 && "edited",
  ].filter((flag): flag is string => !!flag);
}

function metadata(file: FileRecord, field: string) {
  const c = file.catalog;
  const fields = {
    gear: c?.hardware,
    track: c?.tracks,
    instrument: c?.instruments,
    section: c?.sections,
    category: c?.category,
    meter: c?.meter,
    folder: file.folder,
    disk: c?.disk,
  };
  if (field === "hardware") return fields.gear ?? [];
  if (field && Object.hasOwn(fields, field))
    return [fields[field as keyof typeof fields]].flat();
  if (field) return [];
  return [
    ...Object.values(fields).flat(),
    c?.diskDate,
    c?.issue,
    c?.bpm && `${c.bpm} BPM`,
    ...flags(file),
  ];
}

function tempo(expression: string) {
  const range = /^(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)$/.exec(expression);
  if (range)
    return (bpm: number) => bpm >= Number(range[1]) && bpm <= Number(range[2]);
  const match = /^(>=|<=|>|<|=)?\s*(\d+(?:\.\d+)?)$/.exec(expression);
  if (!match) return () => false;
  const value = Number(match[2]);
  switch (match[1]) {
    case ">=":
      return (bpm: number) => bpm >= value;
    case "<=":
      return (bpm: number) => bpm <= value;
    case ">":
      return (bpm: number) => bpm > value;
    case "<":
      return (bpm: number) => bpm < value;
    default:
      return (bpm: number) => bpm === value;
  }
}

// Zero rejects a file. Higher scores favor exact names over prefixes,
// substrings and finally matches in the catalog.
type Match = (file: FileRecord) => number;

function compile(token: string): Match {
  const field = /^([a-z]+):/i.exec(token)?.[1].toLowerCase() ?? "";
  const raw = field ? token.slice(field.length + 1) : token;
  const value = raw.replaceAll('"', "");
  const phrase = raw.startsWith('"');
  const normalized = words(value);
  const compact = normalized.replaceAll(" ", "");
  if (!compact) return () => 0;
  if (field === "is") return (file) => Number(flags(file).includes(normalized));
  if (field === "bpm") {
    const test = tempo(value);
    return (file) =>
      Number(file.catalog?.bpm != null && test(file.catalog.bpm));
  }
  // Compare disk numbers exactly so disk:2 never includes disk_020.
  const disk = /^(?:disk)?(\d+)$/.exec(compact);
  if (disk && (field === "disk" || (!field && compact.startsWith("disk")))) {
    const number = disk[1].replace(/^0+(?=\d)/, "");
    return (file) => {
      const label = words(file.catalog?.disk || file.folder);
      const id = /(?:^| )disk *(\d+)(?: |$)/.exec(label);
      return Number(id?.[1].replace(/^0+(?=\d)/, "") === number);
    };
  }

  const needle = phrase ? normalized : compact;
  function form(text: string) {
    const result = words(text);
    return phrase ? result : result.replaceAll(" ", "");
  }
  function contains(haystack: string) {
    return phrase
      ? ` ${haystack} `.includes(` ${needle} `)
      : haystack.includes(needle);
  }

  return (file) => {
    if (!field || field === "name" || field === "title") {
      const name = form(file.filename);
      if (
        name === needle ||
        form(file.filename.replace(/\.son$/i, "")) === needle
      )
        return 4;
      if (contains(name)) return name.startsWith(needle) ? 3 : 2;
      if (field) return 0;
    }
    return Number(
      metadata(file, field).some((text) => !!text && contains(form(text))),
    );
  };
}

function terms(query: string): Match[] {
  // Quoted spans stay in the same token as their scope or leading minus.
  // Accept an unfinished quote while typing and never evaluate user regexes.
  const tokens =
    query.replace(/[“”]/g, '"').match(/(?:[^\s"]|"[^"]*"?)+/g) ?? [];
  const tests: Match[] = [];
  for (let i = 0; i < tokens.length; i++) {
    let token = tokens[i];
    if (/^-?disk$/i.test(token) && /^\d+$/.test(tokens[i + 1]))
      token += tokens[++i];
    if (token === "-" || token === '""') continue;
    const exclude = token.startsWith("-");
    const test = compile(exclude ? token.slice(1) : token);
    tests.push(exclude ? (file) => Number(!test(file)) : test);
  }
  return tests;
}

function sortValue(file: FileRecord, by: FileSort["by"], score: number) {
  switch (by) {
    case "name":
      return file.filename;
    case "disk":
      return file.catalog?.disk || null;
    case "bpm":
      return file.catalog?.bpm;
    case "size":
      return file.file_size;
    case "date": {
      // D1 emits UTC without a zone. Convert to ISO for consistent parsing
      // across browsers and comparisons with explicit ISO timestamps.
      const time = Date.parse(
        file.created_at.replace(
          /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)$/,
          "$1T$2Z",
        ),
      );
      return Number.isFinite(time) ? time : null;
    }
    case "relevance":
      return score;
  }
}

export function searchFiles(
  files: FileRecord[],
  query: string,
  sort: FileSort = { by: "relevance", direction: "desc" },
): FileRecord[] {
  const tests = terms(query);
  const rows = files.flatMap((file) => {
    let score = 0;
    for (const test of tests) {
      const points = test(file);
      if (!points) return [];
      score += points;
    }
    return [{ file, value: sortValue(file, sort.by, score) }];
  });
  const direction = sort.direction === "asc" ? 1 : -1;
  rows.sort(({ file: a, value: x }, { file: b, value: y }) => {
    // Missing metadata stays at the end in either direction.
    if (x == null && y != null) return 1;
    if (y == null && x != null) return -1;
    const difference =
      typeof x === "string" && typeof y === "string"
        ? natural.compare(x, y)
        : Number(x ?? 0) - Number(y ?? 0);
    return (
      difference * direction ||
      natural.compare(a.filename, b.filename) ||
      natural.compare(a.catalog?.disk ?? "", b.catalog?.disk ?? "")
    );
  });
  return rows.map((row) => row.file);
}
