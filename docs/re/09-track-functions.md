# 09 - Functions menu (Notator SL 3.21)

Sources: `CREATOR.RSC` (`C:`) and `NOTATOR.PRG` (`N:`) disassembly, checked
against 3.21 itself. For each check, 3.21 ran in Hatari with a song loaded;
at the main loop the function's worker was called with the track's slot, then
Save Song, and the saved file was compared with what
`crates/son-parser/src/functions.rs` writes for the same song
(`examples/fn_apply.rs`, `examples/content_diff.rs`; the save stamps are
ignored). Tags as elsewhere: **CONFIRMED** = code read and 3.21's output
matches.

## 1. Menu dispatch

`C:0x14792(title, item)`: title 5/6/7 (Functions, Quantize, MIDI) share one
`switch` on the item at `C:0x14afe`. The selected track is
`slot = 16 * pattern + track + 16` (`C:0x10208`, pattern `C:0x4b8a0`, track
`C:0x4b89e`, both 0-based).

| Item | Function | Handler → worker |
|---|---|---|
| 0x2F | Process Data | `C:0x1a0e4` |
| 0x30 | Transform | `C:0x32bdc` |
| 0x32 | Delete/Keep Events | `C:0x2d0c8` |
| 0x33 | Delete Short Notes | `C:0x2cc50` (asks the length) → `C:0x2cd4e(slot, 0, len)` |
| 0x34 | Check: Duplicated | `C:0x2ccb2` → `C:0x30bfc`, `C:0x2cd4e(slot, ch, 1)`, `C:0x3086e` |
| 0x36 / 0x37 / 0x38 | Cut Inside / Cut Outside / Reverse Inside Locators | `C:0x2f476(0 / 1 / 4)` |
| 0x39 / 0x3A | Cut & Move / Insert & Move Pattern | `C:0x2f3ba(2 / 3)` |
| 0x3C / 0x3D | Double / Half Speed | `C:0x2f856(slot, 1 / 0, 0)` |
| 0x3F / 0x40 / 0x41 | Extract One Channel / Demix / Mixdown | `C:0x2db96`, `C:0x2daa6`, `C:0x2e9c8(1)` |
| 0x43, 0x44, 0x45 | the "Lines" functions | `C:0x3cab0`, `C:0x14d08`, `C:0x14d5a` |
| 0x47 / 0x48 | Overlap Correction / Force Legato | `C:0x3c924(slot, 3 / 2)` |
| 0x4A | Process Note Attributes | `C:0x3afec` |

Item 0x42 (Extract One Line) has no case here.

## 2. Common behaviour (CONFIRMED)

* **Empty tracks.** `C:0x31608(1, …, slot)` opens the track and returns 1
  for a track without events; the function then does nothing.
* **Undo.** The edited track is committed like engine trap 0x0b
  (01-file-layout.md §4): the old block stays where it is in the heap and
  becomes slot 2 (the previous undo block is deleted), header word 0x24 :=
  the slot, and the new track is appended before the sentinel.
* **Names** (`C:0x17bae(slot, mark)`, skipped for empty tracks). A track whose
  name starts with `*` (never renamed) gets the function's 8-character mark
  (`*Double `, `*Half   `, `*DelShor`, ...). The undo copy is marked with
  `*Undo*  `: replaced if its name starts with `*`, otherwise its last name
  character (header 0x1D) becomes `U`. Corpus undo blocks also show ` `,
  `*` and `2` there, from other operations.
* **Sort** (trap 0x1e = `N:0x1551c`, always run): insertion sort as in
  03-tracks-events.md. When one step swaps two note-offs (status 8, or 9
  with velocity 0) of the same key and channel, neither with extension
  records, their 5-bit `f` fields are exchanged (`N:0x1569c` → `N:0x155bc`
  → `N:0x1564c`), so `f` stays with the position.
* **Screen state.** After a speed change, 3.21's redraw rewrote the
  arrangement header bytes 0x16–0x1B (`58 FF 51 FF 40 FF` in the emulator;
  other songs hold e.g. `11 FF 40 FF 00 FF`). These are interface state, not
  song data, and the library leaves them alone.

## 3. Functions (CONFIRMED, 151 of 151 checks on 10 songs)

