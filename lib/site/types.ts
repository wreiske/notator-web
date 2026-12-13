export type Art = "disk" | "keys" | "score" | "midi" | "cloud" | "listen";
export const topics = [
  "First steps",
  "Files & recovery",
  "MIDI & hardware",
  "Sync & tempo",
  "Editing & timing",
  "Scores",
  "Cloud & sharing",
] as const;
export type Topic = (typeof topics)[number];
export type Action = readonly [text: string, url: string];
export type Table = [headings: string[], ...rows: string[][]];
export type Figure =
  "loop" | "wire" | "versions" | "ports" | "routing" | "first" | "timing" | "drive" | "score";
export interface Part {
  title: string;
  body: string;
  steps?: string[];
  table?: Table;
  note?: string;
  diagram?: Figure;
}
export interface Guide {
  slug: string;
  topic: Topic;
  title: string;
  description: string;
  art: Art;
  keywords: string;
  aliases?: string[];
  action: Action;
  parts: Part[];
  related: string[];
}
export const pickSong: Action = ["Open a file", "/player?open=1"];
export const alexa: Action = ["Try Alexa’s Song", "/player?demo=alexa"];
export const library: Action = ["Go to My files", "/files"];
export const studio: Action = ["Open player", "/player"];
export const slugify = (title: string) =>
  title
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
export const plain = (s: string) =>
  s.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\*\*|`/g, "");
