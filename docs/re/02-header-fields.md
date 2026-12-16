# `.SON` parameter header (0x000–0x3FF) — field map

Notator SL 3.21. Supersedes the header section of `docs/SON_FORMAT.md`.
Read `FINDINGS.md` first for the binaries and the song memory model.

Addresses are Ghidra addresses. `C:` = `CREATOR.RSC` (the application),
`E:` = `NOTATOR.PRG` (real-time engine), `F:` = `NOTATOR.FTN` (score module).
Corpus numbers come from `tools/re/son_header_stats.py`
(133 `.SON` files found, 117 unique valid; 5 rejected: one 0-byte file and four
1024-byte files that are pure 0xE5 filler from unreadable floppy sectors;
emulator scratch copies under `st/hatari_work/` are excluded).

Confidence tags:

- **CONFIRMED** — a code path reads/writes the field and its meaning is tied to a
  UI label (RSC object / menu entry / alert text) or to unambiguous behaviour.
- **INFERRED** — accessed by code, meaning deduced from context or partially.
- **UNKNOWN** — no accessor found in any of the three binaries.

Byte totals (`son_header_stats.py --coverage`) are **848 CONFIRMED,
67 INFERRED, 109 UNKNOWN** of 1024. All 109 remaining unknown bytes
are constant in the original sample. The word at 0x032 that varied
in eleven files is Alt+F6.

## 1. How the header is accessed

| Mechanism | Where | Notes |
|---|---|---|
| Getter `C:0x1a91c` (D0 = offset) | 138 call sites | offset < 0x60 → sign-extended word; 0x60–0x378 → sign-extended byte; ≥ 0x379 → long |
| Setter `C:0x1a962` (D0 = offset, D1 = value) | 65 call sites | same width rule |
| Trap #8 function 0x14 (`E:0x13e60`) → `song_base + offset` | `C:` 12 sites, `F:` 6 sites | used when a dialog or string routine wants a pointer: offsets 0x42, 0x64 (+9·n), 0x32A, 0x330, 0x3E0, 0x3EF, 0x3F4, 0x5A |
| Song base passed whole as dialog data | `C:0x1a4f0`, `C:0x2ae8c` | dialog field tables then carry header offsets (0x22; 0x40, 0x5A, 0x5B, 0x376) |
| Engine direct `(d16,An)` off `E:0x1a19a` | 41 references | offsets 0x08, 0x0A, 0x10–0x1A, 0x22, 0x24, 0x42+4p, 0x324, 0x329, 0x375, 0x388, 0x3B0, 0x3D8, 0x3F0 |
| Score module getter `F:0x1173a` / setter `F:0x116fe` | 36 / 6 sites | same scheme with the older limits 0x5C / 0x378; offsets 0x1C, 0x1E, 0x20, 0x3C, 0x3E, 0x40, 0x376 |

**The globals at `C:0x4b0f2–0x4b354` are *not* pointers into the song header.**
They are initialised in `C:0x401e6` from trap #8 calls and point into the
engine's variable blocks (block 0x0E → `C:0x4b29c–0x4b354`, block 0x11 →
`C:0x4b0f2–0x4b162`, block 0x12 → `C:0x4b190–0x4b298`). Only `*(0x4b2ac)` holds
the song base. Header fields reach those engine variables through two
functions:

- `C:0x13fa4` (+ `C:0x13510`, `C:0x136f6`) — *distribute*: header → engine
  variables / menu check marks, run after load and after New Song.
- `C:0x13d76` — *collect*: engine variables → header, run before save.

`C:0x143c4` / `C:0x1447c` write the New-Song defaults; `E:0x13f12` is the
engine's own header initialiser (clears all 0x400 bytes first).

Two tables make most of the UI binding mechanical:

- **Main-screen parameter boxes**, `C:0x434c2`, 14-byte records
  `{object, offset, min, max, step, format, bytes}` (used by `C:0x17124`,
  `C:0x12e8e`). Records 16–30 are header fields; the object numbers index
  tree 0 of `SUP16.RSC` (the main screen).
- **Dialog field tables**, 14-byte records
  `{object, data offset, min, max, multiplier, format, size}` consumed by the
  generic dialog runner `C:0x339b2` / `C:0x339e6`; a multiplier > 1 means the
  value lives in a bit-field (`value × multiplier`).

Menu check marks are set by `C:0x15876` (D0 = state, D1 = item index in tree 0
of `CR3.RSC`).

## 2. Field table

Sizes: w = big-endian 16-bit, b = byte, l = big-endian 32-bit. "Default" is the
New-Song value; AUTOLOAD.SON agrees unless noted.

### 2.1 Words 0x000–0x05F

