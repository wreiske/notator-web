# 10 - Copy menu & Arr-to-Patt (Notator SL 3.21)

Sources: `CREATOR.RSC` (`C:`) and `NOTATOR.PRG` (`N:`) disassembly, verified
byte-for-byte against unmodified Notator SL 3.21 running in Hatari with 5C060
hardware dongle emulation (`examples/fn_apply_copy.rs`, `tests/functions_copy.rs`).

## 1. Menu dispatch (`C:0x1533c..0x153ee`, `caseD_c`) — CONFIRMED

Guarded by `C:0x15470()` (rejects Pattern 0). Switch on `item - 0xB1`:

| Item | Function | Handler |
|---|---|---|
| `0xB1` | Track Copy (also Exchange / Merge if dst occupied) | `C:0x2de98(0)` -> `C:0x2e256` |
| `0xB2` | Segment Copy (Merge or Replace, `1..9999` repeats) | `C:0x2de98(1)` -> `C:0x2e4ca` |
| `0xB3` | Multi-Track Segment Copy (tracks `0..15` w/ exclude mask) | `C:0x2de98(2)` -> loop `C:0x2e4ca` |
| `0xB4` | Pattern Copy | `C:0x2dcd6` |
| `0xB5` | Arrange Copy (`src = dst = 3`, clears `engine_err == 0x42`) | `C:0x2de98(3)` -> `C:0x2e4ca(3, 3, ...)` |
| `0xB6` | Arr-to-Patt (Arrangement -> Pattern) | `C:0x324d0` -> `C:0x325a8` |

## 2. Track Copy, Swap, Merge, Delete — CONFIRMED

* **Track Copy (`C:0x2e256(src, dst)`)**:
  * Empty `src` or `src == dst`: no-op.
  * Occupied `dst`: rejects ghost tracks (`dst.header[0x14..0x16] != 0`), then
    prompts `CANCEL (1) | EXCHANGE (2) | MERGE (3)`.
    * **Exchange (`C:0x2e2d6`)**: `C:0x1a99e(src, dst)` swaps `slot_table[src]`
      and `slot_table[dst]` in place (zero heap movement), then remaps undo
      target word `header[0x24]` (`src -> dst` or `dst -> src`).
    * **Merge (`C:0x2ea8a(src, dst, 0x0081)`)**: same normalize/concat/commit/sort
      pipeline as Mixdown (`0x0001`), except `flags & 0x80` deletes `src` via
      **`trap #8 0x28`** (permanent delete without undo), preserving old `dst`
      in undo slot 2 and `header[0x24] = dst`.
  * Empty `dst`: copies `src` to end of heap via `trap 0x24 + trap 0x0b` (or
    `trap 0x17` fallback if `src` is a 0-event occupied track), copies header
    (`C:0x313d6`, bytes `0..0x16` and `0x1F..0x2C`) and name (`strcpy`), with
    no rename and without touching undo slot 2 or `header[0x24]`.
* **Track Delete**: `C:0x1475e(slot)` calls `trap #8 0x19(slot)` (moves `slot`
  to undo slot 2, sets `header[0x24] = slot`, no rename); `trap #8 0x28(slot)`
  deletes permanently without touching undo.

## 3. Segment Copy, Multi-Track Segment Copy, Arrange Copy — CONFIRMED

* **Worker `C:0x2e4ca(src, dst, src_start, src_end, dst_start, repeats, replace)`**
  (dialog ticks at `C:0x46118..0x46120` are 0-based; `+0x1E00` added on call):
  1. If `dst` is unoccupied, allocates empty block (`trap 0x17`) copying `src`
     header & name.
  2. Copies existing `dst` into scratch slot 1 (`trap 0x24(dst)`).
  3. **Replace mode** (`C:0x2e96a` -> `C:0x2f7e6`): computes
     `del_end = min(dst_start + repeats * (src_end - src_start), 0xFFFFE)`,
     marks non-note-off events in `[dst_start, del_end)` deleted (and paired
     note-offs of deleted note-ons via `trap 0x1d` even past `del_end`),
     leaving standalone note-offs (e.g. of notes started before `dst_start`)
     intact, then compacts slot 1 (`trap 0x22(1)`).
  4. **Repeat copy (`C:0x2e636` -> `C:0x2e818`)**: for `rep in 0..repeats`,
     `shift = (dst_start - src_start) + rep * (src_end - src_start)`, copies
     events in `[src_start, src_end)` with `new_tick = pos + shift` in
     `0..0xFFFFF`. Skips note-offs (`0x80` or `0x90 vel=0`) and loop markers
     (`0x40 d1=0 d2=0`). Note-ons copy continuations (`C:0x2e912`) and emit a
     6-byte paired note-off (`trap 0x1d`, or synthetic `+0x60` ticks if
     unpaired), clamping duration `<= src_end - src_start` and tick to
     `[0, 0xFFFF0]`.
  5. **Extension repack (`N:0x18f86` -> `N:0x18bfa`)**: `C:0x2e912` unpacks
     and repacks each continuation record via `trap 0x2b`; any extension record
     whose 3-bit continuation count (`r[1]`, `r[4]`, `r[5]` bit 7) is 0 (e.g.
     Arrange Rec 1) has its count forced to 1 (`r[5] |= 0x80`).
  6. Commits non-empty scratch via `trap 0x0b(dst)`, restores header/name from
     slot 2, marks `dst` `*SEGCOPY` and slot 2 `*Undo*  `, sorts with `trap
     0x2c` (`sort_merged`), and rebuilds `dst`'s loop marker (`C:0x2fb70`,
     1/1536-aware via `C:0x436ba`).
