# File Menu Operations and Standard MIDI File I/O (Notator SL 3.21)

Reverse-engineered from `CREATOR.RSC` (`FUN_00014792` File menu, title `4`) and
`NOTATOR.PRG` (`trap #8` engine) and cross-verified byte-for-byte against live
unmodified Notator SL 3.21 under Hatari + 5C060 dongle emulation.

Implemented in:
- `crates/son-parser/src/file_ops.rs`
- `crates/son-parser/src/midi_import.rs`
- `crates/son-parser/src/midi_export.rs` (`export_pattern_to_midi_321`)

---

## 1. Creation & Reset Operations

### `New Song` (`C:0x13bb2` + `trap #8 0x0d` -> `N:0x16576` + `C:0x185f2` + `C:0x13fa4`)
Produces an exact **23,292-byte (`0x5AFC`)** `.SON` image:
- **Header (`0x000..0x3FF`)**: magic `0x3B9E`, `0x650` slots, 120 BPM (`0x06=120`,
  `0x3F0=1_200_000`), 4/4 (`0x1C=4`, `0x1E=0`, `0x20=4`, `0x22=0x0300`),
  `0x10..0x17 = [5, 5, 5, 5]`, `0x1A = 0x00FF`, `0x40 = 50`, `0x5A = 0x3315`,
  65×9-byte port labels at `0x64..0x2AD` (`"original\0"`, 16×`"        \0"`,
  48×`"* ExPort\0"`), active pattern `0x326 = 1`, `0x329 = 1`, `0x32C = 7`,
  `0x32D = 24`, refresh defaults at `0x330..0x36F`, 8 locator pairs
  (`0x1DF0 + 0xC00*i` / `0x29EF + 0xC00*i`), `0x3E4 = 0x00000C00`,
  `0x3E8 = 0x01000F04`, `0x3F6..0x3F7 = [1, 3]`.
  (Note: `header[0x3C]` remains `0` on `New Song` and is set to `50` on reload
  by the score start-up `FTN 0x18558`.)
- **Blocks in heap order**:
  1. **Slot 0** (`0x1D40`, `0x32`B): empty template (`ch=1`, `quant=0x0A`,
     `hdr[0x20..0x2C] = [9C,22,20,39,38,00,80,21,00,00,02,23]`).
  2. **Pattern 0 (`0x10..0x1F`)** (`0x1D72`, 16×`0x32`B): channels 1..16, slots
     `0x11..0x1C` named `"********"`, `"  THIS  "`, `"PATTERN "`, `" SERVES "`,
     `"  AS    "`, `" MODEL  "`, `"FOR THE "`, `"  16    "`, `"CHANNELS"`,
     `" AND AS "`, `"STOPMARK"`, `"********"`.
  3. **Slot 3 Arrange** (`0x2092`, `0x4A`B): bar-1 Pattern 1 entry (`C:0x2145c`).
  4. **Slot 7 Setup** (`0x20DC`, `0x39EE`B): matches `data/setup_321.bin`.
  5. **Slot 1 Sentinel** (`0x5ACA`, `0x32`B): copy of Slot 0 template.
  - **Slot 15** (signature track) is **not** allocated.

### `New Pattern` (`C:0x15416` + `C:0x101c2`)
- Rejects Pattern 0 (`C:0x15470`).
- Even in 32-track mode (`0x4B7B4 == 31`), clears **only 16 tracks**: if
  `active_track >= 16` and `pattern < 99`, clears `pattern + 1`, else `pattern`.
- Loops **downward** (`start+15` down to `start`) calling `C:0x1475e`
  (`trap #8 0x19`, delete **with Undo**), leaving the lowest cleared non-empty
  track in Slot 2 (`SLOT_UNDO`) with `header[0x24]` set to its slot.
- Does **not** clear the pattern name in Slot 7.

### `New Arrange` (`C:0x14a40` -> `trap #8 0x19(3)` + `C:0x20fa8`)
- Moves previous Slot 3 to Undo (`SLOT_UNDO`, `header[0x24] = 3`).
- Allocates fresh Slot 3 inheriting Slot 0's header and inserts bar-1 Pattern 1
  (`C:0x2145c`). Because `trap #8 0x21` (`N:0x14f58`) uses `cmpa.l A0,A2; bcc`
  when shifting up by 24 bytes, it copies `slot3.header[0x2A..0x2C]` into
  `ext[2][4..6]`, which `C:0x216c0` preserves across `"n: "` packing.
- Leaves `header[0x324]` (Arrange on/off) untouched.

---

## 2. Partial File Formats (`.ARR`, `.SEQ`, `.PAT`)

None of `.ARR`, `.SEQ`, or `.PAT` have a file magic header, length prefix, or
checksum; all values are Motorola 68k big-endian.

- **`.ARR` (`C:0x18be2` / `C:0x18bb2`)**: Raw Slot 3 dump (`0x2C` hdr + 24B
  4-record entries + 6B sentinel). Load (`C:0x19422(3)`) upgrades legacy `0x20`
  headers (`C:0x18a5e` -> `C:0x1456e` display defaults at `0x20..0x27`), clears
  word `hdr[0x1E..0x20]` (`C:0x1ab52`), trims trailing bytes past sentinel
  (`C:0x1815e`), validates `status == 3 && ext.len() == 3` (`C:0x182d8`), and
  commits even 0-event / all-repaired blocks via `trap #8 0x0b(3)` (previous
  Slot 3 -> Undo).
