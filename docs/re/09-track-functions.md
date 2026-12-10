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

## 4. Not done

Transform, Delete/Keep Events, Process Data, Process Note Attributes, the
locator functions, Extract One Channel / Demix / Mixdown, and the "Lines"
functions (which depend on the score module's voice interpretation).
