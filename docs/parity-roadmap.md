# Notator SL 3.21 Feature Parity Roadmap

This document tracks **every Notator SL 3.21 menu item, dialog, runtime flag, score capability, Rust/WASM API, and reverse-engineering gap** across the four layers of this repository:

1. **Rust** (`crates/son-parser/src/`)
2. **WASM / Adapter** (`crates/son-parser/src/wasm.rs`, `lib/son-parser/wasm-adapter.ts`)
3. **Web UI** (`app/player/page.tsx`, `components/`, `lib/`)
4. **Runtime / Tests** (`lib/playback/`, `lib/midi/`, `crates/son-parser/tests/`, `tests/`)

For measured Atari ST 3.21 comparison counts and verification scopes, see [Compatibility with Notator SL 3.21](parity.md) and the [3.21 reference guide](../tools/oracle/321.md).

## Summary Status

| Area | Implemented | Partial / Config-Only | Missing | Total Tracked |
| --- | ---: | ---: | ---: | ---: |
| **MIDI & Hardware** | 18 | 1 | 0 | 19 |
| **Flags & Playback Runtime** | 18 | 0 | 0 | 18 |
| **Editors, Copy & Navigation** | 20 | 0 | 0 | 20 |
| **Score & Printing** | 16 | 0 | 0 | 16 |
| **Rust / WASM & RE Gaps** | 12 | 1 | 0 | 13 |
| **Total** | **84** | **2** | **0** | **86** |

> Legend: `[x]` = Complete and wired/verified · `[~]` = Partial or config-only · `[ ]` = Missing

---

## 1. MIDI & Hardware

