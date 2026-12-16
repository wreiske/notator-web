# 03 - Track blocks and events (.SON, Notator SL 3.21)

Status: re-derived from the Ghidra dumps (`st/ghidra_proj/dump/`) and from the corpus.
Nothing here is copied from `docs/SON_FORMAT.md` / `st/NOTATOR_ANNOTATED.md`.

Evidence tags: `N:xxxxx` = address in NOTATOR.PRG (real-time engine), `C:xxxxx` = address in
CREATOR.RSC (application), `corpus` = `tools/re/son_event_census.py` (numbers below are from
its run over 138 `.SON` files found, 133 parseable; 5 are 0-byte / 1024-byte stubs. The brief
said 133 files / 2 corrupt: 4 of the 138 are copies under `st/hatari_work/` that appeared during
this work, so counts here are slightly higher than a run over the original 134).
Confidence: **CONFIRMED** (code read and corpus agrees), **INFERRED** (corpus pattern or partial
code), **UNKNOWN**.

Not covered by the dumps: `NOTATOR.FTN` (the score/notation module) is not disassembled. Every
notation-only field (display bytes of the header, note attributes, graphic parameters of
notation symbols) is therefore at best INFERRED from the corpus.

---

## 0. Block container (context)

| Fact | Evidence | Conf. |
|---|---|---|
| Pointer table at file 0x400: 0x650 BE u32 file offsets (slot 0..1615). Data starts at 0x1D40. | N:17b4a (`lsl #2; add #0x400; movea.l (0,A5,D0)`), C:18982 loop to 0x650; corpus: ptr[0]==0x1D40 in 133/133 | CONFIRMED |
| Slot n is empty when ptr[n]==ptr[0]. Slot 0 is the shared empty-track template (header + terminator, 50 bytes). | C:1a8ee (exists test), corpus | CONFIRMED |
| Blocks tile the file: next block starts where the previous ends. Exceptions: 4 blocks with 12 or 50 stale bytes after the terminator. | corpus "bytes after terminator" = 4 | CONFIRMED |
| Slots 16..1615 are pattern tracks, 16 per pattern (slot = 16*pattern + track-1, pattern 1 track 1 = slot 32; slots 16..31 = "pattern 0"). | UI range of GHOST OF is 32..1615 (C:434c2 table); C:1aa12 get(field,track,pattern) | INFERRED |
| A block has `header[2] == 0x2C` when it is an event block. 0xF5 (slot 7, 111 files) and 0xFF (slot 6, 14 files) are non-event parameter blobs. | N:187c0 (`cmp.b #0x2c,(2,A6)`); corpus block-type table | CONFIRMED |

---

## 1. Track header (0x2C bytes)

Accessors: C:1aa12 / C:1aab4 (get/set by field, track, pattern), C:1ac02 / C:1ab52 (by slot),
engine trap 8 fn 0x15 returns `&header[field]`. Fields < 0x0E are bytes (signed except +3),
fields >= 0x0E are words. In the engine A6 points at the header. The UI field table is at
C:434c2 (14-byte entries: object id, field offset, min, max, ...).

