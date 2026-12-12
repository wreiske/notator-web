import type { FileRecord } from "../auth/api";

export type FileDate = "created" | "modified" | "added";

// Disk times have no zone. Keep the recorded clock reading, even in time
// zones where a daylight saving transition skipped that particular hour.
function timestamp(file: FileRecord, field: FileDate) {
  switch (field) {
    case "created":
      return file.catalog?.diskCreated;
    case "modified":
      return (
        file.catalog?.diskModified ??
        file.catalog?.diskDate ??
        file.source_modified_at
      );
    case "added":
      // D1's datetime('now') is UTC, with no zone in its serialized value.
      return file.created_at.replace(
        /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)$/,
        "$1T$2Z",
      );
  }
}

function parse(file: FileRecord, field: FileDate) {
  const iso = timestamp(file, field);
  if (!iso) return null;
  const floating = /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d)?$/.test(iso);
  const date = new Date(floating && iso.length > 10 ? iso + "Z" : iso);
  if (
    !Number.isFinite(date.getTime()) ||
    (floating && !date.toISOString().startsWith(iso))
  )
    return null;
  return { date, floating, iso };
}

export function fileDateValue(file: FileRecord, field: FileDate) {
  return parse(file, field)?.date.getTime();
}

// Search for the calendar date shown in the drive. A browser's absolute
// time near midnight can fall on a different day in the viewer's zone.
export function fileDateKey(file: FileRecord, field: FileDate) {
  const value = parse(file, field);
  if (!value) return;
  const { date, floating, iso } = value;
  if (floating) return iso.slice(0, 10);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
}

const localDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const localTime = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" });
const diskDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeZone: "UTC",
});
const diskTime = new Intl.DateTimeFormat(undefined, {
  timeStyle: "medium",
  timeZone: "UTC",
});

export function fileTimestamp(file: FileRecord, field: FileDate) {
  const value = parse(file, field);
  if (!value) return null;
  const { date, floating, iso } = value;
  return {
    iso,
    date: (floating ? diskDate : localDate).format(date),
    time:
      iso.length === 10 ? "" : (floating ? diskTime : localTime).format(date),
  };
}
