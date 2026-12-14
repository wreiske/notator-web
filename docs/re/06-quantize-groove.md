# 06 - Track QUANTIZE and GROOVE (Notator SL 3.21)

Sources: `st/ghidra_proj/dump/CREATOR.RSC.asm.txt` / `.c.txt` (`C:`), `NOTATOR.PRG.asm.txt`
plus a raw opcode scan of `st/NOTATOR.321/NOTATOR.PRG` (`N:`), resource strings of
`CR3.RSC` / `SUP16.RSC` / `CREATOR.RSC`, and the corpus (133 `.SON` files found with
`st/hatari_work` excluded, 128 parseable; throw-away scripts in the session scratchpad, not
kept in the repo).

Tags: **CONFIRMED** = code read (and corpus agrees where it can), **INFERRED** = partial code
or corpus pattern, **UNKNOWN**.

Globals used below (CREATOR "current event" interface, all are pointers into the engine):
`*4b2c0` = pointer to the current 6-byte record, `*4b2bc` = position long, `*4b10e` = status
byte, `*4b112` = data1, `*4b116` = data2 (velocity), `*4b11e` = the 5-bit `f` field,
`*4b11a` != 0 = extension record, `(*4b170)()` = unpack current record into these,
`(*4b178)()` = pack them back. `FUN_4227c` = `trap #8`; fn 0x1D (N:15292) = "go to the
matching note-off of the current note-on", fn 0x30 (N:15494) = sort the track.
`FUN_42828` = signed 32-bit divide truncating toward zero, `FUN_4289c` = remainder (sign of
dividend), `FUN_427de` = multiply.

---

## 0. Corrections to earlier notes

| Earlier statement | What the code shows |
|---|---|
| header +4 indexes the name table at C:46b8d (" def ","4","4- 6",...,"768") | **Wrong as far as the algorithm goes.** That table has 17 entries (header +4 has 19 values) and the quantize code never uses it: header +4 values 0..10 index the **word table at C:43690**; values 11..18 select *Adaptive Groove* set 1..8 (section 2.8). CONFIRMED by C:30b62 and by the corpus (index 4 sits on the 48-tick grid, not 96). What the 17-name table is used for was not located (its only reference is the pointer table C:46930); the hybrid names ("8-12", "16-24") suggest the score display format (INFERRED). |
| `f` of the note-off is "the fine remainder" | Correct, and the exact form is `f_off = 16 + ((delta + 0x80) & 7)`, see 2.4. |
| GROOVE positive = user grooves, negative = built-in | CONFIRMED (C:323ca, C:31c6c). |

---

## 1. Where quantize / groove are applied (Question 1)

**Both are applied destructively to the stored event positions in CREATOR at the moment the
parameter is set; the playback engine never looks at header +4 or +8.** The original timing
is kept in the `f` fields so that the next quantize/groove call can undo the previous one
first. **CONFIRMED.**

Evidence:

* Track-parameter editor, C:127d2..C:12808 (and the keyboard variant C:13888..C:138bc):

  ```
  000127d6  cmpi.w #0x7c,(0x0,A4,D0w)     ; UI object 0x7C = QUANTIZE
  000127de  cmp.w D5w,D6w / beq           ; value changed?
  000127e2  move.w D6w,D2w  (new) ; move.w D5w,D1w (old) ; move.w D3w,D0w (slot)
  000127e8  jsr 0x00030b62                ; re-quantize the track now
  000127f2  cmpi.w #0x7d,(0x0,A4,D0w)     ; UI object 0x7D = GROOVE
  00012802  jsr 0x000323ca                ; re-groove the track now
  ```
* C:1b628 calls C:1a666 from the foreground loop. While recording,
  C:1a68c compares the current position with the previous sample at C:4b964.
  A decrease runs the timing commands on Slot 1. A hardware Cycle rewind
  alone only advances the layer and closes held notes. The screen can miss
  an entire wrap when it is busy. C:1a6e2 stores the position again on exit.
* C:306ce..C:30702 runs at the end of a take, after the Arrange shift. The new
  records are processed on the destination before the old part is merged.
  A user groove can therefore reference different material in a live overdub
  and at Stop. Both sites pass 10 as the previous grid to C:30b62, even on
  a track that already has a grid. For a collapsed linked note pair this
  selects a one-file-tick minimum. After quantizing, both sites read GROOVE
  again before deciding whether to run C:323ca.
* All consumers of field 4 / field 8 through the accessors `C:1ac02 / C:1ab52` are in these
  routines or in dialogs: C:121ae, C:121c8, C:121d4, C:14536 (init), C:1a1d6, C:1a268, C:1a69e,
  C:1a6c2, C:25b86, C:306d2, C:306f2, C:30b76, C:30b86, C:30b9a, C:3232e, C:32394, C:323f2,
  C:3241e, C:3bc92, C:3bd02.
* Engine: in the playback path A6 = track header (N:1464c `move.b (0x3,A6)`, N:14aae/14b10
  `(0x5,A6)`, N:14b7a `(0x6,A6)`, N:14b42 `(0x7,A6)`, N:14ac8/14afc `(0x9/0xa,A6)`,
  N:1692c `(0x10,A6)`, N:16c06 `(0x12,A6)`, N:16952 `(0x14,A6)`). A scan of the complete
  TEXT segment of `NOTATOR.PRG` (44236 bytes, including the regions Ghidra left as data) for
  any opcode with a `(d16,A6)` source or destination and displacement 4 or 8 finds
  **no access** (the three raw hits are `btst #4,(1,A6)`, `cmp.b #4,..`, `btst #8,..`
  false positives). The engine also has no reference to song header 0x32D/0x32E/0x330..0x36F
  (all 11 words in that value range in the TEXT segment are branch or PC-relative
  displacements).
  The only engine code that touches `f` is pack/unpack (N:18e44 / N:18eec) and the sort
  fix-up N:155bc. CONFIRMED for the A6 path; an access through another base register cannot
  be excluded by a scan but none is visible in the disassembled playback code.
* Corpus: notes of tracks with QUANTIZE index *i* already sit on the grid of table entry *i*
  (section 5).

Consequences for a reader / library:

* To play or export a song, use the stored positions as they are. Do **not** apply header +4
  or +8 again.