| Status | Feature | CR3 / SUP16 / Ghidra Ref | Rust | WASM | Web UI | Runtime / Test |
| :---: | --- | --- | :---: | :---: | :---: | --- |
| [x] | MIDI Thru (Off / Auto-Off Ch 1–16 / On) | `CR3 0x61`, `hdr 0x329`, `C:0x1a3b2` | `options.rs` | `inputHandling` | `MidiOptionsDialog.tsx` | `record.rs`, `web-midi.ts` |
| [x] | Input Handling (3 ports × 7 filters + 2-stage Realtime Transform) | `CR3 0x62`, `SUP16 Tree 20`, `C:0x3d3c6` | `options.rs`, `transform.rs` | `inputHandling` | `MidiOptionsDialog.tsx`, `LiveTransformSlots.tsx` | `midi-entry.ts` |
| [x] | **Output Filter** (per-track 7-bit event filter; bit 1→0 mirror) | `CR3 0x63`, `SUP16 Tree 7`, `C:0x338d0`, `trk_hdr[1]` | `song.rs`, `options.rs` | `TrackParams.eventFilter` | `MidiOptionsDialog.tsx`, `TrackParamsEditor.tsx` | `view.rs`, `play.rs`, `record.rs` |
| [x] | Key Remote (note + Drop pedal CC) | `CR3 0x65`, `hdr 0x32B bit 7`, `C:0x15036` | `options.rs`, `record.rs` | `songFlags`, `inputHandling` | `KeyRemoteSettings.tsx` | `lib/midi/key-remote.ts` |
| [x] | MIDI Click (inverted bit + ch/port/note/vel) | `CR3 0x66`, `hdr 0x32B bit 3`, `0x370..0x372` | `edit.rs`, `options.rs` | `songSettings` | `SongSettingsDialog.tsx` | `engine.ts`, `atari-click.ts` |
| [x] | TRUE Program & TRUE Volume (locate chase) | `CR3 0x67..0x68`, `hdr 0x32B bits 5–6` | `options.rs`, `play.rs` | `songFlags`, `locateChase` | `MidiOptionsDialog.tsx` | `engine.ts` |
| [x] | **SEND TO MIDI**: `Omni On /Poly (1)` | `CR3 0x6a`, `C:0x15118`, `N:0x18d7a` (`B0 7D 00`) | `options.rs` | `sendMidiCommandBytes` | `TransportBar.tsx` | `midi-manager.ts`, `parity-milestone1` |
| [x] | **SEND TO MIDI**: `Omni Off/Poly (3)` | `CR3 0x6b`, `C:0x1510c`, `N:0x18d73` (`B0 7C 00, B0 7F 00`) | `options.rs` | `sendMidiCommandBytes` | `TransportBar.tsx` | `midi-manager.ts`, `parity-milestone1` |
| [x] | **SEND TO MIDI**: `Maximum Volume` | `CR3 0x6c`, `C:0x15124`, `N:0x18d7e` (`B0 07 7F`) | `options.rs` | `sendMidiCommandBytes` | `TransportBar.tsx` | `midi-manager.ts`, `parity-milestone1` |
| [x] | **SEND TO MIDI**: `Reset Controls` | `CR3 0x6d`, `C:0x15100`, `N:0x18d64` (`D0 00, E0 00 40, B0 01 00, B0 40 00, B0 7B 00`) | `options.rs` | `sendMidiCommandBytes` | `TransportBar.tsx` | `midi-manager.ts`, `parity-milestone1` |
| [x] | **MIDI-Reset On Stop** & **Active-Sense NoBreak** | `hdr 0x375 bits 1 & 3`, `N:0x173a6`, `N:0x18980` | `options.rs` (`SongFlags`) | `songFlags` | `MidiOptionsDialog.tsx`, `TransportBar.tsx` | `sendActiveSenseStop`, `parity-milestone2` |
| [x] | **Start +1/96** & **Continue +1/96** | `CR3 0x6f..0x70`, `N:0x1a0ae`/`0x1a0aa` | N/A (runtime) | N/A | `TransportBar.tsx`, `app/player/page.tsx` | `engine.ts` (`setStartPlus96`/`setContinuePlus96`), `parity-milestone2` |
| [x] | Clock Out (`hdr 0x375 bit 0` inv) & Clock In (24 PPQN) | `CR3 0x71`, `0x73`, `C:0x150a8..0x150ce` | `options.rs`, `edit.rs` | `songFlags`, `midiClock` | `MidiOptionsDialog.tsx`, `TransportBar.tsx` | `lib/playback/midi-clock.ts` |
| [x] | **Position Pointer (`0xF2`)** independent toggle | `CR3 0x72`, `C:0x150bc` | `play.rs` | `playSong` | `TransportBar.tsx` | `engine.ts` (`setPositionPointerEnabled`) |
| [x] | **Soft Link** (event filter + SysEx THRU) | `CR3 0x8c`, `SUP16 Tree 23`, `C:0x3c8a2`, `hdr 0x05C..0x05F` | `options.rs` | `softLink`, `setSoftLink` | `MidiOptionsDialog.tsx`, `TransportBar.tsx` | `parity-milestone1` |
| [x] | Synchronisation (MTC, LTC Tape Sync, `.REF`, Tempo Interpreter, Fittime, Human Touch) | `CR3 0x89..0x8b`, `C:0x2be9a` | `tempo.rs`, `timecode.rs`, `ltc.rs` | `TempoSyncDialog` APIs | `TempoSyncDialog.tsx`, `FittimeDialog.tsx`, `HumanTouch.tsx` | `tests/` |
| [x] | **Unitor Learn Modes** (`Learn SMPTE/Tap`, `/MIDI`, `/intern`) | `CR3 0x8e..0x90`, `C:0x11cb4`, `N:0x19fd9` | `tempo.rs` (`commit_unitor_learn`) | `commitUnitorLearn` | `TempoSyncDialog.tsx`, `TransportBar.tsx` | `parity-milestone2` |
| [x] | Hardware Bank Support (HR-16/16B, K1/K1m, U-20/U-220, GS/Sound Canvas, M1, RMG, MIDI Mixer) | `CR3 Tree 1`, `C:0x3c85a` | `hr16.rs`, `kawai_k1.rs`, `roland_u20.rs`, `sound_canvas.rs`, `korg_m1.rs`, `rmg.rs` | Exposed | `DeviceSetupPanel.tsx`, `RmgHyperDialog.tsx`, `MidiMixerDialog.tsx` | `tests/` |
| [~] | **Hard Disk Recording Setup** (`FILENAME.SD?`, `P_USER 16..19`) | `SUP16 Tree 31`, `N:0x1a2d2` (no-op hook) | `edit.rs` (names/decode) | `eventSnapshot` | `MidiOptionsDialog.tsx`, `EventRow.tsx` | RE confirmed uncalled Atari Falcon/HD stub (`N:0x1a2d2`) |

