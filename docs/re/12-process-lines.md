# Process Data, Normalize, Process Note Attributes, and Lines (Notator SL 3.21)

Reverse-engineering specification of four `Functions` menu families in unmodified
C-Lab Notator SL 3.21 (`CREATOR.RSC` / `NOTATOR.PRG`), verified byte-for-byte
(`0 content differences` across 38 oracle runs) against live Notator SL 3.21
running in Hatari with 5C060 hardware dongle emulation.

Implemented in:
- `crates/son-parser/src/functions/process.rs`
- `crates/son-parser/src/functions/lines.rs`
- `crates/son-parser/src/quantize.rs` (`groove_track_range`)
- `crates/son-parser/tests/functions_process_lines.rs`

---

## 1. Process Data (`C:0x1a0e4` -> `C:0x2ed00` + `C:0x323ca`) & Normalize (`C:0x19f0e`)

### 1.1 Parameter Struct `C:0x4b92c` (54 bytes, big-endian)

Populated from the track header by `C:0x1a1ac(D0w = track, A0 = params)`:

| Offset | Type | Field | Track Header Source | Notes |
|---|---|---|---|---|
| `+0x00` | `i16` | `channel` | `hdr[0x03] & 0x1F` | If `0`, set to `1` and clear `+0x1E` |
| `+0x02` | `i16` | `quantize_idx` | `min(hdr[0x04], 10)` | Index into `DAT_00043690` |
| `+0x04` | `i16` | `transpose` | `hdr[0x05]` (`i8`) | Semitones (`-96..+96`) |
| `+0x06` | `i16` | `velocity_off` | `hdr[0x06]` (`i8`) | Velocity offset (`-127..+127`) |
| `+0x08` | `i16` | `compress` | `hdr[0x07]` (`i8`) | Dynamics (`-2..+4`) |
| `+0x0A` | `i16` | `key_lowest` | `hdr[0x09]` (`u8`) | Lowest key (`0..127`) |
| `+0x0C` | `i16` | `key_highest` | `hdr[0x0A]` (`u8`) | If `0`, clear `+0x28` |
| `+0x0E` | `i32` | `delay` | `hdr[0x10..0x12]` (`i16`) | Ticks (`-32000..+32000`) |
| `+0x12` | `i32` | `range_start` | preserved | Relative to Bar 1 (`+0x1E00`) |
| `+0x16` | `i32` | `range_end` | preserved | Relative to Bar 1 (`+0x1E00`) |
| `+0x1A` | `i16` | `cresc_start` | preserved | `1..127` |
| `+0x1C` | `i16` | `cresc_end` | preserved | `1..127` |
| `+0x1E..+0x32` | `u16[11]` | enable flags | preserved | `ch, q, tr, vel, comp, kr, delay, range, cresc, subtick_reset, groove` |
| `+0x34` | `i16` | `groove` | `hdr[0x08]` (`i8`) | `-18..-1` built-in, `1..16` user, `0` off |

### 1.2 Core Worker `C:0x2ed00(D0w = track, A0 = params)`

1. **Zero-value auto-disables** (`C:0x2ed28..0x2eda4`): clears enable words in
   place whenever `delay == 0`, `transpose == 0`, `compress == 0`,
   `velocity_off == 0`, `key_highest == 0`, or `channel <= 0`.
2. **Pass 1 — Three-pass octave-wrapping Transpose (`C:0x22fb4`)**:
   - Scans note-ons in `[start, end)` (or `[0, 0xFFFFF)`) with `1 <= pitch <= 126`
     to find `max_pitch`, shifts all matching note-ons (and their `trap #8 0x1d`
     paired note-offs) up by `0x7E - max_pitch` wrapping into `1..=126` by
     `±12`, then shifts by `transpose - (0x7E - max_pitch)`.
