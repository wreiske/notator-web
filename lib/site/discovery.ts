// Static editorial sources only. Generating these resources must never need
// an account, network request, drive, uploaded song, or API credentials.
import {
  absolute,
  brand,
  evidence,
  publicPages,
  published,
  report,
  source,
  type StaticPath,
} from "./meta";
import { guides, guideCards, guidePaths } from "./guides";
import { features, tourPath } from "./tour";
import { checklist, checkId, statusMeaning, statusNames } from "./checklist";
import { demos } from "./demos";
import { definitions } from "./glossary";
import { questions } from "./faq";
import { differences, advances } from "./differences";
import {
  converterComparison,
  converterFaqs,
  converterSteps,
  exportModes,
  supportedFormats,
} from "./converter";
import type { SearchItem } from "./search";
import type { Guide } from "./types";

export const paths = [
  ...Object.keys(publicPages),
  ...features.map(({ id }) => tourPath(id)),
  ...guideCards.map(({ path }) => path),
];

const keywords: Record<StaticPath, string> = {
  "/": "atari st home web community sequencer son to midi converter",
  "/son-to-midi":
    "atari st c-lab emagic creator notator sl son to mid midi converter online free daw logic cubase ableton reaper reason export smf",
  "/features": "interactive four part mixer mute solo studio tour controls",
  "/community": "public upload browse rate members share listen comment",
  "/player": "open song open son local midi play edit song sequencer web app",
  "/whats-new":
    "differences compare old vs modern better improved improvements new free 20 mb cost price storage billing upgrade plan subscription cloud",
  "/compatibility": "parity checklist reports tests support comparison evidence",
  "/glossary": "lookup terms dictionary terminology reference manual definitions",
  "/faq": "faqs answers help questions support",
  "/about": "privacy contact github project credits team source code",
  "/demos": "example files samples listen download mp3 demo song",
  "/guides": "learn tutorials articles how to manual documentation",
};
const shortcuts = [
  "/player",
  "/son-to-midi",
  "/guides/getting-started",
  "/guides/upload-son-files",
  "/demos",
  "/guides/auto-map",
];
export function searchIndex(): SearchItem[] {
  const pages: SearchItem[] = (Object.keys(publicPages) as StaticPath[]).map((path) => ({
    title: path === "/player" ? "Open player" : publicPages[path][0],
    path,
    section: brand,
    summary: publicPages[path][1],
    terms: keywords[path],
  }));
  const entries: SearchItem[] = [
    ...pages,
    ...guideCards.map(({ title, path, section, summary, terms, aliases }) => ({
      title,
      path,
      section,
      summary,
      terms,
      ...(aliases ? { aliases } : {}),
    })),
    ...features.map((f) => ({
      title: f.name,
      path: tourPath(f.id),
      section: "Feature tour",
      summary: f.summary,
      terms: f.title + " " + f.examples.map((a) => a[0]).join(" "),
    })),
    ...demos.map((d) => ({
      title: d.name + " · " + d.title,
      path: "/demos#" + d.id,
      section: "Demo song",
      summary: d.summary,
      terms: d.task + " " + d.desc,
    })),
    ...checklist.map((a) => ({
      title: a.title + " checklist",
      path: "/compatibility#" + a.id,
      section: "Compatibility",
      summary: a.description,
      terms: a.rows.map((r) => r.name).join(" ") + " parity",
    })),
    ...checklist.flatMap((area) =>
      area.rows.map((row) => ({
        title: row.name,
        path: "/compatibility#" + checkId(row),
        section: "Compatibility · " + area.title,
        summary: row.detail,
        terms: "feature parity checklist comparison compare test " + statusNames[row.status],
      })),
    ),
    ...definitions.map((d) => ({
      title: d.name,
      path: "/glossary#" + d.id,
      section: "Glossary",
      summary: d.description,
      terms: d.terms,
    })),
    ...questions.map((q) => ({
      title: q.question,
      path: "/faq#" + q.id,
      section: "FAQ",
      summary: q.answer,
      terms: q.topic + (q.id === "phone" ? " mobile ios android ipad iphone smartphone" : ""),
    })),
  ];
  return [
    ...shortcuts.map((s) => entries.find((e) => e.path === s)!),
    ...entries.filter((e) => !shortcuts.includes(e.path)),
  ];
}

const summary =
  "Notator Online plays, edits, and converts Atari ST C-Lab Notator SL and Creator .SON, .BON, and .ST disk image files to Standard MIDI (.MID) in a browser. It runs a Rust engine compiled to WebAssembly. Local playback, editing, and MIDI conversion need no account. The free private drive has 20 MB of storage including retained versions.";
const scope =
  "Reference comparisons use Notator SL 3.21 running under Hatari. Matching MIDI messages, saved changes or print measurements apply to the tested cases only. Browser synth sounds are approximations. Full parity is unproven.";
const link = (text: string, path: string) => "[" + text + "](" + absolute(path) + ")";
const line = (title: string, url: string, description: string) =>
  "- " + link(title, url) + " — " + description;
