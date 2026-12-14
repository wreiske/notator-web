import { slugify } from "./types";
import { evidence, report, source } from "./meta";

export const statusNames = {
  checked: "Compared",
  tested: "Software tested",
  partial: "Partial",
  open: "Unverified",
} as const;
export const statusMeaning = {
  checked:
    "Compared with Notator SL 3.21 running on an emulated Atari ST. Each result covers the cases described.",
  tested:
    "Checked with files, simulated inputs or rendered audio. The check covers this implementation.",
  partial: "An identified difference, constraint or approximation matters here.",
  open: "The available evidence cannot establish this behavior.",
} as const;
export type Status = keyof typeof statusNames;
export type Criterion = { name: string; detail: string; status: Status; reference: string };
export const checkId = ({ name }: Criterion) => "check-" + slugify(name);
export type Area = {
  id: string;
  title: string;
  description: string;
  guide: string;
  rows: Criterion[];
};
const docs = source + "/blob/main/docs";
const bank = docs + "/device-setup.md#";
const result = (name: string, detail: string, status: Status, reference: string): Criterion => ({
  name,
  detail,
  status,
  reference: reference.startsWith("https:") ? reference : evidence + "#" + reference,
});
const compared = (name: string, detail: string, link: string) =>
  result(name, detail, "checked", link);
const tested = (name: string, detail: string, link: string) => result(name, detail, "tested", link);
const partial = (name: string, detail: string, link: string) =>
  result(name, detail, "partial", link);