* **Double / Half Speed** (`C:0x2f856`): every record's distance from bar 1
  (`pos - 0x1E00`) is halved (signed division truncating toward zero,
  `C:0x42828`) or doubled, then clamped to 0..0xFFFF0. The quantize memory
  `f - 16` is scaled the same way; a result outside 0..0x1F becomes 16. A
  status-3 event's first extension record carries a position in its low 20
  bits, which is scaled too. Note lengths change only through the
  note-offs. For a looped track (LOOP ≠ 0) `C:0x2fa70` then sets LOOP from
  the first P_FLAG 0 event (status 4, data 0, channel 0) among the first
  0x7D01 records: `(pos - 0x1E00) / beat`, where beat is the word table
  `C:0x436ba` indexed by header word 0x1E, doubled in 1/1536 songs; 0xFFFF
  if the division leaves a remainder, 0 if there is no marker.
* **Delete Short Notes / duplicate check worker** (`C:0x2cd4e(slot, mode,
  min)`): the track is rebuilt. Other events are copied with their
  extensions, and old note-offs are dropped. For each note-on, the following
  records (lead or extension, unpacked alike) are scanned for the same key.
  The note ends at the first of:
  * a note-on with the same status byte (status and channel; with mode ≠ 0,
    status only): one tick before it if its velocity is non-zero, at it if
    the velocity is 0;
  * a status-8 note-off on the same channel (any channel with mode ≠ 0).

  Without either, the note lasts 0x18 ticks. Notes shorter than `min` are
  dropped. Kept notes are written as the note-on followed by a copy of it
  with velocity 0 at the end. Check: Duplicated calls the worker with
  min = 1 and mode = the track's channel parameter (`C:0x1ac02(3, slot)`);
  the calls around it (`C:0x30bfc`, `C:0x3086e`) are not traced yet.
* **Force Legato / Overlap Correction** (`C:0x3c924`, in place): for each
  note-on, in stored order, the next later note-on of any key or channel
  (`C:0x3c8dc`) is found. The note's note-off is found by the engine's rule
  (trap 0x1d). Force Legato moves it to one tick before that next note-on
  when the note ends earlier; Overlap Correction moves it there when the
  note ends at or after it. At the first note-on that starts with the
  previous one, Overlap Correction asks once whether to delete such notes.
  "Delete" removes only the note-ons (trap 0x23), leaving their note-offs
  in the track.

## 4. Locator functions (CONFIRMED, 59 of 59 checks on 9 songs)

`functions/locators.rs`. Handlers: `C:0x2f476(mode)` for one track (0 Cut
Inside, 1 Cut Outside, 4 Reverse) and `C:0x2f3ba(mode)` for every track of
the pattern (2 Cut & Move, 3 Insert & Move, slots `16*pattern + 16 ..=
16*pattern + 16 + *C:0x4b7b4`, 16 tracks in all checks). Both call the worker
`C:0x2f598(slot, left, right, mode)`.

* **Range.** left = header long 0x388 + 0x10, right = 0x3B0 + 0x11 (the
  displayed locators, right exclusive). The offsets are fixed, so in 1/1536
  songs (locators stored 0x20 early) the range starts 16 ticks early.
  `C:0x2f476` also subtracts `*C:0x4b8a4` from `C:0x146d6` -> `C:0x3143e`:
  0 unless ARRANGE mode (0x324) is on; then it is taken from the arrangement
  at the engine cursor, and it is 0 right after loading (the library always
  uses 0). Alerts: track missing (`C:0x1a8ee`), confirm (one per mode), left
  or right <= 0 (`C:0x2f52c`). The worker returns 1 without changes if
  right < left or the track is empty.
* **Undo differs from section 2.** The undo copy is made by the handler
  (`C:0x1e4cc` -> `C:0x2f30a`), not by the worker, which edits the track in
  place (`C:0x31608`). So Cut Inside/Outside/Reverse commit to undo even when
  the worker then does nothing, and Cut & Move / Insert & Move make no undo
  copy and move no block.
* **Walk.** Lead records in stored order, each test using the event's
  current position.
  * Cut Inside / Cut & Move: stop at the first event >= right. Before left,
    a note-on whose note-off (trap 0x1d) is >= left: note-off := left - 1
    (`C:0x2f72c`, `f` kept). In `left..right`: delete, a note-on with its
    note-off (`C:0x2f78c`).
  * Cut Outside: before left or >= right: delete as above; inside,
    note-offs >= right := right - 1.
  * Reverse: skip events before left and all note-offs; stop at the first
    event > right; else move to left + right - pos with `C:0x3129a`: `f` :=
    0x10, a note-on's note-off moves by the same amount (clamped to
    0..0xFFFF0, `f` := 0x10). pos = right is mirrored to left.
  * Insert & Move: stop at the first event >= left (any type).