export function guideDirectory() {
  const groups = new Set(guides.map((g) => g.topic));
  return (
    [
      "# " + brand,
      "> " + summary,
      scope,
      "## Main pages\n\n" +
        (Object.keys(publicPages) as StaticPath[])
          .map((path) => line(publicPages[path][0], path, publicPages[path][1]))
          .join("\n"),
      "## Feature tour\n\n" +
        features.map((f) => line(f.name, tourPath(f.id), f.summary)).join("\n"),
      ...Array.from(
        groups,
        (topic) =>
          "## " +
          topic +
          "\n\n" +
          guideCards
            .filter((g) => g.section === topic)
            .map((g) => line(g.title, g.path, g.summary))
            .join("\n"),
      ),
      "## Reference\n\n" +
        [
          line(
            "Complete documentation",
            "/llms-full.txt",
            "Plain-text guides, FAQ and compatibility evidence",
          ),
          line("Compatibility report", report, "Method and limits of the tests"),
          line("Test procedures", evidence, "Commands and reference captures"),
          line("Source repository", source, "Player, Rust library and public fixtures"),
        ].join("\n"),
    ].join("\n\n") + "\n"
  );
}

const externalize = (s: string) =>
  s.replace(/\]\((\/[^)]+)\)/g, (_, url: string) => "](" + absolute(url) + ")");
function table(rows: string[][]) {
  const row = (r: string[]) =>
    "| " + r.map((s) => externalize(s).replace(/\|/g, "\\|")).join(" | ") + " |";
  return [row(rows[0]), row(rows[0].map(() => "---")), ...rows.slice(1).map(row)].join("\n");
}
export function readGuide(g: Guide) {
  const text = [
    "## " + g.title,
    absolute("/guides/" + g.slug),
    g.topic + " · " + brand + " · " + published,
    g.description,
    link(...g.action),
  ];
  for (const p of g.parts) {
    text.push("### " + p.title, externalize(p.body));
    if (p.steps) text.push(p.steps.map((s, i) => i + 1 + ". " + externalize(s)).join("\n"));
    if (p.table) text.push(table(p.table));
    if (p.note) text.push("> " + externalize(p.note));
  }
  text.push(
    "Related guides\n\n" +
      g.related.map((s) => "- " + link(guidePaths.get(s)!.title, "/guides/" + s)).join("\n"),
  );
  return text.join("\n\n");
}
export function fullDocs() {
  return (
    [
      "# " + brand + " reference",
      summary,
      scope,
      "Reference date " + published,
      "Directory " + absolute("/llms.txt"),
      "## What’s new online",
      absolute("/whats-new"),
      ...advances.map(
        (a) => "### " + a.title + "\n\n" + a.body + " " + link(a.link, "/guides/" + a.guide),
      ),
      table(differences),
      "## Atari ST .SON to MIDI converter",
      absolute("/son-to-midi"),
      converterSteps.map((s, i) => i + 1 + ". " + s.name + " — " + s.text).join("\n"),
      table(exportModes),
      table(converterComparison),
      table(supportedFormats),
      ...converterFaqs.map(
        (q) => "### " + q.question + "\n\n" + q.answer + " " + link(q.linkLabel, q.linkHref),
      ),
      ...features.map((f) =>
        [
          "## " + f.title,
          absolute(tourPath(f.id)),
          f.summary,
          ...f.examples.map(([title, body]) => "### " + title + "\n\n" + body),
        ].join("\n\n"),
      ),
      "## Demo files",
      absolute("/demos"),
      demos.map((d) => line(d.name, d.url, d.summary)).join("\n"),
      ...guides.map(readGuide),
      "## Notator & MIDI glossary",
      absolute("/glossary"),
      ...definitions.map(
        (d) =>
          "### " +
          d.name +
          "\n\n" +
          d.description +
          " " +
          link(guidePaths.get(d.guide)!.title, "/guides/" + d.guide),
      ),
      "## Questions and answers",
      absolute("/faq"),
      ...questions.map(
        (q) => "### " + q.question + "\n\n" + q.answer + " " + link("Answer", "/faq#" + q.id),
      ),
      "## Compatibility with Notator SL 3.21",
      absolute("/compatibility"),
      scope,
      ...checklist.flatMap((a) => [
        "### " + a.title,
        absolute("/compatibility#" + a.id),
        a.description,
        a.rows
          .map(
            (row) =>
              "- " +
              link(row.name, "/compatibility#" + checkId(row)) +
              " (" +
              statusNames[row.status] +
              "). " +
              row.detail +
              " " +
              link("Evidence", row.reference),
          )
          .join("\n"),
      ]),
      "## Evidence labels",
      ...Object.entries(statusNames).map(
        ([key, name]) => name + " — " + statusMeaning[key as keyof typeof statusMeaning],
      ),
      link("Project and privacy", "/about#privacy"),
      link("Source repository", source),
    ].join("\n\n") + "\n"
  );
}
