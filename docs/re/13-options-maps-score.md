# 13 — Options, Maps, Notepad, Drum Map, Fittime, Playback Flags, Atari ST Charset & Score Symbols

Exact reverse-engineered specification and live Notator SL 3.21 verification for Loop 5 (`crates/son-parser/src/options.rs` and updates to `image.rs`, `song.rs`, `types.rs`, `view.rs`, `play.rs`, `score.rs`, `edit.rs`).

All addresses reference `CREATOR.RSC` (`C:`) and `NOTATOR.PRG` (`N:`). Every mutating routine and calculator path was verified with `0 content differences` against unmodified Notator SL 3.21 running in Hatari v2.6.1 with hardware Intel 5C060 EPLD dongle emulation.

---

## 1. Slot 7 (`SLOT_SETUP`) Persistent Sub-Blocks (`C:0x17cfc`)

Slot 7 begins with a 44-byte (`0x2C`) block header followed by a `0x39BC`-byte body (`SLOT7_BODY = 0x2C`).

| Body Offset | Size | Structure | Source |
|---|---|---|---|
| `+0x0000` | `0x000C` (12) | **Input Handling**: 3 ports (ST MIDI IN, Unitor 2, Unitor 3) x 4 bytes `[filter_mask: BE u16, param2: u8, param3: u8]` | `C:0x3d3c6`, `C:0x13754` |
| `+0x0958` | `0x0200` (512) | **Universal Maps 0..3**: 4 x 128-byte lookup tables | `C:0x2b920`, `C:0x33154` |
| `+0x0B58` | `0x0080` (128) | **Drum Map `out_note[0..128]`** — **shared with Universal Map 4** | `C:0x2b7d8`, `C:0x33154` |
| `+0x0BD8` | `0x007F` (127) | **Drum Map `attr[0..127]`**: bits 0..3 = notehead glyph (`0..15`), bits 4..5 = group (`0..3`) | `C:0x2b7d8` |
| `+0x0C57` | `0x0001` (1) | **Drum Map global flags** (bit 0, bit 1) — **clobbers `attr[127]`** | `C:0x2b8da` |
| `+0x0C58` | `0x0200` (512) | **Drum Map names**: 128 x 4-byte raw Atari ST strings (`~NO` at `C:0x49e25`: note `0` = `"    "`, `1..=127` = `"C#-2"`, `" D-2"`, ..., `" C0 "`, `" C3 "`, `" G8 "`) | `C:0x49e25`, `C:0x33624` |
| `+0x0E58` | `0x0400` (1024) | **Notepad**: 16 lines x 64 raw Atari ST bytes; `body[0x0E58] == '!'` triggers auto-open on load; `0x00` renders as `'_'` | `C:0x2bb64`, `C:0x16d92` |
| `+0x127C` | `0x0005` (5) | Display heights | `C:0x17cfc` |
| `+0x1282` | `0x0001` (1) | Slot 7 options bitfield (bits 0..5) | `C:0x17cfc` |
| `+0x1283` | `0x0001` (1) | Horizontal zoom index | `C:0x17cfc` |
| `+0x1284` | `0x0004` (4) | SMPTE bar offset (`BE u32`) | `C:0x17cfc` |
| `+0x1288` | `0x000A` (10) | Engine display block | `C:0x17cfc` |
| `+0x1D10` | `0x0100` (256) | Score Page Layout (Flag 6) | `C:0x17cfc` |
| `+0x1E10` | `0x0840` (2112) | Score Staff Definitions (Flag 7) | `C:0x17cfc` |
| `+0x2650` | `0x0160` (352) | Score Fonts | `C:0x17cfc` |
| `+0x27B0` | `0x0076` (118) | Score Font Styles | `C:0x17cfc` |
| `+0x2826` | `0x0016` (22) | **MIDI Meaning**: `[vel_offsets: i8; 9]` (`+0..8`), `[gate: u8; 2]` (`+0x10..0x11`), `flags` (`+0x14`), `init_sentinel = 2` (`+0x15`) | `C:0x3af3e`, `C:0x3b9ea` |

### Universal Map Edit Operations (`C:0x2b920..0x2b9f4`)
- `Invert` (`obj 0x0A`): initialize identity `0..127`, then for `i` in `0..128`, if `old[i] as i8` in `0..128`, set `out[old[i]] = i` (last `i` wins).
- `Reverse` (`obj 0x0B`): `out[i] = old[127 - i]`.
- `Initialize` (`obj 0x0C`): `out[i] = i`.
- `Smooth` (`obj 0x0D`): on `i in 1..127`, `out[i] = ((old[i-1] + 2*old[i] + old[i+1] + 2) >> 2)` using signed byte promotion.
- `SmoothPreserveExtrema` (`obj 0xD5`, right-click Smooth): same binomial filter, keeping strict local maxima (`prev < cur && next < cur`) and strict local minima (`prev > cur && next > cur`) unchanged.

