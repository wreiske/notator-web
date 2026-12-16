import type { Table } from "./types";

export interface ConverterStep {
  name: string;
  text: string;
}

export interface ConverterFaq {
  id: string;
  question: string;
  answer: string;
  linkLabel: string;
  linkHref: string;
}

export const converterSteps: ConverterStep[] = [
  {
    name: "Open your Atari ST .SON, .BON, or .ST file",
    text: "Launch the local file picker in the player or drag and drop a .SON song. Raw .ST floppy disk images open locally so you can pick individual songs without extracting them first.",
  },
  {
    name: "Preview playback and choose instruments (optional)",
    text: "Press Start to audition the song with the built-in General MIDI synth or Web MIDI hardware. Review Auto Map if vintage hardware tracks play as piano, or keep the original channels and patches.",
  },
  {
    name: "Export a Standard MIDI File (.MID)",
    text: "Open the File menu and choose Export MIDI for DAW (.MID) for Logic Pro, Cubase, Ableton Live, Reaper, Reason, or FL Studio — or pick Export Song as MIDI (.MID), Export Original MIDI by Port, or Export Pattern 3.21 MIDI.",
  },
];

export const exportModes: Table = [
  ["File command", "Track layout & contents", "Best for"],
  [
    "Export MIDI for DAW (.MID)",
    "SMF Type 1 with one track per (port, channel), track & instrument names, tempo map, time/key signatures, section markers, lyrics, lead-in setup chase, note sanitization (no hanging notes or overlaps), and smart GM mapping.",
    "Logic Pro, Cubase, Ableton Live, Reaper, Reason, FL Studio, GarageBand, MuseScore",
  ],
  [
    "Export Song as MIDI (.MID)",
    "SMF Type 1 grouped by Notator source track slot with your applied Auto Map GM channels and mixer defaults.",
    "Quick GM playback and preserving track-slot grouping",
  ],
  [
    "Export Original MIDI by Port",
    "Ordered pass through the arrangement or active pattern with one track per used port (A–F), preserving original channels, program changes, complete SysEx dumps, RMG messages, tempo map, and native 192/384 PPQN.",
    "Vintage hardware synth rigs and faithful archival transfers",
  ],
  [
    "Export Pattern 3.21 MIDI",
    "Exports the selected single pattern using Notator SL 3.21’s own MIDI export rules (plus single-track MIDI export from the track context menu).",
    "Extracting a single pattern or comparing against Atari ST 3.21 output",
  ],
];

export const converterComparison: Table = [
  ["Capability", "Notator Online (.SON to MIDI)", "Basic CLI scripts / Atari emulators"],
  [
    "Setup & privacy",
    "Runs locally in your browser via Rust/WebAssembly; no file upload, install, dongle, or Atari TOS ROM required.",
    "Requires Perl/CLI setup or configuring Hatari/Steem, TOS ROMs, virtual MIDI ports, and real-time recording.",
  ],
  [
    "Arrangements & loops",
    "Resolves 4 parallel Arrange chains, per-track loop lengths, ghost tracks, pickups, tempo maps, and groove/quantize timing.",
    "Simple converters often export raw pattern tracks without expanding Arrange chains, loops, or timing grooves.",
  ],
  [
    "DAW cleanup",
    "Dedicated DAW export fixes hanging notes, drops orphan note-offs, resolves overlaps, chases lead-in setup, and writes markers & lyrics.",
    "Raw dumps frequently leave stuck notes, unmapped channel 9 drums, or missing track/instrument labels.",
  ],
  [
    "Disk & backup formats",
    "Opens .SON songs, .BON backups, and raw Atari .ST floppy disk images directly, plus damaged-track recovery.",
    "Requires separate disk-extraction utilities before converting individual .SON files.",
  ],
  [
    "Listen & edit first",
    "Built-in General MIDI synth, Auto Map, Piano Roll, Event List, Score print, plus reverse MIDI (.MID) to .SON import.",
    "Blind batch conversion with no auditioning, sound mapping, or editing.",
  ],
];