| Off | Size | Meaning (UI label) | Encoding | Evidence | Conf. |
|---|---|---|---|---|---|
| +0x00 | b | Track flags | bit0 = muted/hidden (track is skipped at playback); bit1 = "channel filter" (drop events whose channel != track channel); other bits never set in corpus | bit0: N:17b58, N:190b4, C:1728c, C:32902; bit1: N:1466a; corpus tracks 00:10217, 01:1774 | CONFIRMED |
| +0x01 | b | Event-type filter | bit1 notes, bit2 poly pressure, bit3 control, bit4 program, bit5 channel pressure, bit6 pitch wheel, bit7 SysEx (set = filtered out). C:33934: bit0 is rewritten as a copy of bit1 | engine dispatcher N:149dc ff.; corpus 00:11980, 10:11 | CONFIRMED (bit meanings), rarely used |
| +0x02 | b | Block type / header length | 0x2C for event blocks | N:187c0, C:144de (init) | CONFIRMED |
| +0x03 | b (unsigned) | CHANNEL | low 5 bits: 0 = "original" (use the event's own channel nibble), 1..16 = force channel n; bits 5-7 = output port A..F | N:1464c, N:17b62 (`and #0xe0; lsr #3` indexes the port table); UI obj 0x7B range 0..176; genuine MIDI export writes channel-prefix = (b&0x1F)-1 | CONFIRMED |
| +0x04 | b | QUANTIZE | index 0..18 into the quantize name table at C:46b8d (" def ","4","4- 6",...,"96","768"); default 10 | UI obj 0x7C; corpus 04:4451, 0a:2872, 02:1803 | CONFIRMED (index), table values not re-verified one by one |
| +0x05 | b signed | TRANSPOSE | semitones -96..+96, applied at playback with octave wrap | N:14b10, N:1462e; UI obj 0x7E; corpus 00, 0c, f4 (-12), 18 | CONFIRMED |
| +0x06 | b signed | VELOCITY | added to note velocity, clamp 1..127 | N:14b7a; UI obj 0x7F | CONFIRMED |
| +0x07 | b signed | COMPRESS | -2..4: "-1:4, -1:2, (none), 1:2, 1:4, 1:8, fix"; 4 = fixed 64; n>0: vel>>n + {0,0x20,0x30,0x38,0x3C,0x3E}[n]; n<0: expand | N:14b42; UI obj 0x80 | CONFIRMED |
| +0x08 | b signed | GROOVE | -18..16: negative = built-in grooves, positive = user grooves 1..16 | UI obj 0x7D; corpus 00, 17(?), fb, fe | INFERRED (value 0x17 = 23 is outside the UI range: 40 blocks) |
| +0x09 | b | LOWEST note | 0..127 | N:14ac8; UI obj 0x83; corpus always 0 | CONFIRMED (code), unused in corpus |
| +0x0A | b | HIGHEST note | 0..127, 0 = no limit | N:14afc; UI obj 0x84; corpus always 0 | CONFIRMED (code), unused in corpus |
| +0x0B | b | Bit set tested through mask table C:447d8 (index 7) by C:22eb8; also edited by C:1525c | corpus 00:11960, 80:19, 20:12 | UNKNOWN (a per-track option bit field) |
| +0x0C | b | bit3 = per-pattern UI toggle stored by C:155ac (`(old & 0xF7) | 8`); low bits 0..7 | corpus 00:10032, 08:1032, 07:926, 09:1 | UNKNOWN meaning |
| +0x0D | b | unused | corpus always 0 | INFERRED |
| +0x0E | w | unused | corpus always 0 | INFERRED |
| +0x10 | w signed | DELAY | -999..9999 ticks, added to the track's time base | N:1692c; UI obj 0x82; corpus high byte 00/ff | CONFIRMED |
| +0x12 | w | LOOP | 0..9999; non-zero enables track looping, the loop length is taken from the P_FLAG index-0 event | N:16c06, N:1151c; UI obj 0x81; corpus 0, 4, 16, 8, 32 | CONFIRMED (enable), unit of the number INFERRED |
| +0x14 | w | GHOST OF | slot index 32..1615 of the track whose events are played instead; 0 = none | N:16952, N:16d0c; UI obj 0x85; corpus 1 block | CONFIRMED |
| +0x16 | 8 | Track name | ASCII, space padded (default 8 spaces, C:43ae9) | C:31a20, corpus | CONFIRMED |
| +0x1E | w | set by C:19584 / cleared C:31a12; low byte carries flags 0x10/0x40/0x80 | corpus +0x1E always 0; +0x1F 00:11651, 10:115, 80:111, 90:58, 40:21 | UNKNOWN |
| +0x20..0x2B | 12 b | Notation display parameters (clef, split point, display quantize, "TRACK DISPLAY PARAMETERS" O R I E M V D P). Defaults from C:1456e: +0x20=0x9C, +0x21=0x22, +0x22=0x20, +0x23=0x39, +0x24=0x38, +0x26=0x80. Old-song conversion N:187cc sets +0x27=0x21, +0x2A=2, +0x2B=0x23 when they are 0 (2017 corpus tracks still have 0 there = files from an older version). C:2aede: bits 3-6 (0x78) of +0x23 and +0x24 are a 4-bit field (0xF remapped to 0xE). C:12114 clears bits 5,6 of +0x25 (`&0x9F`). The all-slots loop C:18996-189ba tests +0x20 bit6 and clears +0x2B bit7. | corpus distributions in census output | field existence CONFIRMED, meanings UNKNOWN (handled in NOTATOR.FTN) |

Important: none of the playback parameters are baked into the events, and Notator's own MIDI
export (C:3fa64 / C:3fbd2) does **not** apply transpose/velocity/delay; it writes raw events,
a channel-prefix meta from +3 and the 8-char name. CONFIRMED against the two genuine exports in
the archive (`disk_029/DEAD.MID`, `disk_003/COSMIC.MID`: 22 of 24 tracks identical event for
event; the rest differ only in events before tick origin, which are clamped to 0).

---

## 2. Event records (6 bytes)

### 2.1 Lead record - CONFIRMED (engine pack N:18e44, unpack N:18eec)

```
byte0     byte1     byte2    byte3    byte4      byte5
0ddddddd  ssss pppp pppppppp pppppppp vvvvvvv f  ffff cccc
```

| Field | Bits | Notes |
|---|---|---|
| bit 31 (byte0 bit7) | 0 = lead record, 1 = extension record | N:17bfa `tst.b (A0); bmi` skips extensions |
| data1 `d` | byte0 & 0x7F | note / controller / program / P_USER subtype |
| status `s` | byte1 >> 4 | see 2.3 |
| position `p` | long0 & 0xFFFFF (20 bits) | ticks, 192 per quarter (MIDI export division 192); origin 0x1E00 = 7680 = start of bar 1. Positions below the origin are legal (upbeat / pre-roll; 1155 events in corpus) |
| data2 `v` | byte4 >> 1 | velocity / controller value. NOT `byte4 - 0x80` |
| `f` (5 bits) | (word45 >> 4) & 0x1F | quantize memory, see below |
| channel `c` | byte5 & 0x0F | event's own MIDI channel (0-15); other meanings for pseudo events |

`f` = non-destructive quantize displacement: C:311be (quantize) stores `(delta + 0x80) >> 3`
in the note-on and the fine remainder in the paired note-off; 0x10 = "not displaced" is written
on insert/de-quantize (C:1fc0e, C:1ed8a, C:3100a, C:3129a). Corpus: notes cluster on 16 with a
spread 13..24. For non-note events it is 16 or 0 and carries no information (the low bit of
byte4 is part of `f`, which is why velocities looked "odd/even" to the old parser). CONFIRMED
for notes.

### 2.2 Extension record - CONFIRMED (engine N:18bce unpack, N:18bfa pack)

A lead may be followed by any number of records with byte0 bit7 set. They carry 6 payload
bytes: bytes 0, 1, 4, 5 are 7-bit, bytes 2, 3 are 8-bit. The three stolen top bits
(byte1.7 -> 4, byte4.7 -> 2, byte5.7 -> 1) form a 3-bit count. For byte streams (text, SysEx)
count = number of valid payload bytes in the record, 6 = full; 7 is used for fixed parameter
records. The engine's generic unpacker treats count 0 as an error (code 0x11), but records
that are read as raw structures have count 0 legitimately (arrangement rec1, signature ext).
The extensions always travel with their lead (sort N:156a8, delete, copy).

For SysEx the two lead bytes are `lead[0] & 127` and `lead[4] >> 1`. N:18bce reconstructs each extension's count independently. N:148fa–14912 writes the low seven bits of exactly those data bytes when the count is in 1–6. It does not use byte 3 bit 7 to stop the loop. N:14862 tests for the presence of an extension before checking for a following wait. See [packet storage and byte edits](../../tools/oracle/321.md#packet-storage-and-byte-edits) for the tests. When a count is outside the six-byte record, the player does not infer the intended packet from other records.

### 2.3 Status catalogue

Names are the program's own (CREATOR `~ES` table). Counts = pattern tracks (class T) in corpus.

| St | Name | data1 | data2 / other | Count | Conf. |
|---|---|---|---|---|---|
| 0 | DELETED | 0x7F = deleted marker (N:1570c; purged by trap fn 0x22 N:1571c); validator writes long 0x7F000000 | - | 0 in T; 320 in slot 2 | CONFIRMED |
| 0 | (other) | - | - | 148 in T | UNKNOWN: no writer found; all 148 are in one file (`disk_002/YOURSONG.SON`) |
| 1,2,5 | Pseudo1/2/5 | - | - | 6 (st 1, BADATTIT.SON, the file with missing terminators) | UNKNOWN / corruption; no handler in N:149dc |
| 3 | P_PATT | arrangement entry, only in slot 3 (section 4) | | 1400 in slot 3 | CONFIRMED |
| 4 | P_FLAG | index = data1 \| ((byte5>>1)&7)<<7. Index 0 = **track loop point** ("TRACK LOOP"): pos - 0x1E00 is the loop length when header +0x12 != 0. Index > 0 = RMG switch: bit number = byte4>>1 (0..7), set/clear = byte5 bit0 | | 554 (all index 0) | idx0 CONFIRMED N:16c06, N:1151c, N:1162e; idx>0 CONFIRMED in code N:116c4, absent in T |
| 6 | P_LEVEL | RMG fader: same index; 8-bit value = (byte4 & 0xFE) \| (byte5 & 1) | | 0 in T | CONFIRMED in code N:116e2, N:11534; absent in corpus |
| 7 | P_USER | subtype, see 2.4 | value = data2 (+128 when channel-nibble bit3 set, N:145be) | 4109 | dispatcher N:14264 CONFIRMED |
| 8 | NOTEOFF | key | release velocity (typically 64) | 423344 | CONFIRMED (MIDI export) |
| 9 | NOTE | key | velocity; **velocity 0 = note-off** | 610767 on / 187879 off | CONFIRMED |
| A | P-Press | key | pressure | 0 | CONFIRMED by symmetry (dispatcher), absent in corpus |
| B | Control | controller | value | 18291 | CONFIRMED |
| C | Program | program | - (5 events carry extension records: 2+5, 2+6+2, ... = INFERRED program name text) | 354 | CONFIRMED / ext UNKNOWN |
| D | C-Press | pressure | - | 213015 | CONFIRMED |
| E | PitchWh | LSB | MSB (14-bit = data2<<7 \| data1) | 4922 | CONFIRMED (MIDI export) |
| F | SysExcl | first two bytes in lead, then 1–6 data bytes per extension | | 1715 | CONFIRMED N:14832–14868, N:148fa, N:18d9a and packet captures |

Notes have **no length field**. A note ends at the next status-8 event, or status-9 event with
data2 == 0, that has the same key and the same channel nibble; nested same-key notes pair LIFO
(engine N:15212 / N:15292 use a nesting counter). CONFIRMED. Corpus: 593 unmatched note-offs
(343 blocks) and 137 unterminated notes (102 blocks) exist in pattern tracks - a reader must
tolerate both.

1233 note-ons carry one extension record (counts 4: 615, 3: 398, 6: 154, 5: rest) = per-note
notation attributes ("NOTE ATTRIBUTES" dialog: enharmonic shift, stem, head, ...). Examples
`00 00 40 00 00 00` (count 3), `04 00 00 00 00 00` (count 3). Layout UNKNOWN (NOTATOR.FTN).

### 2.4 P_USER subtypes (status 7, subtype = data1)

Name source: CREATOR `~US` table via C:28288 (index n for n<=26, n-22 for n>=49, "(unknown)"
for 27..48). "Engine" = has a case in N:14264.

| Sub | Name | Semantics | Ext | T count | Conf. |
|---|---|---|---|---|---|
| 1 | abs. Tempo | BPM = data2 (+128 if ch bit3). With one extension record: ext bytes 4-5 read as a raw BE u16 = tempo x 100 (minimum 2500); example `01 70 1e 00 01 00` + `80 6d dd 00 24 b8` -> 0x24B8 = 9400 = 94.00 BPM | 0 or 1 | 650 (+801 in slot 5) | CONFIRMED (engine + genuine export emits tempo meta); exact packing of the precise value INFERRED |
| 2 | rel. Tempo | (data2 - 0x80) x 100 added to song tempo (header 0x3F0) | 0 | 0 | CONFIRMED code only |
| 3 / 4 | Mute Track / Demute Track | track = data2 | 0 | 2 / 0 | CONFIRMED code |
| 5-8 / 9-12 | RMG Fader 1-4 / RMG Knob 1-4 | value = data2 | 0 | 1 / 0 | CONFIRMED code |
| 16-19 | HD-Volume / Prepare / Start / Stop | - | - | 0 | name only, UNKNOWN |
| 20 | Load Song | engine case 0x14 | - | 0 | INFERRED |
| 21-23 | HuTouch Click / HIGH / LOW | engine 0x15-0x17 | - | 0 | INFERRED |
| 24, 25 | reserved, Switch DIN | engine 0x18, 0x19 | - | 0 | INFERRED |
| 31-34 | (unnamed) arrange jump | engine N:1444e | - | 0 | INFERRED |
| 50 | Song Select | sends F3 data2 | - | 0 | CONFIRMED code |
| 55 | Signature | only in slot 15, see 4.2 | 1 | 262 (S15) | CONFIRMED |
| 56 | Repeat | only in slot 15 | 1 | 12 (S15) | UNKNOWN details |
| 58 | Guitar Chord | - | - | 0 | name only |
| 59 | Chord | data2 = root (0..11 seen); ext1 (count 2/3) = x,y placement bytes biased 0x40; then text records (" \|7", " \|m7/9") | 2 | 71 | INFERRED |
| 60 | Text | data2 / ch = style and font selectors; ext1 (count 3 or 7) = `x y font ...` (x, y biased around 0x40); then text, 6 chars per record, last record count 1..5 | 2..n | 2582 | storage CONFIRMED (C:21700 packer, export as text meta); parameter bytes INFERRED |
| 61 | Lyrics | ext1 count 2 = `x y`; then text | 2+ | 293 | INFERRED |
| 62 | Dynamics | data2 = symbol number; ext (count 2) = x,y | 0/1 | 44 | INFERRED |
| 63 | Segno | - | - | 0 | name only |
| 64 | Slur | ext count 7: `x1 y1 len_hi len_lo x2 y2` (len in ticks, e.g. 0x00C0) | 1 | 108 | INFERRED |
| 65 | Crescendo / Decrescendo / Line / RepeatEnding / Arrow | like Slur; kind = ext byte5 & 7 (0 Arrow, 1 Cresc., 2 Decresc., 3 Line, 4 RepeatEnding; C `~f0..f4`); optional second ext = label text ("1.", "2.") | 1-2 | 40 | kind CONFIRMED (name lookup), geometry INFERRED |
| 66 / 67 | Trill / Accent | data2 = symbol; ext count 2 = x,y | 1 | 9 / 1 | INFERRED |
| 68 | repeat Bar | - | 0 | 3 | name only |
| 69 | mult. Rest | - | - | 0 | name only |
| 70-72 | spacing (three kinds) | - | 0 | 10 / 15 / 7 | name only |
| 73 | Arpeggio | - | - | 0 | name only |
| 74 | Graphic Tempo | ext count 3 | 1 | 1 | UNKNOWN |
| 75 | Graphic Note | ext count 6 | 1 | 3 | UNKNOWN |
| 80 / 81 | upper / lower Clef | data2 = clef | 0 | 0 / 13 | INFERRED |
| 82 / 83 | upper / lower Key | data2 = key | 0 | 17 / 5 | INFERRED |
| 84 / 85 | Format Part / Format Score | - | 0 | 0 / 18 | name only |
| 100 | Midi-Message | sends data2 as a raw byte | 0 | 0 | CONFIRMED code |
| 101 | Switch MClock | - | 0 | 0 | CONFIRMED code |
| 120 | ignore Bytes | SysEx handshake: skip n incoming bytes | 0 | 18 | CONFIRMED code |
| 122 | CopyEvntToRec | - | 0 | 162 | CONFIRMED code |
| 125 | (unknown125 in E) | Wait for incoming F7 when bit 7 is set, otherwise time out immediately | 0 | 0 | CONFIRMED N:14480–144aa, N:145be and reply captures |
| 126 / 127 | E&WaitBytes&E / Wait Bytes | Continue / restart a SysEx chain after counting the low seven bits | 0 | 36 / 0 | CONFIRMED N:1488e–148dc and reply captures |

The event list stores eight bits for all four handshake commands. N:14546 uses the full byte for 120. N:14488 clears D2 before the high bit is restored for 125. N:148ae masks to seven bits for 126 and 127. See the [field and transmission comparisons](../../tools/oracle/321.md#handshake-edits-and-the-reply-count).

Catalogue size: 16 status nibbles; 60 P_USER subtypes that are named by the program or have an
engine case (`len(PUSER)` in the census script). In the corpus 79 distinct (slot class, status,
subtype) combinations occur; 65 are explained. The 14 unexplained ones (208 events) split as:

* 7 combinations / 33 events in "slot 6" of `TUTORIAL/EXAMPLES/EXAMPLE.SON`: a walker artifact.
  That block is a non-event setup blob whose byte +2 happens to be 0x2C in this one file.
* 5 combinations / 21 events in slot 2 (edit buffer) of `CHD_DEMO.SON`: stale ASCII
  (`49 20 4c 41 53 45` = "I LASE", ...), not events.
* 2 combinations / 154 events in pattern tracks: status 0 without the 0x7F marker (148, all in
  `disk_002/YOURSONG.SON`) and status 1 (6, all in BADATTIT.SON, the file with the missing
  terminators). Whether these are damage or a real but rare record type is UNKNOWN; no code
  that reads or writes them was found.

---

## 3. Ordering

| Rule | Evidence | Conf. |
|---|---|---|
| Events are stored in non-decreasing position order. | Sort N:1551c (trap fn 0x1E / 0x30) is called after every insert; corpus: 4 violating adjacent pairs in 4 of 11991 pattern blocks (1.46 M pairs) | CONFIRMED |
| Insert = open a 6-byte gap at the edit cursor (trap fn 0x21, N:14f10: moves the tail, adds the delta to every pointer-table entry above the gap, rewrites the terminator long), pack the event, then run the insertion sort. For a note the note-off (status 9, velocity 0, position + default length) is inserted directly behind the note-on first. | C:1fc0e | CONFIRMED |
| Sort comparison (adjacent leads prev, next; extension records are skipped with `bmi`): swap if next.pos < prev.pos. If equal position: swap only when prev.byte0 > next.byte0 **and** next.status is 9 (NOTE) or 4 (P_FLAG) (`(word0 & 0xF0) == 0x90` or `== 0x40`). Otherwise order is kept (stable). After a swap the scan restarts from the block start (insertion sort). So equal-time notes inserted by the editor come out in ascending pitch, and all other equal-time events keep insertion order. | N:1551c..155ac | CONFIRMED (code) |
| Variants: (a) engine word 0x1A11E, when non-zero, inverts the byte0 test (swap when prev.byte0 < next.byte0 = descending pitch). Only one reference exists (N:1556a); no writer was found in either dump, so who sets it is UNKNOWN. (b) trap fn 0x30 (N:15494) runs the same sort with D5 bits 31 and 29 set: bit 29 makes position 0xFFFFE end the scan as well as 0xFFFFF; bit 31 selects the alternative same-note fix-up (swap back with position copy). | N:1556a, N:15494, N:15532 | CONFIRMED (code), purpose INFERRED |
| The equal-position pitch rule is **not** a file invariant: 19404 adjacent pairs in 994 pattern blocks violate it (of 173521 equal-position NOTE/NOTE pairs 19353 are descending). Cause INFERRED: recorded/merged material that never went through the editor sort, or the inverted mode (a). A writer may emit either; a reader must not rely on it. | corpus I2 | CONFIRMED (count) |
| A note-off sits at its own position like any event; at equal position both off-before-on (4058 same-key pairs) and on-before-off (3085) occur. No rule. | corpus | CONFIRMED |
| After swapping two same-key same-channel note events the sort exchanges their `f` fields (N:155bc) so the quantize memory stays with the right note. | N:155bc | INFERRED (read, not exercised) |
| Extension records stay glued to their lead. | N:156a8 | CONFIRMED |
| Terminator = lead record with position 0xFFFFF. Written as long `7F FF FF FF` by the gap routine (N:14f4a) and as `00 0F FF FF` by the sort (N:1546a). Corpus: 11425 / 1109. | | CONFIRMED |
| The terminator's trailing 2 bytes are never written: they are whatever was in memory (2136 distinct values; 0000 x4268, 8100 x160, 0100 x143, ...). Keep them verbatim for byte-identical round trips. | N:14f4a, N:1546a write only a long; corpus | CONFIRMED |
| 2 blocks have no terminator (BADATTIT.SON slot 64, both copies): the block simply ends at the next block. | corpus | CONFIRMED |

---

## 4. Special slots 0-15

| Slot | Content | Evidence | Conf. |
|---|---|---|---|
| 0 | Empty-track template, always at 0x1D40 (header with defaults + terminator). | corpus 133/133 | CONFIRMED |
| 1 | Record track buffer. Name field holds `00 ff ff ff ff ff 00 ff`-like bytes; the engine substitutes slot 1 when ghost resolution lands on the track being recorded. Always empty of events in files. | N:16996, N:16d5a; corpus 0 events | INFERRED |
| 2 | Edit/undo buffer ("*UNDO*" C:43af2, referenced C:1216c). Holds a real event stream (9556 notes over 131 files) or stale garbage; ordering violations are common. Not part of the song. | C:2cf22 etc. (name field ops), corpus | INFERRED |
| 3 | **Arrangement list** (below). | C:182d8 validator, C:2145c create | CONFIRMED |
| 4, 8-14 | Never used in corpus. | corpus | - |
| 5 | Tempo track: P_USER 1 events with a precise-tempo extension (1 file, 801 events, one per quarter). Written by C:2bee0 ff. (tempo/sync recording). | corpus, C:2c07e | INFERRED |
| 6 | Block type 0xFF, 470 bytes (14 files): printer/page setup of the notation module (strings "EPSON FX85 (NL10)", " * OK **"); initialised by C:2b0fc (bytes 0x10A..0x169 = 0xFFFF words, 0x16A..0x18F = 0). | C:2b0fc, C:2b2d4; hex dump | INFERRED, layout UNKNOWN |
| 7 | Block type 0xF5, about 14.8 KB (111 files): global parameter blob (pattern names " STOP   ", "Pattern:" ..., transform sets). 27 accessor sites in CREATOR with fixed offsets. Not an event stream. | trap fn 0x15 census, hex | INFERRED, layout out of scope here |
| 15 | Global signature track (section 4.2). | C:2ffea, C:3013a; engine fn N:187e8 | INFERRED |

### 4.1 Arrangement entry (slot 3) - 4 records, 24 bytes

Corpus: 1400 entries in 133 files, every one is exactly 1 lead + 3 extension records.
Entries of all four chains live in the same list, sorted by position.

| Rec | Bytes | Meaning | Evidence | Conf. |
|---|---|---|---|---|
| 0 (lead) | byte0 | pattern number (0 stops playback on all chains) | N:16a7e, N:16a92, C:2145c | CONFIRMED |
| | byte1 hi nibble | status 3 (P_PATT) | | CONFIRMED |
| | low 20 bits | start position in ticks + 0x1E00 (bar positions are derived through the signature map, not stored) | N:16a7e | CONFIRMED |
| | byte4>>1 | transpose + 0x3F (corpus -8..+7, 0 in 1378) | N:16ada | CONFIRMED |
| | byte5 & 0xF | chain: 0 = a, 1 = b, 2 = c, 3 = d (corpus 1298/89/11/2) | C:2145c (`0x30 \| chain`), validator C:182d8 | CONFIRMED |
| | `f` | 0 or 16, ignored | corpus 928/472 | CONFIRMED |
| 1 (ext) | low 20 bits of long | upbeat / start offset inside the pattern + 0x1E00 (0 in all but 2 entries) | N:16af4 | INFERRED |
| | bytes 4-5 | mute mask, tracks 1-16, bit n = track n+1 muted. The writer stores the 16-bit mask raw in bytes 4-5 and additionally copies mask bit 7 to byte0 bit0 and mask bit 15 to byte0 bit1; both readers use `word & 0x7F7F` plus those two byte0 bits, i.e. bit7 of bytes 4 and 5 is ignored on read | C:215a4 write, C:215f0 read, N:16af4 | CONFIRMED |
| 2 (ext) | bytes 0-5 | name characters 0..5 (byte0 has bit7 set as the extension marker; mask with 0x7F) | C:2168a | CONFIRMED |
| 3 (ext) | bytes 0-2 | name characters 6..8 (name = 9 chars, default "pattern: ") | C:2168a, C:216d2 | CONFIRMED |
| | byte3 | 0 | corpus | CONFIRMED |
| | bytes 4-5 | second word of the mask pair (CREATOR variable 0x4BA74; written by C:215e8 only when rec3 is an extension record; the engine copies it raw to its per-chain state +0x24 only when a mode word is set and the pattern count <= 8, N:16b14-16b20). Only 5 distinct values in corpus (80D2, 0000, 80F2, C5F2, C5D2; 29 of 133 files contain more than one). The old parser took `80 D2` for an entry signature | C:215e8, C:2162a, N:16b20 | storage CONFIRMED, meaning UNKNOWN |

The slot-3 header reuses the name field for working data (not a name).
Per-entry "length" does not exist: an entry lasts until the next entry of the same chain.

### 4.2 Signature track (slot 15)

The corpus contains 13 files with signature tracks. Each entry consists of a lead
and one extension (12 bytes). The engine lookup at N:187e8 walks 12-byte entries.

* P_USER 55 "Signature" stores the numerator in data2 and the denominator code
  in the channel nibble. Codes 0 through 8 mean /4, /6, /8, /12, /16, /24,
  /32, /48 and /2, as in the song header.
* The lead holds the snapped tick. The low 20 bits of the first four extension
  bytes hold the nominal tick. Bytes 4–5 hold the signed bar index, with 0 at
  0x1E00. The two positions can differ. Changing meter snaps from the nominal
  tick each time (C:2fe6e, C:300ec).
* After a change, the new opening meter survives collisions with the first
  entry. When two later changes snap to the same bar line, the later one
  survives (C:302a6). A longer bar can also bring a change back to bar one.
  That change then supplies the header and count-in. File order can differ
  from playback order. See [the resave checks](../../tools/oracle/321.md#opening-meter-and-count-in).
* The first entry is placed before the origin so that whole bars lead up to 0x1E00: 4/4 at
  position 0 with bar index -10 (10 x 768 = 7680), 3/4 at 192 with -13, 11/8 at 288 with -7,
  7/8 at 288 with -11. All 13 files obey this.
* P_USER 56 "Repeat": data2 = small count (1..8), extension = copy of the lead with bit7 set.
  Meaning UNKNOWN.

---

## 5. Census tool

`tools/re/son_event_census.py [-v] [ROOT ...]` walks every block through the pointer table and
prints: files skipped, block types per slot class, structural issues, terminator statistics,
the (slot class, status, subtype) census with extension-count patterns, `f` values and an
example file/offset, the undocumented combinations, ordering/pairing violations (I1 = position
order, I2 = editor pitch tie-break), arrangement statistics and per-offset header byte
distributions split by slot class and block type (`-v` for the full distributions).

## 6. Open items

* Header +0x0B, +0x0C, +0x1E/+0x1F and all of +0x20..+0x2B: need NOTATOR.FTN or controlled
  saves from the running program (change one dialog field, diff the file).
* Note-attribute extension layout; geometry bytes of notation symbols (59-75).
* Denominator codes 4 and 8, Repeat entries, and the extension's bytes 2-3 in slot 15.
* Internal layout of the slot 6 (0xFF) and slot 7 (0xF5) blobs.
* Unit of LOOP (+0x12) and the built-in groove numbering.
* The 148 status-0 events without the deleted marker in pattern tracks.

### Milestone 3 track header & `P_USER` resolution

* **Track header bytes**: `+0x0B` bits 4 and 3 store clef MSBs (clefs `8..15`); `+0x0C` stores Hyper Edit per-track state (`hyper.rs::HyperTrackState`); `+0x1E` is the NUL terminator for the track name.
* **`P_USER` subtypes**: `16..19` HD audio stub (`SUP16 Tree 31` uncalled in `CREATOR.RSC`, routed to no-op hook `N:0x1a2d2`); `20` Load Song filename unpacking; `24` Send SysEx / filename; `25` Touch / DIN switch; `31..34` Pattern Switch (`columns C=2, D=3, A=0, B=1`, `data2 <= 99`); `56` Repeat confirmed notation-only playback no-op (`N:0x1431c..0x14328`).