### Input Handling Bit-0 Mirroring (`C:0x13754`, `N:0x1837c`/`N:0x17e9a`/`N:0x180b6`)
- On save/apply, `C:0x13754` mirrors bit 0 (Note Off) from bit 1 (Note On) on all 3 ports (`filter_mask & 2 != 0` sets bit 0, else clears bit 0).
- Live MIDI input ISRs bypass System Common & System Real-Time (`status > 0xF0`, `0xF1..=0xFF`) via `cmp.b #0xF0, D0b; bhi` before testing bit `(status >> 4) & 7` (`0x80..=0xF0`, bit 7 = `0xF0` SysEx only), and unconditionally drop CC `122..=127` (Channel Mode Messages).
- `.SON` header `0x329` controls live SysEx Thru (`0` = drop, non-zero = pass).

---

## 2. Song Header Flags, Track Display Params & Playback Parity

### `.SON` Header Fields
- `0x040` (`BE u16`, clamped `1..=2000`, default `50`): Global Score Scale.
- `0x042 + 4 * port` (`6 x BE u16`, ports `0..=5` = A..F): **Disable Arrange Transpose** 16-bit channel mask (`N:0x17b62`).
  - `N:0x14b22`: Checked **per-event** against final output channel `out_ch` (`0..=15`) for `NoteOn` (`0x90`) and `NoteOff` (`0x80`).
  - `N:0x14ab6`: **Polyphonic Aftertouch (`0xA0`) is ALWAYS transposed** regardless of `0x042`.
- `0x05A..0x05F`, `0x376` (bits `0, 1, 4`), `0x3E4..0x3EB`: Global Score Parameters (`C:0x2adbe`).
- `0x32B`:
  - bit 0 (`0x01`): `32 Track/Pattern`
  - bit 1 (`0x02`): Length/Time Display Mode
  - bit 2 (`0x04`): **`Delay in ms` (UI display ONLY!)** — `NOTATOR.PRG` NEVER reads `hdr 0x32B bit 2`. `trk_hdr + 0x10` is ALWAYS stored and played in file ticks. `C:0x38a4a` converts ticks to `0.1 ms` units for display: `tenths = (ticks * 31_250) / (bpm_100 / 10)` (or `999_999` if `bpm_100 == 0`), followed by `asr.l #1` when `hi_res_1536` is enabled.
  - bit 3 (`0x08`): Inverted engine flag (`1 - (N:0x1A0BC & 1)`)
  - bits 4..6: Engine/UI flags
  - bit 7 (`0x80`): MIDI Remote Control
- `0x32F` bit 0: `1/1536` High Resolution (`0` = 192 tpq, `1` = 384 tpq).
- `0x375` bits `0..3`: MIDI Clock TX OFF (inverted), MIDI Reset on Stop, Swap Mouse Buttons, Suppress Active Sensing (`0xFE`).
- `0x3F0` (`BE u32`): Precise Song Tempo (`BPM * 10000`, default `1_200_000` if `< 250_000`).

### Track Header Fields
- `+0x00` bit 1 (`0x02`): **Channel Filter** (`N:0x1464c..0x1467e`). When `trk_hdr[3] & 0x1F != 0`, channel events (`0x80..0xE0`) whose stored channel differs from `(trk_hdr[3] & 0x1F) - 1` are dropped. Bypassed when `channel == 0` (`*`) and NEVER applied to SysEx (`0xF0`).
- `+0x0B` bit 7 (`0x80`): Drum Map note names enabled (`C:0x1523a`).
- `+0x1F..=0x2B`: Track Display/Score Parameters (`C:0x2adbe`). On write, `C:0x2afe0`/`C:0x2b00a` clamp voice nibble `0x78 -> 0x70` (`15 -> 14`) on `+0x23`/`+0x24`, and clamp upper/lower transpose (`+0x28`/`+0x29`) to `-96..=96`.

---

## 3. `1/1536` High-Resolution Conversion (`C:0x159ba`)