* Header +4 / +8 only say "what was applied last through the track parameter". They are not
  reliable descriptions of the data: segment functions ("Do Quantize", event-editor
  quantize, length functions, humanize) quantize events without touching +4, and events
  edited/inserted later are not re-quantized (inserts get `f = 0x10`).
* QUANTIZE and GROOVE are mutually exclusive: setting a quantize != 10 clears +8
  (C:30b70..C:30b86), setting a groove != 0 forces +4 = 10 (C:32412..C:3241e). Corpus:
  all 39 tracks with a valid groove have +4 = 10. The 40 blocks with +8 = 0x17 (two copies of
  `HORNPOEM.SON`, +4 = 2 or 4) are outside the UI range; origin UNKNOWN.

---

## 2. Quantize (Question 2)

### 2.1 Entry point `FUN_30b62(D0 = slot, D1 = old index, D2 = new index)` - CONFIRMED

```
if new != 10 and header[+8] != 0:  header[+8] = 0          ; C:30b6c..30b86
header[+4] = new                                           ; C:30b94..30b9a
fix = 2;  if old == 10 and new != 10: fix = 3              ; C:30ba0..30bae
if new != 10: last_quantize (C:462ba) = new
if new > 10:  adaptive_quantize(slot, show=0, set = new-11) ; FUN_3c65c, section 2.8
else:         quantize_track(slot, fix, grid = TABLE[new], mode = *(C:4b856))  ; FUN_30bfc
```

### 2.2 Grid table (the table actually used: 11 words at C:43690) - CONFIRMED

| +4 | grid, 1/768 song | grid, 1/1536 song (table) | effective in 1/1536 (after 2.3 step 1) | note value | name (INFERRED) |
|---|---|---|---|---|---|
| 0 | 192 | 384 | **192** | 1/4 | 4 |
| 1 | 128 | 256 | **128** | 1/6 (quarter triplet) | 6 |
| 2 | 96 | 192 | 192 | 1/8 | 8 |
| 3 | 64 | 128 | 128 | 1/12 | 12 |
| 4 | 48 | 96 | 96 | 1/16 | 16 |
| 5 | 32 | 64 | 64 | 1/24 | 24 |
| 6 | 24 | 48 | 48 | 1/32 | 32 |
| 7 | 16 | 32 | 32 | 1/48 | 48 |
| 8 | 12 | 24 | 24 | 1/64 | 64 |
| 9 | 8 | 16 | 16 | 1/96 | 96 |
| 10 | 1 | 1 | 1 | off (default) | 768 |
| 11..18 | - | - | - | Adaptive Groove set 1..8 | set name (2.8) |

Raw bytes at C:43690: `00C0 0080 0060 0040 0030 0020 0018 0010 000C 0008 0001 0001`.
Entries 0..9 are rebuilt whenever the resolution flag is read (C:158da..C:1594e):
`TABLE[i] = bar / DIV[i]` with `bar = 0x300` or `0x600` (song byte 0x32F bit 0) and the
divisor words at C:436cc (dumped: 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 768; the loop covers
only the first 10). Entry 10 is never rebuilt and stays 1. Corpus confirms the doubling (index 5, 7, 9 in 1536 songs sit on 64 / 32 / 16).
The "def" / "4- 6" style names do not belong to this parameter (section 0). The printable
names of values 0..10 are INFERRED from the divisor words (which end with 768, matching the
known "768" = off); they are not needed for the algorithm.

Index 10 ("768", grid 1) is not a no-op: every note is de-quantized from `f` and "quantized"
to a 1-tick grid, i.e. **restored to its original position** with `f = 0x10`.

### 2.3 `quantize_track` = `FUN_30bfc(D0 = slot, D1 = fix, D2 = unused, stack: grid, mode)` - CONFIRMED

`mode` is the global *Quantize Mode* word C:4b856. It is a program setting, **not stored in
the song** (initialised to 1 at C:138fa; changed only by the Functions-menu handler
C:154a0; no save/load reference). Menu objects 0x5A..0x5F map to modes 0,1,2,4,3,5
(C:14b60..C:14baa); with the menu strings of `CR3.RSC` in order this gives (INFERRED naming):

| mode | menu entry | behaviour |
|---|---|---|
| 0 | Musical Quantize I | note-ons to grid, note-off follows by the same delta |
| 1 | Musical Quantize II (**program default**) | as 0 plus an error carry (below) |
| 2 | Capture Quantize | as 1, but only notes within RANGE, pulled by STRENGTH |
| 3 | On & Off Quantize | note-ons and note-offs each quantized on their own |
| 4 | On Quantize | note-ons only, note-off stays (length changes) |
| 5 | Quantize All | every lead event quantized on its own |
| 9 | Humanize (menu, not a mode) | random displacement |
| 10..16 | Length Quantize, Length Quantize & Min, Minimum, Maximum, Fixed Length, Length Add, Subtract | note-off only (2.7) |

```
quantize_track(slot, fix, grid, mode):
  1. if grid > 0xC0 and mode < 8: grid = grid / 2            ; C:30c1a..30c2e
  2. fix_mode (C:4bcc2) = fix
  3. event filter (C:30c62..30c9a, filter table C:4467a, FUN_2847e):
       mode == 5        : visit every lead record (extension records are always skipped)
       mode == 3        : visit note-ons and note-offs (status 8, or status 9 with vel 0)
       everything else  : visit note-ons only (status 9, velocity != 0)
  4. half = grid / 2 ; quarter = grid / 4 ; carry = 0         ; integer, grid 1 -> 0
  5. if grid >= 0x80 and mode == 1: mode = 0                  ; C:30d36..30d46
     qmode (C:4bcc0) = mode   (9 -> 0)
  6. for each visited event, in stored order:
       if mode < 9:
           dequantize(event)                                  ; FUN_31100, always (fix != 0)
           new = ((pos + half + carry) / grid) * grid         ; C:30d7e..30d98, pos is the
                                                              ; absolute 20-bit position
           if mode == 2:
               d = (int16)new - (int16)pos
               if |d| > CAPTURE_RANGE (C:4b852 = song byte 0x32D):
                   write event back unchanged (it stays de-quantized)
               else:
                   if S (C:4b854 = song byte 0x32E = 100 - strength%) != 0:
                       new = new - (d * S) / 100              ; 16-bit muls, divs truncating
                   carry += set_position(event, new)
           else:
               carry += set_position(event, new)              ; FUN_311be, returns delta
               if mode != 1: carry = 0
           carry = carry / 2 ; clamp carry to [-quarter, +quarter]
       elif mode == 9:   (Humanize; "grid" = amount 0..100 from the menu)
           r = rand() & 0x7FFF                                ; FUN_42b6c
           set_position(event, pos + (grid * r) / 0x7FFF - half)
       else:             length functions, 2.7
       carry += T * (pos & 0x70)                              ; anti-tamper term, see below
  7. trap 8 fn 0x30 (sort the track); if it reports a change, mark the slot dirty.
```

