import { slugify } from "./types";

// Each term points to a task that uses the concept in the player.
const entries: [string, string, string, string?][] = [
  [
    "Adaptive quantize",
    "A timing correction that tries several grids against a passage. A set defines the trial grids, their weights and the grid to apply after a match.",
    "user-grooves",
  ],
  [
    "Arrange",
    "The running order of a song. A row can play several patterns together on separate chains, each with its own track mutes.",
    "arrange-patterns",
  ],
  [
    "Auto Map",
    "The player’s suggestions for translating the parts of an old hardware setup to built-in sounds. Review the evidence for each channel before applying it.",
    "auto-map",
  ],
  [
    "Bank",
    "A collection of sounds or sound settings. A program number chooses a sound within a bank. Knowing the number alone often leaves the instrument uncertain.",
    "sysex-and-banks",
  ],
  [
    ".BON",
    "A backup of a Notator song. If the .SON is incomplete, open the backup separately and compare its arrangement before saving a new copy.",
    "recover-damaged-songs",
    "backup song",
  ],
  [
    "BPM",
    "Beats per minute. At 120 BPM a quarter note lasts half a second. A track with tempo changes can make that beat longer or shorter as the song plays.",
    "fittime",
  ],
  [
    "Buffer recording",
    "A temporary memory of recent MIDI input during playback. Keep a take before stopping or reaching the next loop if you want it in the song.",
    "record-midi",
  ],
  [
    "Capture Quantize",
    "A timing correction with a limited reach. Range determines which notes are close enough to a grid point. Strength affects how far they move.",
    "quantize-groove",
  ],
  [
    "Catch",
    "Automatic scrolling that keeps the playing position in view. Switch it off while inspecting a passage elsewhere in the track.",
    "event-list-matrix",
  ],
  [
    "CC",
    "A MIDI Control Change message. Its controller number selects a function and its value sets the amount. For example, CC 7 adjusts channel volume and CC 64 operates sustain.",
    "live-faders",
    "continuous controller",
  ],
  [
    "Channel",
    "One of 16 MIDI addresses on a port. Several tracks on the same port and channel can play the same sound and respond to the same controller movements.",
    "connect-midi",
  ],
  [
    "Chase",
    "Reconstructing an earlier setting when you jump into a song. TRUE Program and TRUE Volume can restore the preceding program and volume at a new position.",
    "midi-thru",
    "locate",
  ],
  [
    "Cue",
    "Auditioning from a selected event. In the event editor, drag across Cue to hear a few notes around the edit point.",
    "event-list-matrix",
  ],
  [
    "Cycle",
    "A playback or recording region between the left and right locators. A saved track loop can repeat a much shorter phrase inside this region.",
    "record-midi",
  ],
  [
    "Drum map",
    "A table that relates drum keys to instruments or written positions. The score can show a snare on the right staff line while keeping the original MIDI trigger.",
    "drum-score",
  ],
  [
    "Event",
    "One timed instruction in a track, such as a note, pedal movement or program change. The event list exposes exact positions and values.",
    "event-list-matrix",
  ],
  [
    "General MIDI",
    "A common program list for instrument families, with percussion normally on channel 10. The built-in synth uses it to interpret songs written for many different studios.",
    "auto-map",
    "GM",
  ],
  [
    "Groove",
    "A pattern of small timing or accent differences. A user groove can borrow those differences from another track in the song.",
    "user-grooves",
  ],
  [
    "Hyper Edit",
    "A lane editor for drums and other MIDI events. A lane can target a specific key or controller, and the height of a step sets its value.",
    "hyper-edit",
  ],
  [
    "Locator",
    "A stored position in the song. The left and right locators can frame a passage for playback, recording or copying.",
    "copy-parts",
  ],
  [
    "LTC",
    "Linear timecode. A dedicated audio track carries frame positions, also called a stripe. The player can follow this signal or create a WAV for the recorder.",
    "tape-sync",
    "time code",
  ],
  [
    "Matrix",
    "A piano-roll view of a track. A note’s horizontal position shows its start, the row shows its pitch and its width shows how long it lasts.",
    "event-list-matrix",
  ],
  [
    ".MID",
    "A Standard MIDI File for exchanging a performance between Notator and modern DAWs. Convert .SON to .MID with four export modes, or import Format 0/1 .MID files back into editable .SON patterns.",
    "import-midi",
    "SMF .midi",
  ],
  [
    "MIDI",
    "Musical Instrument Digital Interface. Instructions for notes, timing and controls travel to an instrument. The instrument produces the audio.",
    "connect-midi",
  ],
  [
    "MIDI Clock",
    "A stream of 24 timing pulses per quarter note. Use it when one sequencer or drum machine should set the musical tempo for another.",
    "midi-timing",
  ],
  [
    "MIDI Meaning",
    "Song settings that determine whether attaching a sign in the score also changes the note’s velocity or sounding length.",
    "note-signs",
  ],
  [
    "MIDI Thru",
    "Forwarding incoming MIDI to an output. If the keyboard also plays its own sound locally, a return path can make a single key sound twice.",
    "midi-thru",
  ],
  [
    "MTC",
    "MIDI Time Code. Positions arrive as hours, minutes, seconds and frames over MIDI. A Sync Reference connects those positions to the musical timeline.",
    "midi-time-code",
    "timecode",
  ],
  [
    "Overdub",
    "Recording a new pass while keeping the events already in a track. Use a new track when you want to judge the two passes separately.",
    "record-midi",
  ],
  [
    "Pattern",
    "A group of tracks that play together. Reusing a pattern in several Arrange rows lets a single edit change each occurrence of a verse or chorus.",
    "arrange-patterns",
  ],
  [
    "Port",
    "An independent MIDI route. Notator ports A to F each have 16 channels. A1 and B1 can play separate instruments even though both use channel 1.",
    "connect-midi",
  ],
  [
    "PPQ",
    "Pulses per quarter note. In a Notator song, a quarter note spans 192 or 384 file ticks. Four beats at 192 PPQ make one 768-tick bar in 4/4.",
    "copy-parts",
    "PPQN resolution",
  ],
  [
    "Program Change",
    "A MIDI message that selects a sound on one channel. The instrument model and current bank determine which sound that number selects.",
    "sysex-and-banks",
    "PC",
  ],
  [
    "P_USER",
    "An internal Notator event. Its number can indicate a tempo change, mute command or score marking. Inspect the event type before moving or deleting it.",
    "event-list-matrix",
  ],
  [
    "Quantize",
    "Moving events toward a timing grid. Display quantize changes the rhythm you read in the score. Track quantize can change what you hear.",
    "quantize-groove",
    "quantise",
  ],
  [
    ".REF",
    "A Sync Reference file. It pairs positions in the song with timecode so an external recorder can lead the sequencer through tempo changes.",
    "midi-time-code",
  ],
  [
    "Revision",
    "A saved version of a cloud song. Restoring a retained revision creates a fresh save, so an earlier take can become current again.",
    "revision-history",
    "version history",
  ],
  [
    "RMG",
    "Realtime MIDI Generator. In Live faders, use a control to send MIDI, record a movement or bring back a stored group of values.",
    "live-faders",
  ],
  [
    "Setup pattern",
    "An opening pattern that prepares connected instruments before the first musical part. It might contain program choices, controller values or device dumps and have no audible notes.",
    "sysex-and-banks",
  ],
  [
    ".SON",
    "The native Atari ST C-Lab Creator and Emagic Notator SL song file. It stores MIDI tracks, Arrange patterns, score notation and hardware setup data, and can be played or converted to .MID online.",
    "son-file-format",
  ],
  [
    ".ST",
    "A raw image of an Atari disk. The file picker can look inside a supported image for songs and backups. Keep the image as your archive copy.",
    "atari-disk-images",
  ],
  [
    "SysEx",
    "System Exclusive. Device-specific MIDI data that can describe a patch, kit or setup. A dump may refer to samples stored on the original hardware.",
    "sysex-and-banks",
    ".SYX bulk dump",
  ],
  [
    "Tap Sync",
    "A way to lead the sequencer with repeated taps. The Tempo Interpreter sets the count-in and controls how it reacts to changes in your playing.",
    "tap-sync",
  ],
  [
    "Tick",
    "One step of the song’s timing grid. Its real duration depends on tempo and resolution. At 120 BPM and 192 PPQ, a tick lasts about 2.6 milliseconds.",
    "playback-timing",
  ],
  [
    "Track loop",
    "A saved instruction to repeat a phrase. The editor can show every repeat while keeping one set of source notes to edit.",
    "edit-piano-roll",
  ],
  [
    "Tuplet",
    "An evenly spaced group in the time normally occupied by a different number of notes. A triplet puts three notes in the time of two of the same written value.",
    "polyphonic-score",
  ],
  [
    "Velocity",
    "The strength of a MIDI note attack. Depending on the instrument, changing it can alter loudness, brightness or even the sample you hear.",
    "note-signs",
  ],
  [
    "Web MIDI",
    "The browser connection to a MIDI device or interface. Choose an input or output and grant permission in a compatible browser.",
    "connect-midi",
  ],
];

export const definitions = entries.map(([name, description, guide, terms = ""]) => ({
  name,
  description,
  guide,
  terms,
  id: slugify(name),
  letter: name.replace(/^\./, "")[0],
}));
export const letters = Array.from(new Set(definitions.map((d) => d.letter)));