1. When enabling (`false -> true`), abort if any track block in slots `3..0x650` (excluding Undo slot 2) has an event at position `>= 0x7FFFD`.
2. Write `hdr 0x32F = enable as u8`.
3. Scale `hdr 0x022` as **signed `i16`** (`C:0x1a91c` sign-extends `< 0x60` header words): double if `< 0x3FFF` when enabling; signed `/ 2` when disabling.
4. For every **allocated** track block in slots `2..0x650` (including Undo, Arrange, Tempo, Signature, pattern tracks, and allocated empty/ghost tracks — `C:0x1a8ee` checks allocation, not event count):
   - Scale every event's position around `0x1E00` (clamped `0..=0xFFFF0`), quant offset around `16` (reset to `16` if outside `0..=31`), and `P_PATT` (`status == 3`) extension end-position around `0x1E00`.
   - Always scale `trk_hdr + 0x10` Delay (`* 2` or `/ 2`), even when the track has 0 events.
5. Scale all 9 locator pairs (`i = 0..=8`, `hdr 0x388 + 4*i` left and `hdr 0x3B0 + 4*i` right) around `0x1E00` with `old_d5/new_d5` (`0x10`/`0x20`) and the `-0x1DFF` / `-1` right-locator bias (`C:0x15ad4..0x15b6c`).

---

## 4. Fittime Calculator (`C:0x2c824`, `C:0x2c52a`, `C:0x2c5b4`, `C:0x2c9f2`)

- **SMPTE Frame Rate**: Slot 5 (`SLOT_REF`) header byte `+0x05` (`0=24`, `1=25`, `2=30-drop`, `3=30`).
- **Rate Table (`C:0x468de`, scaled by `C:0x1596c`)**: `[1200, 1250, 1500, 1500]` in `1/768`, `[600, 625, 750, 750]` in `1/1536` (30-drop uses exact 1500/750).
- **Exact 68k Helpers**:
  - `fittime_div_10000(num, den)` (`C:0x2c52a`): two-stage base-100 truncating division (`q0*10000 + q1*100 + q2`).
  - `fittime_mul_div(a, b, c)` (`C:0x2c5b4`): `(a / c) * b + ((a % c) * b) / c`.
- **Mode 1 (`obj 0x0A`, `compute_end_tick`)**: `end_tick = start_tick + mul_div(smpte_subframes / 10, tempo_10000 / 10, rate * 50)`.
- **Mode 2 (`obj 0x08` / `0x04`, `compute_tempo`)**: Up to 500 iterations keeping `delta >= 1` (fallback to `ticks_per_bar`), `smpte_subframes >= 1`, `tempo_10000 = div_10000(delta * rate, smpte_subframes * 2)`, auto-adjusting `delta` or `smpte_subframes` until `250_000 <= tempo_10000 <= 2_500_000` (with `< 0xFE1FE` ceiling when doubling `delta`).
- **Commit Insert Tempo Event (`obj 0x0B`, `C:0x2c9f2`)**:
  - If `slot` does not exist, allocates it via `C:0x2ec92` (copies Slot 0 header via `C:0x313d6(0, slot)` and sets name to `"* New * \0"` from `C:0x467eb`).
  - Calls `C:0x31608(0x101, 0, slot)`, unpacking event 0 (or the `7F FF FF FF 00 00` end marker on a new track) without overwriting `*(0x4b11e)`, so the inserted `P_USER 1` inherits `ev[0].quant()` (`0` on an empty track).
  - Sets `data2 = (tempo_10000 % 100) & 0x7F` (sub-hundredth BPM), extension `[0xC0, 0x00, 0x00, 0x00, (tempo_10000 / 100) as BE u16]`, sorts the track, and advances `[start_tick, end_tick]` by `end_tick - start_tick`.
- **Commit Set Song Tempo (`obj 0x0C`, `C:0x2caca`)**: Writes `tempo_10000` (defaulting to `1_200_000` if `< 250_000`) to `hdr 0x3F0`.

---

## 5. Atari ST Charset, 7-Bit Extension Text Codec & Score Symbols