3. **Pass 2 — Forward scan over main events (`C:0x2eed8..0x2f0f8`)**:
   - **Quantize** (`C:0x2ef0e..0x2efa8` -> `C:0x30f6e`): reads `DAT_00043690[q]`
     (doubled in `1/1536` mode), halves `grid` when `grid > 0xC0` (`384 -> 192`
     for `1/4` in `1/1536` mode!), supports all 6 global `*(0x4b856)` modes
     (`MusicalI`, `MusicalII` with carry clamped to `±grid/4`, `Capture` using
     song header `0x32D`/`0x32E` without carry, `OnAndOff`, `On`, `All`).
   - **Crescendo** (`C:0x2efa8..0x2f05e`): for `0x90` note-ons with
     `1 <= pitch <= 126`:
     - Ranged (`en_range && span > 0`): `frac = ((pos - start) * 500) / span`,
       `vel = clamp(cresc_start + (frac * (cresc_end - cresc_start)) / 500, 1, 127)`.
     - Unranged: steps `cresc_cur` by `sign(cresc_end - cresc_start)` per note,
       clamped to `[min, max]`, writing directly to unpacked `*(0x4b116)`
       without clamping to `1..=127` (so `cresc_cur == 0` causes `C:0x2f09c` to
       skip `C:0x2f14a` and leave that note unmodified). In the dialog wrapper
       `C:0x1a0e4`, `C:0x1a1ac` resets `(cresc_start, cresc_end)` to `(1, 127)`
       whenever either is `<= 0`.
   - **Yamaha SysEx channel quirk (`C:0x2f05e..0x2f082`)**: for `0xF0` with
     `data1 == 0x43`, unconditionally writes `data2 = (data2 & 0x70) + *(0x4bce0)`
     (without checking `en_channel`; in a fresh session `*(0x4bce0) == 0`), and
     skips `C:0x2f14a` for all `0xF0` events.
   - **Per-event transform (`C:0x2f14a`)**: runs on events with `status > 0x90`,
     and on `0x90` note-ons followed by their `trap #8 0x1d` paired note-off
     (unpaired `0x80` note-offs and non-MIDI events `< 0x90` are skipped):
     1. `delay`: `pos = clamp(pos + delay, 0, 0xFFFF0)`.
     2. `channel`: sets low nibble to `(channel - 1) & 0x0F`.
     3. `key_range`: for `0x90` note-ons and `0xA0` poly pressure, deletes
        events with `pitch < key_lowest || pitch > key_highest` via `C:0x2f78c`.
        **3.21 channel + key-range quirk**: because step 2 (`en_channel`)
        already overwrote `*(0x4b10e)`'s channel nibble before `C:0x2f1d4`
        calls `C:0x2f78c`, `C:0x2f78c`'s nested `trap #8 0x1d` searches for a
        note-off on the **new** channel; if `en_channel` changed the channel,
        the original channel's note-off is not deleted, and `C:0x2f0c0..0x2f0e6`
        subsequently restores the original channel/pitch, finds that orphaned
        note-off, and runs `C:0x2f14a` on it.
     4. `compress` (`C:0x2f24a`): `0x90` note-ons with `1 <= pitch <= 126`:
        `-2: 4v-192`, `-1: 2v-64`, `+1: (v>>1)+32`, `+2: (v>>2)+48`,
        `+3: (v>>3)+56`, `+4: 64`, clamped to `1..=127`.
     5. `velocity_off`: `0x80` or `0x90` with `vel != 0` and `1 <= pitch <= 126`:
        `clamp(vel + velocity_off, 1, 127)`.
     6. `en_subtick_reset` (`+0x30`, Shift held): sets 5-bit quantize memory
        `*(0x4b11e)` to `0x10` (`F_NONE`).
4. **Post-pass**: compacts deleted records (`trap #8 0x22`) and sorts
   (`trap #8 0x1e`).
5. **Dialog wrapper `C:0x1a0e4`**: snapshots undo (`C:0x1e4cc`), calls
   `C:0x2ed00`, renames `*`-prefixed track to `"*Process"`, and if `en_groove`
   runs `C:0x323ca(track | (en_range ? 0x1000 : 0), groove, start, end)`.
   When `groove == 0` without range, `C:0x323ca` calls `C:0x30b62`, which uses
   the global quantize mode `*(C:0x4b856)`. When ranged, `C:0x31f58` skips
   notes with `raw_pos < start` at the top of the loop while `C:0x320c4` checks
   `post_groove_pos >= end` at the bottom of the loop. Unlike `Normalize`,
   `Process Data` never resets track header parameters (except `C:0x323ca`
   writes `hdr[0x04] = 10` when `!en_range && groove != 0`).

### 1.3 Normalize (`C:0x19f0e(D0w = track, D1w = other_or_neg2)`)

- Calls `C:0x1a1ac`, enables `channel`, `transpose`, `velocity`, `compress`,
  `key_range`, `delay` (no quantize/range/crescendo/subtick/groove).
- **Standalone (`D1w = -2`)**: calls `C:0x1e4cc` (undo), runs `C:0x2ed00`,
  **keeps `hdr[0x03]` intact**, zeroes `hdr[0x05..=0x07]`, `hdr[0x09..=0x0A]`,
  `hdr[0x10..=0x11]`, and renames `*`-prefixed tracks to `"*Normal "`.
- **Diff-normalize (`D1w >= 0`, used before track merge)**: skips undo and
  rename, clears any enable flag where `track` and `other` have identical
  header values at offsets `0x03, 0x05, 0x06, 0x07, 0x10`, and clears
  `hdr[0x03] &= 0xE0` (preserving port/flag bits) when channel differed.

---

## 2. Process Note Attributes (`C:0x3afec` -> `C:0x3b092`)