* **After the walk.** Cut & Move: engine trap 0x26 (`N:0x1582c`) adds
  left - right to the stop event and every later lead record (clamped
  0..0xFFFFF), including note-offs already cut back to left - 1, which then
  lie before their note-on. Insert & Move: `C:0x2f6e0` applies `C:0x3129a`
  with +(right - left) to the stop event and every later one; note-offs move
  only with their note-ons.
* **Delete and compact.** Trap 0x23 (`N:0x15700`) marks a lead record:
  byte 0 := 0x7F, status nibble := 0, byte 4 := 0, position kept. Trap 0x22
  (`N:0x1571c`) removes records with byte 0 = 0x7F and status 0, together
  with their extensions (and extension records before the first lead). Then
  the sort (trap 0x1e).
* **Names** (`C:0x17bae`, only when the worker ran): `*CutInsd`, `*CutOuts`,
  `*revers `, `*Cut&Mov`, `*Ins&Mov`. Here `C:0x17bae` only checks that the
  block exists, so a track the function emptied is renamed too.
* **Reverse and LOOP**: the loop marker is put back (section 5,
  `C:0x2fb70`). Cut functions leave LOOP and the marker alone.

## 5. Channel functions (CONFIRMED, 51 of 51 checks)

`functions/channels.rs`. 12 more cases on `tests/fixtures/DEADNITE.SON`
match as well.

* **Extract worker** `C:0x2d4d2(src, dst, ch0)` (handler `C:0x2db96`:
  dialog `C:0x339e6` gives src, dst, channel; loops until Cancel). Needs
  `src` with events and `dst` without a block. Each lead with status
  0x80..0xEF on `ch0` is appended with its extension records to the scratch
  block (trap 0x2b, `N:0x18df6`) and marked deleted in place (trap 0x23).
  Trap 0x0b commits the scratch as `dst` (it refuses an empty scratch: then
  no track). `C:0x313d6(src, dst)` copies header bytes 0..0x15 and
  0x1F..0x2B; name := strcpy `*EXTRACT` (byte 0x1E := 0); CHANNEL :=
  `(src & 0xE0) + ch0 + 1`. `src` is then compacted (trap 0x22), with no
  undo copy and no rename.
* **Loop marker** `C:0x2fb70(slot)` (after Extract on dst, by Demix on
  every track n, after Reverse): if LOOP != 0 and the track has events,
  `C:0x2fc80` sets the first P_FLAG 0 (status byte 0x40, data1 0) to
  `40 / pos = (signed LOOP) * beat + 0x1E00 / vel 0 / f 0`, inserting one at
  the front if missing, then sorts (trap 0x1e). Outside 0..0xFFFF0:
  compaction only. With LOOP = 0 (`C:0x2fbd8(slot, 0)`) the marker is
  deleted and the track compacted.
* **Demix** `C:0x2daa6`: confirm alert; for n = 0..15, target = pattern
  track n. The source's own track is skipped. A target with a block triggers
  alert `C:0x46755`: answer 1 skips it, anything else stops Demix. Otherwise
  the Extract worker runs with channel n. `C:0x2fb70` follows each n (source
  and skipped tracks included).
* **Mixdown** `C:0x2e9c8(1)`: upper := track 15; for lower = 14..0: if both
  have blocks, merge upper into lower (`C:0x2ea8a(upper, lower, 1)`) and
  upper := lower; else if upper has no block, upper -= 1. Merge:
  1. `C:0x19f0e(src, dst)` then `C:0x19f0e(dst, src)` (normalize, below).
  2. `C:0x2fbd8(src, 0)`: delete src's loop marker, compact.
  3. Trap 0x24 copies all src records, then all dst records, to the
     scratch; trap 0x0b commits it into dst (old dst -> undo slot, word
     0x24 := dst).
  4. Trap 0x2c (`N:0x153ba`): the leading run of non-decreasing positions
     is kept, the rest is insertion-sorted (`N:0x1551c`), and the two runs
     are merged by position only (first run wins ties).
  5. Header := slot 2's (`C:0x313d6(2, dst)` plus strcpy of the name).
     `C:0x17bae(dst, "*MERGED*")`; the undo copy is not marked.
  6. Trap 0x19 (`N:0x1505c`): src's block becomes the undo slot (old undo
     deleted, word 0x24 := src).
