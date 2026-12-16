# Notator Online 🎹

> The Atari ST Sequencer, in your browser

**🌐 Live Demo: [notator.online](https://notator.online)**

A browser-based sequencer, **Atari ST `.SON` to MIDI converter**, score editor and player for **C-Lab / eMagic Notator SL 3.21 and Creator** `.SON` files, built with Rust/WebAssembly, Web Audio, and Web MIDI APIs.

Explore the **[Online Atari ST .SON to MIDI Converter](https://notator.online/son-to-midi)**, [interactive studio tour](https://notator.online/features), [guides](https://notator.online/guides), [demo songs](https://notator.online/demos) and [Notator SL compatibility checklist](https://notator.online/compatibility). See [Website maintenance](docs/website.md) for the public pages, artwork, search and export checks.

## ✨ Features

- **Convert Atari ST `.SON`, `.BON`, and `.ST` disk songs to Standard MIDI (`.MID`)** locally in your browser — with DAW-ready SMF Type 1 export (for Logic Pro, Cubase, Ableton Live, Reaper, and Reason), GM song export, multi-port SysEx export, single-pattern 3.21 export, and `.MID` to `.SON` import.
- Play patterns, loops and four Arrange chains with either Atari ST clock timing or exact BPM. Mute and solo tracks, change tempo, and follow the same track through pattern changes.
- Use browser instruments or route MIDI to external devices. Review Auto Map suggestions, inspect setup data and audition compatible [device banks](docs/device-setup.md).
- Record MIDI, enter chords in steps, edit notes in the piano roll or vertical Matrix, draw controller data in Hyper Edit and apply saved Transform and Groove settings.
- Edit and print scores with individual voices, chord charts, staff and part formatting, page preview and GEM image export.
- Open local `.SON` songs, `.BON` backups or songs inside Atari `.ST` images. Raw disk searches are optional and local.
- Sign in by email for a private 20 MB drive. Search shared drives, collaborate on songs, restore revisions, or publish selected songs to the community. Optional Stripe subscriptions add storage.

See [compatibility with Notator SL 3.21](docs/parity.md) for measured results and limitations, and the [feature parity roadmap](docs/parity-roadmap.md) for tracked implementation status. The [reference guide](tools/oracle/321.md) explains how the Atari and browser tests work.

## Editing a looping track

Select a track and choose **Piano roll**, or double-click the track. **Repeats** shows the full arrangement row or pattern. Select any repeat to edit its source note across every pass. **Source** shows the stored notes, including silent notes beyond the loop marker. Saving keeps the loop intact.

On a phone, **Menu** lets you search the main commands. Switch between **Arrange**, **Tracks**, **Params** and **Controls** above the workspace or along its side in landscape. If the staff is hidden, select **Score** in Tracks. In the piano roll, use the hand tool to pan without editing. Select a note with the pointer and open **Inspector** on narrow screens to change its values.

Use **Play** to audition the current draft. After further edits, pause and play again to hear them. **Loop** (L) repeats the entry or a region you mark on the ruler with Option/Alt-click and Shift-click. **Mute** (M) and **Solo** (S) also update the main mixer. **Cancel** discards note edits and keeps the mix settings.

## Timing a track or a group

On the main screen, **Q** and **G** recall your last quantize and groove choices. **Alt+G** opens Groove Design. With a user groove selected, **V** blends velocities toward its template. Repeating V blends again. **F** makes the current positions the new timing reference. Use Undo if you want to recover the old offsets.

To edit several tracks together, use **Quantize → Groove presets** or **Preview quantize & capture** and choose **Apply to**. You can also hold **Shift** when choosing Quantize or Groove in the track panel to review the 16 tracks in the current bank, **Alt** for its matching port and channel, or **Shift+Alt** for that destination throughout the song. Review the affected tracks and any change to the recording default. Undo reverses the group in one step.

## Editing source events

You can edit notes while listening. Notes already queued for playback can still sound once. The next unscheduled tick uses the new version. Choose **Flags → Synth buffer → Live** for a shorter response time. For a damaged track, choose **Recovered** to open or download a separate, editable local copy of the song.

Press **E** for the event list. **G** shows timing beams alongside the events. Drag a beam to move it or pull a note's lower edge across rows to give them the same duration. Use **Note offs** to reveal paired releases.

In **E**, **Shift+I** switches on Insert Mode. Moving the current event in the list moves the rest of the track too. Use **Pickup clock** or keypad **/** to place an event at the playhead. **Shift+Esc** labels the current MIDI event. **Display** lets you see just the event types you want, view global positions or switch between comments and MIDI values.

Choose **Matrix** on the toolbar or press **K** inside the event list. Pitch runs left to right and time runs down. Select a note and drag on one axis to change pitch or start time, or pull the lower tip to change length. Right-click to place or lift a note. Draw and Erase also work without a second mouse button.

Press **J** for Hyper Edit. On the main page, **K** opens Graphic Arrange. The [editing guide](tools/oracle/321.md#matrix-and-the-graphic-event-list) covers navigation and shortcuts.

## 🛠 Tech Stack

| Layer     | Technology                                         |
| --------- | -------------------------------------------------- |
| Framework | **Next.js 16** (App Router, static export)         |
| UI        | **React 19** + **Tailwind CSS 4**                  |
| Audio     | **WebAudioFont** (GM SoundFont) + **Web MIDI API** |
| Parser    | Rust compiled to WebAssembly with a TypeScript adapter |
| Hosting   | **Cloudflare Pages** with Pages Functions, D1 and R2 |

## 📁 Project Structure

```
notator-web/
├── app/                           # Next.js App Router
│   ├── layout.tsx                 # Root layout + metadata
│   ├── (site)/                    # Homepage, features, demos, compatibility and guides
│   ├── player/page.tsx            # Main player view
│   └── globals.css                # System, dark and light themes
├── components/
│   ├── site/                      # Public navigation, examples and reading tools
│   ├── ui/FileDropZone.tsx        # Drag-and-drop .SON upload
│   ├── transport/TransportBar.tsx # Play/stop/pause/tempo controls
│   └── tracks/TrackList.tsx       # Track display + mute/solo
├── lib/
│   ├── site/                      # Editorial content, search and discovery data
│   ├── son-parser/
│   │   ├── wasm-adapter.ts        # openSonDocument(): load, edit, save via WASM
│   │   └── types.ts               # SongData view types
│   ├── midi/
│   │   ├── web-midi.ts            # Web MIDI API wrapper
│   │   └── synth-fallback.ts      # WebAudioFont GM synth engine
│   └── playback/
│       └── engine.ts              # Lookahead scheduler + pattern sequencing
├── functions/                     # Pages APIs for accounts, songs, storage and billing
├── migrations/                    # D1 migrations in application order
├── public/
│   ├── demos/                     # Bundled .SON demo files
│   ├── listen/                    # Preview and mixer audio from public demos
│   ├── studio/                    # Responsive illustrations, scores and social cards
│   └── webaudiofont/              # Vendored WebAudioFont player
├── tools/
│   ├── oracle/                    # Local Atari regression harnesses
│   └── notator-floppy/           # Floppy disk reader tool
│       ├── notator_floppy.py          # CLI for disk detection/extraction
│       ├── notator_floppy_gui.py      # GUI for bulk transfers
│       ├── disk_reader.py             # Raw disk reading (macOS/Linux/Win)
│       └── atari_fat.py               # Atari ST FAT12 filesystem parser
├── types/
│   └── webaudiofont.d.ts          # TypeScript declarations
└── next.config.ts                 # Static export config
```

## 💾 Floppy Disk Companion Tool

A Python-based CLI and GUI for reading Atari ST floppy disks, extracting `.SON` files, and creating disk images. Perfect for bulk-transferring an entire collection of Notator floppies.

### Requirements

- Python 3.8+
- USB floppy drive
- `sudo` access on macOS/Linux for raw disk reading

### Quick Start

```bash
cd tools/notator-floppy

# CLI: Detect connected floppy drives
python3 notator_floppy.py detect

# CLI: Extract all files from a floppy
sudo python3 notator_floppy.py extract --output-dir ./my_songs

# CLI: Create a raw disk image backup (.ST format)
sudo python3 notator_floppy.py image my_backup.st

# GUI: Launch the bulk transfer interface
python3 notator_floppy_gui.py
```

### Bulk Transfer Workflow

The GUI automates the process of archiving a large floppy collection:

1. **Insert** an Atari ST floppy disk
2. The tool **reads** the disk, **extracts** all files, and **saves** a raw `.ST` disk image
3. A completion sound plays and the disk is **auto-ejected**
4. **Insert** the next disk — the tool auto-detects it and repeats

All extracted files and disk images are saved to `tools/notator-floppy/floppy_archive/` (gitignored).

## 🚀 Getting Started

```bash
# Install dependencies
npm install

# Start dev server
npm run dev

# Build for production (static export)
npm run build

# Preview the static build
npx serve out
```

Open [http://localhost:3000](http://localhost:3000) to see the app, or visit the live version at [notator.online](https://notator.online).

For accounts, uploads, sharing and billing, run the exported site with Pages Functions. The [community setup and release checklist](docs/community.md) covers local D1 and R2, Mailgun, Stripe and production migrations.

## Playback checks

Run the browser engine tests with Node 22.13 or newer and the parser tests with Rust.

```bash
npm test
cargo test --manifest-path crates/son-parser/Cargo.toml --features wasm
```

**Flags → Synth buffer** defaults to Automatic. It schedules up to 380 ms ahead for internal playback, or 1.2 seconds when the page is hidden. Live mode, MIDI output, recording and external synchronization use a shorter 150 ms window. A browser that suspends the audio context can still interrupt playback.

[Timing tests](tools/oracle/321.md#browser-synth-timing) compare the production WASM and browser scheduler under steady, delayed and hidden-page timers. To listen, open [ALEXA'S](https://notator.online/player?demo=alexa) and press Start. Check the transition across bars 9 and 10. Repeat with a connected MIDI device to measure its latency.

## 🎹 Usage

1. Open the player at [notator.online/player](https://notator.online/player) (or `/player` locally)
2. Drag in a `.SON` file, try a demo, or choose **File → Load .SON File…** to search your library and shared drives. Local files stay on this device unless you select **Upload a private copy to My drive**.
3. Press **Start** to play through the browser synth or a connected Web MIDI device. A local tone covers notes whose GM samples are still loading or unavailable.
4. Select a track to follow its number in the score. The staff waits through empty patterns and resumes when that track returns.
5. Use **Mute (M)** and **Solo (S)** buttons on individual tracks
6. Adjust tempo with the tempo input field
7. Use **Pause** and **Cont** to resume in place. Press **Stop** twice to rewind.

### Choosing General MIDI sounds

When a song opens, the player offers **Auto Map** if it finds likely mismatches. Choose **Review** to adjust the proposed channels or **Keep original** to leave the song as it sounds. **MIDI Map → When opening songs** lets you change the preference for this device.

Open **MIDI Map → Device setup** to inspect hardware names, original program changes, SysEx settings and per-channel suggestions. Read the [device mapping notes](docs/device-setup.md) for supported dumps, confidence levels and the DEADNITE example.

**MIDI Map → Load a local sound bank** reads a separate SON, MIDI or SysEx backup on this device. Audition HR-16 kits, M1 combinations, K1, U-20 / U-220 or Sound Canvas parts while the current song stays open. Choose **Stage** and **Apply** to hear the selected parts in the built-in synth.

Open **MIDI Map → Auto Map** to match track names across the song. Tracks sharing a source channel share a sound. For example, DEADNITE's kick, snare, toms and hats use channel 9. The map sends their original notes to GM percussion on channel 10. Mixed or unrecognized names keep the song's settings.

Use **▶** to audition a sound, search the 128 GM instruments by name or number, or toggle **Kit** for drums. Manual selections survive another scan. Use **↶** to restore one channel or **Reset** to restore all channels, then **Apply**. The map controls playback and full-song MIDI export until you close the song. Saving a `.SON` keeps the original assignments.

## 📄 .SON File Format

The Atari ST file stores a big-endian image of the song heap. See the [file layout](docs/re/01-file-layout.md), [track and event fields](docs/re/03-tracks-events.md) and [Rust image model](crates/son-parser/src/image.rs). Unknown fields are preserved.

| Region | Start | Contents |
| --- | --- | --- |
| Parameters | `0x0000` | Magic `0x3B9E`, song settings and saved state |
| Slot table | `0x0400` | 1,616 big-endian 32-bit file offsets |
| Heap | `0x1D40` | Blocks addressed by slot, including the arrangement in slot 3 and setup in slot 7 |

In the normal layout, pattern 1 track 1 is slot 32. Track blocks have a 44-byte header, six-byte records and a terminator. Older songs can have 32-byte track headers. An event may have extension records for data such as SysEx, notation or arrangement entries.

The high nibble of the second byte identifies the event type. Examples include Arrange entries, loop flags, tempo commands, score events, note and controller messages, and SysEx. The low 20 bits of the first longword hold the file position. Bar 1 starts at `0x1E00`. Earlier events are pickups. A quarter note spans 192 or 384 file ticks, so a 4/4 bar spans 768 or 1,536 ticks.

## 🔧 Round-Trip Serialization

All reading and writing is done by the Rust library in `crates/son-parser`
(built to WASM in `lib/son-parser-wasm`). The Rust library keeps a lossless image. Saving an unedited document preserves every byte.

```typescript
import { openSonDocument } from "@/lib/son-parser/wasm-adapter";

const doc = await openSonDocument(await file.arrayBuffer());
const song = doc.songData(); // view for the UI and playback

doc.setTrackNotes(2, 0, [{ start: 0, end: 192, key: 60, velocity: 100 }]);
doc.renameTrack(2, 0, "Bass");

const output = doc.toBytes(); // a complete .SON file
doc.close();
```

Rebuild the WASM package after changing the crate:

```bash
cd crates/son-parser && wasm-pack build --release --target web --out-dir ../../lib/son-parser-wasm --out-name son_parser -- --features wasm
```

The format itself is documented in `docs/re/`.

## 🔬 Reverse Engineering

The [research notes](docs/re/FINDINGS.md) combine file analysis, disassembly of the 3.21 engine, editor and notation modules, and controlled saves, MIDI traces and print captures in Hatari. The project also builds on earlier work by [Simon Cozens](https://github.com/simoncozens/son2midi) and uses the [RetroGhidra Atari ST loader](https://github.com/hippietrail/RetroGhidra).

## 📝 License

MIT

## 🙏 Credits

- **Notator SL** — C-Lab / eMagic (Gerhard Lengeling)
- **son2midi** — [Simon Cozens](https://github.com/simoncozens/son2midi) for initial .SON reverse engineering
- **WebAudioFont** — [Sergey Surikov](https://github.com/surikov/webaudiofont) for GM SoundFont samples
- **RetroGhidra** — [Andrew Dunstan](https://github.com/hippietrail/RetroGhidra) for the Atari ST Ghidra loader
- **Atari ST** community for preserving these files
