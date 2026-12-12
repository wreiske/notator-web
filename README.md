# Notator Online 🎹

> The Atari ST Sequencer, in your browser

**🌐 Live Demo: [notator.online](https://notator.online)**

A browser-based player and parser for **Notator SL 3.21** `.SON` files, built with modern Web Audio and Web MIDI APIs. A tribute to the legendary C-Lab/eMagic Notator sequencer for the Atari ST.

## ✨ Features

- **Complete `.SON` parser** — all 14+ event types (confirmed via Ghidra decompilation of `NOTATOR.PRG`)
- **General MIDI playback** — realistic instrument sounds via [WebAudioFont](https://github.com/surikov/webaudiofont) (FluidR3 GM SoundFont)
- **Full GM drum kit** on channel 10 with real kick, snare, hi-hat, cymbal samples
- **Program Change** support — songs that specify instruments switch sounds correctly
- **Arrangement playback** — automatic pattern sequencing (auto-advance to next pattern)
- **Web MIDI output** — route audio to connected hardware synths/modules
- **Edit and save `.SON`** — edits go through the Rust/WASM library; an unedited file saves byte-identical
- **SysEx chain support** — multi-record System Exclusive messages via continuation bit
- **Transport controls** — play, pause, stop, tempo adjustment
- **Track mute/solo** — per-track audio control
- **Demo files included** — 8 bundled `.SON` files from Notator tutorials
- **My Files** — email code sign-in, 20 MB of free song storage, revocable links and optional Stripe subscriptions
- **Community** — publish songs with original year, description, hardware and tags, then search and listen without an account

## Editing a looping track

Double-click a track to open the piano roll. **Repeats** shows the full arrangement row or pattern. Select any repeat to edit its source note across every pass. **Source** shows the stored notes, including silent notes beyond the loop marker. Saving keeps the loop intact.

Use **Play** to audition the current draft. After further edits, pause and play again to hear them. **Loop** (L) repeats the entry or a region you mark on the ruler with Option/Alt-click and Shift-click. **Mute** (M) and **Solo** (S) also update the main mixer. **Cancel** discards note edits and keeps the mix settings.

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
│   ├── page.tsx                   # Landing page
│   ├── player/page.tsx            # Main player view
│   └── globals.css                # Notator dark theme
├── components/
│   ├── ui/FileDropZone.tsx        # Drag-and-drop .SON upload
│   ├── transport/TransportBar.tsx # Play/stop/pause/tempo controls
│   └── tracks/TrackList.tsx       # Track display + mute/solo
├── lib/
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
│   └── webaudiofont/              # Vendored WebAudioFont player
├── tools/
│   └── notator-floppy/               # Floppy disk reader tool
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

The engine schedules 150 ms ahead on the audio clock. The tests run the production WASM on four complete demo arrangements with simulated timer delays up to 131 ms. They check note and controller order, metronome clicks, and MIDI clock times against the song tempo map. For an audible check, open `/player?demo=alexa`, press Start and listen across bars 9 and 10. Repeat with a connected MIDI device to check its output latency.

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

Open **MIDI Map → Auto Map** to match track names across the song. Tracks sharing a source channel share a sound. For example, DEADNITE's kick, snare, toms and hats use channel 9. The map sends their original notes to GM percussion on channel 10. Mixed or unrecognized names keep the song's settings.

Use **▶** to audition a sound, search the 128 GM instruments by name or number, or toggle **Kit** for drums. Manual selections survive another scan. Use **↶** to restore one channel or **Reset** to restore all channels, then **Apply**. The map controls playback and full-song MIDI export until you close the song. Saving a `.SON` keeps the original assignments.

## 📄 .SON File Format

The `.SON` format is a proprietary binary format used by Notator SL/Creator on the Atari ST. This parser supports the complete format, verified against Ghidra decompilation of `NOTATOR.PRG 3.21`:

### File Layout

| Region         | Offset   | Description                                       |
| -------------- | -------- | ------------------------------------------------- |
| Header         | `0x0000` | Magic, tempo, ticks/measure, instrument names     |
| Channel Config | `0x0330` | MIDI channels, programs, volumes, pans (16 slots) |
| Arrangement    | `0x0370` | Pattern sequencing data                           |
| Track Data     | `0x5AC8` | Boundary-separated track slots                    |

### Event Types (6 bytes each)

| Status (& 0xF0) | Type             | Description                             |
| --------------- | ---------------- | --------------------------------------- |
| `0x00`          | Meta             | Pattern end markers, system events      |
| `0x30`          | Bar Marker       | Bar/pattern boundary markers            |
| `0x40`          | Track Setup      | Track initialization data               |
| `0x60`          | Track Config     | Filter flags, channel/port assignment   |
| `0x70`          | Notation         | Display-only notation data              |
| `0x80`          | Note Off         | MIDI note release                       |
| `0x90`          | Note On          | MIDI note with velocity                 |
| `0xA0`          | Aftertouch       | Polyphonic key pressure                 |
| `0xB0`          | Control Change   | CC messages (sustain, modulation, etc.) |
| `0xC0`          | Program Change   | GM instrument selection                 |
| `0xD0`          | Channel Pressure | Monophonic aftertouch                   |
| `0xE0`          | Pitch Wheel      | Pitch bend data                         |
| `0xF0`          | SysEx            | System Exclusive (multi-record chains)  |

### Key Details

- **768 ticks per measure** (192 ticks per beat in 4/4)
- **Track boundaries**: `7F FF FF FF` (type A) or `00 0F FF FF` (type B)
- **SysEx continuation**: `byte[5] & 0x80` chains records into single messages
- **Track preamble**: 24-byte header + 8-byte name + 14-byte config = 46 bytes per slot

## 🔧 Round-Trip Serialization

All reading and writing is done by the Rust library in `crates/son-parser`
(built to WASM in `lib/son-parser-wasm`). The file is kept as a lossless image,
so an unedited document saves back byte-identical:

```typescript
import { openSonDocument } from "@/lib/son-parser/wasm-adapter";

const doc = await openSonDocument(await file.arrayBuffer());
const song = doc.songData(); // view for the UI and playback

doc.setTrackNotes(2, 0, [{ start: 0, end: 192, key: 60, velocity: 100 }]);
doc.renameTrack(2, 0, "Bass");

const output = doc.toBytes(); // a complete .SON file
```

Rebuild the WASM package after changing the crate:

```bash
cd crates/son-parser && wasm-pack build --release --target web --out-dir ../../lib/son-parser-wasm --out-name son_parser -- --features wasm
```

The format itself is documented in `docs/re/`.

## 🔬 Reverse Engineering

The `.SON` format specification was derived from:

1. **Hex analysis** of 15 `.SON` files from Notator tutorials
2. **Ghidra decompilation** of `NOTATOR.PRG 3.21` using a custom [RetroGhidra](https://github.com/hippietrail/RetroGhidra) Atari ST loader (ported to Ghidra 12 API)
3. **`FUN_000149dc`** — the 666-line main event dispatcher (`switch(status & 0xF0)`)
4. Prior work by [Simon Cozens (son2midi)](https://github.com/simoncozens/son2midi)

## 📝 License

MIT

## 🙏 Credits

- **Notator SL** — C-Lab / eMagic (Gerhard Lengeling)
- **son2midi** — [Simon Cozens](https://github.com/simoncozens/son2midi) for initial .SON reverse engineering
- **WebAudioFont** — [Sergey Surikov](https://github.com/surikov/webaudiofont) for GM SoundFont samples
- **RetroGhidra** — [Andrew Dunstan](https://github.com/hippietrail/RetroGhidra) for the Atari ST Ghidra loader
- **Atari ST** community for preserving these files