* **Normalize** `C:0x19f0e(t, other)` -> `C:0x2ed00`. Flags are set for
  CHANNEL (only if != 0), TRANSPOSE, VELOCITY, COMPRESS and DELAY when they
  differ from `other`'s; LOWEST/HIGHEST apply when HIGHEST != 0. On a track
  with events:
  * TRANSPOSE runs as 3 passes of `C:0x22ef2` over note-ons with key
    1..126: find max m; shift by 126 - m; shift by T - (126 - m). Each pass
    wraps into 1..126 by octaves and moves the trap 0x1d note-off along.
  * Then, per lead: 0xA0..0xEF and each note-on with its trap 0x1d note-off
    (searched with the original key and channel) go through `C:0x2f14a`:
    delay (clamp 0..0xFFFF0), channel, range (delete), compress
    (`C:0x2f24a`), velocity (status 8/9, vel != 0, key 1..126, clamp
    1..127). Orphan note-offs and pseudo events are untouched.
  * Then compact and sort. Afterwards the flagged header fields are reset
    (CHANNEL keeps bits 5-7); LOWEST/HIGHEST are always reset to 0.
* INFERRED only: LOWEST/HIGHEST deletion (0 in every song), COMPRESS values
  other than 1/-1, the Yamaha SysEx rule, low-memory fallbacks.

## 6. Delete/Keep Events, Transform, Check: Duplicated (CONFIRMED)

`functions/events.rs`. Checked against 3.21 on the demo songs: Check
Duplicated 38 cases, the duplicate-delete step alone 19, Delete/Keep 193,
Transform 192 (each including cases where 3.21 left the track unchanged);
`tests/functions_events.rs` keeps 212 as fingerprints.

One handler, `C:0x32bdc`: Delete/Keep (`C:0x2d0c8`) calls it with D1=1,
Transform with D1=0.

* **Transform sets** live in the song: slot-7 body +0x5E8, 11 sets of 0x50
  bytes. Universal maps are at body +0x958, 4 x 128 signed bytes. The
  current set is `C:0x46488` (not saved, default 0).
* **Set selection**: Delete wants mode byte 0x3A == 1 (DELETE); Transform
  wants it != 1. Otherwise set 0 is used; if set 0 is also wrong, its mode
  byte is set (Delete) or cleared (Transform).
* **Layout**
  * byte 0: status-condition bit 0; channel, data 1 and data 2 conditions
    in bits 2-3 / 4-5 / 6-7 (1 equal, 2 inside, 3 outside).
  * byte 1: position, subposition, length conditions in bits 0-1 / 2-3 /
    4-5.
  * byte 2 operations: bit 0 ADD (word 0x2C), bit 1 MUL (long 0x36 /
    10000), bit 2 ramp (words 0x30 -> 0x32 across the position range), bit 3
    RANDOM, bit 4 MAP (byte 0x35).
  * ranges: position longs 0x04/0x08 (relative to 0x1E00), length longs
    0x0C/0x10, subposition words 0x14/0x16, status 0x18, channel 0x19/1A,
    data 1 0x1B/1C, data 2 0x1D/1E.
  * results: status 0x1F; words 0x22/24/26 for channel, data 1, data 2 (-1
    keep, >= 0 value, -2..-6 = channel, data 1, data 2, length, position of
    the event); word 0x28 length.
  * byte 0x2A: field processed (1 channel .. 5 position). Byte 0x3A: mode
    (0 Transform, 1 DELETE, 2 TransCOPY).
* **Subposition** (`C:0x3986e`, `C:0x2ffcc`): the bar comes from header
  words 0x1C x BEAT_LEN[0x1E] (doubled at 1/1536), counted from
  `0x1E00 % bar`. If slot 15 has events, the last `0x37` entry before the
  first record (from the third on) after the event is used instead. The bar
  count is truncated to 16 bits. The signature-track case was checked on
  one hand-built song.