* **Multi-Track (`C:0x2de98(2)`)**: loops tracks `0..15` (hardcoded 16 tracks),
  skipping track `i` if `exclude_mask & (1 << i) != 0` (`C:0x447d8`) or if
  source track is unoccupied.
* **Arrange Copy (`C:0x2de98(3)`)**: calls `C:0x2e4ca(3, 3, ...)`. Because slot
  3's byte `0x16` is `0x00`, `strcpy` stops at byte `0x16`, leaving bytes
  `0x17..0x1D` holding volatile runtime scratch/screen state.

## 4. Pattern Copy (`C:0x2dcd6`) — CONFIRMED

* Rejects `src_pat == dst_pat`. Copies the 8-byte pattern name in slot 7
  (`body + 0x100 + pat * 8`) unconditionally **before** the track loop.
* Loops tracks `0..=*(0x4b7b4)` (`16` in 16-track mode, `32` in 32-track mode),
  stopping if `src_slot >= 0x650 || dst_slot >= 0x650`.
* Occupied-destination conflict prompts `CONTINUE (skip) | ABORT`.
* Empty source tracks leave destination untouched.
* **Ghost remapping (`C:0x2ddfe..0x2de26`)**: remaps `dst.header[0x14..0x16]`
  when in `src_base..src_base + 16` (hardcoded `+16` even in 32-track mode).
* Undo slot 2 and `header[0x24]` are untouched.

## 5. Arr-to-Patt (`C:0x324d0` -> `C:0x325a8`) — CONFIRMED

* Dialog `C:0x324d0` loops `trk0 = start_trk..=end_trk` (`0..15`) calling
  `C:0x325a8(chain, trk0, dst_pat, start_tick + 0x1E00, end_tick + 0x1E00)`.
* If `dst_slot` already has events (`C:0x307e8`), prompts `Replace | CANCEL`.
* Walks slot 3 (`SLOT_ARRANGE`) for entries matching `status == 0x30 | chain`
  and `pat = data1 <= 99`:
  * `pat_offset = (u32(rec1) & 0xFFFFF) - 0x1E00` (`C:0x215f0`);
    `shift = arr_tick - pat_offset - 0x1E00`;
    `row_len` = delta to next row in same chain (`0xFFFFF` if last).
  * Clips `[pat_offset + 0x1E00, pat_offset + 0x1E00 + row_len)` to
    `[req_start, req_end)`, preserving absolute Arrange song ticks.
  * On first non-empty source row: initializes slot 1 header from `dst` (if
    occupied, `name_src = 2`) or `src` (if empty, `name_src = src`), and calls
    `C:0x313d6(1, 0)` overwriting slot 0's 35 non-name header bytes.
  * MIDI port/channel mismatch (`src.header[3] != slot1.header[3]`) prompts
    once per track `IGNORED | ACCEPTED` (`C:0x4bd72`).
  * Copies events via `C:0x2e818` with `max_dur = 0xFFFF0` (does **not** clip
    note-offs at row/window end; does **not** apply Arrange mutes, Arrange
    transpose, track normalization, or track loop unrolling).
* Commits non-empty buffer via `trap 0x0b(dst_slot)` (does **not** rename undo
  slot 2), zeroes `name_src.header[0x1E]` in place, `strcpy`s name to `dst`,
  marks `*ArrCopy`, sorts with `trap 0x1e` (`resort`), and unconditionally
  clears `dst_slot.header[0x12..0x14] = 0` (or slot 0 if `dst_slot` stayed empty).
