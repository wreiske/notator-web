import type { Table, Art } from "./types";

export const advances: { title: string; body: string; link: string; guide: string; art: Art }[] = [
  {
    title: "Go from disk to first listen.",
    body: "Start with a .SON, a .BON backup or a whole Atari disk image. Browse the image on your device and try the song before deciding what belongs in your library.",
    guide: "atari-disk-images",
    link: "Read an Atari disk",
    art: "disk",
  },
  {
    title: "Find the band behind the notes.",
    body: "An arrangement can outlive its synth rack. Auto Map uses the clues left in track names, program comments and supported setup messages. Audition an old companion bank and choose the sounds you want.",
    guide: "auto-map",
    link: "Map your instruments",
    art: "keys",
  },
  {
    title: "See the entire loop.",
    body: "Expand a four-note kick pattern across the playing time, solo the part and drag a note in any pass. Switch back to Source to see exactly which notes are stored.",
    guide: "edit-piano-roll",
    link: "Edit a looping track",
    art: "score",
  },
  {
    title: "Invite the other musician.",
    body: "Open the same private song in two browsers. Share cursors, follow transport changes and exchange saved edits. Choose a Viewer for listening or an Editor for saving and restoring takes.",
    guide: "collaborate",
    link: "Set up a shared session",
    art: "listen",
  },
  {
    title: "Get yesterday’s ending back.",
    body: "Check each revision’s author and date. Restore an earlier take as a new revision. The original upload and the ten latest revisions stay available. Download a local copy of milestones you want to keep.",
    guide: "revision-history",
    link: "Try revision history",
    art: "cloud",
  },
  {
    title: "Give the song its story.",
    body: "Publish a specific version with the original year, a description, tags and the equipment that made it. A new private edit leaves that public version in place.",
    guide: "publish-song",
    link: "Share a song with the community",
    art: "midi",
  },
];
export const differences: Table = [
  ["Task", "On the Atari ST", "In Notator Online"],
  [
    "Start a session",
    "Launch the original sequencer on the Atari.",
    "Open a browser tab. Play local songs without signing in.",
  ],
  [
    "Hear a MIDI part",
    "Use the connected instrument and its selected patch.",
    "Use the built-in GM synth, Auto Map or an external output.",
  ],
  [
    "Record another pass",
    "Use separate Cycle settings for Punch and Record.",
    "Choose Add a layer or Replace from input for each mode. Punch clears the original part in the open range, even in silence.",
  ],
  [
    "Check a setup dump",
    "A long transfer at the start can make the sequencer jump past the opening notes.",
    "See the minimum MIDI cable time and a warning for large setups. The player keeps the opening notes.",
  ],
  [
    "Edit repeated notes",
    "Work with events in the source track.",
    "See the source and its repeats in the horizontal piano roll, with linked changes.",
  ],
  [
    "Compare timing",
    "Apply Quantize, Groove or Dynamic to a track.",
    "Preview the changed attacks and group of affected tracks. Undo a grouped operation.",
  ],
  [
    "Take the score to print",
    "Use the configured printer and fonts.",
    "Check individual printer dots in the IMG preview, print through the browser or save SVG and Atari GEM images.",
  ],
  [
    "Organize a collection",
    "Find files on disk and read the notes saved with a song.",
    "Search a private drive by name and dates, plus tracks, patterns and hardware where cataloged.",
  ],
  [
    "Keep alternate takes",
    "Save multiple files and keep backup copies.",
    "Use numbered cloud revisions alongside your own downloads.",
  ],
  [
    "Share the arrangement",
    "Exchange a disk or transfer the song file.",
    "Invite someone to a drive, create a download link or publish one version to the community.",
  ],
];