Rounding / tie rule: `floor((pos + grid/2) / grid) * grid` on the **absolute** position
(positions are non-negative, so truncation = floor). A note exactly half way goes to the
**later** grid line. The origin 0x1E00 = 7680 is a multiple of every grid (also of 256 and
384), so this equals rounding relative to bar 1.

Carry (modes 1 and 2 only, and mode 1 only for grids below 128 ticks): after a note was
moved by `delta`, the next note is rounded with `carry = clamp((carry + delta) / 2, ±grid/4)`
added to its position before rounding (division truncating toward zero). A note that was
played late therefore pulls the rounding of the following note late as well ("musical":
a consistently lagging phrase is not split across two grid lines). In mode 2 a note that is
out of range only halves the carry.

Anti-tamper term: `T` alternates sign every event and is
`clamp(*(C:4b86e) - 0x300, -2, +2)` (C:30cda..30cf2, C:30e86..30e98; same construct in the
groove loop C:31ee2 and the segment quantize C:2ee88). The only writer of C:4b86e found in the dump is
the self-test C:1b6ac..C:1b73c (`(vel + 4) << 4` of a scratch event after 400 calls of
C:1b86e; 0x300 when the result is 44), and that routine is gated by C:438b4, which is 1
(= skip) in the file image; C:4b86e itself is 0 in the image. Read statically this would
give `T = -2`, so **how the word becomes 0x300 at run time was not found** (the loader
NOTATOR.PRG or the copy protection may patch it). That `T = 0` in real use rests on the
corpus: over all paired notes of the dominant 1/16 row of section 5 (308312 notes), a
simulation with `T = -2` reproduces 15 % of the stored positions, `T = 0` reproduces 79 %
(= practically every on-grid note); the other large rows behave alike (29 % vs 85 % for
index 2). **Implement `T = 0`.**
Arithmetic CONFIRMED, purpose and run-time value INFERRED.

Run in 3.21 itself (emulator with hardware-accurate Intel 5C060 EPLD dongle
emulation): `C:0x13bb2` sets `C:0x4b824 = 1`, GEM timer tick `0x0a` dispatches
Play/Stop clearing `C:0x438b4 = 0`, and tick `0x14` runs `C:0x1b6ac`, reading
the 5C060 30 times to obtain `0x2C` -> **`C:0x4b86e = (0x2C + 4) << 4 =
0x0300`** (`T = 0`), then tick `0x1e` sets `C:0x4b8a8 = 4` and `*C:0x4b142 =
8`. Quantize (`C:0x30b62`) and Groove (`C:0x323ca`) match Rust byte-for-byte
(including `trap #8` fn `0x30` note-off clamping at `N:0x1561c` and `f`-swap
at `N:0x1564c`). **CONFIRMED.**

### 2.4 `set_position` = `FUN_311be(D0 = new)` and the `f` encoding - CONFIRMED

```
set_position(event, new):                    ; returns delta
    delta = new - pos
    pos   = new
    f     = (delta + 0x80) >> 3              ; arithmetic shift; stored in the 5-bit field
    write back
    if event is a note-on and trap 0x1D finds its note-off:
        if qmode < 3:                         ; modes 0,1,2, groove, adaptive
            off.f   = (delta - (f << 3) - 0x70) & 0x1F   ; = 0x10 + ((delta + 0x80) & 7)
            off.pos = off.pos + delta         ; note length is preserved
            if new >= off.pos and new < 0xFFF00:
                if fix_mode == 2: off.pos = new + 0x20
                if fix_mode == 3: off.pos = new + 1
        else:                                 ; modes 3,4,5: off is not moved with the on
            if new > off.pos: off.pos = new   ; only keep off >= on; off.f untouched
        write back note-off
    return delta
```

Quoted core (C:311d2..C:311ee, C:3122e..C:31246):

```
000311d2  move.l #0x80,D5 / add.l D4,D5 / asr.l #0x3,D5     ; D4 = delta
000311ee  move.w D5w,(A1)                                    ; f of the note-on
0003122e  move.w D4w,D0w / move.w D5w,D1w / lsl.w #0x3,D1w / sub.w D1w,D0w
00031236  add.w #-0x70,D0w / move.w D0w,(A0)                 ; f of the note-off
00031244  add.l D4,(A0)                                      ; note-off position += delta
```

Encoding summary:

* `f_on  = 16 + floor(delta / 8)`, `f_off = 16 + (delta mod 8)` (mathematical floor/mod).
  `delta = 8 * (f_on - 16) + (f_off - 16)`. Resolution: **1 tick** for a note that has a
  note-off, 8 ticks (the remainder is lost) for a note without partner and for every
  non-note event. Range: delta -128..+127 ticks; nothing clamps delta, larger values wrap
  in the 5-bit field (this is why grids above 192 are halved in step 1).
* `f = 0x10` on both events = not displaced.
* The unit is always stored ticks. In a 1/1536 song the field therefore covers only
  -128..+127 *half*-ticks; the grids are doubled, the `f` arithmetic and the 0x20 / +1
  fix-ups are not rescaled.

### 2.5 `dequantize` = `FUN_31100` - CONFIRMED

```
dequantize(event):
    d = (f << 3) - 0x80
    if event is a note-on and trap 0x1D finds its note-off:
        if qmode < 3:  d = d + (off.f - 0x10) ; d_off = d
        else:          d_off = (off.f << 3) - 0x80         ; off treated as independent
        off.pos = off.pos - d_off
        orig_on = pos - d
        if orig_on >= off.pos: off.pos = orig_on + 1
        off.f = 0x10 ; write back note-off
    pos = pos - d
    f   = 0x10                                 ; written back by the caller
```