- **Atari ST `0x80..=0xFF`** (`ATARI_ST_HIGH`): Used for track names, pattern names, channel names, Notepad, and Drum Map note names (replacing lossy `b & 0x7F`).
- **14-Entry 7-Bit Table (`C:0x44770` / `C:0x4477e` / `C:0x4478c`)**: Bijectively maps `ü ä Ä å ø æ Å Ø ö Ç Ö Ü ß Æ` (`0x81, 0x84, 0x8E, 0x86, 0xB3, 0x91, 0x8F, 0xB2, 0x94, 0x80, 0x99, 0x9A, 0x9E, 0x92`) to single 7-bit control codes (`0x05, 0x06, 0x07, 0x09, 0x0C, 0x0D, 0x0E, 0x0F, 0x1A, 0x1B, 0x1C, 0x1D, 0x1E, 0x1F`). Used for Arrange names (`C:0x21700` / `C:0x21782`).
- **Full Score-Text Escape (`C:0x27e82` / `C:0x27f34` / `C:0x27ed4` / `C:0x27e40`)**: Score symbols (`P_USER 59/60/61/65`) encode the 14 European bytes as 1 byte via `EXT_7BIT_TABLE`, and ALL other 114 Atari ST `0x80..=0xFF` bytes as the 2-byte escape `[0x0A, byte & 0x7F]`. Matching `C:0x27f52..0x27f72` & `C:0x21700` verbatim: the 80-byte space-padded buffer scans backwards to last non-space index `d3`, increments `d3` when `d3 > 0 && buf[d3 - 1] == 0x0A`, emits `d3 / 6 + 1` records, and sets the last record's 3-bit `count` to `1 + last_non_space_index` (`1` if all spaces). On decode (`C:0x27ed4` + `C:0x27e40`), `C:0x21782` unpacks all 6 bytes of the last record before advancing by `count`, so when `raw` ends in an unpaired `0x0A` with `count < 6` (e.g. `"Café á"` written with `ext[2] = [0x0A, 0x20, ...], count = 1`), `event_text` reads `payload[count]` (`0x20`) to decode `0xA0` (`'á'`).
- **`P_USER 65` line kinds**. The editor groups 4 through 7 together (C:0x282a4..0x282f6). On the [printed page](score-image.md#slurs-and-lines) 0 and 1 are crescendo and decrescendo, 2 is a line, 3 is an ending, 4 and 5 carry open and filled arrows and 6 and 7 are plain lines.
- **Expanded Score & Engine `P_USER` Subtypes**: Added score symbol creation/listing for `56` (Repeat), `66` (Trill), `67` (Accent), `70..=72` (Spacing), `80..=85` (Clef/Key/Format), exported `score::SIGNATURE = 55` (managed via `edit::set_signatures` on Slot 15), and mapped remaining `edit::p_user_name` labels `5..=12` (RMG Fader/Knob), `16..=19` (HD Audio), `21..=23` (HuTouch), `25` (Switch DIN), `125..=127` (Wait / Wait Bytes).

---

## 6. Live Notator SL 3.21 Oracle Verification Summary

| Oracle Case | Input `.SON` | Result vs Live 3.21 | Content Hash (FNV-1a) |
|---|---|---|---|
| `set_hi_res_1536(false)` | `resave_ALEXA'S.SON` | **0 content differences** (83250 B) | `0xbf5ff8a713b3a44e` |
| `set_hi_res_1536(true)` round-trip | `ALEXA-768` | **0 content differences** (83250 B) | `0x460b477f61f7a0d0` |
| `set_hi_res_1536(true)` | `resave_POLYPHON.SON` | **0 content differences** (28852 B) | `0x404854d6ccad39a7` |
| Universal Map `Invert` | seeded `AUTOLOAD` | **0 content differences** (23342 B) | `0x8bbecbed2d72fb3c` |
| Universal Map `Reverse` | seeded `AUTOLOAD` | **0 content differences** (23342 B) | `0x0107391b0656a090` |
| Universal Map `Initialize` | seeded `AUTOLOAD` | **0 content differences** (23342 B) | `0x3cfcc9ebb678ed43` |
| Universal Map `Smooth` | seeded `AUTOLOAD` | **0 content differences** (23342 B) | `0x4a0f68bb47acc476` |
| Universal Map `SmoothPreserveExtrema` | seeded `AUTOLOAD` | **0 content differences** (23342 B) | `0x92025548b2ca3084` |
| Fittime `insert_tempo_event` (quant=`0x10`) | `resave_EXAMPLE.SON` slot 353 | **0 content differences** (64118 B) | `0xf4538971e0466a42` |
| Fittime `insert_tempo_event` (empty track, quant=`0x00`) | `resave_AUTOLOAD.SON` slot 32 | **0 content differences** (23404 B) | `0x84846f1c189ae0fc` |
| Fittime `insert_tempo_event` (quant=`0x0F`) | `resave_ALEXA'S.SON` slot 32 | **0 content differences** (83262 B) | `0xce1c0d9b55e4af55` |
| Fittime `set_song_tempo` | `resave_EXAMPLE.SON` | **0 content differences** (64106 B) | `0x628f900e975b390b` |
| Fittime `C:0x2c824` math (9 cases: `1/768` & `1/1536`, `0x0A`/`0x08`/`0x04`, `>250`, `<25`, `delta<1`) | `EXAMPLE` / `ALEXA'S` | **9/9 bit-exact match** | — |
