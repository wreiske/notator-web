# Reverse Engineering Notes: Loops 7–10 (Runtime, Tempo/REF, Score Layout, RMG/Hyper/SysEx)

All offsets, bitmasks, and formulas below were verified directly against `NOTATOR.PRG` (`N:`), `CREATOR.RSC` (`C:`), `NOTATOR.FTN` (`F:`), `CR3.RSC`, `SUP16.RSC`, the 162-file `.SON` corpus, and live unmodified C-Lab Notator SL 3.21 running in Hatari with hardware 5C060 dongle emulation (**0 content differences** on live load/save and function oracle checks).

---

## Loop 7: Playback Runtime, Locate Chasing, 32-Track Mode, MIDI Thru & Real-Time Recording

- **32-Track Mode (`hdr 0x32B bit 0`)**:
  - Tracks 17–32 mute mask stored in `ArrangeEntry` `ext3[4..5]` raw BE `u16` (`N:0x16b20`, `C:0x215e8`).
  - Chains `0..=2` (`a..c`) with `pattern <= 98` claim `chain + 1` as their upper bank; a subsequent entry explicitly playing `chain + 1` clobbers the prior chain's upper bank (`N:0x16b5e`).
- **Pattern `0` (`STOP`) & Cycle Precedence**:
  - `Pattern 0` on ANY chain clears all active chains and terminates arrangement row emission (`N:0x16a92`).
  - Track loop length is driven solely by `P_FLAG 0` at `pos > TICK_ORIGIN` (`N:0x1162e`).
  - Cycle wrap check (`N:0x15eb6`) compares against stored Right Locator (`to_raw_position(right) - preroll - 1`).
- **Locate Chasing (`N:0x16e7c`, `N:0x16c64`, `N:0x1908e..0x193c7`, `N:0x114da..0x1162a`)**:
  - Chases `TRUE Program` (`hdr 0x32B bit 5`), `TRUE Volume` CC7 (`hdr 0x32B bit 6`), Pitch Bend, Control Changes, `P_USER 3/4` (no-op on `0`), RMG templates (`Slot 7 +0x1310`, `N:0x1418a`), and 64-entry `P_FLAG`/`P_LEVEL` MIDI Mixer state flushed descending.
- **3-State MIDI Thru / Auto-Off (`hdr 0x329`, `N:0x14776`, `N:0x14816`)**:
  - `0` = Off (blocks channel & SysEx Thru), `1..=16` = Auto-Off on 1-based channel `ch`, `0xFF` = All On.
- **Real-Time Recording (`Slot 1`), Punch/Autodrop, Cycle Wrap & Step Input (`C:0x1d1ba`, `C:0x3062e`, `N:0x145ca`, `N:0x18b8c`)**:
  - SysEx `0xF0` pack requires `>= 2` payload bytes and sets `ext[3] |= 0x80` on the final extension record (`N:0x18b8c`).
  - Commit pipeline (`C:0x3062e`) backs up destination to `SLOT_UNDO` (Slot 2) and places loop markers via `C:0x2fb70`.
  - Step-Time Input `display_grid_ticks` keeps indices `10..=11` = `1` even in `1/1536` mode (`C:0x15934`).

---

## Loop 8: Sync Reference Track (`Slot 5`, `.REF`), SMPTE Math, Smooth/Thin & Tempo Interpreter

- **Slot 5 / `.REF` Format (`C:0x18ca2`, `C:0x18c86`, `C:0x3ce14`)**:
  - 44-byte header inherits Slot 0's `+0x03=1, +0x04=0x0A, +0x20..+0x2B`; `+0x05` holds `SmpteFps` (`0=24, 1=25, 2=30df, 3=30`), end mark `[0x7F, 0xFF, 0xFF, 0xFF, 0x00, 0x00]`.
  - `P_USER 1` tempo events carry 30-bit SMPTE subframe anchor in `ext[0][0..4]` (`bit 31 = 1, bit 30 = 0`) and `tempo_10000` (`BPM * 10000`) across `lead` + `ext[0][4..6]`.