---

## 2. Flags & Playback Runtime

| Status | Feature | CR3 / SUP16 / Ghidra Ref | Rust | WASM | Web UI | Runtime / Test |
| :---: | --- | --- | :---: | :---: | :---: | --- |
| [x] | Arrange Mode, Cycle, Autodrop, Loop, Play Click | `CR3 Flags`, `hdr 0x32A` | `song.rs`, `play.rs`, `record.rs` | Exposed | `TransportBar.tsx`, `TransportControlsPanel.tsx` | `engine.ts` |
| [x] | Record Cycle Overdub & Punch Cycle Overdub | `CR3 0x75..0x76`, `C:0x14f72..0x14f84` | `record.rs` | `recordStart` | `TransportControlsPanel.tsx` | `engine.ts` |
| [x] | **Screen Record** flag (record mutes/groups/tempo) | `CR3 0x77`, `C:0x15056`, `0x4385a` | `record.rs` | Exposed | `TransportBar.tsx` | `recording.ts` (`screenRecord`) |
| [x] | **Mouse as Slider** & **Dynamic Mouse** | `CR3 0x7a..0x7b`, `Slot 7 +0x1282 bit 5` | `options.rs` (`SongFlags`) | `songFlags` | `CommitInput.tsx`, `TransportBar.tsx`, `MouseUxProvider` | `mouse-ux.ts`, `parity-milestone2` |
| [x] | **Swap Mouse Buttons** & **Length Time Display** | `hdr 0x375 bit 2`, `hdr 0x32B bit 1` | `options.rs` (`SongFlags`) | `songFlags` | `EventMatrix.tsx`, `EventRow.tsx`, `ArrangePanel.tsx`, `TransportBar.tsx` | `mouse-ux.ts`, `parity-milestone2` |
| [x] | Delay in ms (`hdr 0x32B bit 2`) | `CR3 0x7d`, `C:0x14f48` | `view.rs`, `options.rs` | `songFlags` | `TransportBar.tsx`, `TrackParamsEditor.tsx` | Tested |
| [x] | **Position in ms** (`hdr 0x32B bit 1`) | `CR3 0x7e`, `C:0x14f56`, `0x4b7e0` | `options.rs` (`SongFlags`) | `songFlags` | `TransportBar.tsx` | Wired to Transport LCD |
| [x] | **Position in Frames** | `CR3 0x7f`, `C:0x14f3a`, `0x4b7e2` | N/A (UI mode) | N/A | `TransportBar.tsx` | Wired to Transport LCD |
| [x] | **Arr/Patt Couple** | `CR3 0x80`, `C:0x15026`, `C:0x21bd8`, `0x43856` | N/A | N/A | `TransportBar.tsx` | `engine.ts` (`setArrPattCouple`) |
| [x] | 1/1536 Hi-Res Ticks & 32 Tracks/Pattern (`hdr 0x32B bit 0`) | `CR3 0x82..0x83`, `C:0x14e9c..0x14f96` | `song.rs`, `view.rs`, `options.rs` | Exposed | `TransportBar.tsx` | `engine.ts` |
| [x] | **No Push near 1** (snap `0x1DDD..0x1DFF` → `0x1E00` on rec stop) | `CR3 0x85`, `C:0x15046`, `C:0x30a46`, `0x43858` | `record.rs`, `record/buffer.rs` | `recordSetNoPushNear1`, `bufferSetNoPushNear1` | `TransportBar.tsx` | `recording.ts`, `parity-milestone1` |
| [x] | Data Reduction (3.21 MIDI thinning) | `CR3 0x86`, `C:0x14f2a`, `C:0x30652` | `record.rs`, `functions/events.rs` | Exposed | `TransportControlsPanel.tsx` | `tests/` |
| [x] | **Play Algorithm** (`OldTrackByTrack` vs `NewInterleaved`) | `CR3 0x87`, `C:0x158a0`, `N:0x1A07A`, `N:0x17c1c..0x17c50` | `play.rs` (`merge_tracks`) | `mergePatternTracks` | `TransportBar.tsx` | `engine.ts` (`setPlayAlgorithm`), `parity-milestone2` |
| [x] | Atari ST vs Exact BPM Clock, DIN Cable Timing & Running Status | `docs/parity.md` | `play/interrupt.rs`, `play/schedule.rs` | Exposed | `TransportBar.tsx` | `tests/midi-wire.test.cjs` |
| [x] | Synth Buffer (Automatic / Live) & Playback End (Atari limit / Saved Stop) | `docs/parity.md` | `play.rs` | Exposed | `TransportBar.tsx` | `tests/demo-playback.test.cjs` |
| [x] | Cycle Timing (3.21 vs Exact) & Click Sound (Atari ST vs Accented) | `docs/parity.md` | `play.rs` | Exposed | `TransportBar.tsx` | `tests/` |
| [x] | Buffer Recording (`Shift+Enter`, SysEx buffer retention) | `C:0x30b18` | `record/buffer.rs` | `keepBufferTake` | `app/player/page.tsx` | `tests/buffer.test.cjs` |
| [x] | Beat-accurate MIDI export by port & Smart DAW MIDI export | `CR3 0x26`, `midi_export.rs` | `midi_export.rs` | Exposed | `TransportBar.tsx` | `tests/` |

