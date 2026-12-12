# Notator SL 3.21 reverse-engineering — ground truth log

Working notes for the second-pass RE. `docs/SON_FORMAT.md` (first pass) is
**superseded where it conflicts with this file** — it was derived from the wrong
binary and from pattern-matching on hex dumps.

## Binaries

| File | Role | Ghidra range |
|---|---|---|
| `NOTATOR.PRG` (48 KB) | Loader + real-time MIDI engine (interrupt side). First pass only analysed this. | TEXT 0x1001c–0x1ace7 |
| `CREATOR.RSC` (254 KB) | **The actual application** (GEMDOS executable, `601a` header, Pexec'd by NOTATOR.PRG). UI, editors, all file I/O (`*.SON *.ARR *.REF *.PRT *.PAT *.SEQ *.FNT *.MID`). | TEXT 0x1001c–0x4349f, DATA 0x434a0–0x4b0cb, BSS 0x4b0cc–0x4edef |
| `CREAT_02.RSC`, `CR3.RSC`, `SUP16.RSC` | Real GEM resource files | — |
| `PAR.TAB`, `NOTATOR.FTN` | Executables loaded via Pexec (TSR / font) | — |

Reference material lives in the **main checkout** (gitignored, not in worktrees):

- Program files: `/Users/wreiske/prj/notator/st/NOTATOR.321/`
- Ghidra 12.0.4: `/Users/wreiske/prj/ghidra_12.0.4_PUBLIC` (AtariSt loader extension installed)
- Ghidra project: `/Users/wreiske/prj/notator/st/ghidra_proj/notator.gpr` (both binaries imported + analysed)
- Text dumps (grep these first): `/Users/wreiske/prj/notator/st/ghidra_proj/dump/`
  - `CREATOR.RSC.asm.txt` — full listing with xrefs (authoritative; args are passed in D0/D1/D2/A0/A1, which the decompiler loses)
  - `CREATOR.RSC.c.txt` — decompiler output (use for control flow only)
  - same pair for `NOTATOR.PRG`
- Dump script: `st/ghidra_proj/scripts/DumpAll.java`
- SON corpus: 133 files (119 unique) under `st/` and `tools/notator-floppy/floppy_archive/`
- Hatari 2.6.1: `/Users/wreiske/Downloads/hatari-2.6.1_macos/` ; headless harness `st/hatari_work/run.sh`

Runtime load address under Hatari (TOS 2.06, 4 MB): CREATOR.RSC text base = 0x2599A,
so `ghidra_addr = runtime_pc - 0x2599A + 0x1001C`.

## GEMDOS wrappers in CREATOR.RSC

| Addr | Call |
|---|---|
| 0x4290a | Fread | 
| 0x4299e | Fwrite |
| 0x429f6 | Fcreate |
| 0x42a08 | Fopen |
| 0x4295c | Fclose |
| 0x42a1a | Fseek |
| 0x4292c | Fsfirst |
| 0x4291c | Fsetdta |
| 0x4298e | Fdelete |
| 0x429c0 | Frename |
| 0x4296c | Malloc |

File layer on top: 0x3eed2 (read N bytes at offset from named file), 0x3ef50 (open),
0x3ef98 (create), 0x3f000 (create+write+close whole buffer), 0x3f112 (buffered
byte writer), 0x3f1ee (buffered byte reader), 0x3f29a (file selector + open),
0x3f9ca / 0x3f9f4 (read N bytes / skip N bytes on the buffered reader).

`\*.SON` string at 0x4429a, referenced from 0x17d10 0x18186 0x1849e 0x1864e
0x1906c 0x19234 0x196a2 0x1983c 0x198c4 0x19bee 0x19e30 0x1c318.
`AUTOLOAD.SON` at 0x4454e (refs 0x19c18, 0x19c70).

## Song memory model (confirmed against files)

A `.SON` file is an image of the song heap with absolute pointers rebased to
file offsets.

- `*(0x4b2ac)` → pointer to song base.
- **Parameter accessor `FUN_0001a91c(D0 = offset)`**: offset < 0x60 → 16-bit word;
  0x60 ≤ offset < 0x379 → signed byte; otherwise 32-bit long. So the header is
  words 0x00–0x5F, bytes 0x60–0x378, longs 0x37C–0x3FF.
- **Track pointer table at base+0x400**: 0x650 (=1616) big-endian u32 entries,
  ending at 0x1D40. Header word at offset 4 is 0x0650 (the table size).
  Entry value = offset of the track block from song base. `ptr[n] == ptr[0]`
  means "slot n is empty" (`FUN_0001a8ee`). ptr[0] is 0x1D40 in every file.
- Track slot index for (pattern P, track T) = `P*16 + T + 0x10` (`FUN_00017cb0`), with P the pattern number as the
  arrangement stores it (0-99) and T 0-based. Slots 16-31 are pattern 0, the stop pattern; pattern 1 track 1 is slot 32.
  Checked against the corpus: EXAMPLE.SON's arrangement names patterns 2-7, 9-11, 13-22 and exactly those have tracks.
  Slots 0–15 are special (1,2,3,6,7 seen in use — arrangement etc., to be determined).
- **Track block** = 0x2C-byte header + 6-byte events + terminator event
  `7F FF FF FF xx xx`. Block header byte +2 is 0x2C (header length), byte +3 is channel + port (see 03-tracks-events.md),
  name is 8 bytes at +0x16. An empty track is 0x32 bytes.
- **Event** = 6 bytes. First long: low 20 bits are the tick position
  (`and.l #0xfffff`), pattern time origin is 0x1E00 (7680). The first pass treated
  position as 16-bit and so mis-times anything past 65535 ticks.
  Byte 0 = note/data1, high nibble of byte 1 = status, bytes 4–5 = data.
- Bytes 2–3 of the file vary per file (0x0003, 0x107D, 0x261D, …) — unexplained.
- Header longs at 0x384… hold per-arrange-row positions (0x1E00-based); 0x3D8,
  0x3F0 look like memory sizes — to be confirmed.

The old "boundary-delimited slot with 46-byte preamble" model is the same data
misaligned by two bytes (terminator's trailing 2 bytes + 44-byte header).

## Emulator oracle status

The original boot attempt failed at 0x1a932. The [historical 3.0 harness](04-emulator-oracle.md) documents that investigation. The current [3.21 harness](../../tools/oracle/321.md) opens and saves songs, exercises editing operations and captures serial MIDI, the editor screen and GEM printer files. See the [compatibility report](../parity.md) for the measured coverage.

## Arrangement playback (from the corpus, used by the player)

- **Chains are independent.** An entry starts its pattern in its chain; the pattern keeps running until the next entry
  in the same chain, across any number of entries in the other chains. ALEXA'S.SON keeps pattern 99 (program changes,
  a 220-bar fade-out controller track) in chain d for the whole song.
- **Track loop.** A looped track has one P_FLAG event (status 4, data 0) at its loop point, and header +0x12 holds the
  same length in quarter notes. All 400+ looped tracks in the corpus agree. Events after the loop point exist in many
  tracks and are never reached.
- **Entry mute mask** selects which tracks of the pattern sound (bit n set = track n+1 muted). ALEXA'S.SON keeps all
  its solos in pattern 11 and picks one per entry (`FFFE`, `FFFD`, ...).
- **Entry transpose** shifts the pattern's notes, except for tracks whose channel is set in the header's
  "Disable Arrange Transpose" mask (0x42 + 4·port; engine `N:0x14b22`). A key pushed outside 0-127 by a transpose is
  brought back by octaves (`N:0x1462e`).
- **Track parameters at playback** (`N:0x14aea` ff.): notes are dropped if the note filter is set, the key is 0 or 127,
  or the key is outside LOWEST..HIGHEST (only when HIGHEST != 0); then track transpose, arrange transpose, COMPRESS,
  VELOCITY (result clamped to 1-127). Track flag bit 0 skips the whole track. DELAY shifts the track in file ticks.
  A ghost track plays its source's events with its own parameters.
- **Upbeat.** The signed position affects both the launch and the cutoff. Source events before bar one keep negative file ticks in the event list. See [Graphic Arrange](15-arrange.md) and [the pickup comparison](../../tools/oracle/321.md#starting-before-bar-one) for the distinction between launch, cut and bar 1.

## Editing operations checked against the program

`crates/son-parser/src/edit.rs` writes events, track loops, track copies,
arrangement entries and transport settings. Byte patterns for new records
come from the corpus:

* New arrangement entry: lead `pp 3x xx xx 7E 0c` (transpose 0 = 0x3F in
  data2), ext1 `80 80 1E 00 80 00` (upbeat 0x1E00, empty mute mask), ext2
  six name characters with the high bits of bytes 0, 1 and 4 set, ext3
  three name characters then `00 80 D2`. Rewriting the decoded fields of all
  1,230 corpus entries reproduces their bytes exactly.
* Track loop: header +0x12 (quarter notes) and a P_FLAG index-0 event
  (`00 4x xx xx 00 00`) at origin + length always appear together (548 of
  549 looped corpus tracks; none has the marker without the header field).
* Channel names: eight characters, space padded, ninth byte 0.
* Locators: stored 16 ticks (32 in 1/1536 songs) before the displayed
  position; the right one additionally as end - 1.

Two songs with every kind of edit applied (`examples/oracle_edit.rs ... full`)
were loaded and re-saved by Notator SL 3.0 under Hatari; `examples/content_diff.rs`
reports 0 content differences (only the save stamps differ). The [3.21 capture guide](../../tools/oracle/321.md#edit-and-file-checks) describes the subsequent tests against that version.

The original corpus had neither of the following flags. In 32-track mode (0x32B bit 0), tracks 17–32 come from the next physical pattern when available. Delay in milliseconds (bit 2) changes the label shown by the track editor. Playback still uses file ticks. See [view.rs](../../crates/son-parser/src/view.rs) and [options.rs](../../crates/son-parser/src/options.rs).

## Pattern names, signatures, tempo events

* **Pattern names** live in the setup block (slot 7) right after its version
  byte: 100 fields of 8 characters at block offset 0x12C + 8·P (P = pattern
  number; field 0 is the stop pattern, " STOP " unless renamed). Unnamed
  patterns hold "Pattern:". 101 corpus songs have the block; older songs
  without one have no pattern names.
* **Signature track (slot 15)**: each P_USER 55 entry gives numerator (data2),
  denominator code (channel nibble, same table as header 0x01E: beat length
  192, 128, 96, 64, 48, 32, 24, 16, 384 ticks for codes 0-8) and the bar it
  starts at (extension bytes 4-5, signed, 0 = bar 1). Counting bars through
  the preceding entries reproduces every stored bar number in the 8 corpus
  songs that change signature. The header signature (0x01C / 0x01E) is the
  one in force at bar 1; an entry stored before bar 1 only pads whole bars up
  to it (PASTLIFE.SON: 11/8 lead-in, 8/8 from bar 1, header 8/8).
* **Tempo events** in pattern tracks (P_USER 1 absolute, 2 relative to the
  song tempo) are placed on the song timeline through the arrangement, with
  track loops, mutes and delays applied like any other event.

## Events before bar 1, and where a pattern starts

Traced in the engine (subagent read of NOTATOR.PRG, not exercised in the
emulator): when an arrangement entry starts a pattern, each track gets an
offset of chain offset + track DELAY (N:0x16910) and its read pointer is
moved past every event whose time is already in the past (N:0x16bea); nothing
is sent for the skipped events. So events stored before position 0x1E00 only
sound when the entry has an upbeat or the track a positive delay. (During a
locate the engine instead chases program changes and controller 7,
N:0x16c64.) When a looped track wraps, reading restarts at position 0x1DF0
(N:0x16a4e), so events in the last 16 ticks before bar 1 sound on every pass
and earlier ones never again. `play.rs` follows these rules; in the corpus 6
of 462 track plays with such events are affected.

## Quantize and groove

Full write-up: `06-quantize-groove.md` (subagent reading of CREATOR.RSC).
Both are applied to the stored note positions when the track parameter is
set; the engine never reads header +4 / +8. Each note's displacement is kept
in the 5-bit memory of its note-on (delta / 8) and note-off (delta mod 8),
so "off" (value 10) restores the played timing. `quantize.rs` implements
values 0-10 (all six quantize modes; 11-18 are in `adaptive.rs`), the 18 built-in grooves and the user
grooves. Checks: redoing each corpus track's own quantize value reproduces
79.6 % of 459,318 stored note positions (the rest are notes edited after
quantizing); re-applying each track's own built-in groove reproduces 97.0 %
of 2,028 stored positions (48 tracks); quantize followed by off restores 5,895 of 6,657 tracks exactly (6,416
under first-come note pairing; see below);
Notator 3.0 re-saves quantized and grooved songs with no content change.

The remaining pieces, added afterwards:

- **Other quantize modes** (Capture with the song's range 0x32D and
  100 - strength 0x32E, On & Off, On, All), the seven **length functions**,
  **Humanize** and the user-groove **Dynamic** command are in `quantize.rs`.
  Humanize uses its own random numbers, not the program's.
- **Note-off pairing** (engine N:15292, trap 8 fn 0x1D): same key and same
  channel, by nesting depth - each further note-on opens a level, each
  note-off closes one. The corpus does not separate this from first-come
  pairing (4 of 8,138 quantized tracks differ), so the code decides.
- **Anti-tamper term**: the only writer of C:4b86e is the idle self-test,
  which is a cartridge-key read; the value that makes the surrounding
  arithmetic a no-op gives T = 0. One step of that trace is inferred.
- **Adaptive Groove** (values 11-18): `07-adaptive-groove.md`, ported in
  `adaptive.rs`. Redoing each corpus track's own set reproduces 502 of 503
  displaced notes for set 5 and 469 of 543 for set 6 (which includes tracks
  the write-up shows were quantized with a different or since-edited set).
  The result depends on the record order when the function runs, which a
  file does not record. User grooves as candidates inside a set follow
  `07-adaptive-groove.md` section 9 (song RANGE, sign-extended and not
  doubled; no strength; `<=`). The cost term is the 16-bit product
  (`muls.w; ext.l`); the corpus cannot tell it from the full square.
- **User-groove grid** (track GROOVE, Dynamic, Adaptive): the program walks
  the template's note-ons statefully (C:321b4). Past the last template note
  only `next` moves to 0xFFFFF, so that note is never a target for later
  notes; a loop mark restarts the template one length later, and a note
  more than two lengths past 0x1E00 makes the grid jump to absolute
  multiples of the loop length (shifted against the template unless
  0x1E00 is a multiple of it). An empty template gives no grid. No corpus
  track uses a user groove, so this is checked against the traced code and
  invariants only (moved notes land on template points shifted by loop
  lengths; with an unlooped template, notes past its end never land on
  its last note).
- **Changing the opening signature** (C:2fe6e, rebuild C:300ec): the entry
  in force at bar 1 is overwritten and every entry is re-derived from the
  position it was entered at (extension bytes 1-3): the first goes to
  0x1E00 mod bar with bar index -(0x1E00 div bar); each later one snaps to
  the nearest bar line of the signature before it. Running that rebuild on
  the 12 corpus signature tracks changes no byte.
- Notator 3.0 re-saves, with no content change, songs carrying a plain
  quantize, a groove, an Adaptive Groove quantize, a minimum-length edit
  and a changed opening signature (the last also on a song with 16
  signature entries). The other quantize modes, Humanize and Dynamic were
  put through it at first; they were later (Capture, On & Off, On, All,
  Humanize, all seven length functions, a user groove with Dynamic) and
  re-saved with one difference: 3.0 has no DYNAMIC column. On load it
  resets any user-groove byte 0x330+i above 0x0F to i (0x85 -> 0x01,
  0xF3 -> 0x03; 0x05 and 0x03 are kept), so a Dynamic setting does not
  survive a round trip through 3.0. A re-save shows the file is accepted,
  not that the program would have produced the same edit.

## Score symbols

Layouts and rules: `08-score-symbols.md`. `crates/son-parser/src/score.rs`
creates, edits, moves and deletes symbols the way the event list and text
dialog write them (offset bytes 0x40, text space padded in 6-byte records,
last record's count one past its last non-space, empty text deletes the
symbol; lyrics go before same-position events without a sort, everything
else after them with the engine sort).
- Re-entering each stored text through this rule leaves the bytes unchanged
  for all 2,547 Text, 71 Chord and 2 Repeat Ending labels with plain ASCII
  text, and for 38 of 51 Lyrics. The 13 others were typed in the score,
  whose lyric entry leaves stale bytes in a short last record.
- Notator 3.0 (emulator) loads and re-saves ALEXA'S and EXAMPLE with a
  Text, Lyrics, Chord, Dynamics, Slur, Crescendo, Repeat Ending (labelled),
  Trill and repeat Bar added: 0 content differences.
- Line kind 3 is the Repeat Ending (`edit.rs` had it at 4).
- Chord text is stored as `upper|lower` (all 71 corpus chords, mostly
  ` |7`); text without '|' is written as the lower field.
- Slur and line offset bytes are written as 0x40 (corpus values cluster
  around it); 3.0 accepts them, the drawing is not checked.
- Not written: Atari characters above 0x7F (their code table is not
  reproduced), the score's own screen offsets, and Key/Clef/Repeat symbols,
  which the program makes through other paths.

## Checked against Notator SL 3.21

Notator 3.21 (in Hatari) loads and re-saves the library's edits of ALEXA'S
and EXAMPLE unchanged: the full edit set (quantize, groove, Adaptive set,
length, time signature, pattern name), the quantize-family set (Capture,
On & Off, On, All, humanize, length functions, user-groove Dynamic) and one
of each new score symbol.
- The header 0x330 DYNAMIC nibble that 3.0 resets survives in 3.21, which
  confirms the 3.x groove table layout the library uses.
- Older songs are upgraded on load, edited or not: EXAMPLE gets header
  0x3ea 01 -> 0f and 30 zero bytes inserted in the setup block (slot 7);
  DRUMMAP, N_TUPLET and POLYPHON grow the same way, SAVINGRC by 6,980
  bytes. `upgrade::upgrade` (WASM `upgradeTo321`, File > Upgrade to 3.21
  Format) applies this upgrade; it reproduces 3.21's load-and-save of all
  136 corpus songs 3.21 can load (01-file-layout.md 5.1). Loading and
  saving without it keeps a file's own layout.

## Functions menu

`functions.rs` implements Double / Half Speed, Delete Short Notes, the
duplicate check worker, Force Legato and Overlap Correction, with the undo
copy and track renaming. 3.21 itself ran each one in an emulator (function
called at the main loop, then Save Song). 151 of 151 results on 10 songs
match the library's output content for content (09-track-functions.md).
`tests/functions.rs` keeps 81 of these cases as fingerprints of 3.21's
saves of the demo songs. Findings from the program's own output:

* A rebuilt track is committed like engine trap 0x0b. The old block becomes
  the undo slot 2 in place, header word 0x24 gets the slot, and the new
  block goes to the end of the heap.
* The sort after a function always runs. When it swaps two same-key
  note-offs, it exchanges their quantize memories.
* After a speed change, LOOP is recomputed from the loop marker in beats of
  the song's time signature (doubled in 1/1536 songs).
* Deleting chord notes in Overlap Correction leaves their note-offs behind.

The locator functions (Cut Inside/Outside, Reverse, Cut & Move, Insert &
Move), Extract One Channel, Demix, Mixdown, Delete/Keep Events, Transform
and the full Check: Duplicated followed (`functions/locators.rs`,
`channels.rs`, `events.rs`), each checked the same way: 59, 51 and over 400
cases match 3.21 (the channel checks also found that a slot 7 created on
load inherits the old sentinel's trailing word, now in `upgrade.rs`).
Notable:

* The pattern-wide functions (Cut & Move, Insert & Move) make no undo copy;
  the single-track locator functions commit to undo even when nothing
  changes.
* Cut & Move shifts note-offs that were cut back to the left locator too,
  so they end up before their note-ons.
* Transform leaves deleted-marked records (`7F 0x ..`) in the saved track;
  only Delete purges them.
* Mixdown merges from track 15 downward and normalizes each pair's
  playback parameters into the events first.
