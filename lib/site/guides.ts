import { newSong, transfer } from "./articles/begin";
import { syncGuides } from "./articles/sync";
import { workflowGuides, importGuide, thruGuide } from "./articles/workflow";
import { notationGuides } from "./articles/notation";
import { firstSteps } from "./articles/start";
import { fileGuides } from "./articles/files";
import { cloudGuides } from "./articles/cloud";
import { midiGuides } from "./articles/midi";
import { gearGuides } from "./articles/gear";
import { editingGuides } from "./articles/editing";
import { timingGuides } from "./articles/timing";
import { scoreGuides } from "./articles/score";
import { playbackGuide } from "./articles/playback";
import type { SearchItem } from "./search";
import { plain, type Guide } from "./types";

export const guides: Guide[] = [
  ...firstSteps,
  newSong,
  playbackGuide,
  ...fileGuides,
  transfer,
  importGuide,
  ...midiGuides,
  thruGuide,
  ...gearGuides,
  ...syncGuides,
  ...editingGuides,
  ...workflowGuides,
  ...timingGuides,
  ...scoreGuides,
  ...notationGuides,
  ...cloudGuides,
];
export const guidePaths = new Map(guides.map((g) => [g.slug, g]));
export function asCard(g: Guide) {
  const words = [
    g.description,
    ...g.parts.flatMap(({ title, body, steps, table, note }) => [
      title,
      body,
      ...(steps ?? []),
      ...(table?.flat() ?? []),
      note ?? "",
    ]),
  ];
  const count = plain(words.join(" ")).trim().split(/\s+/).length;
  return {
    path: "/guides/" + g.slug,
    title: g.title,
    summary: g.description,
    section: g.topic,
    ...(g.aliases ? { aliases: g.aliases } : {}),
    terms: g.keywords + " " + g.parts.map((p) => p.title).join(" "),
    art: g.art,
    minutes: Math.max(1, Math.ceil(count / 190)),
    count,
  } satisfies SearchItem & { art: Guide["art"]; minutes: number; count: number };
}
export const guideCards = guides.map(asCard);
