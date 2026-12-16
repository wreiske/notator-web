import { type Action, type Art, pickSong, alexa, library } from "./types";
export type Feature = {
  id: string;
  name: string;
  art: Art;
  title: string;
  summary: string;
  lead: string;
  action: Action;
  examples: [string, string, string][];
  area?: string;
  extra?: Action;
};
export const features: Feature[] = [
  {
    id: "son-player",
    art: "disk",
    name: "Song player",
    title: "Atari ST .SON player & MIDI converter",
    summary:
      "Open an Atari ST Notator SL or Creator .SON file, play it with the built-in synth, browse .ST floppy images, and convert songs to Standard MIDI (.MID).",
    lead: "Start with the file you have. Pick a format below for the shortest route into the music.",
    action: pickSong,
    extra: [".SON to MIDI converter", "/son-to-midi"],
    area: "playback",
    examples: [
      [
        "Hear the arrangement",
        "The engine follows pattern chains, separate loop lengths, pickups and tempo changes. Switch to Pattern mode to study one pattern in isolation. If an opening bar is silent, look for setup messages before the music.",
        "getting-started",
      ],
      [
        "Rescue an old disk",
        "Browse the directory of an uncompressed Atari disk image locally. An optional deeper search can find other candidates. Recover a damaged track into a new working copy and keep the original intact.",
        "recover-damaged-songs",
      ],
      [
        "Convert .SON to MIDI for a DAW",
        "Keep the .SON for editable patterns and notation. Export MIDI for DAW (.MID) for clean multitrack stems, a GM-mapped song, a single pattern 3.21 export, or an ordered multi-port file for an external rig.",
        "export-midi",
      ],
    ],
  },
  {
    id: "midi-editor",
    art: "keys",
    name: "MIDI editing",
    title: "A MIDI editor for patterns and performances",
    summary:
      "Arrange patterns, enter a chord, refine a take or edit individual events. See how the full piano roll connects repeated notes to their source.",
    lead: "Try changing a kick in the first bar. Each repeat uses the same four steps. The full editor shows this relationship across the whole pattern.",
    action: alexa,
    area: "editing",
    examples: [
      [
        "Write once, hear every repeat",
        "The piano roll can show the stored notes or expand their repetitions. See pitch, channel, velocity and release in the file’s own resolution. Listen with Solo or Mute as you refine the pattern.",
        "edit-piano-roll",
      ],
      [
        "Choose the right view",
        "The event list exposes individual messages and comments. Matrix puts time on the vertical axis. Hyper Edit uses lanes for drum hits and controllers. Graphic Arrange moves entries on four parallel chains.",
        "event-list-matrix",
      ],
      [
        "Play a take or enter it in steps",
        "Record from a keyboard, overdub one layer at a time in Cycle or capture an idea from the recording buffer. Step Input waits while you find the next chord.",
        "record-midi",
      ],
      [
        "Shape several tracks together",
        "Preview a transformation on a range before transposing notes, scaling velocities or creating an echo. Store a set in a 3.21 song to reuse it on the next phrase.",
        "transform",
      ],
    ],
  },
  {
    id: "groove",
    art: "listen",
    name: "Groove & timing",
    title: "Hear the difference a groove makes",
    summary:
      "Compare note timing from the Rust engine. Explore quantize, preset grooves, user templates, dynamics and adaptive timing in Notator.",
    lead: "Listen for the hi-hat between the beats. These four variations use the same notes and velocities. Only the timing changes.",
    action: alexa,
    area: "groove",
    examples: [
      [
        "Tighten a part selectively",
        "Choose a grid and see which attacks will move. Capture Quantize limits the correction by range and strength. Musical Quantize II can keep your controller gestures in place.",
        "quantize-groove",
      ],
      [
        "Borrow a rhythm",
        "Try 18 preset grooves, save a reference track in one of 16 user slots or set up eight Adaptive sets. Transfer the timing of a drummer to a bass line, then try the dynamics separately.",
        "user-grooves",
      ],
      [
        "Keep the feel through a take",
        "Record into the destination track with its own timing settings. New material is retimed at each Cycle wrap and again at Stop. The other layers remain available for comparison.",
        "record-midi",
      ],
    ],
  },
  {
    id: "score-editor",
    art: "score",
    name: "Notation & print",
    title: "A score editor for Notator SL songs",
    summary:
      "Read a saved part, edit its notation, prepare a percussion staff or print sheet music. Compare the original written rhythm with the played notes.",
    lead: "These are excerpts from the web editor’s print output for N_TUPLET.SON. Select a pattern to see how the notes group within each beat.",
    action: ["Open the tuplet demo", "/player?demo=tuplets"],
    area: "score",
    examples: [
      [
        "Read the part two ways",
        "Written shows the saved notes. Playback reflects loops, delay, transpose and filters. Open the split event list to see the underlying MIDI messages beside the notation.",
        "edit-score",
      ],
      [
        "Prepare parts for players",
        "Set a key, staff format and display grid. Work with four polyphonic voices, shape ties and beams, enter lyrics and chord names or give a snare its own staff position and notehead.",
        "polyphonic-score",
      ],
      [
        "Take the page with you",
        "Preview A4 or US Letter, adjust spacing and choose a print range. Print from your browser, save an SVG or export a monochrome GEM image for an Atari workflow.",
        "print-score",
      ],
    ],
  },
  {
    id: "midi-hardware",
    art: "midi",
    name: "MIDI hardware",
    title: "Connect MIDI gear and recover old sounds",
    summary:
      "Route six MIDI ports, identify instrument setup messages and preview supported sound banks, from the Alesis HR-16 to the Roland Sound Canvas.",
    lead: "Select a device to see what the player can read from a saved bank. Program numbers and track names alone may leave the original patch unknown.",
    action: pickSong,
    area: "hardware",
    examples: [
      [
        "Start with the instrument map",
        "Auto Map looks at track names, saved programs and available device settings. Review the suggestion for each channel, keep a manual patch or return to the original assignments.",
        "auto-map",
      ],
      [
        "Route the studio",
        "Assign three input slots and six logical outputs with 16 channels each. Keep a module on port A and monitor a different part on the local synth. Use separate devices when two parts need the same physical channel.",
        "connect-midi",
      ],
      [
        "Work to an external clock",
        "Follow MIDI Clock, choose cable pacing for busy arrangements or use a sync reference with MIDI Time Code. The player can also read and write an audio LTC stripe.",
        "midi-timing",
      ],
      [
        "Recover a setup before sending it",
        "Inspect embedded setup messages and preview companion banks locally. Device transmission has separate controls. Keep backups of both the song and the instrument’s memory.",
        "sysex-and-banks",
      ],
    ],
  },
  {
    id: "cloud-studio",
    art: "cloud",
    name: "Cloud studio",
    title: "A private song library for collaborators",
    summary:
      "Save .SON files online, share a private drive with a bandmate, follow playback together and restore an earlier version. Start with 20 MB free.",
    lead: "Try restoring a take in this example history. It shows what happens to newer edits when you bring an older version back.",
    action: library,
    extra: ["Compare with the original", "/whats-new"],
    examples: [
      [
        "Find a song years later",
        "Sort by name, size or date and search for filenames, patterns, tracks and gear where catalog data is available. Each new upload starts private.",
        "search-library",
      ],
      [
        "Invite a listener or an editor",
        "A drive invitation covers your library. Let a viewer listen and download, or allow an editor to save and restore. Public community listings are a separate choice.",
        "share-a-drive",
      ],
      [
        "Listen together",
        "Share cursors, show a name and follow transport changes in separate browsers. Each person hears their own synth. Committed changes travel as song revisions.",
        "collaborate",
      ],
      [
        "Keep the earlier take",
        "Cloud saves create numbered revisions. Check who changed the file and when. Restoring an earlier take creates a new revision. Download important milestones for a permanent archive.",
        "revision-history",
      ],
    ],
  },
];
export const tourPath = (id: string) => "/features/" + id;

// The timing test runs these input attacks through the real 3.21-compatible
// Rust preview and checks that every attack here still agrees.
export const rhythms = [
  {
    label: "Played",
    ticks: [0, 43, 100, 140, 197, 234, 286, 347, 385, 422, 481, 531, 570, 619, 668, 727],
    hint: "The original sixteenths fall just before or after the grid.",
  },
  {
    label: "Straight",
    ticks: [0, 48, 96, 144, 192, 240, 288, 336, 384, 432, 480, 528, 576, 624, 672, 720],
    hint: "Quantizing to sixteenth notes gives every hit the same spacing.",
  },
  {
    label: "16 C",
    ticks: [0, 56, 96, 152, 192, 248, 288, 344, 384, 440, 480, 536, 576, 632, 672, 728],
    hint: "Preset 16 C delays the second note of each pair by 8 ticks.",
  },
  {
    label: "16 E",
    ticks: [0, 64, 96, 160, 192, 256, 288, 352, 384, 448, 480, 544, 576, 640, 672, 736],
    hint: "Preset 16 E delays each offbeat by 16 ticks for a stronger swing.",
  },
];