- Struct at `C:0x4bf42` (62 bytes): 5 filters (`Channel Equal`, `Pitch`
  All/Equal/Inside/Outside with `Any Octave` (`+0x25`) on Equal, `Velocity`
  All/Equal/Inside/Outside, `Position` All/Equal/Inside/Outside, `Length`
  All/Equal/Inside/Outside where orphan note-ons evaluate with `len = tick`)
  and 10 independently enabled attributes (`+0x19..+0x22`) writing bitfields
  into note extension record 0 (`A4[0..=4]`, `D2 = 6`):
  - Attr #1 (`+0x05`, `-2..+2`): `0` or `v + 3` -> `payload[0]` bits `2..0`
  - Attr #2 (`+0x06`, `0 | 8`): `payload[0]` bit `3`
  - Attr #3 (`+0x07`, `0/0x20/0x40/0x60`): `payload[4]` bits `6..5`
  - Attr #4 (`+0x08`, `-16..+15`): `0` or `(v + 0x10) & 0x1F` (`-16 -> 0x00`) -> `payload[4]` bits `4..0`
  - Attr #5 (`+0x09`, `0 | 0x10`): `payload[1]` bit `4`
  - Attr #6 (`+0x0A`, `0/0x20/0x40`): `payload[1]` bits `6..5`
  - Attr #7 (`+0x0B`, `0/4/8/0x0C`): `payload[3]` bits `3..2`
  - Attr #8 (`+0x0C`, `0..13`): `payload[1]` bits `3..0`
  - Attr #9 (`+0x0D`, raw `0xF9..0xFB` adjusted `+7 -> 0..2`): `payload[2]` bits `5..4`
  - Attr #10 (`+0x0E`, raw `0xC7..0xD1` adjusted `-0xC7 -> 0..10`): `payload[2]` bits `3..0`
- **No undo, no track rename, no sort** — only `trap #8 0x22` compaction.
- When **no enabled attribute is non-zero** (`D4b == 0`): never allocates new
  extension records, and if a note has a **single** extension record whose 6
  payload bytes all become `0`, deletes it (`0x7F00`). Notes with multi-record
  extension chains (`ext.len() > 1`) preserve `ext[0]`.

---

## 3. Lines Functions (`C:0x3cab0`, `C:0x14d08`, `C:0x14d5a`, `C:0x3cae4`)

### 3.1 Core Single Pass `C:0x3cae4(D0w = track, D1w = mode, D2w = chan_mode)`

- `mode == 2` (**LOW**): sets `*(N:0x1a11e) = 0` so `trap #8 0x1e` sorts
  same-tick note-ons by **ascending pitch** (lowest first).
- `mode == 3` (**HIGH**): sets `*(N:0x1a11e) = 1` so `trap #8 0x1e` sorts
  same-tick note-ons by **descending pitch** (highest first).
- Scans forward maintaining `guard_tick` (initially `0`): for each note-on at
  `pos >= guard_tick` with a matching `trap #8 0x1d` note-off at `off_tick`,
  checks (`C:0x3c8dc`) whether another note-on exists strictly before
  `off_tick` (in channel mode, only MIDI Channel 1 / `0x90` notes are
  considered). If overlapping, the note belongs to the extracted line and
  `guard_tick` advances to `off_tick`.
- **Two confirmed 3.21 quirks**:
  1. **Note-off retention in Extract mode (`C:0x3cc38..0x3cc42`)**: `C:0x2e818`
     calls `trap #8 0x1d` (unpacking the note-off into `0x4b10e`/`0x4b116`) and
     restores `*(0x4b2c0)` back to the note-on **without re-unpacking it**.
     When `C:0x3cc42` next calls `C:0x2f78c`, it sees the unpacked note-off,
     skips deleting the note-off, and deletes **only the note-on** (leaving the
     matching note-off behind in the source track).
  2. **`Lines to Channels` pass-1 no-op (`C:0x14d5a..0x14d86`)**: loops
     `D7w = 1..=16` calling `C:0x3cae4(track, mode, D7w)`. Channel mode only
     inspects `0x90` (Ch 1) notes and rewrites them to 0-based channel
     `D7w - 1`. Pass 1 rewrites Ch 1 -> Ch 1 (no-op), so extracted lines land
     on **MIDI Channels 2..16**, the final remaining monophonic line stays on
     **MIDI Channel 1**, and notes already on Channels 2..16 are untouched.
- On exit, restores `*(N:0x1a11e) = 0` and re-sorts (`trap #8 0x1e`). In
  extract mode, `C:0x2e818` emits only the 6-byte lead of extracted note-offs
  (dropping any extensions attached to the note-off), commits extracted events
  to `dest` (`C:0x3ca44`, starting from `slot0`'s header via `trap #8 0x0b`),
  copies header & `strcpy` name from `track` to `dest` (`C:0x313d6` +
  `C:0x4239e`), renames `*`-prefixed destinations to `"*Ex Line"`, compacts
  `track`, and places a loop marker on `dest` (`C:0x195aa`).

### 3.2 Menu Wrappers

- **`Extract One Line` (`0x43`, `C:0x3cab0`)**: undo snapshot + one
  `C:0x3cae4(track, mode, 0)` pass.
- **`Extract All Lines` (`0x44`, `C:0x14d08`)**: undo snapshot + up to 16
  `C:0x3cae4(track, mode, 0)` passes + copies final remaining track verbatim
  (`C:0x2e256`, no `"*Ex Line"` rename) to next free slot + hard-deletes
  `track` (`C:0x12096` / `trap #8 0x28`).
- **`Lines to Channels` (`0x45`, `C:0x14d5a`)**: undo snapshot + `ch = 1..=16`
  loop calling `C:0x3cae4(track, mode, ch)` until no overlaps remain.
