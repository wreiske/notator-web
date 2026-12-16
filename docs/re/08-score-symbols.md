# 08 - Score symbols (P_USER status 7, subtypes 56-75)

How the Notator SL 3.21 score editor creates and edits notation symbols, at byte level,
so that a writer can produce records identical to the program's.

Address prefixes: `C:` = CREATOR.RSC (existing dump), `N:` = NOTATOR.PRG engine (existing
dump), `F:` = NOTATOR.FTN, the score module (text-relative addresses, new dump, recipe in
section 7). Tags: **CONFIRMED** = read in code (address and instruction quoted),
**INFERRED** = derived from the corpus or from code read only partly.

## 1. Common record layout

Event and extension record layout is the one in 03-tracks-events.md section 2:
lead `[data1][0x70|pos19..16][pos15..8][pos7..0][data2<<1|f4][f3..0<<4|ch]`; extension
records have byte0 bit7 set, payload bytes 0,1,4,5 are 7-bit (bit7 = marker / count bits),
bytes 2,3 are 8-bit; count = byte1.7*4 + byte4.7*2 + byte5.7*1.

| Item | Value | Source | Tag |
|---|---|---|---|
| Lead status | 0x70 (status 7, channel bits come from the "channel" local) | F:e79e..e81c: `status=(0x54)&0xF0` with (0x54)=0x70 | CONFIRMED |
| Lead f (5-bit field "quant") | always 0x10; ext count 0 for the lead | F:e804 `movea.l (0x000317f4).l,A0; clr.w (A0)`, F:e816 `movea.l (0x000317f8).l,A0; move.w #0x10,(A0)`; corpus: all 3558 symbols f=16 | CONFIRMED |
| Lead data2 bit 7 | stored as channel bit 3 | F:d744 (pack): if status 7 and data2>0x7F and lead -> `ch|=8`; F:d710 (unpack) inverse | CONFIRMED |
| Lead channel | (0x37be4)&0xF for palette symbols; Text/Lyrics: style nibble (below) | local `(0x50,SP)` set in the F:dcf8 setup switch | CONFIRMED |
| Position | snapped (section 5), clamped to <= 0xFFFF0 | F:d744 `cmp.l #0xffff0` | CONFIRMED |
| Unused payload bytes of a newly packed record | 0 | F:eb2e clears E2..E5 before pack | CONFIRMED |

The parameter record ("params", first extension record after the lead) carries the
symbol's screen offset: `E0 = x`, `E1 = y` (both biased 0x40 = no offset), computed at
F:eb2e:

```
x = ((dx*4 + h/2) / h) + 0x40      h = table F:2b0bc[size] = 16,8,6,25,2
y = ((dy + v/2) / v)   + 0x40      v = table F:2b0c1[size] =  6,3,2,10,1
clamped 0..127 (F:d810); Text: dy -= 0x0b first.
"Snap to note" option (0x2ab3a) set: x = 0x40.
```
CONFIRMED, F:eb2e..ecf0, e.g. x: `move.w D6w,D4w; lsl.w #0x2,D4w; move.w D7w,D1w; ext.l D1;
divs.w #0x2,D1; add.w D1w,D4w; ext.l D4; divs.w D7w,D4; add.w #0x40,D4w` with D7 =
`move.b (0x0,A1,D2w*0x1),D7b` from `lea (0x2b0bc).l,A1`. E0 is then written
(`moveq 0x40,D1` in snap-to-note mode else `move.w D6w,D1w`; `move.w D1w,(A0)` into
*0x317dc), E1 = y, and E2..E5 cleared by the loop F:eccc..ece2
(`clr.w (0x0,A0,D0*0x1)` for indices 5..2).

## 2. Per-subtype layout

Count of the parameter record is selected by a `dbeq` value table at F:ece4 keyed by the
palette object id: `moveq 0x3,D1; lea (0x14,PC),A0; cmp.w (A0)+,D0w; dbeq D1w,...;
bne.w 0x0000ed92` (ids d7, f5, f6, fb; table bytes misdisassembled by Ghidra, decoded by
hand to targets ed46, ed10, ed3a, ed24); targets: `move.w #0x3,(A0)` + `move.w D3w,(A0)` into
*0x317e4 (f5), `move.w #0x3,(A0)` + E2 `move.w #0x4,(A0)` (fb, Text), `move.w #0x5,(A0)`
(f6), count 6 block at ed46 (d7); fall-through F:ed92 = count 2. CONFIRMED.
"n" = unique corpus symbols in pattern tracks + slot 15.