- **`.SEQ` (`C:0x1921a` / `C:0x19400`)**: Raw single track slot (`0x2C + 6N + 6`
  bytes). Load rejects Pattern 0 (`C:0x14980`), upgrades `0x20` headers with
  `C:0x1456e`, clears `hdr[0x1E..0x20]`, and commits (including 0-event blocks)
  via `trap #8 0x0b(slot)` without sorting.
- **`.PAT` (`C:0x1902e` / `C:0x18ece`)**: Raw Slot 1 dump of **only** tracks
  `0..16` (never tracks 17..32). For each occupied track `idx ∈ 0..15`
  (including 0-event ghost tracks):
  1. Delimiter record: `status=0, d1=0x45, tick=0x0FFFFE, d2=idx`.
  2. Spacer continuation record (1×6B, ignored on load).
  3. 8 continuation records (48B) with raw 44B track header memcpy'd over `0..43`.
  4. Raw track events (0-count extensions repacked via `N:0x18f86`).
  - Ends with `tick=0x0FFFFF` record (which also terminates `C:0x1838e`).
  - Load updates Slot 7 pattern name (`0x2C + 0x100 + pat*8`, truncated at `'.'`),
    **skips already-occupied destination slots without overwriting**, preserves
    ghost pointers verbatim without remapping, leaves Undo untouched and does not
    sort. Zero-event (ghost) tracks are allocated via `C:0x313d6(1,0)` +
    `C:0x2ec92` (`"* New * \0"` + `strcpy` of saved name) + `slot0[0x14]=0`,
    updating Slot 0's non-name header fields to the last ghost track's header
    (`C:0x31aac..0x31b08`).

---

## 3. Standard MIDI File Import & Export (`.MID`)

### Import (`C:0x3f328` -> `C:0x3f3d2` -> `C:0x3f55c`)
- Accepts SMF Format 0 and Format 1; rejects Format ≥ 2 and SMPTE (`division < 0`).
- Does **not** split Format 0 tracks by channel.
- Resets Slot 0 and Slot 1 via `C:0x144de(-99, 1/0, 0)` (43-byte zero loop
  preserving `header[0x2B]`).
- Timestamp scaling: `((abs_smf * notator_ppqn) / file_ppqn) + 0x1E00` using
  unsigned truncating division (`notator_ppqn = 384` in 1/1536 mode else `192`).
- Places each non-empty `MTrk` into the next free slot from `track_slot(pat, 0)`;
  empty conductor tracks leave the slot free for the next `MTrk`. Never touches
  Slot 15 or Undo; never sorts.
- Meta handling:
  - `0x20`: `slot1.hdr[3] = ch + 1`.
  - `0x03` / `0x01,0x02,0x05,0x06,0x07`: first unnamed sets track name (8B via
    persistent 500B `meta_buf` + `strcpy`, default `"*MIDIFIL"`), emits `0x70`
    `d1=0x3C` (Text) or `0x3D` (Lyric) + attr ext `[0x40,0x4C,0,0,0,0]` + 6B text
    chunks if `len > 8` or already named (subsequent `0x03` ignored).
  - `0x51`: `bpm = clamp_i16((60_000_000 / us) as i16, 25, 250)`; 1st ->
    `params[0x3F0] = bpm * 10000`, subsequent -> in-track `0x70`/`0x78 d1=1`
    event (writing shared engine register `E[0..3]`).
  - All channel messages, 2nd+ Tempo, Text/Lyric, and SysEx share the single
    6-word unpacked engine register array `E[0..6]` (`*0x4b10e`), persisting
    across tracks with only `E[0] = 0x80` reset per `MTrk`.
  - `0x58`: 1st -> `params[0x1C] = nn`, `params[0x1E] = (dd==3?2 : dd==4?4 : 0)`;
    subsequent ignored.
  - `0x59` and `0xF7` SysEx escape: ignored/skipped.
  - `0xF0` SysEx: requires `len >= 3`, strips terminating `>= 0x80` (`0xF7`).

### Export (`C:0x3fa64` -> `C:0x3fbd2`)
- Scans only the 16 tracks of the active pattern with ≥ 1 event (`C:0x2fb96`).
- Writes **Format 0** (1 track, no conductor) if 1 non-empty track, else
  **Format 1** with fixed 19-byte conductor track (`FF 58 04`, `FF 51 03` using
  `600_000_000 / (params[0x3F0] / 1000)`, `FF 2F 00`).
- Per track: `FF 20 01 <ch-1>` when `(hdr[3] & 0x1F) != 0`, `FF 01 08 <name>`,
  raw unbaked MIDI events (no running status), SysEx `F0..F7`, in-track `0x70`
  Tempo (`FF 51`), Text (`FF 01`), and Lyric (`FF 05`, decoded via `C:0x27ed4` /
  `DAT_0004478c`).