export const supportedFormats: Table = [
  ["Format", "Direction", "How Notator Online handles it"],
  [
    ".SON (Notator SL & Creator)",
    "Input → .MID / .SON",
    "Reads Atari ST C-Lab Creator and Emagic Notator SL songs (192 & 384 PPQN) with lossless round-trip saving.",
  ],
  [
    ".BON (Notator backup)",
    "Input → .MID / .SON",
    "Opens backup songs directly in the file picker so you can compare takes and export Standard MIDI.",
  ],
  [
    ".ST (Atari floppy disk image)",
    "Input → .MID / .SON",
    "Browses uncompressed FAT12 .ST disk directories locally (including subdirectories and lost-song scans) to open and export songs.",
  ],
  [
    ".MID / .MIDI (Standard MIDI File)",
    "Output & Input",
    "Exports SMF Type 1 for modern DAWs or vintage ports, and imports Format 0/1 MIDI files into editable .SON patterns.",
  ],
];

export const converterFaqs: ConverterFaq[] = [
  {
    id: "how-to-convert-son",
    question: "How do I convert an Atari ST .SON file to a .MID MIDI file?",
    answer:
      "Open the local file picker in Notator Online, drop in your .SON file (or select a song inside a .BON backup or .ST disk image), optionally audition playback and review Auto Map, then choose File → Export MIDI for DAW (.MID) to download a multitrack Standard MIDI File.",
    linkLabel: "Full MIDI export walkthrough",
    linkHref: "/guides/export-midi",
  },
  {
    id: "creator-and-notator",
    question: "Does this converter work with both C-Lab Creator and Emagic Notator SL files?",
    answer:
      "Yes. Notator Online parses songs from C-Lab Creator and Emagic Notator SL (including version 3.21 and earlier 32-byte track header songs) at both 192 and 384 PPQN resolution.",
    linkLabel: "Inside the .SON file format",
    linkHref: "/guides/son-file-format",
  },
  {
    id: "local-privacy",
    question: "Are my .SON files uploaded to a server when converting to MIDI?",
    answer:
      "No. Reading your .SON, .BON, or .ST disk image and generating the .MID export run 100% locally inside your browser using our Rust WebAssembly engine. Nothing leaves your device unless you sign in and choose Save to My Files.",
    linkLabel: "Privacy and local processing",
    linkHref: "/about#privacy",
  },
  {
    id: "st-disk-and-bon",
    question: "Can I convert .SON songs inside an Atari .ST floppy disk image or .BON backup?",
    answer:
      "Yes. Open the full file picker to browse uncompressed FAT12 .ST floppy disk images (including subdirectories and lost-song scans) or .BON backups directly in your browser, recover readable tracks if needed, and export any song to .MID.",
    linkLabel: "Open an Atari .ST disk image",
    linkHref: "/guides/atari-disk-images",
  },
  {
    id: "best-daw-export",
    question: "Which export mode should I choose for Logic Pro, Cubase, Ableton, Reaper, or Reason?",
    answer:
      "Choose Export MIDI for DAW (.MID). It writes a clean SMF Type 1 file with one track per port and channel, track and instrument names, tempo map, time and key signatures, section markers, lyrics, lead-in setup chase, repaired note-offs, and smart GM drum mapping.",
    linkLabel: "Compare all four MIDI exports",
    linkHref: "/guides/export-midi",
  },
  {
    id: "reverse-mid-to-son",
    question: "Can I also convert a Standard MIDI (.MID) file back into a Notator .SON file?",
    answer:
      "Yes. Open the player, start a blank or existing song, and choose File → Import Standard MIDI (.MID) to bring Format 0 or Format 1 MIDI files into editable patterns, then save a .SON download.",
    linkLabel: "Import a MIDI file to .SON",
    linkHref: "/guides/import-midi",
  },
];