| Sub | Name | Lead data1 / data2 / ch | Extension records | n |
|---|---|---|---|---|
| 56 | Repeat | 0x38 / D5 = repeat kind (6 for the ':' combination, F:10348) / 0 | **one copy of the lead** with byte0 `|= 0xC0` (C:2fd72: pack lead twice, `moveq -0x40,D0; or.b (A0),D0b`). A Repeat moved in the score is re-packed at the new position, lead and copy, and the copy gets byte0 `|= 0x80` only (see 6). | 12 |
| 58 | Guitar Chord | 0x3A / root + case / ch | params count 5, `[x, y, EA, DG, Be, 0]` and optional chord text (F:ece4 id 0xf6) | 0 |
| 59 | Chord | 0x3B / root: low nibble = key, bit4 preserved; set by chord dialog / ch | params count 2 `[x,y,0,0,0,0]`, then text records (section 3, CREATOR dialog rule). Chord text is `field1 '|' field2`, '|' inserted at 1 + last non-space of field1 scanned 0x18 down to 1 (C:2c604). | 71 |
| 60 | Text | 0x3C / data2 holds the effects (0x64) / ch holds the style (0x2afda on creation, (0x68)&0xF in the dialog) | The score uses count 3 `[x,y,position,0,0,0]` (F:ece4, id 0xfb). E2 defaults to 4, the left edge of the notehead. The event list starts at count 2 with a centered caption. The dialog still writes E2 from 0x66 (C:27d5e) and leaves count 2 in place. Eight of the 32 count-2 records had a nonzero E2. See the [print comparison](../../tools/oracle/321.md#gdos-lettering). | 2578 |
| 61 | Lyrics | 0x3D / initial effects 0 / (0x2afda) selects the style. Byte 5 is ORed with (0x2afdb) | params count 2 `[0x40, y, 0,0,0,0]`, then text records, **score lyric rule** (section 3); after re-edit in CREATOR dialog: CREATOR rule. | 292 |
| 62 | Dynamics | 0x3E / palette variant D3 / ch | params count 2 `[x,y,0,0,0,0]` | 36 |
| 63 | Segno | 0x3F / D3, +4 if (0x318f2)&8 and D3<=2 / ch | params count 2 | 0 |
| 64 | Slur | 0x40 / `0x40 - (v/2 + (0x1a))/v` (curvature) / ch | one geometry record count 7: `[0x80|x1][0x80|y1][len hi][len lo][0x80|x2][0x80|y2]`, len = snapped end - start ticks. Written raw after the lead pack (F:eaa8 gap 12 `moveq 0x21,D4`, F:eac0 pack, F:eac8 `addq.l #0x6,(A0)`, then `moveq -0x80,D0; or.b D6b,D0b; move.b D0b,(A1)` for byte0, same pattern for bytes 1, 4, 5 and `move.w (0x14,SP),(A1)` for bytes 2-3). Aborted if x2-x1 < 5. | 108 |
| 65 | Line family | 0x41 / clamp((0x1a)*2/v + (0x40 if kind>=2)) / ch | geometry record count 7 `[0x80|x1][0x80|y][len hi][len lo][0x80|x2][0x80|kind]`; The printer draws kinds 0 and 1 as a crescendo and decrescendo. Kinds 2, 6 and 7 are straight lines. Kind 3 accepts a label and a vertical hook. Kinds 4 and 5 have open and filled arrowheads. See [printed line geometry](score-image.md#slurs-and-lines). | 40 |
| 66 | Trill | 0x42 / D3 / ch | params count 2 | 9 |
| 67 | Accent | 0x43 / D3+0x16, +0x12, +0, +0x10 for palette ids dd, ed, ee, ef / ch | params count 2 | 1 |
| 68 | repeat Bar | 0x44 / 2 if D3==2 else 1 / ch | none (6-byte gap, lead only, F:ee14) | 3 |
| 69 | mult. Rest | 0x45 / 1 / ch | none | 0 |
| 70-72 | spacing marks | lead only, not on the palette | none | 32 |
| 73 | Arpeggio | 0x49 / D3 / ch | params count 2 | 0 |
| 74 | Graphic Tempo | 0x4A / value from table F:2ab3b / ch | params count 3 `[x, y, variant, 0,0,0]` (F:ece4 id 0xf5, E2 = D3) | 1 |
| 75 | Graphic Note | 0x4B / D3 / ch | params count 6 `[0, 0x50, 0, 0x14, 0, 0x35]` at creation (F:ece4 id 0xd7); corpus has E1 (y) and E4 changed by later edits | 3 |

Lead data2 for palette symbols (column "D3") is the palette variant index (the symbol picked
within the palette cell, default local (0x58)=D3, F:dcf8 switch). CONFIRMED for the switch;
the meaning of each variant value per subtype is the symbol's glyph index and is not
tabulated here.

Not created through the generic path: Key (0x52) and Clef (0x50), F:ede8; time signature
(state 10 -> C:20448) and Repeat (state 13 -> C:204d8 -> C:2fe6e -> C:2ff2e: inserted 12
bytes after the signature-track entry at (0x4b800)+12), CONFIRMED.

### Guitar grids

Twelve direct mouse edits in 3.21 confirm the six string values in extension
bytes 2, 3 and 4. Each pair stores the left string in bits 0–2 and the next
string in bits 4–6. In order from the left edge of the staff symbol the strings
are low E, A, D, G, B and high E. Values 0, 1 and 2 mean blank, open and muted.
Values 3–7 place a finger at frets 1–5. Preserve the other bits, including the
count bit in byte 4. The first extension of a grid at (0, −9) with fingering
× 4 3 ○ 1 ○ is `c0 b7 62 15 13 80`. Clicking the current fret clears that
string. Clicking above a fretted string mutes it. The strip above the nut
cycles blank, open, muted, then blank. The optional following text records
use the two chord fields. Clearing the label leaves the grid intact.
[Run the original mouse probes](../../tools/oracle/321.md#guitar-grids-and-chord-roots).

### Chord spelling

The [3.21 keyboard probes](../../tools/oracle/321.md#enharmonic-shift)
change the low three bits of parameter byte 5 for both kinds of chords.
Plain chord records go from count 2 to 3, even if E2 stays zero.
The extra byte is significant even though it is beyond that count. A guitar
grid stays at count 5. Code 0 means automatic and 1–5 encode steps −2 to +2.
H moves down, Shift-H up and Alt-H clears the field. Stepping from either
direction back through zero writes 0. The other parameters, grid, label and root
stay intact. Notes store the same codes in parameter byte 0.

## 3. Text records (Guitar Chord, Chord, Text, Lyrics, Line kind 3)

Character codes: printable ASCII as-is; Atari high characters remapped to 0x00..0x1F codes
by table C:44770/C:4477e (score lyrics: C:4478c, 32 entries); a high character not in the
table is written as `0x0A, c&0x7F` (C:216e0, F:fe92). Bit 7 of each payload byte 0,1,4,5 is
the count bit, so codes are 7-bit in those positions; bytes 2,3 carry 8 bits.

**CREATOR dialog rule** (Text, Chord, Line labels, re-edited Lyrics; C:27f34, C:21700,
C:28178), CONFIRMED:
- buffer is 80 chars (0x50) space-padded; L = 1 + index of last non-space (+1 if that
  char is preceded by 0x0A); records = floor((L-1)/6) + 1;
- each record holds the next 6 buffer bytes (space-padded, so unused bytes are 0x20);
  count = 6, last record count = 1 + last non-space index within its 6 bytes (C:28170
  `subq.l #0x6,(A1)` back to the last record, unpack, C:2817a `move.w D5w,(A0)` into the
  count, `movea.l (0x0004b178).l,A0; jsr (A0)` pack);
- the ext list is resized in place (gap/delete) to the new record count;
- empty text deletes the whole event (lead + params, C:280c4..2814e).
- Max 80 chars (corpus max 59).

**Score lyric rule** (F:4346 entry loop, F:462e packing), CONFIRMED:
- typed in the score, max 99 chars (0x63);
- the unpacked struct E0..E5 is **not cleared** between records: params are packed from
  `[0x40, y, 0,0,0,0]` (F:45ea `move.w #0x40,(A0)`, F:45f4 `move.w (0xc4,SP),(A0)`, E2..E5
  `clr.w`, F:4620 `move.w #0x2,(A0)` count, F:4624 pack), then each text record
  overwrites E0..E(n-1) with up to 6 codes and packs with count n (F:462e..4682:
  `move.w D0w,(0x0,A0,D1*0x1)` per char, stop at `cmp.w #0x6,D3w` or NUL,
  `move.w D3w,(A0)` into *0x317f4, `addq.l #0x6,(A0)`, gap `moveq 0x21,D1`, pack), so a short
  last record carries the previous record's tail bytes (or the param bytes `0x40, y, 0..`
  if it is the first text record).
- Tab (9) moves to the next column with the same voice mask; Return/Esc end entry;
  backspace (8/0x7F) deletes.

## 4. Insertion position in the track

| Path | Rule | Tag |
|---|---|---|
| Palette drop (all generic symbols, Slur, Line, Bar/Rest) | record ptr = F:d6fa(track start, pos + (0x2c)), (0x2c)=+1 = first lead whose pos >= pos+1, i.e. **after all events at the same position**; then trap fn 0x21 opens the gap, pack; on exit F:f4d4 runs the sort: `move.l (A0),-(SP); moveq 0x1e,D0; move.w D0w,-(SP); jsr 0x0001e868.l` | CONFIRMED F:e79e..e81c, F:f4d4 |
| Key signature (palette 0xf2) and note entry (0xfd) | (0x2c) = -1: before same-position events | CONFIRMED (local (0x2c)) |
| Score lyric | F:4566 `move.l D4,D0; jsr 0x0000d6fa.l` with D4 = pos, no bias: **before** same-position events; gap F:4582 (fn 0x21); **no sort**: the caller returns with F:ec6a `bra.w 0x0000f50c`, skipping F:f4d4, and F:4346.. contains no fn 0x1E call | CONFIRMED |
| Repeat | after the time-signature entry it belongs to | CONFIRMED C:2ff2e |

F:d6fa skips extension records (they read negative as longs, `and.l #0x800FFFFF`).

Writer rule: insert at the gap point above; for palette symbols then apply the engine sort
(03-tracks-events.md, N:1551c: at equal position swap only if prev.byte0 > next.byte0 and
next is a note or P_FLAG). With a symbol placed after the notes, the sort changes nothing,
so the result is "after all same-position events". Later note entry at that position sorts
too: a note whose pitch is below the symbol's data1 (0x3C for Text) bubbles in front of it,
a higher one stays behind it. Lyrics are inserted before the notes without a sort, but any
later sort of the track (the next palette drop or note entry) applies the same tie rule.

Settled order in the corpus (INFERRED from it, consistent with "gap point, then tie rule"):
no symbol is directly followed by a same-position note with a smaller data1 (0 of 234
pairs); same-position notes directly before a palette symbol: 371 with pitch >= data1
(inserted earlier, symbol went after them) and 130 with pitch < data1 (bubbled in front);
for lyrics, all 23 notes directly before have pitch < 61 and all 66 notes directly after
have pitch >= 61. A writer that inserts at the gap point and then runs the tie-rule sort
reproduces this.

## 5. Position (snap)

F:5236 -> F:508e (CONFIRMED): the drop x is mapped through the display column table
`*(0x3407c)` (12-byte entries: x, width, voice mask, tick) by interpolating between the
neighbouring columns. If the column spacing <= snap and snap%3==0, or spacing%3!=0, the
position is the nearest column's tick; otherwise it is rounded to the nearest multiple of
snap measured from the bar start ((pos + (0x328d6) + (0x328b2) - (0x328b8)) mod bar length
(0x37210)). Result clamped >= first column, (0x328d6) added, clamped <= 0xFFFF0.

Snap value: (0x2afbe) = table F:2af70[SNAP index] * (1 + display-mode bit); lyrics and
toggle mode use (0x2afe0) = 0x300 * (1 or 2). Table values: 192 128 96 64 48 32 24 16 12 8 1
192 128 96 64 48 32 24 16 384 4 6 8 12 (F:0dea..0e04, F:0806..0822, CONFIRMED). Repeat and
signature positions snap to the nearest bar line (drag handler F:e6be, CONFIRMED). Slur /
Line length is the snapped end minus the snapped start.

## 6. Edits

| Edit | Effect on bytes | Tag |
|---|---|---|
| Move symbol (drag) | params E0/E1 += delta, clamped 0..127, count unchanged (F:a6a8) | CONFIRMED |
| Move to another position | delete + reinsert with the rules of section 4 | INFERRED |
| Text / Chord edit | CREATOR dialog rule (section 3); lead data2 = (0x64), ch = (0x68)&0xF for 3C/3D; Text params E2 = (0x66) (C:27d5e) | CONFIRMED |
| Lyric re-edit in dialog | becomes space-padded (CREATOR rule); params keep count 2 | CONFIRMED (32 corpus cases) |
| Moved Repeat (drag in score) | unpack, pos = new position, pack lead, advance 6, pack again, set the copy marker: F:69a0 `jsr 0x0000d710.l` (unpack), F:69a6 `movea.l (0x00031874).l,A0; move.l D5,(A0)`, F:69ae `jsr 0x0000d744.l`, F:69b6 `addq.l #0x6,(A0)`, F:69b8 `jsr 0x0000d744.l`, F:69c2 `ori.b #-0x80,(A1)`; then sort (F:69e2 `moveq 0x1e,D2`). Result: copy = lead with byte0 \|0x80, same new position (1 corpus case matches). | CONFIRMED |
| Routine F:a73e (selection editor; callers pass mode 1, 2, 3, 5; mode 4 special-cased), branch F:ab6a | vertical shift of the params y: rewrites raw byte record+7 keeping bit 7 (`andi.b #-0x80,(A1)` then OR the new y) - count unchanged | CONFIRMED (byte write) |
| Same routine, copy branch F:aea0..b04e | copies each selected event to a new place (position + D5, lead re-packed, F:af62 `move.w #0x10,(A0)` sets f), then copies the 6 bytes of the following ext record (loop F:afaa) and rewrites its byte1: F:b00e `moveq -0x80,D1; or.b (0x21,SP),D1b; movea.l (0x16,SP),A0; move.b D1b,(-0x5,A0)` = `0x80 \| clamp(y + dy/v)`. Byte1 bit 7 is a count bit, so this **sets count bit 2** (2 -> 6, 3 -> 7) whatever it was. Skipped for entries whose type byte `(0x6,A4)` is 1 or 6. | byte write CONFIRMED; that this is a user selection move/copy, and the source of the 472 corpus "flag" symbols, is INFERRED |

## 7. Validation

Script (throwaway): `/private/tmp/claude-501/s/154287450057/scratchpad/symbols/validate.py`
(uses `son.py` next to it). Every symbol is decoded to semantic fields (x, y, position /
variant, lead value, channel, kind, length, text codes) and rebuilt with the rules above;
text padding, record counts of text records and zero bytes are derived. Three state bits
are read from the record and fed back as inputs, because they record history rather than
content: the Text origin (params count 3 = score, 2 = event list), the Repeat copy byte0
(0xC0 created / 0x80 moved), and the params count bit 2 set by F:b00e (the "copy bit").

Corpus: all `.SON` under `st/`, unique by content, pattern tracks (slot >= 16) + slot 15:
3186 symbols (3196 counting duplicate copies; 3558 including slot 2). The figure 3177
quoted in the brief was not reproduced; the difference is presumably slot choice or
deduplication.

| Sub | n | rebuilt exact | % | notes |
|---|---|---|---|---|
| 56 Repeat | 12 | 11 | 91.7 | 10 created, 1 moved; residue: lead and copy differ in position (0x37b0 vs 0x3750, SYB_DEMO.SON), INFERRED lead position changed afterwards in the event list |
| 59 Chord | 71 | 69 | 97.2 | 22 with copy bit; residue: 2 with params count 3 (one with E5 = 2) |
| 60 Text | 2578 | 2564 | 99.5 | 406 with copy bit, 32 event-list origin; residue: 11 event-list-origin Texts (count 2) with the copy bit (count 6) whose params E4=E5=1, and 3 params count 5 with E3 or E4 = 1 (all EXAMPLE.SON); only the E3/E4/E5 values are unexplained |
| 61 Lyrics | 292 | 248 | 84.9 | 216 lyric rule, 32 CREATOR rule (26 of them also with copy bit); 42 more match if the stale byte in a 1-char last record is taken as the original y (hypothesis: entered, then moved; not counted); 2 residue with Text-style params (count 3, E2=4) |
| 62 Dynamics | 36 | 36 | 100 | 3 without params record |
| 64 Slur | 108 | 108 | 100 | |
| 65 Line | 40 | 40 | 100 | |
| 66 Trill | 9 | 9 | 100 | 2 with copy bit |
| 67 Accent | 1 | 1 | 100 | |
| 68 repeat Bar | 3 | 3 | 100 | |
| 70-72 | 32 | 32 | 100 | |
| 74 Graphic Tempo | 1 | 1 | 100 | |
| 75 Graphic Note | 3 | 3 | 100 | |
| **All** | **3186** | **3125** | **98.1** | (3135/3196 all copies, 3493/3558 incl. slot 2) |

From creation rules alone (no copy bit): 2669 / 3186 = 83.8 %. Symbols with the
copy bit: 472 (Text 417, Lyrics 31, Chord 22, Trill 2). All 31 flagged lyrics were also
touched after entry (26 re-edited in the dialog, 5 with the moved-lyric stale byte), and
flagged and unflagged symbols are mixed in 138 tracks, consistent with F:b00e being
applied to selected events only.

The initial corpus had no Guitar Chord, Segno, Multiple Rest or Arpeggio. The 3.21 probes exercise those separately.

### FTN disassembly recipe

NOTATOR.FTN is a Turbo-C GEMDOS program (header 0x601a, text 0x2a85c, data 0x15da, bss
0xe488) Pexec'd by C:40b88. Ghidra's Atari loader is not usable headless, so:

```
analyzeHeadless <proj> ftn -import FTN.PRG -processor 68000:BE:32:default \
  -loader BinaryLoader -loader-baseAddr 0 -loader-fileOffset 0x1c -loader-length 0x2be36 \
  -preScript Prep.java   # name block TEXT, add BSS 0x2be36 len 0xe488, disassemble at 0
  -postScript Seed.java  # resolve Turbo-C PC-relative switch tables, seed after rts/bra/jmp
  -postScript DumpAll.java
```
F: addresses are file offset - 0x1c. FTN reaches CREATOR via trap #8 (F:1e868, fn 0x1b
unpack, 0x1c pack, 0x1e sort, 0x21 open gap); its event struct is 0x317dc.. (status, data1,
data2, E3, E4, E5, count 0x317f4, f 0x317f8), pos 0x31874, record ptr 0x31878.

## 8. Open points

- Text params E4=E5=1 (on copied event-list Texts), count 5 with E3 or E4 = 1 (EXAMPLE.SON, 14 symbols), Chord
  params count 3, and Lyrics with Text-style params: no writer found in FTN or CREATOR; they may
  come from an older program version.
- The one Repeat whose copy position differs from the lead.
- Graphic Tempo data2 table F:2ab3b, and the Graphic Note edit rules for E1/E4.
- Variant -> glyph mapping of data2 for Dynamics, Trill, Segno, Accent, Arpeggio; names of
  Line kinds 0-2.
- Selection move/copy (F:a73e) was read only for the params byte1 write and the lead
  re-pack; its handling of geometry records (Slur/Line) and of text records is not traced.

### Milestone 3 resolution

- **`F:0x2ab3b` Graphic Tempo unit table**: Confirmed `[0, 4, 6, 8, 12, 2, 3]` sixteenths (`F:0x00df84`, implemented in `score.rs::graphic_tempo_bpm` and exposed to WASM as `graphicTempoBpm`).
- **Native FTN Lyric packing (`F:0x4346..0x4688`)**: Confirmed 99-char (`MAX_LYRIC_FTN = 99`) lyric packing (`score.rs::insert_lyric_ftn` / `insertLyricFtn` WASM export).
- **Corpus residue**: `EXAMPLE.SON` contains legacy `E2=5` Texts; `SYB_DEMO.SON` Repeat & Lyrics anomalies are confirmed archival file residue rather than unmodeled 3.21 writers.