* **Worker** `C:0x32d94`, then rename (`C:0x17bae`) to `*DeletEv` /
  `*TransEv`, only for names starting with `*`.
  * DELETE marks events with trap 0x23 and purges them with trap 0x22
    before the sort.
  * In Transform the marked records (`7F 00 ..`, e.g. note-offs of notes
    turned into controllers) **stay in the saved track**.
  * **TransCOPY** (`set[0x3A] == 2`, `C:0x32e26`, `C:0x334a0`, CONFIRMED):
    sets engine lock `*(0x4b1ac) = 1` and initializes scratch slot 1 via
    `C:0x1a596` (`trap 0x0c(0x72)`). Before modifying each matched event (and
    its paired note-off, whether still a note-on or converted to non-note),
    saves the original 6-byte lead (no extension records) to scratch slot 1
    via `trap 0x2b`, transforms in place without compacting deleted marks,
    then merges via `C:0x2ea8a(src=1, dst=slot, flags=0)`: appends `slot`
    onto scratch slot 1 (`trap 0x24`), commits via `trap 0x0b` (overwriting
    undo slot 2 with the intermediate transformed-only track without `*Undo*  `
    rename and setting `header[0x24] = slot`), sorts with `trap 0x2c`
    (`sort_merged`), copies header/name from slot 2, marks `*MERGED*`, runs
    full `trap 0x1e` sort, and `C:0x32b96` marks `*TransEv`. Historical 3.21
    quirk: when invoked from the Main Screen (`*(0x4b16c) == 0`), `C:0x1a596`
    -> `C:0x21028` sees `*(0x4baf2) != &slot3_data` and resets the cursor to
    Arrange slot 3; from an Editor (`*(0x4b16c) == 1`, `*(0x4ba6a) == slot`),
    `C:0x21028` leaves the cursor on `slot` and `TransCOPY` operates normally.
  * **RANDOM** (`set[2] & 0x08`, `C:0x33124..0x33154`, CONFIRMED): calls
    XBIOS 17 `Random()` (`C:0x42b6c`), computes `r = rnd & 0x7F`,
    `delta = ((r * (i16)(END - START)) / 127) + (i16)stack_0xa` (signed 32-bit
    truncating division), and adds `delta` to `D5` after `MUL -> ADD -> RAMP`
    and before `MAP`. Shares `stack_0xa` with `RAMP` (when both are active and
    `position_cond != Inside`, `RAMP` updates `stack_0xa` by `±1` first).
  * **Multi-Track Transform** (dialog button `0x49` -> `C:0x3284a`, CONFIRMED):
    `C:0x32d16` snapshots the active track `ref_slot` once via `C:0x1e4cc`
    before dispatching `C:0x3284a`. Reads 4-byte dialog block `C:0x46484`:
    `[from_pat, to_pat, all_channels, include_muted]`. Iterates ascending
    `from_pat*16+16 ..= to_pat*16+31`, skipping empty slots, skipping
    `header[3] != ref_header[3]` when `!all_channels`, and skipping muted
    tracks (`header[0] & 1 != 0`) when `!include_muted`. Calls `C:0x32b96` in
    place on each track (no per-track `C:0x1e4cc`).
  * **Track UNDO** (button `0x2C` / Undo key `0x61`, `C:0x110c0` ->
    `trap #8` `0x0c(0x6100)` -> `N:0x17086`, CONFIRMED): reads `target =
    header[0x24]`, exchanges `slot_table[2]` and `slot_table[target]` in place
    without moving heap blocks or renaming tracks, and writes `target` back to
    `header[0x24]` (exact Undo/Redo involution, including when either slot is
    empty). The [two independent saves](../../tools/oracle/321.md#saved-undo-tracks)
    use C:4227c with stack arguments 0x0c, 0x6100. The file stores no
    direction bit, so a saved alternative can also be a Redo.
  * Sort with trap 0x1e, commit with undo. Open/close `C:0x31608` does not
    commit by itself.
* **Check: Duplicated** `C:0x2ccb2`, after its alert (OK = 2):
  1. `C:0x30bfc` grid 1, mode 12: every note at least 1 tick long, in
     place, sorted with trap 0x30. A note-off at the same key and channel
     whose note-on would move before it is carried along.
  2. Rebuild notes `C:0x2cd4e`, any channel if header[3] != 0, committed
     with undo. The rebuild worker itself renames a `*...` track to
     `*\x08 Check` (`C:0x466ed`); Delete Short Notes then renames it again.
  3. Delete duplicated `C:0x3086e`, in place, **without undo**: a backward
     scan using per-status windows `C:0x46298` (0x0F, 0x17 for 6/7; 0x17,
     0x0F, 0x5F, 0x17, 0x07 for A..E) and modes `C:0x462a9`. Hits are marked
     and purged.

## 7. Not done

* Process Data, Process Note Attributes, and the "Lines" functions (which
  depend on the score module's voice interpretation).
* Note: Quantize and groove are now verified directly against unmodified 3.21
  running with the 5C060 hardware dongle emulation (where `C:0x4b86e` reaches
  `0x0300`, `T = 0`, after ~20 GEM timer ticks).