---

## 3. Editors, Copy, Quantize & Navigation

| Status | Feature | CR3 / SUP16 / Ghidra Ref | Rust | WASM | Web UI | Runtime / Test |
| :---: | --- | --- | :---: | :---: | :---: | --- |
| [x] | File Ops: New/Load/Save `.SON`, `.ARR`, `.PAT`, `.SEQ`, `.MID`, `.REF`, `.PRT`, Upgrade to 3.21, Load Setup | `CR3 0x18..0x2c` | `file_ops.rs`, `upgrade.rs` | Exposed | `TransportBar.tsx`, `FileDropZone.tsx` | `tests/` |
| [x] | Functions Menu: Process Data, Process Note Attrs, Normalize, Transform & Multi Transform, Delete/Keep, Delete Short, Check Duplicated, 5 Locator ops, Double/Half Speed, Extract Ch/Demix/Mixdown, 3 Lines ops, Overlap/Legato | `CR3 0x2f..0x4a`, `SUP16 Tree 2 & 3` | `functions/*.rs`, `transform.rs` | Exposed | `TransportBar.tsx`, `ProcessDataDialog.tsx`, `TransformDialog.tsx` | `tests/functions*.rs` |
| [x] | Quantize Menu: 6 Modes, 7 Length ops, Humanize, Capture, User Grooves, Dynamic, Adaptive Sets 1–8 | `CR3 0x4c..0x5f`, `SUP16 Tree 4, 16, 26` | `quantize.rs`, `adaptive.rs`, `groove_template.rs` | Exposed | `GrooveDesignDialog.tsx`, `TransportBar.tsx` | `tests/quantize.rs` |
| [x] | **Adaptive Groove** realtime audition buttons (`Position`/`Recall`/`Cycle`/`Continue`/`Start`) | `SUP16 Tree 27` (`flags=0` stubs in 3.21) | `adaptive.rs` | Exposed | `GrooveDesignDialog.tsx`, `app/player/page.tsx` | Real live audition wired to transport & recall |
| [x] | Options: Keyboard Macros, Notepad, Universal Maps 0–4, Drum Map, Disable Transpose, Count-In | `CR3 0x92..0x99`, `SUP16 Tree 9, 21, 22, 29` | `key_macros.rs`, `options.rs`, `edit.rs` | Exposed | `KeyboardMacrosDialog.tsx`, `NotepadDialog.tsx`, `MapsDialog.tsx`, `MidiOptionsDialog.tsx` | `tests/` |
| [x] | **Pattern Overview** (99-pattern occupancy + chain A–D grid) | `CR3 0x96`, `SUP16 Tree 24`, `C:0x3acf6` | `view.rs` | `patternOverview` | `PatternOverviewDialog.tsx` | `parity-milestone1` |
| [x] | **Parameter Mode (`X`)** (fullscreen 16/32-track parameter table) | `CR3 0x9b`, `C:0x2adbe` | `view.rs` | Exposed | `ParameterModeDialog.tsx`, `TransportBar.tsx`, `KeyX` | Tested |
| [x] | Piano Roll, Event List (`E`), Matrix (`K`/`E,K`), Hyper Edit (`J`), Graphic Arrange (`K`) | `CR3 0xa1..0xa5`, `SUP16 Tree 1, 25` | `roll.rs`, `event_editor.rs`, `hyper.rs`, `arrange.rs` | Exposed | `PianoRollEditor.tsx`, `EventListEditor.tsx`, `EventMatrix.tsx`, `HyperEditor.tsx`, `ArrangeGraphic.tsx` | `tests/` |
| [x] | Hyper Edit Tools (Delete duplicated HiHat, Groove, Convert to Set, Convert instr) | `SUP16 Tree 25` | `hyper.rs` | Exposed | `HyperTools.tsx` | `tests/` |
| [x] | Global Position (`Display`), Cue & Catch (`\`, `L`), Insert Mode (`Shift+I`), Pickup Clock (`/`), Comments (`Shift+Esc`) | `CR3 0xa6`, `0xad` | `event_editor.rs` | Exposed | `EventListEditor.tsx`, `EventOptions.tsx` | `tests/` |
| [x] | **Edit → Signature Changes** (Slot 15 bar/meter list editor) | `CR3 0xa7`, `C:0x151bc` | `edit.rs` | `changeMeter`, `setTimeSignature` | `SignatureChangesDialog.tsx`, `TransportBar.tsx` | Tested |
| [x] | **Edit → Mapped Drum Mode** (`trk_hdr[0x0B] bit 7` in Event List/Matrix) | `CR3 0xa8`, `C:0x15240 -> C:0x1d0de` | `options.rs` | `trackDrumMapEnabled`, `setTrackDrumMapEnabled` | `TransportBar.tsx`, `EventListEditor.tsx`, `EventMatrix.tsx` | `parity-milestone1` |
| [x] | **Edit → NOTE Display (`N`)** | `CR3 0xa2`, `Slot 7 +0x1282 bit 1` | `options.rs` (`SongFlags`) | `songFlags` | `EventListEditor.tsx` (`scoreSplitNode` ↔ `<ScoreView>`), `TransportBar.tsx` | Split notation view wired |
| [x] | **Edit → Chord** (chord audition / simultaneous edit mode) | `CR3 0xaa`, `Slot 7 +0x1282 bit 2`, `C:0x152ea` | `options.rs` (`SongFlags`) | `songFlags` | `EventListEditor.tsx`, `TransportBar.tsx` | Wired to `auditionEvent` |
| [x] | **Edit → MIDI Out** (editor audition toggle) | `CR3 0xac` | N/A | N/A | `TransportBar.tsx` | Wired to `EventListEditor` preview |
| [x] | **Edit → Bar Cycle** (single-bar cursor cycle mode) | `CR3 0xae`, `C:0x15322`, `C:0x1a85c` | N/A | N/A | `EventListEditor.tsx`, `TransportBar.tsx` | `lib/notator/bar-cycle.ts`, `parity-milestone2` |
| [x] | MIDI Step Input (`CR3 0xaf`), MIDI In field entry (`CR3 0xab`), Fast Events | `C:0x22bce` | `event_editor.rs` | Exposed | `StepInputBar.tsx`, `FastEventBar.tsx` | `tests/` |
| [x] | Undo Track (`⌘Z`), Compare Undo track, Compare backup `.SON`/`.BON` | `CR3 Edit` | `edit.rs`, `functions/copy.rs` | Exposed | `TransportBar.tsx`, `TakeReplay.tsx` | `tests/` |
| [x] | Copy Menu: Track Copy/Swap/Merge, Segment Copy, Pattern Copy, Arrange Copy, Arr-to-Patt | `CR3 0xb1..0xb6`, `SUP16 Tree 8, 10, 13` | `functions/copy.rs` | Exposed | `CopyToolsDialog.tsx` | `tests/functions_copy.rs` |
| [x] | **Copy → Multi** (`excludeMask`, repeats up to `9999`, dedicated menu/tab) | `CR3 0xb3`, `SUP16 Tree 10` | `functions/copy.rs` | `multiSegmentCopy` | `CopyToolsDialog.tsx`, `TransportBar.tsx` | `parity-milestone1` |

---

## 4. Score & Printing

| Status | Feature | CR3 / SUP16 / Ghidra Ref | Rust | WASM | Web UI | Runtime / Test |
| :---: | --- | --- | :---: | :---: | :---: | --- |
| [x] | Score View, Full Score (`U`), Single Track, Polyphonic Voices, Percussion Staves | `CR3 0xa1`, `CR3 Tree 2, 9, 10` | `score_staff.rs`, `score_layout.rs` | Exposed | `ScoreEditorModal.tsx`, `ScoreView.tsx` | `tests/score.test.cjs` |
| [x] | Staff Display Parameters & Global Display Parameters | `CR3 Tree 2, 9, 15` | `score_layout.rs`, `options.rs` | Exposed | `ScoreLayoutDialog.tsx`, `StaffControls.tsx` | `tests/score.test.cjs` |
| [x] | Note Attributes, Text Attributes, Chord Descriptor, MIDI Meaning | `SUP16 Tree 18, 29, 30`, `CR3 Tree 13` | `score.rs`, `score_layout.rs`, `articulation.rs` | Exposed | `ScoreSymbolControls.tsx`, `GuitarFields.tsx`, `MeaningFields.tsx` | `tests/score*.rs` |
| [x] | Font Configuration & Local `.FNT` / GDOS Font Loading | `SUP16 Tree 28` | `gdos.rs`, `score_layout.rs` | Exposed | `ScoreLayoutDialog.tsx`, `PrinterLetters.tsx` | `tests/score-print.test.cjs` |
| [x] | Atari high-bit characters (`> 0x7F`) in Score Text | `C:0x44770` | `options.rs` (`encode/decode_score_text_7bit`) | Exposed | `ScoreSymbolControls.tsx` | `tests/options_score.rs` |
| [x] | Key (`82`), Clef (`80`), Repeat (`56`), Graphic Tempo (`74`), Slurs, Lines, Dynamics | `08-score-symbols.md` | `score.rs` | Exposed | `ScoreSymbolControls.tsx`, `ScoreSymbol.tsx` | `tests/score_symbols.rs` |
| [x] | **Lower-staff Clef (`81`) & Key (`83`) placement** in Score Symbol picker | `08-score-symbols.md` | `score.rs` | Exposed | `ScoreSymbolControls.tsx` | Tested |
| [x] | **Graphic Note (`P_USER 75`)** `E1` offset & `E4` editing | `08-score-symbols.md §2 & §8` | `score.rs` | `editSymbol`, `setSymbolOffset` | `ScoreSymbolControls.tsx` | `parity_milestone1` |
| [x] | Score Lyric native FTN 99-char packing | `F:4346..4688` | `score.rs` (`insert_lyric_ftn`) | `insertLyricFtn` | `ScoreSymbolControls.tsx` | `parity-milestone2` |
| [x] | Page Preview, Atari `.IMG` export & compare, Full-size PDF export, Calibrated print | `CR3 Tree 5`, `score-image.md` | `gem_img.rs`, `printer_page.rs` | Exposed | `ScoreImageDialog.tsx`, `PrintComparison.tsx`, `PrintSizeCheck.tsx` | `tests/gem-img.test.cjs`, `tests/score-pdf.test.cjs` |
| [x] | Parallel Printer `.PRN`/`.BIN` & SLM Laser comparison, Load/Save `.PRT` | `CR3 Tree 5`, `file_ops.rs` | `printer_page.rs`, `file_ops.rs` | Exposed | `ScoreImageDialog.tsx`, `ScoreLayoutDialog.tsx` | `tests/score-print.test.cjs` |
| [x] | **Print Arrange List A** | `CR3 Tree 5` | N/A | N/A | `ArrangePanel.tsx` | Printable HTML / `.TXT` export |
| [x] | **Print Single Tracks** (batch all-tracks print/export) | `CR3 Tree 5 obj 0x31`, `C:0x2b70a` | Single-track layout | Exposed | `score-output.tsx`, `ScoreEditorModal.tsx`, `ScoreImageDialog.tsx`, `ScoreLayoutDialog.tsx` | Batch Print / PDF / SVG / ZIP wired |
| [x] | **Printer Adaptation Editor** (raw Slot 6 ESC/P sequences & pin geometry) | `CR3 Tree 3`, `Slot 6` | `score_layout.rs` (`PrinterAdaptation`) | `printerAdaptation`, `setPrinterAdaptation` | `ScoreLayoutDialog.tsx` (`"printer"` tab) | `parity-milestone2` |
| [x] | Rhythm, beams, stems, rests, ties, tuplets, accidentals, 14 noteheads | `score-image.md` | `score_format.rs` | Exposed | `lib/score/*.ts`, `components/score/*.tsx` | `tests/score*.test.cjs` |
| [x] | GDOS edge-dot font reduction & crowded-system compression | `score-image.md`, `F:2760c..276ba` | `gdos.rs` | Exposed | `printer-font.ts`, `pages.ts`, `ScoreText.tsx`, `ScoreView.tsx` | `tests/score-fonts.test.cjs`, `tests/score-print.test.cjs`, `114/198` exact `gdos321` |

---

## 5. Rust / WASM API & Reverse-Engineering Gaps

| Status | Item | Reference | Details |
| :---: | --- | --- | --- |
| [x] | **Rust `pub fn`s missing WASM bindings** | `crates/son-parser/src/wasm.rs` | `mtcFullFrame`, `mtcQuarterFrames`, `applyUniversalMap`, `graphicTempoBpm`, `mergePatternTracks`, `timecodeLocate`, `commitUnitorLearn`, `syncDelay`, `printerAdaptation`, `scoreVerticalSpacing`, `trackHyperState`, `insertLyricFtn` exposed |
| [x] | `wasm.rs` ↔ `wasm-adapter.ts` binding parity | `lib/son-parser/wasm-adapter.ts` | All `317` `#[wasm_bindgen]` exports adapted |
| [x] | Byte-identical unedited `.SON` round-trip | `crates/son-parser/src/image.rs` | Preserves all unknown header bytes, slots, and trailing blocks verbatim |
| [x] | `.SON` header unknown bytes (109 constant + 67 inferred of 1024) | `docs/re/02-header-fields.md` | Confirmed `0x008` (`SyncDELAY`), `0x03C`/`0x03E` score spacing, `0x3D8` RAM ptr; remaining 109 constant bytes verified unreferenced & preserved verbatim |
| [x] | Slot 7 `0x2A1C..0x39BC` remaining 3,000 bytes | `docs/re/14-runtime-tempo-score-rmg.md` | `0x2A1C..0x2E03` decoded as Macros; `0x2E04..0x39BB` (3,000 B) confirmed zeroed unused slack in 167/167 corpus files |
| [x] | Legacy `0x20`-byte track header & Slots `4`, `8–14` | `docs/re/01-file-layout.md` | Slot 4 = temporary `.PAT` staging; Slots `8–14` have 0 references in all 3 binaries & 167 corpus files |
| [x] | Track header `+0x0C` & `+0x1E`, `+0x0B` non-drum bits | `docs/re/03-tracks-events.md` | `+0x0B` bits 4/3 = clef MSBs (`8..15`), `+0x0C` = `HyperTrackState`, `+0x1E` = name NUL |
| [x] | `P_USER` subtypes `16–20`, `24–25`, `31–34` & `56` Repeat playback | `docs/re/03-tracks-events.md` | `16–19` HD stub, `20`/`24` filename unpack, `25` Touch, `31–34` `PatternSwitch` (A–D, `<= 99`), `56` Repeat playback no-op (`N:0x1431c`) |
| [x] | Score symbol corpus residue & FTN `F:2ab3b` table | `docs/re/08-score-symbols.md §8` | `F:0x2ab3b` `[0,4,6,8,12,2,3]` implemented; corpus residue in `EXAMPLE.SON`/`SYB_DEMO.SON` confirmed historical |
| [x] | `NOTATOR.PRG` remaining disassembly | `st/ghidra_proj/dump/NOTATOR.PRG.asm.txt` | Seeded TRAP #8 & tables via `SeedNotatorPrg.java`: **142 → 303 functions**, **96.67%** of non-data `TEXT` disassembled |
| [x] | Offline 3.21 Oracle Fingerprint Suites | `tools/oracle/321.md` | 14 areas covered in `oracle_edits` & `tests/*.test.cjs` |
| [x] | Live Hatari 3.21 Capture Harness | `tools/oracle/` | 154 Python/Node oracle scripts |
| [~] | Physical Atari ST / Unitor / Hardware synth validation | `docs/parity.md` | Software/emulated checks complete; physical hardware & ROM timbre remain external |

---

## Implementation Milestones

- **Milestone 1 (Completed)**: Output Filter (`CR3 0x63`), Soft Link (`CR3 0x8c`), SEND TO MIDI (`CR3 0x6a..0x6d` + `MIDI-Reset On Stop`), Pattern Overview (`CR3 0x96`), Parameter Mode `X` (`CR3 0x9b`), Copy Multi `excludeMask` & `9999` repeats (`CR3 0xb3`), Edit Signature Changes (`CR3 0xa7`), Mapped Drum Mode in Event List (`CR3 0xa8`), Edit MIDI Out (`CR3 0xac`), Flags (`No Push near 1`, `Arr/Patt Couple`, `Screen Record`, `Position in ms`, `Position in Frames`, `Position Pointer`), Lower-staff Clef/Key placement, `Graphic Note` (`75`) offset editing, Print Arrange List, and missing Rust→WASM utility exports (`yamaha_checksum`, `sync_offset`, `track_drum_map_enabled`, `delete_track_permanent`).
- **Milestone 2 (Completed)**: `Play Algorithm` (`CR3 0x87`) in Rust/engine, `Start/Continue +1/96` (`CR3 0x6f..0x70`), `Active-Sense NoBreak` (`hdr 0x375 bit 3`), `Edit → Bar Cycle` (`CR3 0xae`), `Edit → Chord` (`CR3 0xaa`), `Edit → NOTE Display` (`CR3 0xa2`), `Adaptive Groove` live audition (`SUP16 Tree 27`), `Swap Mouse Buttons` / `Mouse as Slider` / `Dynamic Mouse`, `Length Time Display`, `Print Single Tracks` batch export, and full `Printer Adaptation` Slot 6 ESC/P editor.
- **Milestone 3 (Completed)**: Deep RE resolution (`Slot 7 0x2E04..0x39BB`, `NOTATOR.PRG` 96.67% non-data `TEXT` disassembly, `trk_hdr +0x0B/+0x0C/+0x1E`, header `0x008/0x03C/0x03E/0x3D8`, `P_USER` remaining subtypes, `Unitor Learn Modes`, `Hard Disk Recording` inspection, `F:0x2ab3b`, `F:0x4346` 99-char lyrics, and full Rust/WASM/TS parity).