const unknown = (name: string, detail: string, link: string) => result(name, detail, "open", link);
const timing = report + "#groove";
export const checklist: Area[] = [
  {
    id: "playback",
    title: "Playback",
    guide: "playback-timing",
    description:
      "The original program and the web player sent the same musical messages in the same order in both 129-song runs. Timing and the sounds produced by a synth are separate measurements.",
    rows: [
      compared(
        "Arrangement playback",
        "The first pass compared 919,430 MIDI messages including 381,404 note attacks and 563 SysEx messages. Startup positioning and extra sustain clearing were counted separately.",
        report + "#playback",
      ),
      compared(
        "Independent second capture",
        "The second pass matched its own 919,399 messages, with 381,389 attacks. Manual cutoffs account for the difference between runs.",
        report + "#playback",
      ),
      compared(
        "MIDI Clock output",
        "The captures contained 1,130,821 and 1,130,652 clock pulses respectively. The tests compare pulse counts separately from musical content.",
        report + "#playback",
      ),
      compared(
        "Atari clock rate",
        "In the first pass the largest measured difference from the second beat to the final clock was 2.041 ms. This compares elapsed intervals.",
        "clock-rate-and-cable-time",
      ),
      compared(
        "Atari metronome",
        "All 5,352 chip beats and 2,676 MIDI click pairs matched across 432 captures. The pulse intervals from the second beat stayed within 0.705 ms. Choose Flags → Click sound for the Atari voice.",
        "atari-metronome",
      ),
      compared(
        "Clock on and off events",
        "Four captures checked switches at a pulse boundary and the clock on a pattern 0 stop tick.",
        "midi-clock-switches",
      ),
      compared(
        "MIDI Clock input",
        "Incoming transport and note sequences were checked at both 192 and 384 ticks per quarter note. Physical interface jitter is separate.",
        "midi-clock-input",
      ),
      compared(
        "Cycle and locators",
        "23 saved Cycle cases include held notes, different locator phases and the boundary at a song stop.",
        "saved-cycle-playback",
      ),
      compared(
        "Tempo loops",
        "Reference captures include open-ended tempo changes. The comparison covers the recorded part of each loop.",
        "open-tempo-loops",
      ),
      compared(
        "Paced MIDI output",
        "DIN cable mode retained message order in two 129-song runs. The 99th percentile message-start differences were 4.406 and 4.659 ms on the modeled link.",
        "optional-din-output-timing",
      ),
      compared(
        "Start and setup timing",
        "A virtual MIDI port matched 7,920 notes and releases in order across 90 starts. The 99th percentile timing difference fell from 25.08 to 8.52 ms. Separately, 16 setup songs matched all 2,368 messages in order.",
        "virtual-midi-output",
      ),
      tested(
        "Busy and hidden tabs",
        "Simulated late callbacks reproduced scheduled note times over 145 files, including 405,299 attacks per pass. A suspended tab behaves differently.",
        "browser-synth-timing",
      ),
      tested(
        "Live note changes",
        "The next unscheduled tick reconciles held notes on edited and linked tracks. Messages already queued can still play once.",
        "editing-during-playback",
      ),
      tested(
        "MIDI export by port",
        "An independent file reader checked 888,040 messages against a finite player pass. Separate generated tests exercise all six ports.",
        "ordered-standard-midi-file-export",
      ),
      compared(
        "Mixer and template status bytes",
        "The Atari sent full status bytes for 3,072 repeated fader, program and controller writes. DIN timing now reserves all of them, even with running status on.",
        "held-keys-and-literal-status-bytes",
      ),
      compared(
        "MIDI position before Start",
        "With the first timer reading, the player matched all 384 launches. The Atari sent position zero before Start 50 times on the first pass and 49 on the second. The same song could do either depending on keypress timing.",
        "midi-position-before-start",
      ),
      compared(
        "Opening beat after the Atari rewind",
        "In the first 90 recorded starts, the first MIDI clock pulse was within 0.59 ms and the 24th within 0.22 ms. A different keypress delay can shift the whole beat.",
        "rewind-before-the-opening-beat",
      ),
      compared(
        "Interrupts during the first scan",
        "With the recorded timer and scan, the worst note difference fell from 13.45 to 1.31 ms. Repeating the 90 starts with a later keypress brought the worst difference from 13.51 to 3.39 ms.",
        "interrupts-during-the-first-scan",
      ),
      compared(
        "Running status with a recorded timer",
        "Two runs of 129 songs matched all 1,837,732 channel message lengths with recorded timer readings. Without them the estimate differed 667 times on the first run and 688 on the second.",
        "running-status-with-a-recorded-timer",
      ),
      compared(
        "Opening setup jumps",
        "Compare Atari jump matched all 96 captured landings after large setup dumps. Each pass skipped 1,853 note starts and 1,829 releases. Normal Start keeps them.",
        "replaying-an-opening-jump",
      ),
      compared(
        "A setup jump after the music starts",
        "In 336 captures, the first restart matched 327 times and the adjacent sixteenth matched nine. With the right restart, both DIN modes matched all 43,397 messages, including 1,670 held key releases.",
        "replaying-a-later-jump",
      ),
      compared(
        "Repeated setup jumps",
        "Across 432 runs, 632 restarts matched the first position and 52 matched the adjacent sixteenth. Choosing each recorded position reproduced all 41,678 messages, including releases of 2,045 held keys.",
        "repeated-jumps-and-notes-on-the-transfer-tick",
      ),
      compared(
        "Closely spaced setup packets",
        "The editor includes MIDI traffic between packets. In 504 Atari runs the first restart matched 486 times and the neighboring sixteenth covered the other 18. In 180 cases a packet would be skipped, so only the built-in synth can replay the jump.",
        "nearby-transfers-on-a-busy-cable",
      ),
      compared(
        "Setup jumps across Arrange rows",
        "The player predicted all 336 restarts across 272 captures, including 1,616 key releases on up to four chains. Check the destination row and pattern before trying a jump. A skipped packet limits replay to the built-in synth.",
        "setup-jumps-across-arrange-rows",
      ),
      compared(
        "Setup jumps without a Stop marker",
        "The player followed late transfers and loops in Pattern and Arrange. The first restart matched in all 128 runs, including 288 held keys released at the restart.",
        "setup-jumps-without-a-stop-marker",
      ),
      compared(
        "Program and volume after a setup jump",
        "In 256 runs the first estimate matched 245 of 288 restarts. Choosing the recorded position matched all 880 held-key releases and 448 program or volume restores. The TRUE switches control which settings come back.",
        "channel-messages-during-a-jump",
      ),
      compared(
        "Multiple opening packets",
        "Two runs matched all 192 packets sent by 3.21, including setups spread across tracks. The player shows which packets the Atari could skip and limits those comparisons to the built-in synth.",
        "multiple-packets-and-timer-stops",
      ),
      partial(
        "Overload and running status",
        "DIN timing matched all 456 long rests and 1,152 immediate repeats. Shorter gaps depend on an internal counter. The estimate differed by one byte in 158 of 792 cases. Close transfers now include the notes and clock pulses between them.",
        "running-status-after-a-rest",
      ),
      compared(
        "Songs without a Stop marker",
        "Two extended runs of 67 songs matched 788,834 messages and 3,324,428 clock pulses over 22 hours in total. The player also omits out-of-range position pointers.",
        "open-playback-and-the-atari-stop-limit",
      ),
      partial(
        "Atari playback limit",
        "The fixed check matched 196 of 458 runs. When we repeated 382 short tests the Atari itself produced different output in 43. The exact ending depends on timing outside the .SON.",
        "recorded-playback-limits",
      ),
      compared(
        "Recorded Atari ending",
        "With recorded timing, all 458 streams matched, including 87 stops from screen updates, 330 held-key releases and four runs from bar one. The fixed check alone matched 196.",
        "recorded-playback-limits",
      ),
      tested(
        "Audio return measurement",
        "Four simulated chirps came within 0.2 ms of the injected delay at five sample rates. Studio check withholds the estimate for noise, missing returns or unstable timing.",
        "studio-check",
      ),
      unknown(
        "End-to-end audio latency",
        "MIDI → Studio check separates late notes, delayed MIDI sends and the audio return. Actual delay through the interface, speakers, wireless link and instrument still needs measurement.",
        report + "#playback",
      ),
    ],
  },
  {
    id: "editing",
    title: "Editing",
    guide: "edit-piano-roll",
    description:
      "Saved event data is the main point of comparison. The web editors also provide direct controls for operations that used two mouse buttons on the Atari.",
    rows: [
      compared(
        "Event list round trips",
        "Eight normalized saves at the two file resolutions cover pickups, note pairs, tempo, transport and channel data.",
        "event-list-round-trips",
      ),
      compared(
        "Undo and Redo tracks",
        "All 254 Undo and Redo saves across 127 files matched. Compare Undo track found 117 usable alternatives, including 12 deleted tracks with notes. The file does not say which take came first.",
        "saved-undo-tracks",
      ),
      compared(
        "Matrix and timing beams",
        "295 gestures covered off-grid boundaries, zoom, sampling and chord lengths at both resolutions.",
        "matrix-and-the-graphic-event-list",
      ),
      compared(
        "Matrix right-button repeat",
        "36 more holds matched every saved event byte through five repeats. Enable Right-button repeat, hold the mouse still and release on the preview you want. Esc cancels.",
        "matrix-and-the-graphic-event-list",
      ),
      compared(
        "Matrix navigation",
        "122 keyboard sequences, 42 snap placements and 112 page changes or holds matched the saved events. Choose Atari mouse to follow the next note after a lift.",
        "matrix-mouse-and-keyboard",
      ),
      compared(
        "Matrix pointer replay",
        "Given the positions sampled by 3.21, the editor recreated every saved event byte in 1,527 further trials, including 5,904 right-button samples.",
        "matrix-pointer-replay",
      ),
      compared(
        "Matrix holds with controllers",
        "When a lift moves the cursor, it can land on a controller, pressure or pitch wheel event. With 16,926 recorded mouse samples, the editor matched every saved event in 2,320 holds at both resolutions.",
        "matrix-holds-with-controllers",
      ),
      compared(
        "Matrix hit areas and two-button drags",
        "240 original saves matched. In Atari mouse mode, start a left drag, then hold both buttons to move a note in pitch and time.",
        "matrix-drags-and-stamps",
      ),
      compared(
        "Matrix stamps and MIDI order",
        "96 sequences kept the sampled channel, velocity and gate across clicks. Another 80 saves checked the order of new attacks and releases at the same tick as another event.",
        "matrix-drags-and-stamps",
      ),
      compared(
        "Arrange shortcut in three views",
        "Press A in the player, event list or Matrix. All 72 tests matched the saved Arrange switch and events, including Shift and Caps Lock.",
        "arrange-key",
      ),
      compared(
        "Matrix pitch and zoom fields",
        "Choose Atari mouse and click the value with the left or right button. All 180 saved tracks matched with the original button presses. The repeat rate is approximate.",
        "matrix-numeric-controls",
      ),
      compared(
        "Matrix divider",
        "Drag to resize the grid in steps of 16 rows. We checked the divider and saved track in 122 cases, from keyboard only to 256 rows.",
        "matrix-divider",
      ),
      compared(
        "Matrix velocity buttons",
        "In Atari mouse mode, choose Velocity and hold left to raise or right to lower. All 248 saves matched when replaying the original pointer samples. Repeat speed depends on the browser.",
        "matrix-velocity-buttons",
      ),
      compared(
        "Matrix modifier keys",
        "All combinations of Shift, Ctrl and Alt were compared at both resolutions. 155 of 160 matched on the first run. All 32 drags released farther from a repeat matched on the first run.",
        "matrix-mouse-and-keyboard",
      ),
      compared(
        "Single event commands",
        "196 saves checked Q, Shift + Q, insertion and deletion, including chords.",
        "single-events-in-the-list-and-matrix",
      ),
      compared(
        "Insert mode, Pickup Clock and comments",
        "296 saves checked the loop interval and complete event stream after edits.",
        "insert-mode-pickup-clock-and-comments",
      ),
      compared(
        "Cue and Catch",
        "Eight original interactions plus a separate check of 417,566 scheduled attacks on editable tracks.",
        "cue-and-catch",
      ),
      compared(
        "Graphic Arrange",
        "22 saved results cover operations on arrangement entries. Chain identity, pickups and mute editing are covered by the editor notes.",
        "graphic-arrange",
      ),
      compared(
        "Hyper Edit",
        "120 instrument operations and gestures were checked against saved event data.",
        "hyper-edit",
      ),
      compared(
        "Step Input",
        "40 cases checked 328 saved records. The piano roll holds an editable draft until Save.",
        "midi-step-input",
      ),
      compared(
        "MIDI In event fields",
        "33 captures checked edits made to individual event fields from an incoming MIDI device.",
        "midi-in-in-the-event-list",
      ),
      compared(
        "Buffer recording",
        "52 saved takes include pickups, controllers, the second track bank and held-key releases.",
        "buffer-recording",
      ),
      compared(
        "Recover a buffered SysEx dump",
        "48 more Shift+Return cases checked 3,586 records including 632 retained packets. Choose Include SysEx in a local song to keep complete packets with your notes.",
        "buffer-recording",
      ),
      compared(
        "Layer Undo",
        "A three-pass take checks the saved channel of each layer when Undo is used before or after a wrap.",
        "layer-undo-and-cycle-replace",
      ),
      compared(
        "Record Cycle Replace",
        "Replaying the Atari clock matched all 132 takes and 1,508 note messages across two resolutions, silent passes and two ways to stop.",
        "layer-undo-and-cycle-replace",
      ),
      compared(
        "Held notes at a Cycle cut",
        "Offline replay matched two runs of 88 held-note takes and 54 Stop tests. The live player keeps the next attack audible and closes each held note on its own channel.",
        "held-keys-and-the-stop-clock",
      ),
      compared(
        "Punch Cycle Overdub",
        "Punch has its own Cycle setting. All 104 saved tracks and 738 note attacks matched at the measured Punch positions in each of two runs.",
        "punch-cycle-overdub",
      ),
      compared(
        "Remote Drop timing",
        "Replaying the panel and sequencer clocks matched all 308 Punch transitions in 152 tests. Live Drop uses MIDI timestamps by default. Optional display polling follows the browser’s frame rate.",
        "punch-cycle-overdub",
      ),
      compared(
        "Track processing",
        "The mix, range, grid and normalization checks compared 31,792 tracks across 127 songs. A separate score attribute suite compared another 7,425 tracks.",
        "track-processing",
      ),
      compared(
        "Key Remote and recording",
        "24 cases at two resolutions and two basic notes matched track headers and 88 saved event values. Timing varied by up to two file ticks.",
        "key-remote-and-recording",
      ),
      compared(
        "Meter and count-in",
        "226 saves include all nine denominator codes, both resolutions and 408 signature records.",
        "opening-meter-and-count-in",
      ),
      compared(
        "Locators, mute groups and pattern selection",
        "142 saves include both track banks and stopped and playing takes, with Arrange enabled or disabled.",
        "locator-memories-and-mute-groups",
      ),
      compared(
        "Transform, Delete and TransCOPY",
        "23,844 archive track comparisons check event processing against the original.",
        "transform-delete-and-transcopy",
      ),
      compared(
        "Fast Transform, Delete and Keep",
        "89 original saves cover quick event operations in the editor.",
        "fast-transform-and-delete--keep",
      ),
      compared(
        "Realtime Transform",
        "55 monitored and recorded input cases checked 195 outgoing messages and 207 stored records.",
        "realtime-transform",
      ),
      compared(
        "Transform after a SysEx dump",
        "60 takes checked 308 saved packets and the values of following controls. The player also ends short messages with F7 and protects the score settings from an empty packet.",
        "sysex-input-and-recording-thinning",
      ),
      compared(
        "3.21 MIDI thinning",
        "Two passes over 112 takes matched 122 then 124 removals. The option acts at Stop on new input. Live monitoring plays every change.",
        "sysex-input-and-recording-thinning",
      ),
      compared(
        "RMG live faders",
        "120 saved tracks, 638 movements, 382 added records and 548 MIDI messages were compared.",
        "realtime-midi-generator",
      ),
      compared(
        "Keyboard macros",
        "32 checks cover names, fresh loads, pointer inspection and Shift triggers. Only reviewed commands can be enabled for the session.",
        "keyboard-macros",
      ),
      tested(
        "Looping and linked notes",
        "The horizontal piano roll shows repeats and edits their shared source. The editor checks the source and revision before applying the change.",
        report + "#editing",
      ),
      tested(
        "Disk images and track recovery",
        "The local reader checks uncompressed FAT12 .ST images. Recoverable tracks use a separate copy and stop at the first unsupported record.",
        report + "#editing",
      ),
      partial(
        "Original mouse and keyboard behavior",
        "Using hold duration alone, 86 of 2,320 saves differed, down from 202. The new timing matched 303 of 320 fresh holds. Ctrl now accounts for both pages when a lift scrolls. Keyboard layout and system shortcuts still matter.",
        "matrix-holds-with-controllers",
      ),
      compared(
        "Matrix gesture combinations",
        "All 15,360 saved event lists matched for eight taps and drags, ten zoom levels, twelve Format settings, every Shift/Ctrl/Alt combination and both resolutions. Long holds and freehand paths depend on timing.",
        "matrix-gesture-combinations",
      ),
    ],
  },
  {
    id: "groove",
    title: "Groove",
    guide: "quantize-groove",
    description:
      "The timing sweep used 7,425 tracks from 122 eligible songs. Its 876,150 comparisons repeat the same tracks under 118 settings. They measure saved data.",
    rows: [
      compared(
        "Adaptive Groove",
        "Eight settings produced 59,400 matching track images. The templates come from each song’s material.",
        timing,
      ),
      compared(
        "Preset grooves",
        "18 groove choices produced 133,650 matching track images.",
        timing,
      ),
      compared(
        "Quantize modes and grids",
        "Six modes on ten grids produced 445,500 matching track images.",
        timing,
      ),
      compared(
        "User grooves",
        "16 template slots produced 118,800 matching track images. This includes edits to the template track.",
        timing,
      ),
      compared(
        "Dynamic",
        "16 velocity template slots produced another 118,800 matching track images.",
        timing,
      ),
      compared(
        "Reapplying stored timing",
        "369 saved Adaptive edits across 12 files and 72 saved groove selections across three files matched their original results.",
        "applying-commands-to-a-whole-collection",
      ),
      compared(
        "Main screen timing commands",
        "272 input sequences covered repeated Quantize, Groove, Dynamic and Fix commands, plus modifiers on muted and linked tracks.",
        "main-screen-timing-commands",
      ),
      compared(
        "Recording with timing correction",
        "272 tracks and 1,722 saved events matched byte for byte. 1,029 repeat-playback messages matched in content and order, within 1.472 file ticks.",
        "recording-with-quantize-and-groove",
      ),
      compared(
        "Cycle Replace with timing correction",
        "Two runs of 112 takes each matched all 862 outgoing note attacks per run. A live timing edit can move a note across the cut in either direction.",
        "cycle-replace-with-timing-correction",
      ),
      compared(
        "Quantized releases at the cut",
        "Replaying the original service times matched 112 saved tracks and all 1,728 note messages. The live player avoids four extra releases that 3.21 saved on another channel.",
        "cycle-replace-with-timing-correction",
      ),
      compared(
        "Synthetic and demo edits",
        "A separate suite exercises the timing routines with 2,064 synthetic edits and 606 edits to demo songs.",
        "known-timing-inputs",
      ),
      compared(
        "Malformed template loops",
        "Nine of 16 probes reached division by zero in 3.21. The player guards against the stall. Clean copies kept the score and matched 128 test saves and 46 edits from the collection.",
        "malformed-template-loops",
      ),
      compared(
        "Reading timing memory",
        "All six Quantize Off modes matched 3.21 on 1,032 test saves and 93 archived tracks. On 76 of the archived tracks, the mode changed the attacks. Listen to each rhythm and download a copy.",
        "reading-timing-memory",
      ),
      compared(
        "Use another take’s timing",
        "Notator 3.21 opened and saved all 395 distinct timing copies from backups or Undo. Every target header, all 72,131 target records and the Undo slots survived unchanged.",
        "timing-from-a-second-take",
      ),
      compared(
        "Recover timing and dynamics",
        "The player recovered both from 114 Dynamic edits and 10 archived Undo pairs. Notator 3.21 opened and saved all 124 copies with the same target headers, 20,919 records and all Undo slots intact.",
        "timing-and-dynamics-from-a-second-take",
      ),
      compared(
        "Possible velocities before Dynamic",
        "All 390,144 velocity checks matched the Atari chords. With a single possible input for each note, running Dynamic in 3.21 on all 285 test copies reproduced every attack and release.",
        "possible-velocities-before-dynamic",
      ),
      compared(
        "Replaying a timing edit",
        "Timing command check agreed with 12,977 Atari saves across three tests. It found the recorded operation in all 948 changed grid and Dynamic examples. In 98 cases another command also worked.",
        "replaying-timing-commands-in-both-directions",
      ),
      compared(
        "Possible ticks before Quantize",
        "For a single independent grid pass, all 69,060 known input ticks were among the suggestions. Of 30,960 attacks with every input tested, 30,420 had multiple answers. The player also protects releases at the file boundary.",
        "independent-attack-ticks",
      ),
      partial(
        "Earlier performances",
        "Of 61 different takes, Off brought five back to an exact attack match with Undo and four closer. In a separate check, only 5 of 75 tracks replayed exactly in one grid mode. A replay alone can’t identify the original performance.",
        "reapplying-the-saved-grid",
      ),
    ],
  },
  {
    id: "score",
    title: "Score",
    guide: "edit-score",
    description:
      "Page checks compare printed Atari GEM images with the web score. Some measure the bounds of individual signs, others inspect entire sheets. Matching a position is different from reproducing each dot.",
    rows: [
      compared(
        "Rhythm and dots",
        "1,832 printed bars covered 4,783 noteheads and 2,070 dots at different display resolutions.",
        "printed-rhythm-and-inherited-display-formats",
      ),
      compared(
        "Staff spacing and systems",
        "598 pages covered 1,132 staves, 1,713 closing barline positions and 6,817 stem positions.",
        "staff-and-continuation-positions",
      ),
      compared(
        "Polyphonic voices",
        "Four probes checked assignment by original channel, piano split behavior and what plays when voices are displayed separately.",
        "polyphonic-voices",
      ),
      compared(
        "Percussion staves",
        "Mapped percussion tests check display keys, voices, clef selection and beam slope.",
        "mapped-percussion",
      ),
      compared(
        "Unbeamed stems",
        "Tests cover five staff spacings, large leaps, ledger lines and lengths down to a 64th note.",
        "unbeamed-stems-and-full-page-comparisons",
      ),
      compared(
        "Beams, seconds and dots",
        "554 printed pages covered stacked chords, slope, displaced heads, dotted rhythms and manual changes.",
        "beams-seconds-and-dots",
      ),
      compared(
        "Clefs and time signatures",
        "408 pages covered eight clefs, numeric signatures, common and cut time, and mixed staff sizes.",
        "clefs-and-time-signatures",
      ),
      compared(
        "Rests and ties",
        "With the optional 3.21 print mark, all 812 pages had matching ink within four printer dots in both directions. The checks cover rests, compound pulses, chord ties and system breaks.",
        "rests-compound-pulses-and-ties",
      ),
      compared(
        "Tuplets and accidental signs",
        "470 pages of written or inferred groups plus 132 pages of key signatures and accidentals were measured. Groups include 2 to 15 notes.",
        "tuplet-groups-and-accidentals",
      ),
      compared(
        "Notehead styles",
        "264 pages checked all 14 styles and both stem directions, including miniature and hidden printed heads.",
        "ordinary-miniature-and-hidden-heads",
      ),
      compared(
        "Slurs and lines",
        "Isolated marks matched dot for dot on 193 of 255 sheets. IMG can also reproduce the wraparound of a very short slur at a line break.",
        "slurs-and-lines",
      ),
      compared(
        "Dynamics, ornaments and directions",
        "All 463 visible independent signs on 130 sheets were within two printer dots of their measured bounds.",
        "independent-music-signs",
      ),
      compared(
        "Chords, guitar grids, lyrics and text",
        "156 sheets covered 564 visible marks including grace notes and tempo. 443 matched all four edges exactly. The remainder were within two dots.",
        "compound-signs-and-lyric-spacing",
      ),
      compared(
        "Repeat signs and multibar rests",
        "102 pages covered 294 closing rules, 99 signs and 63 counts.",
        "repeats-and-multibar-rests",
      ),
      compared(
        "Note signs and MIDI Meaning",
        "36 saved takes matched the complete recorded events. They cover accents, gates, fermatas, handgrips and velocity choices.",
        "note-signs-and-midi-meaning",
      ),
      compared(
        "Very narrow page layouts",
        "All 60 first sheets matched within four dots. IMG can reproduce a repeated beat on a narrow 4/4 part. The editor keeps advancing through the song.",
        "narrow-sheets",
      ),
      compared(
        "Single-bar end brackets",
        "On 72 pages the Atari printed an extra 3 below the staff. IMG can reproduce it on a fixed one-bar part with a straight 1/64 display. The option starts off.",
        "rests-compound-pulses-and-ties",
      ),
      compared(
        "Triplet meters, spacing and end ties",
        "Across five previously different prints and 137 more pages, all ink fell within four dots of the other print. The checks include one to three bars and eight display choices.",
        "triplet-meters-and-end-marks",
      ),
      compared(
        "Compare an Atari print",
        "All 162 monochrome .IMG pages decoded and re-encoded byte for byte. Compare a local print at exact dot positions or allow a small shift in either direction.",
        "printer-strips-and-the-off-page-stem",
      ),
      compared(
        "Split end brackets",
        "On three-bar parts, 88 of 162 pages matched within four dots using the last stem. All 162 matched with the original .IMG as a guide. The song alone can’t tell us where the Atari switched sides.",
        "printer-strips-and-the-off-page-stem",
      ),
      compared(
        "GDOS lettering, chords and lyrics",
        "198 marked pages covered five text positions, five font scales and three resolutions. The exposed ink matched exactly on 91 pages and stayed within four dots on all 198.",
        "gdos-lettering",
      ),
      tested(
        "PDF at printer size",
        "Two PDF readers rendered six Atari-size sheets without changing a dot. Five additional test masks kept every dot, including a 5,760 × 4,000 sheet and two printers with different horizontal and vertical resolutions.",
        docs + "/re/score-image.md#pdf-page-size",
      ),
      compared(
        "Printer pages and SLM laser output",
        "Two scores on 65 parallel drivers and three SLM page sizes gave 136 pages. All ink matched within four dots using the original draft settings. Compare print opens .PRN and .BIN locally. You can also match the SMM804 paper feed.",
        "parallel-printer-pages",
      ),
      compared(
        "Multi-page printer jobs",
        "Print Single Pattern produced 148 sheets on 65 drivers, including two that waited for paper. Every ink dot matched within four dots. Compare the whole capture or choose a different archived page.",
        "multi-page-printer-jobs",
      ),
      compared(
        "Print copy on standard paper",
        "All 568 placements of 284 Atari sheets preserved the embedded dots. A test sheet lets you check width, height and the margins. The print copy checks every page for clipped ink.",
        "paper-placement-and-calibration",
      ),
      partial(
        "Printed size and printer differences",
        "The player reads the nominal dot pitch for all 68 printer profiles. Use Check printed size to allow for margins and scaling. Physical paper feed and repeatability still depend on your printer.",
        report + "#score",
      ),
    ],
  },
  {
    id: "hardware",
    title: "Hardware",
    guide: "connect-midi",
    description:
      "MIDI messages, stored settings and rendered audio can be checked independently. Physical interfaces, programmable instruments, tape and original ROM sounds need separate verification.",
    rows: [
      compared(
        "Port and channel names",
        "All 96 stored labels across ports A–F were checked against the original.",
        "midi-port-labels",
      ),
      tested(
        "Three inputs and six outputs",
        "Assign ST In and two Unitor inputs independently, and direct each logical output to hardware or the local synth. Identical destinations share a MIDI channel.",
        bank + "playback-and-live-connections",
      ),
      tested(
        "Program and setup inspection",
        "Program comments, labeled tracks and decoded SysEx supply different levels of evidence. Conflicting setups can require a manual choice.",
        bank + "program-comments",
      ),
      compared(
        "Alesis HR-16 and HR-16B",
        "All 8,448 scheduled messages matched 3.21 in 128 captures at both resolutions. Listen to the saved kits with shared hi-hats, alternating Crash voices and estimated tuning, or save the drum sequence as MIDI.",
        "hr-16-bank-playback",
      ),
      compared(
        "Kawai K1 and K1m",
        "All 4,410 scheduled messages matched 3.21 for 64 Singles and 32 Multis at both resolutions. Twelve full bank transfers also matched all 32,364 bytes, including six split over waits. The two AM switches and all mute combinations preserved MIDI in 288 additional runs.",
        "k1-bank-playback",
      ),
      compared(
        "Roland U-20 and U-220",
        "128 runs matched all 6,568 messages including 596 setup packets. Audition the 128 internal tones and check each part’s response to volume, pan and hold.",
        "u-20-bank-playback",
      ),
      compared(
        "Roland GS and Sound Canvas",
        "Across 128 runs, the player matched 6,784 scheduled messages, including all 528 Roland writes. The editor checked 784 packets, including 256 continuations. Parts and drum maps play locally.",
        "sound-canvas-bank-playback",
      ),
      compared(
        "Korg M1",
        "256 edit buffer tests matched all 6,528 messages. Eight larger bank tests included two jumps past a mode change. Hear each oscillator and inspect its pitch envelope, aftertouch and modulation. M1 sequencer data stays in the file.",
        "m1-bank-playback",
      ),
      tested(
        "Separate local banks",
        "A companion .SON, MIDI or complete .SYX backup can supply sounds for a listening session without transmitting the bank or editing the song.",
        bank + "using-another-file-as-a-sound-bank",
      ),
      compared(
        "Tap Sync and screen recording",
        "22 interpreter captures checked 120 inputs and 51 saved tempo commands at matched timer positions.",
        "tap-sync-and-screen-recording",
      ),
      compared(
        "Sync Reference positions",
        "20,083 lookups matched the Atari, including tempo changes, lead-ins and frame rounding. The final point ends the last interval when looking up a tick from timecode.",
        "sync-reference-lookups",
      ),
      tested(
        "Sync Reference and MIDI Time Code",
        "Rust indexes reference points and decodes MTC. A test uses 801 points at 25 fps and generated input to follow nine arrangement entries.",
        "sync-reference-fittime-and-midi-time-code",
      ),
      tested(
        "Tape sync and LTC",
        "Independent signal tests checked both directions at four standards and three sample rates, including minute and midnight boundaries.",
        "tape-sync-and-ltc-stripes",
      ),
      compared(
        "Human Touch bridge",
        "Eight emulator captures yielded 368 expected bridge messages through tick 189. The measurement point is before the Unitor hardware check.",
        "human-touch",
      ),
      compared(
        "SysEx delay warning",
        "In two passes over 56 setups close to the limit, the estimated queue delay was within four file ticks of the ST. The editor flags close calls and leaves reply time open.",
        "setup-dumps-and-overload",
      ),
      compared(
        "SysEx replies and waits",
        "Two runs of 62 setups checked byte counts, end-of-message waits and replies arriving in pieces. Each run matched the reconstructed bytes of 166 complete packets.",
        "bulk-dump-replies",
      ),
      compared(
        "Input status between replies",
        "With Keep ST input status between replies, the offline check matched 30 timeouts across 88 runs. Starting fresh each time gave 18 extra timeouts. The comparison included Song Position and discarded bytes.",
        "input-status-between-device-replies",
      ),
      compared(
        "Reviewing a missing reply",
        "Continue once reproduced all 6,084 bytes in 324 recordings with a simulated serial adapter. Stopping at all 238 exceptions closed 22 unfinished packets. This option is for manual sends of local songs.",
        "reviewing-serial-replies",
      ),
      compared(
        "Automatic continuation after a missing reply",
        "The one-send serial option matched 354 waits, 238 exceptions and 6,084 transmitted bytes with simulated adapters. The next transfer returns to manual review. Normal sends stop on timeout.",
        "reviewing-serial-replies",
      ),
      compared(
        "Track ends and outgoing bytes",
        "Compare transfer bytes matched 300 bytes across 36 track endings, including 20 cases where the Atari read the end marker as instrument data. You can compare a local capture without connecting a device.",
        "track-ends-and-outgoing-bytes",
      ),
      compared(
        "Short packets and skipped waits",
        "In 216 three-packet sequences the offline check matched 4,848 transmitted bytes and 288 waits. Review warnings found all 144 waits that 3.21 skipped after short packets.",
        "three-packet-chains",
      ),
      compared(
        "Handshake commands and reply counts",
        "The editor matched 152 changes and 18 presses at a limit. The Atari missed 26 quick clicks that worked with a longer press. All 800 bytes and 64 waits matched in 32 transfers.",
        "handshake-edits-and-the-reply-count",
      ),
      compared(
        "SysEx storage and event list edits",
        "All 288 transfers matched 6,912 bytes and 576 waits. Both data columns matched 192 Atari saves. Same-length edits also preserved the original packing across 1,655 archived packets.",
        "packet-storage-and-byte-edits",
      ),
      partial(
        "Incomplete and ambiguous SysEx",
        "A backup restored all 65,926 damaged test copies. In a separate test, MIDI recordings resolved 3,882 copies and left 12 ambiguous. Missing endings, skipped waits and damaged data can still require original records.",
        "recovering-damaged-sysex-counts",
      ),
      compared(
        "Transfers with mid-packet waits",
        "Across 168 captures, all 3,078 bytes and 188 wait or discard points matched. Simulated replies completed 28 transfers with pauses inside a packet. Live use needs a local song and a duplex serial adapter.",
        "chained-and-interrupted-transfers",
      ),
      compared(
        "MIDI mixer output",
        "All 64 faders and levels 0–255 were exercised. Two runs matched 9,539 and 9,543 messages, including muted changes and restores. Cycle repeats now keep the previous mix. A physical console remains untested.",
        "midi-mixer-and-cycle-chase",
      ),
      partial(
        "Original instrument tone",
        "Offline checks covered 134 K1 parts in each mode, 26 K1 harmonic shapes, 128 U-20 tones and 100 M1 multisounds. Samples, tuning, envelope times and effects are approximate. A bank may omit a patch or refer to a card.",
        report + "#hardware",
      ),
      compared(
        "Incoming clock meter",
        "In four sets of Atari recordings the meter matched 232,604 complete beat lengths across 5,585,901 pulses. These were recorded timestamps played back into the meter.",
        "studio-check",
      ),
      unknown(
        "Physical studio validation",
        "A virtual CoreMIDI port received no extra notes or clock pulses after Stop in three sets of 96 tests. Physical mixers, synth replies, interface delays, tape decks and external gates still need tests on the equipment.",
        "virtual-midi-output",
      ),
    ],
  },
];
export const checkCount = checklist.reduce((sum, area) => sum + area.rows.length, 0);
