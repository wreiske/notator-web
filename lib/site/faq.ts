export type Question = {
  id: string;
  question: string;
  answer: string;
  topic: string;
  guide: string;
};
function group(topic: string, rows: [string, string, string, string][]): Question[] {
  return rows.map(([id, question, answer, guide]) => ({ id, question, answer, guide, topic }));
}
export const questions = [
  ...group("Getting started", [
    [
      "notator",
      "What is Notator Online?",
      "It’s a browser sequencer and score editor that reads songs from C-Lab Notator SL and Creator on the Atari ST. It uses a Rust engine compiled to WebAssembly. You can play files, edit notes and arrangements, connect MIDI gear and prepare printed parts.",
      "getting-started",
    ],
    [
      "free",
      "Can I use the player for free?",
      "Yes. No account is needed to open and edit a local song, use the built-in synth or try the demos. Sign in with an email code for a private library with 20 MB of storage.",
      "upload-son-files",
    ],
    [
      "create",
      "Can I start a song without an existing file?",
      "Yes. Choose New blank song in the player. You can use Step Input on a computer keyboard, place notes on the staff or record from a MIDI device. Save the result as a .SON file.",
      "new-song",
    ],
    [
      "original",
      "Do I need an Atari, an emulator or a dongle?",
      "No. The online player runs the song engine in your browser. The project uses the original program in an emulator as a reference for compatibility tests.",
      "getting-started",
    ],
    [
      "phone",
      "Can I use Notator on a phone or tablet?",
      "Yes. Try the demos, open songs and browse the library on a touch screen. Use the on-screen transport and editor menus for commands that normally use a keyboard. A larger display helps when editing several voices or working across many tracks. External MIDI support depends on the browser and device.",
      "keyboard-shortcuts",
    ],
    [
      "same",
      "Does it match Notator SL 3.21 exactly?",
      "Full parity is unproven. The two 129-song playback runs each matched their reference MIDI content and order. Particular edits and printed parts also have comparison results. Physical timing, exact synth sounds and some layout and gesture details can differ.",
      "playback-timing",
    ],
  ]),
  ...group("Files & storage", [
    [
      "open-son",
      "How do I open an Atari .SON file?",
      "Open the player and choose a .SON or drop it onto the file area. You can also choose a song from your library. The reader expects Notator or Creator music. Other formats can use the same extension.",
      "son-file-format",
    ],
    [
      "old-disks",
      "What if my songs are on floppy disks?",
      "First copy the files or make a disk image on compatible equipment. The player can browse an uncompressed FAT12 .ST image locally, including subdirectories. For important disks, preserve the original and work on a copy.",
      "transfer-floppies",
    ],
    [
      "backup",
      "Can the player recover a damaged song?",
      "Sometimes. A .BON backup may contain a working copy. A track marked Recovered has a readable beginning. Open a separate repaired copy and check where the music ends. Deeper disk searches and notes-only recovery can lose structure or miss data.",
      "recover-damaged-songs",
    ],
    [
      "convert",
      "Can I convert .SON to .MID?",
      "Yes. Everything runs locally in your browser via Rust/WebAssembly. Use Export MIDI for DAW (.MID) for multitrack Logic, Cubase, Ableton, Reaper, or Reason import, Export Song as MIDI for GM playback, Export Original MIDI by Port for hardware messages, or Export Pattern 3.21 MIDI for one pattern. Keep your .SON to preserve its score and arrangement settings.",
      "export-midi",
    ],
    [
      "creator-compat",
      "Does Notator Online open C-Lab Creator and Emagic Notator SL files?",
      "Yes. The parser reads both C-Lab Creator and Emagic Notator SL .SON and .BON songs on the Atari ST, including 3.21 arrangements and earlier 32-byte track header songs at 192 and 384 PPQN.",
      "son-file-format",
    ],
    [
      "daw-import",
      "How do I import Atari ST Notator songs into Logic Pro, Cubase, Ableton, or Reaper?",
      "Open your .SON, .BON, or .ST disk song in Notator Online, review Auto Map if needed, and choose File → Export MIDI for DAW (.MID). It writes a clean SMF Type 1 file with per-channel tracks, instrument names, tempo map, markers, and repaired note-offs.",
      "export-midi",
    ],
    [
      "midi-to-son",
      "Can I convert a Standard MIDI (.MID) file into a Notator .SON file?",
      "Yes. Open the player, start a blank or existing song, and choose File → Import Standard MIDI (.MID) to load Format 0 or Format 1 MIDI files into editable patterns, then save a .SON file.",
      "import-midi",
    ],
    [
      "dates",
      "Why are original file dates sometimes missing?",
      "A browser upload can supply a modification time. Many Atari disks omitted creation times and their clocks had no time zone. A catalog may retain dates from a disk directory. Date added records when a file entered the library.",
      "search-library",
    ],
    [
      "storage",
      "How much space do I get?",
      "A free personal drive includes 20 MB across saved files and retained versions. The maximum for one upload is 20 MB on any plan. Check the storage meter in My files. When an upgrade is available, its storage allowance and Stripe checkout show the current offer.",
      "upload-son-files",
    ],
  ]),
  ...group("Playback & notation", [
    [
      "sounds",
      "Why does everything sound like piano?",
      "An arrangement may rely on sounds selected on the original synth before playback. Review Auto Map to use track names, program comments and available setup data. You can choose each channel’s instrument by hand.",
      "auto-map",
    ],
    [
      "hardware",
      "Can I play my original MIDI instruments?",
      "A compatible browser with MIDI permission can send to an interface or USB instrument. Select the device in MIDI Settings & 6-Port Routing. Connect the instrument’s audio outputs to your speakers. MIDI carries playing instructions.",
      "connect-midi",
    ],
    [
      "banks",
      "Will an old SysEx dump restore the exact sounds?",
      "Some dumps describe the settings of a device without the original waveforms or card data. You can inspect supported settings and try approximate sounds locally. Back up any real instrument before transferring a dump. A program number by itself identifies only a slot.",
      "sysex-and-banks",
    ],
    [
      "loop",
      "Why does one note edit change several bars?",
      "A short track can repeat many times. Repeats shows its occurrences, while Source shows the stored events. Edits affect the shared source. Use an independent pattern for an ending that needs its own notes.",
      "edit-piano-roll",
    ],
    [
      "pdf",
      "Can I print a score or save a PDF?",
      "Yes. Choose Page in Music Score Editor, select the intended range and choose Print. Use Save as PDF if the print dialog offers it. The score editor also exports vector SVG and monochrome Atari GEM images.",
      "print-score",
    ],
  ]),
  ...group("Accounts & sharing", [
    [
      "login",
      "How do I create an account?",
      "Choose Sign in or Continue with email. Enter your email address and use the newest six-digit code within five minutes. Your first successful sign-in creates a free account. Accept an invitation with the address that received it.",
      "upload-son-files",
    ],
    [
      "private",
      "Who can see my songs?",
      "Local songs stay on your device unless you upload or publish them. A new upload starts private to your drive. People you have invited to that drive can access its songs. A download link and a community listing each grant separate access.",
      "share-a-drive",
    ],
    [
      "collaborate",
      "Can two people work on the same song?",
      "Yes. Invite an editor to your drive, then open the same cloud file. You can share cursors and transport changes. Each browser generates its own audio. Saved revisions carry edits. Keep a copy before reloading if two people change the same revision.",
      "collaborate",
    ],
    [
      "history",
      "Can I undo a cloud save?",
      "An owner or editor can restore a retained revision from History. Restoring creates another revision. The drive retains the original upload and the ten most recent revisions, including the current one. Download important versions for a permanent archive.",
      "revision-history",
    ],
    [
      "links",
      "Does a public song change every time I save?",
      "A community listing stays on the published version. A file download link follows the latest revision. Unpublishing and revoking the link are separate actions. People who already downloaded a copy keep it.",
      "publish-song",
    ],
  ]),
];