| Off | Size | Field | Range / default | Evidence | Conf. |
|---|---|---|---|---|---|
| 0x000 | w | **File magic `0x3B9E`.** Stamped by Save (`C:0x197fe`). Load computes `0x3B9D + valid(serial@0x3DC)` and requires equality with this word (`C:0x1994a`, `C:0x19aae–0x19ad4`; AUTOLOAD path `C:0x19c44–0x19cc4`). The engine's in-memory initial value is 0x0103 (`E:0x13f2a`) and never reaches disk. | 0x3B9E in 117/117 | code + corpus | CONFIRMED |
| 0x002 | w | **Program-copy serial, short part.** Save copies the word at engine block 0x0E +0x3E (`E:0x1a1d8`) here (`C:0x196e6–0x196f6`). That word is constant data inside NOTATOR.PRG (raw bytes at `E:0x1a1d6`: `00 00 00 03 00 00 DE 32`, i.e. 0x0003 / 0x0000DE32 in this copy). Engine in-memory default 0x1267 (`E:0x13f36`). Not used by playback. | 0003(56) 107D(39) 261D(18) 2B67(2) 2713(1) 4A69(1); 1:1 with 0x3DC | code + corpus | CONFIRMED |
| 0x004 | w | **Track-pointer table size = 0x0650** (1616 slots at 0x400). Written by `E:0x13f42`; the engine uses the literal 0x650 everywhere else. | 0x0650 always | `E:0x13f3e`, `E:0x13eac` | CONFIRMED |
| 0x006 | w | **Legacy integer tempo (BPM).** Only *read* when the long at 0x3F0 is < 250000: then `0x3F0 := word × 10000` (`C:0x18604–0x18636`). 3.21 writes it only as the New-Song default 120 (`C:0x143d6`, `E:0x13f4e`), so in 3.x files it is stale (75 of 99 files with a valid 0x3F0 disagree with it). | 57–149; default 120 | code + corpus | CONFIRMED |
| 0x008 | w | **SyncDELAY.** Parameter-box record 17 binds main-screen object 11 (value box under the "SyncDELAY" label) to offset 8, range −999…9999, 2 bytes, same display format as the track DELAY box. Engine copies it to its delay counter (`E:0x17682` → `E:0x1a054`). | 0 in all files | `C:0x434c2[17]`, `E:0x17682` | INFERRED |
| 0x00A | w | Cleared by engine init together with 0x008 (`E:0x13fb6`). No reader found. | 0 always | — | UNKNOWN |
| 0x00C | w×2 | 0x00C and 0x00E explicitly zeroed by engine init (`E:0x13f56`, `E:0x13f62`). No reader found. | 0 always | — | UNKNOWN |
| 0x010 | w×4 | Four words initialised to 5 (`E:0x13f86–0x13f98`). No reader found. | 5,5,5,5 always | — | UNKNOWN |
| 0x018 | w | Initialised to 0 (`E:0x13f9e`). No reader found. | 0 always | — | UNKNOWN |
| 0x01A | w | Initialised to 0x00FF (`E:0x13fa4`). No reader found. | 0x00FF always | — | UNKNOWN |
| 0x01C | w | **Time signature numerator.** Main-screen SIGNATURE box (object 24), range 1–99. Exported as `nn` of the MIDI-file `FF 58` meta (`C:0x3fc6e`). | 3,4,6,7,8,9,16; default 4 | `C:0x434c2[21]`, `C:0x143e0`, `C:0x1bfbc`, `F:0x201d4` | CONFIRMED |
| 0x01E | w | **Time signature denominator index**, range 0–8 (object 25). Beat lengths at 192 PPQN are 192, 128, 96, 64, 48, 32, 24, 16 and 384 ticks (`C:0x436ba[idx]`). Denominators are 4, 6, 8, 12, 16, 24, 32, 48 and 2 respectively. 3.21 loads all nine codes. The main box cycles through the five even codes in each direction. See [meter captures](../../tools/oracle/321.md#opening-meter-and-count-in). | 0(107) 2(7) 4(3); default 0 | `C:0x434c2[22]`, `C:0x135e0`, `C:0x3fc78` | CONFIRMED |
| 0x020 | w | **FORMAT** (main-screen "FORMAT 1/…" box, object 21): display/step resolution index 0–9. Tick length = `C:0x43690[idx]` = 192,128,96,64,48,32,24,16,12,8 → 1/4,1/6,1/8,1/12,1/16,1/24,1/32,1/48,1/64,1/96. | 2–6; default 4 (1/16) | `C:0x434c2[20]`, `C:0x135f8`, `C:0x143f4` | CONFIRMED |
| 0x022 | w | **Count-In length in ticks** (Options → Count-In dialog, `SUP16` tree 9, position-formatted field, max 0x7FFF). Engine subtracts it from the start position (`E:0x15f2e`, `E:0x170d8`). 768 ticks = one 4/4 bar. | 0, 0x180, 0x240, 0x2A0, 0x300(97), 0x360, 0x600(10); default 0x300 | `C:0x4411c`, `C:0x1a4f0`, `E:0x13faa` | CONFIRMED |
| 0x024 | w | **Undo bookkeeping:** track-slot index whose previous contents sit in the undo buffer (slot 2). The engine swaps pointer-table entries `[this]` ↔ `[2]` on UNDO (`E:0x17086–0x170ac`) and records the slot when recording starts (`E:0x150a6`). | 82 distinct, 0–0x420; AUTOLOAD 0x30 | engine + `C:0x2e2ee–0x2e322` | INFERRED |
| 0x026 | w | No accessor found. | 0 always | — | UNKNOWN |
| 0x028 | w×10 | **Mute groups for tracks 1–16.** Alt+F1 to Alt+F10 recall, add Shift to store. Bit 0 is track 1. The F6 word at 0x032 is 0xFFFC in eleven files, leaving tracks 1 and 2 on. | Other words all 0 | `C:0x124a0`, `C:0x124f4` | CONFIRMED |
| 0x03C | w | **Score window vertical offset (primary).** Read into the score module's scroll variable on entry (`F:0x1999a`, `F:0x28574`; values below the minimum are replaced by 50) and written back when the stave is dragged (`F:0x19874`, `F:0x1990e`). | 0(55) 0x32(39) 0x35(9) … 0xC2 | score module only | INFERRED |
| 0x03E | w | **Score window vertical offset (secondary view)** — sibling of 0x03C, written in the branch taken for "no single stave selected" (`F:0x1989c`), read at `F:0x199aa`. | 0(110), 7–0xC8 | score module only | INFERRED |
| 0x040 | w | **Notation "Minimum Distance"** (Global Display Parameters dialog, `CR3` tree 15 object 4), 1–2000. Post-load fix-up: 0 → 50 (`C:0x141f2`). | 0 (18 old files), 0x1B–0x4B; default 50 | `C:0x44f8a[0]`, `C:0x2ae8c`, `F:0x2855c` | CONFIRMED |
| 0x042 + 4·p | w ×6 | **"Disable Arrange Transpose (Channels)"** — one 16-bit channel mask per output port A–F (bit n = MIDI channel n+1) at 0x42, 0x46, 0x4A, 0x4E, 0x52, 0x56. Dialog `SUP16` tree 21. Engine: port = bits 5–7 of the track's channel byte; a set bit suppresses the arrange transpose (`E:0x17b6c`, `E:0x14b22`). | 0 (116); 0x0200 on all six ports (1 file = channel 10) | `C:0x43f5c`, `C:0x1a2fe` | CONFIRMED |
| 0x044 + 4·p | w ×6 | Padding word after each mask (0x44, 0x48, 0x4C, 0x50, 0x54, 0x58). Dialog data stride is 4 but only 16 bits are defined. | 0 always | table stride | UNKNOWN |
| 0x05A | b | **Notation beam/slur parameters 1** (same dialog): high nibble = "Slur thickness" (0–15), low nibble = "Slope Factor" (1–15). Post-load fix-up: if `(word@0x5A & 0x0F00) == 0` the word becomes 0x3315 (`C:0x14208`). | 0x33 (94); default 0x33 | `C:0x44f8a[3,4]`, `F:0x28500` | CONFIRMED |
| 0x05B | b | **Notation beam parameters 2:** high nibble = "Minimum Slope", low nibble = "Maximum Slope". | 0x15 (96), 0x13; default 0x15 | `C:0x44f8a[1,2]` | CONFIRMED |
| 0x05C | w | **Soft Link word 0.** Mirrors word 0 of the Soft Link struct (`**0x4b328`) at save/load (`C:0x13e16`, `C:0x141bc`). Bit 0 of the low byte (0x05D) = "SysEx THRU" (`SUP16` tree 23 object 11). | 0 always | `C:0x47384`, `C:0x3c8a2` | CONFIRMED |
| 0x05E | w | **Soft Link event filter** (struct word +0x22). High byte (0x05E): bit1 NOTES, bit2 P-PRESS, bit3 CONTROL, bit4 PROGRAM, bit5 C-PRESS, bit6 PITCH W, bit7 SysEx. Low byte unused. | 0 (116), 0x6C00 (1) | `C:0x47384`, `C:0x13e28`, `C:0x141c6` | CONFIRMED |

### 2.2 Bytes 0x060–0x378

| Off | Size | Field | Range / default | Evidence | Conf. |
|---|---|---|---|---|---|
| 0x060 | 4 b | No accessor found. | 0 always | — | UNKNOWN |
| 0x064 | 65 × 9 b | **Channel (instrument) names**: 8 characters + NUL each. Index = `channel + 16·port` for ports A–D (`C:0x13014`: `(b & 0x1F) + ((b & 0x60) >> 1)` of the track channel byte); entry 0 is the name shown for "no channel" and is initialised to `"original"`. Entries 1–16 port A, 17–32 B, 33–48 C, 49–64 D. Defaults: 1–16 from the string at `C:0x43ae9`, 17–64 `"* ExPort"` (or `"* LOG3  "` when the Log3 flag `0x4c770` is set) (`C:0x1449a`, `C:0x145c2`). Ports E/F names are **not** in the header: they live in special track slot 7 at +0x4E8 (8 bytes each). | text | `C:0x13014`, `C:0x1447c`, `F:0x15552` | CONFIRMED |
| 0x2AD | 55 b | Tail of the "Channel Names" block. *Load System → Channel Names* copies 0x280 bytes starting at 0x64, i.e. 0x064–0x2E3 (`C:0x17cfc`: `moveq #0x64,D0 / move.w #0x280,D2`). Nothing addresses these bytes individually. | 0 always | Load System copy length | INFERRED |
| 0x2E4 | w×10 | **Mute groups for tracks 17–32.** The second word of each group is copied even in 16-track mode. Bit 0 is track 17. | 0 always | `C:0x124b2`, `C:0x124fe` | CONFIRMED |
| 0x2F8 | 44 b | No accessor found. | 0 always | — | UNKNOWN |
| 0x324 | b | **ARRANGE mode** on/off (main-screen ARRANGE box, object 8). Engine reads it directly (`E:0x1685a`). | 0(20) 1(97); engine default 0 | `C:0x434c2[16]`, `E:0x13fc6` | CONFIRMED |
| 0x325 | b | **SYNC mode** (main-screen SYNC box, object 14), signed, table range −1…2; 0 = internal. −1 (0xff) = Tap Sync, 1 = MIDI Clock, 2 = Unitor/SMPTE. See `C:0x439b2` and the 3.21 input probes. | 0(115) 1(2) | `C:0x434c2[18]`, `C:0x11c7c`, `C:0x13a38` | CONFIRMED (field) / INFERRED (enum) |
| 0x326 | b | **Current pattern number**, 0–99 (number box in the PATTERN title, object 108). Collected from `0x4b8a0` before save (`C:0x1356a`). | 0–99, 22 distinct; default 1 | `C:0x434c2[25]`, `C:0x14400` | CONFIRMED |
| 0x327 | b | **AUTODROP** on/off (object 41). Distributed as bit 1 of engine block 0x12 +0x1C (`C:0x13548`). | 0 always | `C:0x434c2[28]` | CONFIRMED |
| 0x328 | b | **CYCLE** on/off (object 38); bit 0 of the same engine word (`C:0x1353a`). | 0 always | `C:0x434c2[29]`, `C:0x11eca` | CONFIRMED |
| 0x329 | b | **MIDI THRU / Auto-Off Channel** ("MIDI THRU etc" dialog, `SUP16` tree 8). 0 = THRU off; 0xFF = THRU on, no auto-off channel; 1–16 = THRU on with that auto-off channel. Written by the dialog exit routine `C:0x1a32a`; engine tests it for non-zero (`E:0x14808`). | 00(5) 01(50) 09(1) FF(61); engine default 1 | `C:0x1a3b2`, `C:0x44090`, `E:0x13fbc` | CONFIRMED |
| 0x32A | b | **Play Click** (Flags menu item 120). Toggled through a trap-0x14 pointer (`C:0x15002`); on load → menu check (`C:0x140ba`). | 0(79) 1(38) | code + RSC | CONFIRMED |
| 0x32B | b | **Option flags** (collect `C:0x13d76`, distribute `C:0x13fa8`): bit0 "32 Track/Pattern" (menu 131); bit1 "Position in ms" (126); bit2 "Delay in ms" (125); bit3 **set = "MIDI Click" OFF** (102, stored inverted); bit4 "STOP ends Record" (MIDI-THRU dialog object 24, var `0x43854`); bit5 "TRUE Program" (103); bit6 "TRUE Volume" (104); bit7 "Key Remote" (101). | 00(88) 08(16) 10(7) 20 40 48 60; default 0 | code + RSC | CONFIRMED |
| 0x32C | b | Set to 7 by the New-Song defaults (`C:0x14480`); no reader found. | 7 always | — | UNKNOWN |
| 0x32D | b | **Capture Quantize RANGE** in ticks, 0–192 (`SUP16` tree 16). | 0x18(116) 0x01(1); default 24 | `C:0x43f40`, `C:0x13e36`, `C:0x140d6` | CONFIRMED |
| 0x32E | b | **100 − Capture Quantize STRENGTH %** (dialog shows `100 − value`, `C:0x1a280`). | 0 always (= 100 %) | `C:0x1a278`, `C:0x13e46` | CONFIRMED |
| 0x32F | b | **"1/1536 Resolution"** (Flags menu item 130), bit 0. When set, positions are stored at double tick resolution: 1536 ticks per 4/4 bar instead of 768 (`C:0x158da`: bar length 0x600 vs 0x300, locator pre-roll 0x20 vs 0x10, FORMAT/denominator tick tables rescaled). The switch routine `C:0x159ba` converts exactly these things: every normal track (slots 2–0x64F with header size 0x2C) through `C:0x2f856` plus the track word at +0x10 (doubled/halved, `C:0x15a96–0x15abe`); the count-in word 0x022 (`C:0x15a34–0x15a64`); the locators 0x388+4i and 0x3B0+4i for i = 0–8 (`C:0x15ae4–0x15b6c`). It does **not** touch 0x32D, 0x350–0x35F, 0x3E0/0x3E4 or 0x008. **A reader must check this flag before interpreting event positions, count-in and locators.** | 0(111) 1(6); all six files with 1 have locator memory 1 = 0x1DE0 and count-in 0x600, while their 0x32D/0x350 stay 0x18/0x30 | `C:0x13eba`, `C:0x158ea`, `C:0x159ba–0x15b9c` + corpus | CONFIRMED |
| 0x330 | 16 b | **User-defined groove design, column TRACK** ("USER-DEFINED GROOVE DESIGN", `CR3` tree 4; 16 groove types = rows). Low nibble = source track 0–15; high nibble = the DYNAMIC column value (`C:0x32446–0x32460`). Post-load fix-up when byte 0x340 < 1: `[0x330+i] = i` (`C:0x14172`). | i (99 files) or 0 (18 old files) | `C:0x4634e`, `C:0x322f2`, `C:0x31ca4` | CONFIRMED (track) / INFERRED (dynamic nibble) |
| 0x340 | 16 b | **Groove: PATTERN** number of the template (99 = default/none). | 0x63 or 0 (old) | same | CONFIRMED |
| 0x350 | 16 b | **Groove: RANGE** (ticks). | 0x30 or 0 (old) | same | CONFIRMED |
| 0x360 | 16 b | **Groove: STRENGTH %**. | 0x64 or 0 (old) | same | CONFIRMED |
| 0x370 | b | **MIDI Click channel/port:** bits 0–3 channel−1, bits 4–6 port (0–5 = A–F). Legacy form: if bit 7 is set (old files stored a Note-On status byte, e.g. 0x90/0x98/0x9F) only the low nibble is kept (`C:0x140f2–0x1410e`). Stored unsigned. | 00(56) 08 09 0F 4F 90 98 9F | `C:0x44090` objects 10/11, `C:0x13e56` | CONFIRMED |
| 0x371 | b | **MIDI Click note.** | 0x22–0x65; AUTOLOAD 0x54 | `C:0x44090` object 13 | CONFIRMED |
| 0x372 | b | **MIDI Click velocity.** | 0x03–0x7F; AUTOLOAD 0x40 | `C:0x44090` object 15 | CONFIRMED |
| 0x373 | b | **Key Remote "Basic Note"** (engine also derives `base + 11`, `C:0x18036`). | 0x24(99), 0 (18 old) | `C:0x44090` object 18, `C:0x13e96` | CONFIRMED |
| 0x374 | b | **"Drop: Control No"** — controller number that triggers punch in/out. | 0x41(97) 0x44(2), 0 (old) | `C:0x44090` object 22, `C:0x13ea8` | CONFIRMED |
| 0x375 | b | **MIDI/mouse flags:** bit0 **set = "Clock Out" OFF** (MIDI menu 113, inverted, `C:0x13dea`); bit1 "MIDI-Reset On Stop" (alert `av`; engine sends the reset string at `E:0x18d64` to all 16 channels on stop, `E:0x17384`); bit2 "Swap Mouse Buttons" (alert `au`; `C:0x36a8e`); bit3 Active-Sense "NoBreak" (alert at `C:0x43c19`; engine suppresses the 0xFE send, `E:0x173a6`, `E:0x18980`). | 0(116) 1(1) | `C:0x1603e–0x16544` | CONFIRMED |
| 0x376 | b | **Notation display flags** (Global Display Parameters, `CR3` tree 15): bit0 "Display 4/4 as", bit1 "Display 2/2 as", bit4 "Display Repeat as". Score module reads bits 0–1 and bit 4 (`F:0x284d8–0x284fa`). | 0(116) 1(1) | `C:0x44f8a[5..7]` | CONFIRMED |
| 0x377 | b | No accessor found. | 0 always | — | UNKNOWN |
| 0x378 | b | **MIDI clock output port × 4** ("CLOCK PORT", MIDI-THRU dialog object 26; saved as the high byte of the third click word, `C:0x13e80`). | 0(116) 0x14(1 = port F) | `C:0x44090` object 26, `C:0x1412e` | CONFIRMED |
| 0x379 | 3 b | Gap between the byte and long regions. | 0 always | — | UNKNOWN |

### 2.3 Longs 0x37C–0x3FF

Positions use the pattern time origin 0x1E00 (7680) and 768 ticks per 4/4 bar
(1536 when byte 0x32F is set). Locators are stored with a pre-roll of 16 ticks
(32 at 1/1536): `displayed = stored + preroll − 0x1E00`, where the pre-roll is
the engine variable `*(0x4b324)` set by `C:0x15902/0x15926`.

| Off | Size | Field | Range / default | Evidence | Conf. |
|---|---|---|---|---|---|
| 0x37C | l×2 | No accessor found. | 0 always | — | UNKNOWN |
| 0x384 | l | **Song position at save time** (main-screen time and BAR boxes, objects 28/32). `C:0x1355a` copies the engine's current position (block 0x0E +0x10) here; after a load the position is reset to 0x1E00 (`C:0x19b14`) and this field is rewritten. | 0x1E00(76), up to 0x3A722 | `C:0x434c2[23,24]`, `C:0x1e4dc` | CONFIRMED — volatile |
| 0x388 | l | **Left locator** (object 66). Engine compares it with the play position for cycle/autodrop (`E:0x15ef8`, `E:0x15f78`). Stored pre-roll ticks before the displayed position (default 0x1DF0 = bar 1 − 16; `C:0x16f9e`). | 0x1DE0–0x33BE0; default 0x1DF0 | `C:0x434c2[26]`, `C:0x1440c` | CONFIRMED |
| 0x38C | l×8 | **Saved left locators F3–F10.** Shift stores, unmodified key recalls both values. Defaults to 0x1DF0 + n·0xC00 for n = 0–7. | 8 entries | `C:0x123aa`, `C:0x14430`, `C:0x165e2` | CONFIRMED |
| 0x3AC | l | Unused gap. No corresponding function key. | 0 always | — | UNKNOWN |
| 0x3B0 | l | **Right locator** (object 67), stored as end − 1 tick (display adds 1, `C:0x16f82`). | 0x20EF–0x371DF; default 0x29EF | `C:0x434c2[27]`, `C:0x1441c`, `E:0x15ec4` | CONFIRMED |
| 0x3B4 | l×8 | **Saved right locators F3–F10.** Defaults to 0x29EF + n·0xC00. Stored inclusive as in the active pair. | 8 entries | `C:0x123aa`, `C:0x14450`, `C:0x165e2` | CONFIRMED |
| 0x3D4 | l | Unused gap. No corresponding function key. | 0 always | — | UNKNOWN |
| 0x3D8 | l | **Runtime pointer.** Engine init stores the absolute address `E:0x1a354` (`E:0x13f7a`); CREATOR overwrites it with `*(0x4ba66)` (`C:0x20f96`); the engine pushes it on its own work stack (`E:0x15b3e`). Values are RAM addresses of the saving machine. | 42 distinct, 0x55798–0x185260 | code + corpus | INFERRED — volatile, ignore |
| 0x3DC | l | **Program-copy serial, long part.** Save copies the long at engine block 0x0E +0x40 (`E:0x1a1da`) (`C:0x196fc–0x1970c`). Validity test `C:0x4009c`: value = n·(n+1) and (n+1) has exactly seven 1-bits in its low 16 bits. Load only checks validity, not equality with the running copy. | DE32 (n=238), 29B7EE (1653), 2C1CCC54 (27204), 31B9BEBC, 4BB0F75C, 6CF44306 — all pass the test | code + corpus | CONFIRMED |
| 0x3E0 | l | **Print "Left Limit"** (Printer dialog, `CR3` tree 5 object 13), signed position relative to the song start. The dialog works on a 20-byte copy: header 0x3E0–0x3EF + 0x3F4–0x3F7 (`C:0x2b256`). | 0 (116), −192 (1) | `C:0x457a2` | CONFIRMED |
| 0x3E4 | l | **Print "Right Limit"** (object 14). Default 0xC00, installed with 0x3E8 when the top byte of the long at 0x3E8 is 0 (`C:0x14226–0x14252`). | 0xC00(86) … 0x10320; 0 in old files | `C:0x457a2`, `C:0x1423e` | CONFIRMED |
| 0x3E8 | b | On/off box (object 15) drawn beside the Left/Right Limit frame — taken to be "limits active"; the box has no label of its own (label INFERRED). | 1 (99), 0 (old) | `C:0x457a2` | CONFIRMED |
| 0x3E9 | b | "Print Header" on/off (object 29). | 0(109) 1(8) | same | CONFIRMED |
| 0x3EA | b | bit0 enables printed bar numbers (object 21, confirmed by [image printer comparisons](score-image.md)); bits1–2 "Print Key" 0–3 (object 39); bit3 = "migrated" marker (if clear on load, bits1–2 are seeded from 0x3F7 and bit3 is set, `C:0x2b274`); bits4–5 page-number "Position" 0–3 (object 23). | 00 01 09 0F 3E 3F | same | CONFIRMED |
| 0x3EB | b | "Bar Number Step" 0–100 (object 20). 101 is the encoded zero setting, numbering the first bar of each line. | 4 (95), 1, 0x65 | same | CONFIRMED |
| 0x3EC | w | Bar-number "Offset", −9999…9999 (object 17). | 0 always | same | CONFIRMED |
| 0x3EE | b | "Left Margin" 0–255 (object 43). | 0, 0x1E, 0x28, 0x3C | same | CONFIRMED |
| 0x3EF | b | bit0 "Print Track Names" (object 37); bit1 "Justify Last Stave" (41); bits2–5 "Bars per line" 0–15 (48; also written by the page preview, `F:0x2bd5c`); bit6 "1st Track's Header" (31). | 00 02 03 10 15 18 | same | CONFIRMED |
| 0x3F0 | l | **Tempo × 10000** (BPM with four decimals; main-screen TEMPO box, object 17). Engine works in BPM × 100 (`value / 100`, `E:0x1424e`, `E:0x1711c`, `E:0x18afc`; writes `bpm100 × 100`, `E:0x10e56`). If < 250000 the field is treated as absent: seeded from word 0x006 on load (`C:0x18604`) or set to 1 200 000 (`C:0x136f6`). MIDI export: `600000000 / (value/1000)` µs per quarter (`C:0x3fca2`). | 0 (18 old files); 590000–1640000 | `C:0x434c2[19]` | CONFIRMED |
| 0x3F4 | b | "Right Margin" 0–255 (object 46; dialog copy offset 0x10). When slot-7 version byte < 0x1F the long 0x3F4 is initialised through a trap-0x14 pointer (`C:0x18962`). | 0, 5, 0x1E, 0x28 | `C:0x457a2` | CONFIRMED |
| 0x3F5 | b | bits0–6 "Page Number Offset" (object 26); bit7 enables printed page numbers (object 27, confirmed by [image printer comparisons](score-image.md)). | 0 always | same | CONFIRMED |
| 0x3F6 | b | "Print Signature" 0–3 (object 33). | 0(60) 1(57) | same | CONFIRMED |
| 0x3F7 | b | "Print Clef" 0–3 (object 35). | 0(60) 3(57) | same | CONFIRMED |
| 0x3F8 | l×2 | No accessor found. | 0 always | — | UNKNOWN |

0x400 onward is the track-pointer table (see `FINDINGS.md`).

## 3. Answers to the specific questions

- **Bytes 2–3**: short part of the serial number of the program copy that saved
  the file (constant data in NOTATOR.PRG at `E:0x1a1d8`). It pairs 1:1 with the
  long at **0x3DC** (`E:0x1a1da`). Six program copies wrote the corpus. Not
  musical data.
- **Word 4 (0x0650)**: number of track-pointer slots. Constant.
- **Tempo**: long **0x3F0 = BPM × 10000**. Word **0x006** is a legacy integer
  BPM used only when 0x3F0 < 250000 (pre-3.x files: 18 in the corpus, all from
  copy 0x261D); in 3.x files it is stale and must not be used.
- **Time signature** uses the numerator at 0x01C and denominator index at
  0x01E. Quarter notes are 192 ticks, or 384 when 0x32F is set. The origin
  is 0x1E00. [Slot 15](03-tracks-events.md#42-signature-track-slot-15)
  takes precedence when a later change has moved to bar one.
  The 3.21 MIDI export table `C:0x47628` gives powers
  2,2,3,3,4,4,5,5,6. It writes 6 for code 8 even though playback is /2.
  The separate playback export writes /2 and rounds triplet denominators
  up to the next power of two for SMF time signature events.
- **Instrument-name area**: 0x064–0x2AC, 65 × 9 bytes, index
  `channel + 16·port` (ports A–D), entry 0 = "original". 0x2AD–0x2E3 is unused
  slack of the same block.
- **MIDI thru / channel / program / volume maps**: there are **no 16-entry MIDI
  channel/program/volume maps in the header**. 0x329 is the THRU switch +
  auto-off channel; 0x330–0x36F are the four 16-entry columns of the
  *groove design* table; 0x042–0x059 are the per-port transpose-disable channel
  masks; TRUE Program / TRUE Volume are single bits in 0x32B.
- **Longs 0x37C–0x3FF**: 0x384 song position (rewritten after load), 0x388 /
  0x3B0 locators + 2 × 9 locator memories, 0x3D8 a RAM pointer (machine
  state), 0x3DC serial, 0x3E0–0x3EF and 0x3F4–0x3F7 printer/page options,
  0x3F0 tempo. Nothing here is a memory *size*.
- **Resolution**: byte **0x32F** selects 768 or 1536 ticks per bar for track
  event positions, the track word at +0x10, the count-in and the locators.
  Capture range, groove range and the print limits are not rescaled.
- **Notation / page layout**: 0x040, 0x05A, 0x05B, 0x376 (Global Display
  Parameters), 0x03C/0x03E (score window offsets),
  0x3E0–0x3EF + 0x3F4–0x3F7 (Printer dialog).
- **Not in the header**: RMG definitions/snapshots, Transform parameters,
  Universal Maps, Drum Map, Notepad, Hyper Edit sets, font settings, adaptive
  groove parameters and key macros. The *Load System* routine (`C:0x17cfc`,
  dialog `SUP16` tree 22) takes only "Channel Names" from the header
  (0x064, 0x280 bytes); every other group is copied from special track slot 7
  (data offsets +0x4E8/0x100 = port E/F names, +0x5E8/0x370, +0x958/0x200,
  +0xB58/0x300, +0xE58/0x400, +0x1310…, +0x1E10/0x840, +0x2650/0x1D6,
  +0x283C/0x1E0, +0x2A1C/0xFA0 — which block is which group was not
  resolved here). Further display flags sit in slot 7 at +0x127C–0x1287
  (`C:0x14258–0x14358`). The "Signature Changes" menu check follows
  whether slot 15 is non-empty (`C:0x1435e`), so signature changes appear to
  live there. No SMPTE/sync-reference data was found in the header; only SYNC
  mode (0x325) and SyncDELAY (0x008) are header fields.

## 4. Volatile / machine-state fields

A reader should ignore these; a writer may stamp any valid values.

| Off | Why |
|---|---|
| 0x002 (w), 0x3DC (l) | serial of the saving program copy; restamped on every save. 0x3DC must satisfy the n·(n+1) test for 3.21 to accept the file. |
| 0x3D8 (l) | absolute RAM address from the saving session |
| 0x384 (l) | song position when Save was chosen; reset to 0x1E00 after load |
| 0x024 (w) | undo-buffer bookkeeping |
| 0x006 (w) | stale in 3.x files (superseded by 0x3F0) |

Version-dependent fix-ups applied after load (so old files look "empty" in
these fields): 0x3F0 (from 0x006), 0x330–0x36F (groove defaults when
`[0x340] < 1`), 0x040 (→ 50), 0x05A (→ 0x3315), 0x3E4/0x3E8 (→ 0xC00 /
0x01000104), 0x3EA bit 3, 0x370 bit 7.

## 5. Corrections to `docs/SON_FORMAT.md`

1. Tempo is the long at 0x3F0 (× 10000), not the word at 0x006.
2. 0x330–0x36F are groove-design columns (track / pattern / range /
   strength), not MIDI channel / program / volume / thru maps.
3. The name table has 65 entries of 9 bytes starting at 0x064 with entry 0 =
   "original"; index is channel + 16·port, not track.
4. Bytes 2–3 and 0x3DC are a program serial number, not song data or a
   checksum.
5. 0x3D8 is a RAM pointer and 0x3F0 is tempo — neither is a memory size.
6. Byte 0x32F ("1/1536 Resolution") doubles track event positions, count-in
   and locators; the old spec has no such flag.
7. The header is a mix of words (< 0x60), bytes (0x60–0x378) and longs
   (≥ 0x379) with several nibble/bit-packed bytes; it holds no per-track or
   per-pattern arrays at all.

## 6. Open items

- 0x010–0x01B constants (5,5,5,5,0,0xFF) — written once by the engine, never
  read by constant offset; probably leftovers of an earlier format.
- Parameter-box record 30 binds main-screen object 41 (the AUTODROP box, also
  used by record 28 → 0x327) to offset 6 with range 0–1. That makes no sense
  for the tempo word, so small offsets in this table may not all be header
  offsets — the reason 0x008 (record 17) is only INFERRED.
- 0x325 enum names; 0x03C/0x03E exact semantics; the high (DYNAMIC) nibble of
  0x330+i.
- NOTATOR.PRG was only ~25 % disassembled in the shared Ghidra dump; this
  analysis used a linear-sweep disassembly made in a scratch project. A header
  access through a computed (non-constant) offset in the engine would have
  been missed.

### Milestone 3 header & disassembly resolution

- **Header fields confirmed & unused slack**: Confirmed `0x008` = `SyncDELAY`, `0x03C`/`0x03E` = score window vertical spacing and top margin offsets, `0x3D8` = session RAM pointer; the remaining 109 constant/unknown header bytes are dead/unreferenced across `NOTATOR.PRG`, `CREATOR.RSC`, `NOTATOR.FTN`, and all 167 unique corpus files (preserved verbatim on round-trip).
- **`NOTATOR.PRG` Ghidra disassembly**: Updated via `st/ghidra_proj/scripts/SeedNotatorPrg.java`, seeding all 65 TRAP #8 vectors (`0x130d2..0x131d6`), indirect pointer tables, dispatcher `0x13384`, and named code spans while keeping embedded non-code blocks (`0x12254..0x130bf`, `0x130d0..0x132a3`, `0x135a2..0x139d9`, `0x18d64..0x18d85`, `0x193c8..0x1ace7`) cleared. Coverage increased from **142 → 303 functions**, reaching **96.67%** (`31,446 / 32,530` bytes, `8,577` instructions) of the non-data `TEXT` region.