(C:3110a `lsl.w #3 / add.w #-0x80`; C:3115c `moveq -0x10,D1 / add.w (A0),D1w / add.w D1w,D3w`.)

Re-quantizing starts from **the positions implied by the remaining offsets**. A visited
event first moves back by its displacement and then rounds to the new grid. Setting the
track to index 10 (Off) uses a one-tick grid. For linked notes the calculation is

```
orig_on  = pos_on  - (8*(f_on - 16) + (f_off - 16))
orig_off = max(pos_off - (8*(f_on - 16) + (f_off - 16)), orig_on + 1)
```

Caveats (program behaviour, CONFIRMED in code):

* The interpretation depends on the *current* mode, not on the mode that produced the data.
  A track quantized in mode 0/1/2 and then re-quantized while the program is in mode 3/4/5
  has its note-offs "restored" by `8 * (f_off - 16)` = up to 56 ticks too far; the reverse
  combination loses the note-off displacement. The file does not record the mode.
* In modes 3 and 5 a note-off visited as its own event gets `f = (delta + 0x80) >> 3` like
  any event (8-tick memory).
* Events inserted or moved by the editors are written with `f = 0x10`
  (C:1fc0e, C:1ed8a, C:3100a, C:3129a), i.e. their current position becomes "original".

Probe 32 starts with a note at file tick 7, its release at 19 and CC 7 at 31.
At 192 PPQ with a sixteenth grid, All writes positions 0, 0, 48 and memories
15, 13, 18. Off then reads 8, 24, 32. At 384 PPQ, All writes 0, 0, 0 with
15, 13, 12 and Off again reads 8, 24, 32. Musical II at either resolution
writes positions 0, 12, 31 with memories 15, 17, 16. The linked offset
`8*(15-16)+(17-16) = -7` restores all three input positions exactly.
See the [six-mode comparison](../../tools/oracle/321.md#reading-timing-memory).

Corpus observation not explained by the 3.21 code (UNKNOWN origin): about 13 % of paired
notes have `f_off` outside 16..23 in a regular pattern: `f_on >= 17` goes with
`f_off` 12..23, `f_on <= 14` with `f_off` 16..27 (e.g. (17,12..15), (14,24..27)), plus the
diagonals (15,15), (14,14), (13,13). The linear decode above still gives plausible
displacements for them (|delta| <= grid/2 as often as for the regular pairs, section 5), and
it is exactly what `FUN_31100` computes, so a library should use
`8*(f_on-16) + (f_off-16)` for any pair of values and not insist on 16..23. Candidates: an
older program version with a different rounding of `f_on`, or the same-note fix-up of the
sort (N:155bc exchanges `f` fields). The old-format marker of `03-tracks-events.md`
(header +0x27 == 0) only partly separates them: 22 % of the pairs in such tracks are
irregular versus 11 % in the others.

### 2.6 What moves, summary - CONFIRMED

| mode | note-on | note-off | other events | length |
|---|---|---|---|---|
| 0, 1, 2, groove, adaptive | rounded | shifted by the same delta | untouched | preserved (if it would become <= 0: 0x20 ticks, or 1 tick when `fix == 3`) |
| 4 | rounded | not moved (after its own de-quantize); raised to the note-on if it would precede it | untouched | changes |
| 3 | rounded | rounded independently | untouched | changes, multiple of grid, may become 0 |
| 5 | rounded | rounded independently | rounded (controllers, program, pitch, P_USER ... every lead record) | changes |

`fix` is 3 when a previously unquantized track (old index 10) gets a quantize value from the
track parameter, 2 for a change between two quantize values, 1 for segment functions and
grooves (no length fix-up at all in that case).

Re-sorting: after the pass the engine sort is called once (trap 8 fn 0x30 = N:15494 ->
N:1551c): insertion sort on position; at equal position the order is kept except the
note/P_FLAG pitch rule described in `03-tracks-events.md` section 3. Extension records move
with their lead. Because the loop walks the track in *stored* order while positions change,
the carry sequence of mode 1/2 depends on the order before the call.

### 2.7 Length functions (`FUN_3100a`, modes 10..16) - CONFIRMED, for completeness

For each note-on with a note-off: `len = off.pos - on.pos`;
mode 10, 11: `len = ((len + v/2) / v) * v`; mode 11, 12: `len = max(len, v)`;
mode 13: `len = min(len, v)`; 14: `len = v`; 15: `len += v`; 16: `len -= v`;
`if len <= 0: len = 1`; `off.pos = on.pos + len`; `off.f = 0x10`. (`v` = value typed in the
menu line, C:30aa8.) Not connected to header +4.

### 2.8 QUANTIZE 11..18 = Adaptive Groove sets - structure CONFIRMED, scoring NOT fully reduced

`FUN_3c65c(slot, show, set)`. The eight sets are stored **in the song**, in the slot-7
parameter block: `FUN_3ba62` = `trap 8 fn 0x15 (field 0x2C, slot 7) + 0x283C + 0x3C * set`,
i.e. file offset `ptr[7] + 0x2868 + 0x3C * set`, 0x3C bytes each (verified in the corpus:
the 8 names are readable there in 57 files). Factory contents: template C:47228 patched by
C:3ba88; factory names "1624", "16C+24", "1632", "All ", "Johannes", "1216", "1224", "AG 8".
Corpus use: index 16 (set 6) in 906 tracks of C-Lab's own tutorial songs, 15 in 14, 17 in 18,
13 in 1.

Set layout (8 candidate "slots" j = 0..7 per set):

| off | meaning | factory template |
|---|---|---|
| +0x00+j | candidate quantize: 0..10 = grid index of 2.2 (10 = slot unused); other values = groove number as in section 3 (negative = built-in, e.g. -3 = 16C, -18 = Free), C:3c1f4 | 10,3,4,5,6,10,10,10 |
| +0x08+j | segment length index 0..4 into C:43690 (192,128,96,64,48 ticks) | 0,0,2,2,2,2,2,2 |
| +0x10+j | weight 0..12 (cost multiplier `13 - w`) | 7,7,7,5,4,5,5,5 |
| +0x18+j | minimum number of grid points hit; fewer -> cost + 10000 | 1,3,1,3,4,1,1,1 |
| +0x20+j | range in ticks (doubled in 1/1536) | 0,0,0,40,40,40,0,0 |
| +0x28+j | quantize actually written when the slot wins (10 = same as +0x00) | 10 x 8 |
| +0x30 | bonus `20 * n` subtracted when the same slot as in the previous segment is chosen | 3 |
| +0x31 | flag: also apply the +0x00 candidate before the +0x28 one | 1 |
| +0x32 | name, 8 chars; +0x3B = initialised marker | "AG 1    " |

Algorithm outline (C:3c65c, C:3c252, C:3c428, C:3c084, C:3bed6, C:3bd86):

1. De-quantize every note of the track (C:3be84 -> `FUN_31100`, `qmode = 1`).
2. Walk the track in windows of one quarter note (0xC0 ticks, not doubled) starting at the
   first note.
3. For each window, recursively enumerate all tilings of the window by slots whose segment
   length divides the current offset and fits (depth limit 16, alert "QUA too deep"). For
   each segment and candidate the notes are trial-rounded (grid candidates: `FUN_3c084`,
   groove candidates: `FUN_3bed6` with the grid generator of section 3); the cost is the
   sum of squared *differences between consecutive displacements* (a smoothed running
   displacement `C:4bfca = (d + prev) / 3`, clamped to +-20, links the segments), times
   `(13 - weight)`, plus `(13 - weight)`, minus the same-slot bonus, plus 10000 when fewer
   than the minimum number of grid points are hit. The cheapest tiling is kept (C:3c252).
4. The winning tiling is applied (C:3c428 -> C:3c1f4 with write flag -> `FUN_3bd86`), which
   stores the displacement exactly like 2.4 (`f_on = (delta + 0x80) >> 3`,
   `f_off = delta - 8 f_on - 0x70`, note-off shifted; if the note would end at or before its
   start the note-off is placed 0x17 (0x2F in 1/1536) ticks after it).
5. Sort (trap 8 fn 0x30).

**Not determined bit-exactly:** the precise cost arithmetic of `FUN_3c084` (neighbour tests
`FUN_3bfdc` / `FUN_3c030`), the window re-synchronisation in C:3c738..C:3c7ba, and the
tie-breaking between equal-cost tilings. Because the result is stored like any quantize,
a library can still *read* and *undo* adaptive-quantized tracks exactly (2.5); only
re-computing the adaptive quantize is not reimplementable from this document.

---

## 3. Groove (Question 3)

### 3.1 Entry `FUN_323ca(slot [| 0x1000 = limit to locator range], groove [, from, to])` - CONFIRMED

```
if groove == 0:                      ; C:323fa..C:32404
    q = header[+4];  FUN_30b62(slot, q, q)      ; "no groove" = redo the plain quantize
    return                                      ; (q is 10 after a groove -> originals)
last_groove (C:463f6) = groove
if header[+4] != 10: header[+4] = 10            ; C:32412..C:3241e
if groove < 0:   range = 0x60 ; strength = 100 ; dyn = 0 ; template = none
else:  i = groove - 1
       b        = song[0x330 + i]   ; low nibble = TRACK 0..15, high nibble = DYNAMIC 0..15
       pattern  = song[0x340 + i]
       range    = song[0x350 + i]
       strength = song[0x360 + i]
       tslot    = 16*pattern + (b & 15) + 16    ; FUN_101b4; abort if >= 0x650
groove_track(slot, groove, range, strength, limit, from, to, dyn)        ; FUN_31e2e
```

(C:3244e..C:32460: `and.w #0xf` -> track, `and.w #0xf0 / asr.w #4` -> dynamic.)

### 3.2 Grid generator `FUN_31c6c` / `FUN_32118` / `FUN_321b4`

Built-in grooves (`n = -groove`, 1..18) are cyclic lists of grid offsets inside one quarter
note (cycle 192 ticks, 96 for "Free"). The first grid point of every cycle is offset 0
(implicit). Tables at C:462c0 (13 x 3 words) and C:4630e (4 x 8 words, -1 terminated); names
from the string at C:46af7. **CONFIRMED** (tables), names INFERRED (order of the string).

| +8 | name | offsets after 0 (ticks, x2 in 1/1536 songs) | meaning |
|---|---|---|---|
| -1 | 16 A | 48, 96, 144 | straight 16ths |
| -2 | 16 B | 52, 96, 148 | 16th swing 54 % |
| -3 | 16 C | 56, 96, 152 | 58 % |
| -4 | 16 D | 60, 96, 156 | 62.5 % |
| -5 | 16 E | 64, 96, 160 | 66.7 % (triplet) |
| -6 | 16 F | 68, 96, 164 | 71 % |
| -7 | 8 A | 96 | straight 8ths |
| -8 | 8 B | 104 | 8th swing 54 % |
| -9 | 8 C | 112 | 58 % |
| -10 | 8 D | 120 | 62.5 % |
| -11 | 8 E | 128 | 66.7 % (triplet) |
| -12 | 8 F | 136 | 71 % |
| -13 | 8-12 | 64, 96, 128 | 8ths and 8th triplets |
| -14 | 1216 | 48, 64, 96, 128, 144 | 8th triplets and 16ths |
| -15 | five | 38, 77, 115, 154 | quintuplets |
| -16 | sept | 27, 55, 82, 110, 137, 165 | septuplets |
| -17 | nine | 21, 43, 64, 85, 107, 128, 149, 170 | nonuplets |
| -18 | Free | cycle 96 (x2): 0, then every tick 48, 49, ..., 64 | 8th grid whose off-beat 16th may lie anywhere between the straight 16th (48) and the triplet (64): notes inside that zone keep their timing (INFERRED reading) |

Raw words at C:462c0: `30 60 90 | 34 60 94 | 38 60 98 | 3C 60 9C | 40 60 A0 | 44 60 A4 |
60 FFFF FFFF | 68 .. | 70 .. | 78 .. | 80 .. | 88 .. | 40 60 80`; at C:4630e:
`30 40 60 80 90 FFFF.. | 26 4D 73 9A FFFF.. | 1B 37 52 6E 89 A5 FFFF FFFF |
15 2B 40 55 6B 80 95 AA`. "Free" is generated at C:31d92..C:31dbc (cycle `0x60 * m`,
points `0x30*m .. 0x40*m` in steps of 1, m = 1 or 2).

Built-in generator state: `base` (start of current cycle), `prev`, `next` (two consecutive
grid points, absolute positions), all 0 at the start. `FUN_32118(p)`: if
`p > base + 0x2100`, jump ahead with `base = p - (p mod cycle) - 0x1E00`, `prev = base`,
`next = base + table[1]`; then, while `p > next`: `prev = next; next = base + table[++k]`,
and at the -1 terminator `k = 0; base += cycle; next = base`. The net effect is simply:
**grid points = every absolute position `n * cycle + offset`** (0 and 0x1E00 are multiples
of the cycle, so this is bar-aligned). The cursor only advances when `p > next`. If dequantization or carry takes the next note behind the previous point, the same two points apply. This matters for dense chords in Free, confirmed with the 3.21 captures of ALEXA’S and SAVINGRC. Built-in range is fixed 0x60 ticks and strength 100 %; **the range
0x60 is not doubled in 1/1536 songs** (C:31d64) while the offsets and the cycle are.

User grooves 1..16: the grid points are the **note-on positions of the template track**
`tslot` (song header TRACK low nibble + PATTERN), walked by `FUN_321b4`:

* `prev` / `next` = positions of two consecutive template note-ons (equal positions are
  collapsed), `prev_vel` / `next_vel` = their velocity - 64.
* A P_FLAG event with index 0 in the template (status 4, data1 0 = the TRACK LOOP mark of
  `03-tracks-events.md` 2.3) makes the template cyclic: the loop length `L = pos - 0x1E00`
  is added to the template offset and the walk restarts at the first template event; when
  the target position is more than one loop ahead the offset jumps directly to
  `p - (p mod L)` (C:3222e..C:3229c).
* Without a loop mark the template ends at its terminator: only `next` becomes `0xFFFFF`;
  `prev` keeps its value. When a note passes the last template note, the walk first steps
  to that note (prev = second-to-last, next = last), then hits the terminator with prev
  unchanged, so later notes are compared with the **second-to-last** template note, never
  the last (corrected by the trace in `07-adaptive-groove.md` section 9).
* PATTERN 99 (factory default) gives slot `1600 + TRACK` (1600..1615, the last pattern);
  an empty or missing template yields `prev = 0`, `next = 0xFFFFE`, so nothing is within range and the track is
  only de-quantized.

### 3.3 `groove_track` = `FUN_31e2e` - CONFIRMED

```
dyn_only = flag C:4bd20 (set only by the "Dynamic" key command C:3231e); cleared here
if not dyn_only: dyn = 0
apply = (strength != 0) and not dyn_only
P = 100 - ((*(C:4b142) * 4 * strength) >> 5)     ; = 100 - strength with the nominal 8 (INFERRED)
qmode = 1 ; fix_mode = 1 ; carry = 0
maxcarry = min(range / 2, 0x30)
init generator (3.2)
for each note-on of the track, in stored order (only note-ons are visited):
    if limit and pos < from: continue
    if apply: dequantize(note) ; write back                     ; FUN_31100
    p = pos + carry
    if p > next: advance generator to p
    dp = |p - prev| ; dn = |next - p|
    if dn > dp:  target = prev ; tv = prev_vel ; dist = dp      ; previous point strictly nearer
    else:        target = next ; tv = next_vel ; dist = dn      ; tie -> next (later) point
    if dist < range:                                            ; strict
        if dyn != 0:
            vel = (((vel - 64) * (15 - dyn) + dyn * tv) / 15) + 64 ; write back
        if P != 0: target = target - ((int16)(target - pos) * P) / 100
        if apply:  carry += set_position(note, target)          ; FUN_311be, 2.4
    carry = carry / 2 ; clamp carry to [-maxcarry, +maxcarry]
    (anti-tamper term as in 2.3, 0 in practice)
    if limit and pos >= to: break
sort (trap 8 fn 0x30)
```

Points to note:

* A groove is a quantize to an irregular grid with the Musical-Quantize-II carry, a range
  gate and a strength. It uses the same `f` memory and the same note-off rule as modes 0..2
  (note-off shifted by delta, length preserved; `fix_mode = 1` = no minimum-length fix-up).
* Notes farther than `range` from both neighbouring grid points stay at their **original**
  (de-quantized) position.
* Only note-ons are moved; controllers etc. are untouched.
* **Velocities ("DYNAMIC")** are changed only by the explicit *Dynamic* command
  (C:3231e, undo label "*Dynamic", alert `~gy` "Dynamic only in user-defined Grooves"). That
  call changes velocities only (`apply = 0`: positions and `f` are not touched) and blends
  each in-range note toward the velocity of the template note it maps to by `dyn/15`
  (high nibble of song byte 0x330+i). Setting the GROOVE track parameter never changes
  velocities (`dyn` is forced to 0, C:31e52..C:31e56). CONFIRMED.
* Song header use: 0x330+i low nibble = template TRACK (0..15), high nibble = DYNAMIC
  (0..15); 0x340+i = template PATTERN; 0x350+i = RANGE in ticks (not rescaled in 1/1536);
  0x360+i = STRENGTH % (100 = full; 0 makes `apply = 0`, so the track is left exactly as
  it is, not even de-quantized). CONFIRMED.

---

## 4. Capture Quantize (Question 4)

Song bytes 0x32D (RANGE, ticks) and 0x32E (100 - STRENGTH %) are copied to C:4b852 / C:4b854
on load (C:140d6..C:140ee), written back on save (C:13e36..C:13e4c) and edited by the
"CAPTURE QUANTIZE PARAMETER" dialog (C:1a27a..C:1a2b4). They are read in exactly two places:
`FUN_30bfc` (C:30dae, C:30db6) and the single-event / segment quantize `FUN_30f6e`
(C:30fc4, C:30fcc), both only when the global quantize mode C:4b856 is 2 ("Capture
Quantize"). Capture Quantize works with track edits, segments (C:2ee7c),
single events (C:20556 / C:2055e), Cycle display updates (C:1a6b2) and
the end of recording (C:306e6). The engine records MIDI at the input time.
CREATOR processes the take on these later calls. A note is
moved only if it is within RANGE of its grid line, and then by STRENGTH % of the distance
(`new - ((new - pos) * (100 - strength)) / 100`); out-of-range notes return to their
original position. Since the mode is not saved in the song, a file does not tell whether
its tracks were capture-quantized; partially pulled notes simply show up as off-grid notes
with a non-zero `f`. CONFIRMED.

---

## 5. Corpus check of the model (Question 5)

All pattern tracks (slots 16..1615) with header +8 = 0 and +4 <= 10; notes paired LIFO per
key/channel; `delta = 8*(f_on-16) + (f_off-16)`; `orig = pos - delta`; grid from 2.2 (with
the 1/1536 doubling and the halving rule). "requant I" = `floor((orig + g/2)/g)*g == pos`;
"requant II" = simulation of 2.3 mode 1 over the track's notes sorted by `orig`.
Percentages in columns 7..11 are relative to the on-grid notes of that row.

| +4 | res | grid | tracks | notes | on grid % | tracks 100 % on grid % | abs(delta) <= g/2 % | <= 3g/4 % | requant I == pos % | requant II == pos % | I or II % | off-grid notes with delta == 0 % |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 0 | 768 | 192 | 372 | 16875 | 84.6 | 82.3 | 99.9 | 100.0 | 99.9 | 99.9 | 99.9 | 13.8 |
| 0 | 1536 | 192 | 15 | 250 | 98.8 | 86.7 | 100.0 | 100.0 | 100.0 | 100.0 | 100.0 | 66.7 |
| 2 | 768 | 96 | 1664 | 115796 | 85.2 | 73.4 | 99.8 | 100.0 | 99.7 | 100.0 | 100.0 | 10.6 |
| 2 | 1536 | 192 | 16 | 930 | 63.2 | 62.5 | 100.0 | 100.0 | 100.0 | 100.0 | 100.0 | 14.0 |
| 3 | 768 | 64 | 393 | 28073 | 66.7 | 67.2 | 94.7 | 100.0 | 94.3 | 96.7 | 99.6 | 5.9 |
| 3 | 1536 | 128 | 15 | 1001 | 89.0 | 80.0 | 95.3 | 100.0 | 95.3 | 95.3 | 95.3 | 0.0 |
| 4 | 768 | 48 | 3958 | 308312 | 81.3 | 73.9 | 97.9 | 99.9 | 97.7 | 99.2 | 99.6 | 12.4 |
| 4 | 1536 | 96 | 107 | 6215 | 50.1 | 40.2 | 99.8 | 100.0 | 99.8 | 98.5 | 99.9 | 29.1 |
| 5 | 768 | 32 | 203 | 10371 | 70.2 | 52.7 | 94.4 | 99.3 | 90.9 | 94.2 | 95.5 | 9.0 |
| 5 | 1536 | 64 | 21 | 1083 | 79.2 | 85.7 | 95.7 | 100.0 | 95.2 | 97.7 | 99.3 | 4.9 |
| 6 | 768 | 24 | 435 | 38535 | 65.3 | 50.8 | 91.5 | 96.3 | 91.0 | 91.9 | 93.3 | 32.2 |
| 6 | 1536 | 48 | 13 | 1031 | 25.9 | 38.5 | 85.8 | 100.0 | 85.8 | 83.5 | 89.5 | 29.8 |
| 7 | 768 | 16 | 16 | 238 | 60.1 | 68.8 | 92.3 | 99.3 | 92.3 | 97.2 | 97.9 | 6.3 |
| 7 | 1536 | 32 | 25 | 2248 | 89.6 | 72.0 | 99.6 | 100.0 | 99.5 | 99.9 | 100.0 | 13.3 |
| 8 | 768 | 12 | 24 | 849 | 93.6 | 75.0 | 81.9 | 98.5 | 81.5 | 89.6 | 91.6 | 64.8 |
| 9 | 768 | 8 | 111 | 12200 | 90.5 | 60.4 | 86.3 | 93.0 | 83.5 | 89.2 | 90.1 | 53.4 |
| 9 | 1536 | 16 | 18 | 1688 | 98.0 | 88.9 | 89.2 | 100.0 | 85.6 | 98.1 | 98.8 | 29.4 |
| 10 (control) | 768 | 1 | 347 | 43586 | 100 | 100 | delta == 0: 74.1 | | | | | |
| 10 (control) | 1536 | 1 | 96 | 11810 | 100 | 100 | delta == 0: 83.9 | | | | | |

(Index 1: one track, no paired notes. Index 8 in 1536: 2 notes.)

Reading:

* Sign and tie rule: among on-grid notes of index-0 tracks in 768 songs (grid 192, carry
  disabled), 756 decode to delta = +96 and none to -96, i.e. a note exactly half way was
  moved to the **later** line and `delta = new - orig` has the sign used in 2.4.
* The grid of table 2.2 is right for every index (the alternative "name table" mapping
  would put index 4 on 96 and index 2 on a hybrid grid; observed: index 2 -> 85 % on 96,
  only 50 % on 192; index 4 -> 81 % on 48, 62 % on 96). The 1/1536 doubling is visible for
  indices 5, 7, 9 (79 / 90 / 98 % on the doubled grid). The halving of 384 -> 192 for
  index 0 in 1536 songs cannot be tested: 98.8 % of those notes are on 384 as well
  (code-only, CONFIRMED by C:30c1a).
* For on-grid notes, `pos - delta` is a plausible original: within half a grid step in
  86..100 % of the rows with grid >= 24 (lowest: index 6 in 1536 songs, 85.8 %) and within
  3/4 of a step (the mode-1 carry limit) in 96..100 %; re-quantizing the decoded originals
  with mode 0 or mode 1 reproduces the stored position for 89.5..100 % (99.6 % for the
  dominant 1/16 case, 308312 notes). The fine grids (8, 12)
  score lower because any neighbouring line is within the 5-bit `f` range, so notes
  quantized earlier with a coarser grid and then edited are indistinguishable.
* Between 1 % and 74 % of the notes of a row are off the grid (15..35 % in the large
  768-resolution rows; 50 % and 74 % for index 4 and 6 in 1536 songs). They are not a model
  failure: 5..65 % of them have delta = 0 (inserted / edited after the last quantize), the
  rest carry a displacement, presumably (INFERRED) from an operation that does not update header +4 (segment
  "Do Quantize" with another value, Capture Quantize with strength < 100, tracks merged or
  copied from differently quantized tracks). Likewise 16..26 % of the notes in index-10
  tracks carry a non-zero `f`. The header value is therefore only a hint; the per-note `f`
  is authoritative.
* An anti-tamper perturbation (`T != 0`, 2.3) is not present in the data.

Groove check (built-in table, x2 scaling, bar alignment): `ALEXA'S.SON` is a 1/1536 song
with 37 groove tracks. Note-on positions modulo 384:

| +8 | predicted (2 x table) | observed |
|---|---|---|
| -5 (16 E) | 0, 128, 192, 320 | 0: 572, 128: 176, 192: 344, 320: 357, other: 33 of 1482 (2.2 %) |
| -6 (16 F) | 0, 136, 192, 328 | 0: 32, 136: 6, 192: 76, 328: 46, other: 0 |
| -4 (16 D) | 0, 120, 192, 312 | 0: 38, 120: 26, 192: 42, 312: 33, other: 0 |

CONFIRMED. User grooves and the two -18 tracks (`EXAMPLE.SON`, no notes) could not be
checked against data.

---

## 6. Not determined

* For scoring and tie-breaking in Adaptive Groove (indices 11..18), see [the later analysis](07-adaptive-groove.md).
* How C:4b86e gets its run-time value 0x300 (anti-tamper term of 2.3; `T = 0` is taken from
  the corpus, not from the code).
* What the 17-entry name table C:46b8d is displayed for.
* The display strings for QUANTIZE values 0..10 and 11..18 in the track-parameter box (the
  value -> text routine was not located; names in 2.2 are derived from the divisor table).
* Why `f_off` leaves the 16..23 range in ~13 % of the corpus pairs (2.5), and which program
  version wrote them.
* Meaning of GROOVE = 0x17 in `HORNPOEM.SON` (outside the -18..16 UI range).
* The value of the engine variable behind C:4b142 used to scale groove STRENGTH (nominal 8
  assumed, which makes the factor exactly `100 - strength`); whether it differs in 1/1536
  songs was not traced.
* Mode numbering to menu names (0 = Musical Quantize I ... 5 = Quantize All) relies on the
  menu object order in `CR3.RSC` matching the string order.
* NOTATOR.FTN (score module) is not disassembled; it may read header +4 for display, which
  does not affect playback.


## 7. Tests against saved edits in version 3.21

See [the original-program comparisons](../../tools/oracle/321.md#applying-commands-to-a-whole-collection)
for the procedure and results. Direct edits cover the original 20-bit time field
including both ends. These observations refine the algorithms above.

* At C:30cb6..30cd6 the first record has its own status check. Modes 0..4 accept status 9
  even with zero velocity. An explicit 8 at that position is skipped even by mode 3.
  All events and Humanize include the initial record irrespective of status. Subsequent
  records use the normal masks. In Humanize the initial record consumes a random number.
* N:152ec can locate a release whose raw tick is zero. C:3114e and C:31220 interpret the
  result as a failed match. A release at bar 1, tick 0 has raw tick 0x1E00 and is unaffected.
* C:31100 returns a signed position for the following grid calculation. Only storage in
  the event wraps to the low 20 bits. An early positive displacement can move an event
  through tick zero. The web inspector preserves the source index during swaps and flags
  this wrap. Rust reserves 0xFFFFF for the track terminator, limiting a collision to 0xFFFFE
  to prevent truncation. The [boundary sweep](../../tools/oracle/321.md#independent-attack-ticks)
  includes a zero-length note at raw 0xFFFFE. C:31182 lifts its release to
  0xFFFFF. The independent quantizer stops there. Re-quantizing the protected
  FE release instead can exchange the offsets on earlier releases of the same key.
* In 1/1536, Free scales its endpoints and walks in single file ticks. It can land on odd
  ticks. The grid walk is forward only, including when a subsequent note shifts backward.

### User grooves on written parts

The template reader at C:321d4 advances by one six-byte **record**. It can read the track currently being edited. The first note initializes the cursor. Later steps see edits already applied to the source, including the current attack after dequantization. Dynamic and strength zero both run the closing sort at C:3210a. Notes on the same tick can change order even when their positions stay fixed.

For an extension N:18f48 loads the first two payload bytes as status and first data byte. It leaves the previous decoded position in place. An extension with a masked status of 0x40 and second payload byte zero can look like a loop mark. In one trace a note display extension immediately after the first template attack inherited the current target tick of 96, producing a 96-tick loop. A score symbol between notes instead uses that symbol's tick. On restart the first template attack is decoded again.

At C:3bf12 Adaptive Groove reads candidate positions directly from the source bytes. The last unpacked position remains the first template attack on a trial pass. On a write pass C:3bd86 leaves the cursor on the most recently written event, usually the release. This affects the next extension read by the groove routine.

A zero-length loop triggered a division by zero in 3.21 when the template contained a score annotation at bar one. The Rust implementation skips a nonadvancing annotation and ends the walk for an invalid physical loop. The original file stays intact. See [the comparison procedure](../../tools/oracle/321.md#applying-commands-to-a-whole-collection) for the safe reference input.

C:3223e–32248 subtracts 0x1E00 from D5 and adds the length to the running base. C:32272 compares the target against base + D5. For a later target C:3227c–32284 passes the same length in D1 to the signed remainder routine at C:4289c. At C:428ba we observed D0 = 0x1E19 and D1 = 0 after a score comment, immediately before DIVU.W. With a note extension in place of the comment only one of four runs reached this point with a zero divisor. See [the individual probes and exported grids](../../tools/oracle/321.md#malformed-template-loops).

The export takes the first explicit loop following the first note attack. A positive length survives in the new grid as a P_FLAG record, plus its whole beat count or 0xFFFF in the track header. The new grid uses the audible positions in the source records with neutral displacement memory. All score controls, extensions and source timing memory stay on the original track. This operation changes only the downloaded image.