- **SMPTE <-> Tick Math (`C:0x39b48`, `C:0x3d312`)**:
  - `tick_to_smpte` enforces `dt <= 0x300` (`C:0x39b80`) and returns `Some(anchor_sf)` when `bpm100 == 0`.
  - `smpte_to_tick(snap_to_frame = true)` adds 20 subframes before flooring to a frame (`C:0x3d33a`). `C:3d352` tests the following anchor. It uses the opening tempo and signed division toward zero before the first point, and follows the alert path at or after the final point. A lone point has no interval to search. [Original lookups](../../tools/oracle/321.md#sync-reference-lookups) include negative pickup positions. This boundary belongs to the lookup. MTC and LTC can still end a playback window at the last point.
- **Sync Reference Operations (`C:0x3ce14`, `C:0x2c382`, `N:0x1582c`, `C:0x3d0a6`)**:
  - `smooth_and_rebuild_ref` ports `C:0x3d1ec` (`-1` subframe bias at `C:0x3d2b2`) + sliding-window jitter thinner (`C:0x3d136..0x3d1ea`, 16-event cap) + quarter-note resample (`C:0x3ce14`).
- **Tempo Interpreter / Tap Tempo (`Slot 7 +0x1258..+0x1277`, `N:0x1a026`, `N:0x10d4a..0x10fa4`)**:
  - 32-byte config: `+0x05` last accepted positive Note On status (0x90..0x9F), `+0x06 bit 7` window_disabled, `+0x07` window_ticks, `+0x08..+0x09` tap_step_ticks, `+0x0A` tap_step_index, `+0x0B` response_shift, `+0x0C..+0x0D` max_step_bpm100, `+0x11 bit 0` ctrl_flag, `+0x11 bit 7` audio_trigger_always, `+0x12..+0x13` pre_tap_count, `+0x14..+0x17` BE u32 debounce_ticks, `+0x19 bits 0..1` record_tempo/smooth_no_snap, `+0x1C..+0x1E` generated audio trigger channel, key and velocity (`N:18d00`).
  - `C:439b2` selects Tap Sync when `hdr[0x325]=0xff`. The input filter precedes the detector. Positive Note On status must be in the inclusive range `0x90..N:1a02b` (`N:17dac/17fca`). Keyboard pitch can be above or below the generated trigger key. Manual Start bypasses the detector until Stop.
  - `N:10e26..10e76` retains the final countdown value of one in D0. After integer division it branches to `N:10f36` for one tick of early correction. The first stored tempo therefore includes `min(1 << responseShift, maxStepBpm100)` hundredths. Late taps correct at the preceding grid point. Early taps keep their attack timestamp. `N:15a80..15ac6` applies their pending correction at the next boundary and then writes the tempo event. See [tap comparisons](../../tools/oracle/321.md#tap-sync-and-screen-recording).
- **Human Touch Events**: `P_USER 21..=24` round-trip losslessly.

---

## Loop 9: Score Print/Page Layout, Fonts, Staff Styles, Single-Note Attributes & Symbol Offsets

- **Print / Page Layout (`hdr 0x3E0..0x3EF`, `0x3F4..0x3F7` + `Slot 6`, `C:0x2b256`, `C:0x37a4e`, `CR3.RSC` tree 5, `F:0x1e416`)**:
  - `0x3E0`/`0x3E4`: print tick range clamped **`-7680..=0xFE1F0`** (`C:0x37a4e`, NOT dialog sentinel `32000`).
  - `0x3EA`: bit 0 enables bar numbers, bits 2..1 Print Key scope, bit 3 v3 migration flag (`C:0x2b274`), bits 5..4 page number alignment.
  - `0x3EB`: Bar Number Step `0..=100` (`0` stored as `0x65 = 101`, `C:0x2b3bc`).
  - `0x3EF`: bit 0 inverted, bit 1, bits 5..2 (`0..=15`), bit 6. (`0x3F0..0x3F3` = Song Tempo, skipped!)
  - `0x3F5`: bits 6..0 Page Number Offset (`0..=127`), bit 7 enables page numbers. `0x3F6`: Print Signature scope. `0x3F7`: Print Clef scope.
  - **Slot 6 (`SLOT_PRINTER`)**: On-demand allocation creates exact **458-byte (`0x1CA`)** block (`44 B` header with **`raw[0x02] = 0xFF`** valid adaptation sentinel checked by `C:0x2b320`, + 408-byte `F:0x1e416` NEC P6 default body with **`body[0x09] = 1`** so `C:0x2b0fc` skips legacy 146-byte `.PRT` migration, + `6 B` end mark). `body[0x02]` is `PrinterType` (`0..=5`), `body[0xC8..0x104]` is 60-byte Printer Adaptation Name.
- **Score Fonts (`S7 +0x2650..+0x27AF`) & Font Styles (`S7 +0x27B0..+0x2825`, `C:0x3b64e`, `C:0x3b9ea`)**:
  - 128-byte NUL-terminated directory path + 16 × 14 B font slots (`12 B` filename + `1 B` pad + `1 B` skip flag, zero loads a named slot).
  - 16 × 6 B font style entries (3 font slot indices `0..=16` + 3 `FontScale` ratios) + nine global text style selectors and a flag (`+0x2810..+0x2819`) + 12 B reserved.
- **Track Staff Style & 4 Polyphonic Voices (`trk_hdr +0x0B, +0x1F..+0x2B`, `CR3.RSC` tree 9, `C:0x44ffa`, `C:0x3888a`)**:
  - `+0x1F, +0x27, +0x2A, +0x2B`: 4 `PolyVoiceConfig` bytes (bits 3..0 ch, bits 5..4 stem dir, bit 6 INVERTED `show_rests`, bit 7 enabled).
  - `+0x20`: `(b & 0x3F) + 32` grand-staff split MIDI note (`32..=95`), bit 6 split enabled.
  - `+0x23`/`+0x24`: bits 6..3 Upper/Lower Key Signature (`0..=14`, `0=Cb/ab .. 7=C/a .. 14=C#/a#`), bit 7 Upper/Lower Minor.
  - `+0x26`: bits 3..0 display quantize, bit 4 `INTER` (normal), bit 5 `REST` (inverted), bit 6 `NO OVERLAP` (inverted).
  - `+0x28`/`+0x29`: Upper/Lower display transpose (`-96..=+96`).
- **Single-Note Score Attributes & N-Tuplets (`NoteOn ext[0] E0..E5`, `F:0x08672..0x08860`, `SUP16.RSC` tree 30)**:
  - `E0`: bits 2..0 enharmonic (`0=Auto`, `1..=5 => -2..=+2`), bit 3 courtesy, bits 5..4 N-Tuplet dir, bit 6 Independent Note (unlocks `1/32` & `1/64` N-tuplet bases).
  - `E1`: bits 3..0 notehead (`0..=13`), bit 4 Miniature Size, bits 6..5 Tie dir (`0..=2`).
  - `E2`: bits 3..0 MIDI Meaning velocity articulation (`0..=10`), bits 5..4 gate articulation (**all 2 bits `0..=3`**), bits 7..6 preserved losslessly.
  - `E3`: bits 1..0 beam mode, bits 3..2 stem dir, bit 4 **Syncopation** (independent of N-Tuplet!), bit 5 Disable Interpretation, bits 7..6 preserved losslessly.
  - `E4`: bits 4..0 horizontal offset (`0=Auto`, `1..=31 => -15..=+15`), bits 6..5 Accidental Distance (`0..=3`).
  - `E5`: **N-Tuplet ON/OFF = `E5 != 0`** (`bits 3..0` count `2..=15`, `bits 6..4` base duration `0..=6`; disabling clears `E5 = 0`).
- **Score Symbol Graphic Offsets & Font Style (`F:0x0eb74..0x0ebc4`, `C:0x27df6`)**:
  - `ext[0]` payload `[0..=1]` holds `0x40`-biased (x, y) offsets (−64 to +63). For text, F:2453e reads `p[2]` as the alignment even when the count is 2. F:24558 reads the style for text and lyrics from the low nibble of the lead status byte. Chords use two global selectors. See [the printer evidence](score-image.md#chords-text-and-lyrics).

---

## Loop 10: RMG, MIDI Mixer, Hyper Edit, `Load Setup` & SysEx Editor

- **100% Slot 7 Body Map Verified (`0x0000..0x39BB`, 14,780 B)**:
  - `+0x1310..+0x1B0F`: 8 RMG banks × 16 ch × 16 B templates (`N:0x1418a`: `0=skip`, `1=value`, `>=2 => lit-2`; `byte 14 bit 7` switch mode; auto-`0xF7` when `status == 0xF0`; two-pass MIDI Learn `C:0x1cb9a` ignores `> 0xF0`).
  - `+0x1B10..+0x1D0F`: 8 × 64 B RMG bank metadata (**62-char** title in `0..62` + `\0\0` at `62..64`, `C:0x4425a`/`C:0x44284`: Fader banks `0..3` use 7-bit text + bit-7 group links in `0..15`; Knob banks `4..7` use full 8-bit Atari ST text).
  - `+0x1D10..+0x1E0F`: 16 RMG Snapshots × 16 ch (`>= 0x80` = excluded, Flag 6).
  - `+0x1E10..+0x264F`: 8 Hyper Edit Sets (Flag 7: 8×8 B headers with active-low `auto_insert` bit 0 & `all_channels` bit 2, `zoom_idx 0..=10` per `C:0x46d8a`; 8×16×16 B lanes, `HYPER_QUA_TICKS` at `C:0x43690`).
- **MIDI Mixer Hardware Pitch Bend (`N:0x115f0..0x116c2`, indices `1..=64`)**:
  - `Level`: `[0xE0 | (m & 0x0F), mode | ((m >> 4) & 3) | ((lvl & 1) << 6), (lvl >> 1) & 0x7F]` (`mode = 0x10` when muted).
  - `Flag { flag_type: 6, on: true }` (Mute ON): `[0xE0 | (m & 0x0F), 0x20 | ((m >> 4) & 3), 0x00]` (NO `0x40` bit!).
  - `Flag { flag_type: 6, on: false }` (Unmute): sends restored unmuted `Level` Pitch Bend (`D1 = 0x00`).
- **Hyper Edit Draw & Hi-Hat Choke (`C:0x23214..0x250d0`)**:
  - `matches_event` skips `data1` on `0xC0`/`0xD0`/`0xE0` (`C:0x23288`) and skips channel on `0xF0` (`C:0x2323c`).
  - `hyper_draw_event` checks existing event update in `[snapped - half_grid, snapped + half_grid)` first, rejects `!auto_insert` or wildcard NoteOn (`data1 == 0`) BEFORE allocating a track or running Hi-Hat Choke, deletes both sibling NoteOn and paired NoteOff (`C:0x2481c`) on choke, and adds raw `lane.length.clamp(1, 999)` directly without 2× scaling in `1/1536` (`C:0x24c94`).
- **`File -> Load Setup` (`C:0x17cfc..0x17f3e`)**:
  - 11 selective flags with `src_body[0xFF]` schema version gating (`< 1` stops before Flag 2; `== 1` copies only `0x1310..0x1510` + `0x1B10..0x1D10` for Flag 2 and Flag 6, stopping before Flags 7..10; `>= 2` copies all 11 sections).
- **SysEx Editor & Bulk Dump Handshakes (`N:0x14336..0x14912`, `C:0x2a022`)**:
  - `P_USER 120` (`IgnoreBytes`) & `P_USER 125` (`WaitEox`) encode 8-bit values via channel bit 3; `P_USER 126` (`WaitBytesContinue`, mid-SysEx split without `0xF7`/`0xF0`) & `P_USER 127` (`WaitBytesRestart`) encode 7-bit counts.
  - Exact 49-entry Notator SL 3.21 MIDI Manufacturer ID lookup table (`0x01..=0x49` across 5 13-byte tables at `C:0x44c6a..0x44f7b`, plus `0x51 = Fostex` at `C:0x45e36`).

### Rhythm and staff format checks

The track's display format at 0x26 uses zero to inherit FORMAT. Every straight FORMAT includes the next triplet subdivision on the score (1/16 includes 1/24). A straight resolution set directly on a staff stays straight. The inherited setting does not change MIDI timing or step input. Codes 1–15 select five groups of straight, mixed and triplet grids from 1/4 through 1/96. The engraver uses 192 ticks per quarter in both file resolutions. See [display quantization in the manual](https://storage.atari-source.org/atari/mirrors/atari-midi/C-Lab_Notator-SL-v3-Manual.pdf#page=108). The main staff field previously named `showRests` controls [rest correction](https://storage.atari-source.org/atari/mirrors/atari-midi/C-Lab_Notator-SL-v3-Manual.pdf#page=109). Each voice has a separate rest visibility bit. A user rest on key 0 or 127 has a staff height based on velocity, centered at 64. Its event identity, pitch and offset survive edits.

An E5 on the first event of an [N-tuplet](https://storage.atari-source.org/atari/mirrors/atari-midi/C-Lab_Notator-SL-v3-Manual.pdf#page=110) describes the entire group. For a span of S ticks and count N, boundary i falls at round(i × S / N) ticks from the start. The written duration can combine several subdivisions or cross into the next group with a tie. Playback and release positions stay in the original clock. See [reference probes](../../tools/oracle/321.md) for cases, assumptions and limits.

### Page output

Confirmed on the 3.21 Page Preview with the [score probes](../../tools/oracle/321.md). The left limit is applied even when 0x3E8 is clear. 0x3E8 enables the right limit. 0x3EF bits 2–5 set the fixed bar count per line, including one. Zero permits automatic wrapping. Bit 1 justifies the final automatic line. The preview labels 0x40 as minimum distance and shows 0x3EE and 0x3F4 as left and right margins. The web renderer uses these as spacing controls on A4 or Letter paper and can explicitly override the saved range to show a whole pattern. Flags whose meaning is inferred remain preserved on disk. The user-visible header uses song or first track text as a fallback.

The 0x1F high bit is the master POLYPHONIC switch, as seen with X in the editor. The high bits of voices 2 and 4 remain set in the master-off test. When enabled, voice 1 is active, 2 and 4 are optional, and 3 is always present on a split staff. A single staff can use 1, 2, 4. Only matched channels appear. [The original event channel determines the voice](https://storage.atari-source.org/atari/mirrors/atari-midi/C-Lab_Notator-SL-v3-Manual.pdf#page=127) before output-channel override.

### Local GDOS fonts and text

`gdos::BitmapFont` parses the [GEM GDOS disk format](https://temlib.org/AtariForumWiki/index.php/GDOS_Font_file_format). It checks the header, inclusive character range, scanline bounds, horizontal adjustments, end offsets and bitmap length. All 27 distinct GDOS files tested had the standard-form bit clear even though their raster rows already used high-byte-first order. The Notator path uses the bitmap as stored. The optional generic GDOS import counts strokes crossing glyph boundaries under both byte orders, departing from the flag only if there is strong evidence. The unrelated `NOTATOR.FNT` files are unsupported. Screen style slots 4–7 in AUTOLOAD point to the same face families as 8–11 (matrix) and 12–15 (laser). The browser keeps selected bitmaps in memory and writes only slot names and settings to a song. The printer builds numeric SVG paths from those bitmaps. An empty, disabled or unavailable file uses the small built-in face on Atari printer pages.

With the same four text events positioned at successive half notes, offsets 0, −13, +12 and +20 produced text centered about the middle line of the staff and displaced by 3 original pixels per step. The renderer uses the current staff step, reserves room above and below the staff and moves overlapping captions apart. A neutral offset is moved clear of the music for newly entered text. The [three-tier print comparison](../../tools/oracle/321.md#gdos-lettering) covers two families with supplied .FNT files. Other fonts and drivers still need independent checks.

### Attached signs and MIDI Meaning

The [Notator manual, section 8.2](https://storage.atari-source.org/atari/mirrors/atari-midi/C-Lab_Notator-SL-v3-Manual.pdf) describes the two score controls. The [partbox probes](../../tools/oracle/321.md#note-signs-and-midi-meaning) verify the separate insertion and removal paths in NOTATOR.FTN (F:0EF62, F:0B632) and the displayed length calculation at F:12574.

- The first extension uses count 3 on partbox insertion. E2 bits 0–3 select the accent, 4–5 the gate sign and 6–7 the upper/lower fermata. E3 bits 6–7 hold a round or square handgrip. The web editor preserves unrelated fields and later extensions.
- Slot 7 byte 0x283A bit 0 enables MIDI Meaning. Bit 1 selects fixed velocities. The nine signed accent settings start at 0x2826. Values always clamp to 1–127. On removal, the additive path subtracts the current offset and the fixed path reads the editor default, observed as 64 after launch. Repeating an additive sign applies the offset again.
- Bytes 0x2836 and 0x2837 are shift counts for the first two staccato signs. A shift of 1 halves the duration, 2 quarters it. Entry shifts right with a one-tick minimum. Removal shifts left. A 181-tick note therefore becomes 90 and then 180 ticks. The third sign is a line and leaves the gate alone. Use Undo for exact recovery, including clipping or rounding.
- The score reconstructs written duration while the setting is on. The sounding end still drives the highlight, playback and export. The track processing command and independent P_USER symbols have their own paths. Reopening or redrawing never reapplies a sign.

## Recording RMG movements

The [3.21 session probes](../../tools/oracle/321.md#realtime-midi-generator) follow the fader assignment at `C:1c3f0` and the preview path at `C:1c258` to the write at `C:1787a`. Program drags send intermediate values directly for audition. The release reaches the writer. A linked fader follows the delta of the primary fader, clamped independently. The final release belongs to the primary channel.

The status nibble determines how a movement is stored. Controls and key pressure keep number and value separately. Program and channel pressure repeat the value in both fields. Pitch bend stores a zero low byte and the fader value in the high byte. User faders use P_USER 5 through 8, knobs use 9 through 12. The nibble identifies the control, even when its template emits on another channel. The first RMG write has zero quantize memory. Subsequent writes on a 1536 song use 16, including when the earlier write was only a preview.

At the same tick, keep the last arrival for each control, ordered by that final arrival. The captures show that user controls 7 through 12 retain duplicates. Fresh takes use Original channel and the selected port. In an overdub the new stream precedes the old at a tie. Delete Movements addresses a prior control on one channel. The command does not remove other linked channels or data from the current take. The editor treats all changes in a take as one undoable transaction and protects the original port on occupied tracks.

## Keyboard macros

At `C:148ec` the File menu calls `C:13d76` before dispatching Save. At `C:13f74` this copies 1000 bytes from the buffer referenced by `C:4b334` to Slot 7 data offset `+0x2a1c` via the byte copier at `C:1786c`. Load does the reverse at `C:14334`. The 4000-byte Load System selection includes this table plus 3000 other bytes. Keep the latter intact when editing shortcuts.

The 3.21 program reserves 250 four-byte cells at `N:135a2`. `N:10066` stores the count. `N:105fe` looks up the trigger by comparing the whole four-byte value. A zero high word terminates a run, and another terminates the bank. Ignore leftover data beyond it.

| Cell | Meaning |
| --- | --- |
| Trigger | Modifier byte, scan byte, zero, ASCII. Right Shift is 1, left is 2, Control is 4 and Alt is 8. |
| Key | `08`, modifiers, scan, ASCII. `N:10364` records, `N:105e0` unpacks. |
| Pointer | `N:101bc` stores two packed words with 11-bit X and Y. The high two bits of the first hold the buttons, the high five bits of the second hold modifiers. Mask the first byte with `38` hex to get tag `10`. |
| Delay | `18`, an unused byte, then the delay count. `N:103d8` and `N:1039c` leave the second byte intact. |

`N:10618` removes the prior binding before appending a replacement. `N:104c2` requires more than four free cells to start recording. The trigger and both zero cells are reserved. `N:10514` discards empty or self-only bindings. [Compare the original saves](../../tools/oracle/321.md#keyboard-macros).

---

## Milestone 2 / 3 runtime RE notes (`NOTATOR.PRG` & Slot 7)

- **Play Algorithm (`CR3 0x87`, `C:0x158a0`)**: Toggles `*0x4b198` / `N:0x1A07A` between New (interleaved) and Old (track-by-track) scheduler ordering (`N:0x17c1c..0x17c50`), matched in `play.rs::merge_tracks`.
- **Start / Continue `+1/96` (`CR3 0x6f..0x70`, `N:0x1a0ae` / `N:0x1a0aa`)**: Runtime-only pre-credit (`N:0x18a62..0x18a76` & `N:0x18ac2..0x18ae8`) adding `+0x0008` subticks into accumulator `0x1a04a` so hardware starts/continues 1/96 tick earlier. Not persisted in `.SON`.
- **Active-Sense NoBreak (`hdr 0x375 bit 3` inverted)**: Checked directly at `N:0x173a6` and `N:0x18980`. When enabled (suppress off = false), Stop emits `0xFE` ×3 on Port A and ×1 on Ports B–F, and Reset Controls emits `0xFE` ×1 on all ports; RX ignores incoming `0xFE`.
- **Unitor Learn Modes (`CR3 0x8e..0x90`, `C:0x11cb4`)**: Sets `N:0x19fd9` to `0xB1` (`SMPTE/Tap`), `0xA3` (`SMPTE/MIDI`), or `0xA0` (`SMPTE/intern`); `N:0x18510..0x18574` captures 12-byte anchor records into Slot 5 (`.REF`), followed by `C:0x3d0a6` smoothing/rebuild for Tap/MIDI (`tempo.rs::commit_unitor_learn`).
- **Slot 7 flags & trailing region**: Slot 7 `+0x1282` holds inverted bits for `NOTE Display` (bit 1), `Chord` audition (bit 2), and `Dynamic Mouse` (bit 5). `Slot 7 0x2E04..0x39BB` (3,000 bytes after the 1,000-byte macro table at `0x2A1C..0x2E03`) is unused zero-filled slack across 167/167 corpus files.
