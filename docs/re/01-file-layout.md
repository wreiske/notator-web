# 01 — `.SON` file-level layout and the save/load algorithms (Notator SL 3.21)

Scope: what bytes are in a `.SON` file, in which order, how `CREATOR.RSC`
writes and reads them, and what a serializer has to regenerate versus copy.
Field-level semantics of the header parameters, track headers and events are
out of scope here.

Addresses are Ghidra addresses. `C:` = `CREATOR.RSC`, `N:` = `NOTATOR.PRG`
(the engine, reached from `CREATOR.RSC` through `trap #8`).
Status tags: **CONFIRMED** = code and corpus agree; **INFERRED** = follows from
code or corpus but not both; **UNKNOWN** = open.

Validator: `tools/re/son_layout_check.py` (results in §9).

---

## 0. Corrections to the working assumptions

| Assumption (task brief / `docs/SON_FORMAT.md`) | What the code does |
|---|---|
| Slot table holds absolute pointers that are rebased to offsets on save | **No rebasing.** The table holds base-relative offsets *in RAM*; every accessor adds the song base (`C:0x1a8ee`, `C:0x1ab52`, `C:0x1ac02`, `C:0x17cb0`, `N:0x13eac`). CONFIRMED |
| The heap is compacted / garbage-collected before save | **No save-time compaction.** The engine keeps the heap gap-free at all times: every insert and delete moves everything above it and adjusts all higher slot offsets (`N:0x14f10`/`N:0x14f70` insert, `N:0x14eb4`/`N:0x14ee2` delete). CONFIRMED |
| Checksums / sizes stamped at save | No checksum, no size field. Three header fields are stamped (§4). CONFIRMED |
| "Some pointers sit 18 bytes after the previous terminator" | Those 12 extra bytes belong to the printer-adaptation block in slot 6 (§3.4). CONFIRMED |
| The `0x1310 / 0x1b10 / …` constants in `C:0x17cfc` are alternative file layouts | They are offsets inside the slot-7 block body, not file offsets (§6). CONFIRMED |
| A block ends at `7F FF FF FF` | The end-mark test is `(long & 0x800FFFFF) == 0x000FFFFF`; `00 0F FF FF` is equally valid and occurs 934 times in the corpus (§3.2). CONFIRMED |

`NOTATOR.PRG` is only partly disassembled in the shared dump. The engine
listing used here was produced in a throw-away Ghidra project by disassembling
at every `trap #8` entry: the dispatcher is at `N:0x13384`, the function table
at `N:0x130d0` (word count 0x41, then longs; add `0x1001c` to each to get the
Ghidra address). Entries used below:

| trap fn | addr | meaning |
|---|---|---|
| 0x0b | N:0x150f8 | commit scratch block (slot 1) into slot *n* |
| 0x0c | N:0x17052 | keyed command; `0x72` → `N:0x165d4` |
| 0x0d | N:0x16576 | new song |
| 0x14 | N:0x13e60 | `base + off` |
| 0x15 | N:0x13e70 | `base + slot[n] + off` (args: off, n) |
| 0x17 | N:0x1659c | create empty track in slot *n* |
| 0x20 | N:0x14ff6 | delete bytes `[A0,A1)` from heap |
| 0x21 | N:0x14f10 | insert `A1-A0` bytes at `A0` |
| 0x28 | N:0x150d2 | delete block of slot *n* |
| 0x3a | N:0x14f98 | size of block of slot *n* |

`N:0x1a19a` = song base, `N:0x1a226` = heap end (address of the sentinel's end
mark), `N:0x1a19e` = memory limit. `C:*(0x4b2ac)` → `N:0x1a19a`,
`C:*(0x4b308)` → `N:0x1a226`, `C:*(0x4b2b0)` → `N:0x1a19e` (INFERRED from use
at `C:0x19558`, `C:0x1995c`, `C:0x19eee`).

---

## 1. File layout

A `.SON` file is one contiguous memory image `[base, base + slot[1] + 0x32)`
written with a single `Fwrite` (§4). CONFIRMED.

```
0x0000  0x0400  parameter header   words 0x00-0x5F, bytes 0x60-0x378, longs 0x37C-0x3FF  (C:0x1a91c)
0x0400  0x1940  slot table         0x650 big-endian u32, value = offset of the slot's block from file start
0x1D40  ...     heap               blocks, back to back, no gaps, no alignment padding (all sizes even)
                  first block  = slot 0 (shared empty block), always at 0x1D40
                  last block   = slot 1 (end sentinel), always 0x32 bytes, ends at EOF
```

Invariants (all CONFIRMED on 117/117 unique valid corpus files):

* `word[0x00] == 0x3B9E`, `word[0x04] == 0x0650`.
* `slot[0] == 0x1D40`; `slot[n] == slot[0]` means "slot n is empty" (`C:0x1a8ee`).
* `slot[1] + 0x32 == file length` (checked by the loader, `C:0x19b34-0x19b52`).
* Every non-empty slot points at a distinct block; no two slots share a block.
* `0x1D40 <= slot[n] < slot[1]` for n ≥ 2 (enforced on load, `C:0x18a70-0x18aba`).
* The size of a block is the distance to the next-higher slot offset. That is
  literally how the program computes it (`N:0x14f98` → `N:0x14fb4`: scan all
  0x650 entries for the smallest one greater than `slot[n]`).

### 1.1 Header fields that matter at file level

| Offset | Size | Content | Status |
|---|---|---|---|
| 0x00 | w | magic `0x3B9E`. Stamped by Save Song (`C:0x197fe`). Loader requires `word0 == 0x3B9D + keytest(long[0x3DC])` and `keytest != 0` (`C:0x19aae-0x19ae8`) | CONFIRMED |
| 0x02 | w | licence/serial word, stamped at save from `*(C:0x4b2d8)+6` (`C:0x196e6-0x196f6`). This is the "varying bytes 2–3". Engine default `0x1267` (`N:0x13f32`) | mechanics CONFIRMED, meaning INFERRED |
| 0x04 | w | `0x0650`, slot count, written only at new-song (`N:0x13f3e`) | CONFIRMED |
| 0x06 | w | tempo (default 0x78, `N:0x13f4a`) | INFERRED |
| 0x24 | w | slot number the undo buffer (slot 2) was taken from (`N:0x150a6`) | CONFIRMED |
| 0x3D8 | l | **absolute RAM address**, not base-relative, not rebased. New-song stores the engine routine address `N:0x1a354` (`N:0x13f74`); `C:0x20f96` can overwrite it with an address inside the heap. 42 distinct values in the corpus (0x69360 ×32, 0xADF5C ×23, 0x55798 ×8 …) | CONFIRMED that it is a raw address; purpose UNKNOWN |
| 0x3DC | l | licence key long, stamped at save from `*(C:0x4b2d8)+8` (`C:0x196fc-0x1970c`). Must pass `C:0x4009c`: `x == r*(r+1)` and `popcount16(r+1) == 7` | CONFIRMED |
| 0x3F0 | l | on load, if `< 250000` it is set to `word[6] * 10000` (`C:0x18604-0x18636`) | CONFIRMED |
| 0x3F6, 0x3F7 | b | set to 1, 3 when slot 7 is upgraded to version 0x1F (`C:0x1895a-0x18972`) | CONFIRMED |

Corpus pairs (word 2, long 0x3DC): `0003/0000DE32` ×56 (all factory/demo
files; 0xDE32 = 238·239), `107D/0029B7EE` ×39, `261D/2C1CCC54` ×18,
`2B67/4BB0F75C` ×2, `4A69/6CF44306` ×1, `2713/31B9BEBC` ×1. All six pass the
key test. No other header long in 0x37C–0x3FF is a pointer into the file;
0x384–0x3D0 are tick positions (0x1E00-based), not offsets (INFERRED from
values).

---

## 2. Slot numbering

| Slot | Content | Evidence | Status |
|---|---|---|---|
| 0 | Shared empty block. Every empty slot points here. Its 0x2C header is the template copied into the sentinel | `N:0x13ed6`, `N:0x165d4` | CONFIRMED |
| 1 | End sentinel / scratch. Always the last block, 0x32 bytes. New tracks are carved out of it; file imports and pattern export are staged at its address | `N:0x16588`, `N:0x1659c`, `C:0x194ca`, `C:0x1913e` | CONFIRMED |
| 2 | Undo buffer: previous contents of the slot last replaced by trap 0x0b; `word[0x24]` = origin slot | `N:0x15078-0x150ac`, `C:0x17ce4` | CONFIRMED |
| 3 | Arrangement list (`*.ARR` saves/loads this slot) | `C:0x18be2`, `C:0x18bb2`, `C:0x182d8` | CONFIRMED |
| 4 | Temporary for `*.PAT` load; deleted before and after | `C:0x18ece` | CONFIRMED (never present in a saved file) |
| 5 | Block saved/loaded as `*.REF` | `C:0x18ca2`, `C:0x18c86`, `C:0x2c2c0` | mapping CONFIRMED, meaning UNKNOWN (1 corpus file) |
| 6 | Printer adaptation (`*.PRT`) | `C:0x18ddc`, `C:0x2b0fc`, block contains printer names | CONFIRMED |
| 7 | Setup/notation block (§3.3, §6) | `C:0x185f2`, `C:0x17cfc` | CONFIRMED |
| 8–14 | never used in the corpus, no constant references found | | UNKNOWN |
| 15 | An event list read at `C:0x2ffd4`; 12 corpus files | | meaning UNKNOWN |
| 16 + 16·P + T | pattern P (0-based), track T (0-based) | `C:0x17cb0`, `N:0x13ffa` | CONFIRMED |

Slots in use across 117 files: 1 ×117, 3 ×117, 2 ×115, 7 ×99, 6 ×14, 15 ×12, 5 ×1.

---

## 3. Blocks

### 3.1 Heap discipline — CONFIRMED

* **Create** (`N:0x1659c`, trap 0x17; bytes 0x165a2–0x165d3 are undefined
  in both listings and were decoded by hand): `slot[n] = slot[1]`; header byte 2 of
  that block := 0x2C; long `7FFFFFFF` at +0x2C; `slot[1] += 0x32`; then
  `N:0x165d4`: copy slot 0's 0x2C-byte header into the new sentinel, set heap
  end to its body, write long `7FFFFFFF` there. So a new track *takes over the
  old sentinel block* and a fresh sentinel is appended.
* **Insert / delete bytes** (`N:0x14f10`, `N:0x14ff6`): memmove of everything
  above; every slot offset greater than the edit offset is adjusted
  (`N:0x14f70`, `N:0x14ee2`); heap end adjusted.
* **Delete block** (`N:0x150d2`): removes `[slot[n], next higher offset)`, then
  `slot[n] = slot[0]`.
* **Commit scratch** (`N:0x150f8`, trap 0x0b): if the target slot is occupied,
  slot 2's old block is deleted and slot 2 is re-pointed at the target's block
  (undo); then `slot[n] = slot[1]`, `slot[1] = heap_end + 6 - base`, new
  sentinel as above.

Consequences:

* **Block order is creation order, not slot order.** Pattern-track blocks are
  in ascending slot order in only 8 of 117 files. A new song gets slot 0, then
  slots 16–31 (`C:0x13bce-0x13bfc`, `C:0x101b4`), then 3 (`C:0x20fa8`), then
  7 (`C:0x18680`); slot 16 is the block at 0x1D72 in 117/117 files. Order cannot be derived
  from content; a round-trip writer must carry it.
* **No free blocks and no gaps** exist between blocks.
* **Orphan blocks can exist.** `N:0x1659c` does not free what the slot pointed
  to before, so a well-formed block that no slot references can sit inside the
  extent of the preceding slot. One corpus instance: `disk_032/HEATOFTH.SON`,
  0x4A88–0x4ABA (empty track named `COWBELL`) inside slot 69's 100-byte extent.
* **What follows the last track block** is the slot-1 sentinel: 0x2C header
  bytes + `7F FF FF FF` + 2 bytes, then EOF.

### 3.2 Track block (every slot except 1, 6, 7; includes slot 0) — CONFIRMED

```
+0x00  0x2C  header; byte +2 = header length = 0x2C
+0x2C  6*k   events
+..    6     end mark:  long L with (L & 0x800FFFFF) == 0x000FFFFF, then 2 bytes
```

* End-mark test: `C:0x18116` and `C:0x18340` (`and.l #0x800fffff; cmp.l
  #0xfffff`, signed, so a long with bit 31 set is never an end mark). Corpus:
  `7FFFFFFF` ×9798, `000FFFFF` ×934. The engine writes `7FFFFFFF`; the
  importer writes `000FFFFF` (`C:0x19562`). Which code path leaves a *single*
  `000FFFFF` end mark on 934 ordinary tracks is UNKNOWN (the editor repair
  removes the importer's mark, see below). Both forms must be preserved.
* **The 2 bytes after the end-mark long** are the unused tail of a 6-byte event
  record. Every end-mark writer found stores only the long (`N:0x13ef8`,
  `N:0x14f4a`, `N:0x165ca`, `N:0x16610`, `N:0x18e10`, `C:0x182b6`,
  `C:0x19562`), so they hold whatever was in RAM and then travel with the end
  mark when events are inserted before it. Corpus: nonzero in 7024 of 10732
  track blocks, 2074 distinct values. "Stale memory, no meaning" is INFERRED
  (no reader was searched for exhaustively); "must be copied for byte
  identity" is CONFIRMED.
* **Import artefact:** file imports (`C:0x19422`) read the file at the
  sentinel address and write long `000FFFFF` at `end`, `end+8`, `end+0x10`
  (`C:0x19554-0x19570`), then set heap end := `end`. The committed block is
  therefore *file image + `00 0F FF FF xx xx`*, i.e. it can carry a second end
  mark. For slots opened in the event editor this is repaired by `C:0x1815e`
  (deletes the surplus, `C:0x1827a-0x18294`). It survives where no repair
  runs: seen in the undo slot of `st/hatari_work/c30/REQUEST2.SON`
  (`7FFFFFFF 8080 000FFFFF 0A00`), none in the 117-file corpus.

### 3.3 Slot 7 setup block — CONFIRMED

```
+0x00   0x2C    header; byte +2 = 0xF5 (set at creation, C:0x1869c)
+0x2C   N       fixed-layout data ("body"); body+0xFF = version byte
+..     6       7F FF FF FF + 2 bytes
```

| Total size | Body | Version byte | Corpus | Written by |
|---|---|---|---|---|
| — (slot empty) | — | — | 18 | pre-notation files |
| 0x1EAA (7850) | 0x1E78 | 1 | 40 | older program |
| 0x39D0 (14800) | 0x399E | 3 ×1, 0x1F ×5 | 6 | some 3.x before 3.16 (UNKNOWN which) |
| 0x39EE (14830) | 0x39BC | 0x1F | 53 | 3.16 and 3.21 (both binaries contain 0x39EE and 0x1EAA) |

3.21 never keeps the smaller forms in memory: load upgrades them (§5 step 8),
so **3.21 always writes 0x39EE / version 0x1F**.

### 3.4 Slot 6 printer adaptation — CONFIRMED

Not an event list (`C:0x195f0` skips it; `C:0x2b0fc` addresses it at fixed
offsets). Header byte +2 = 0xFF (`C:0x18e0c`, `C:0x2b364`); 0x2C in one corpus
file (`EXAMPLE.SON`). Printer name: 60 bytes at body+0xC8. Three sizes occur,
each reproduced from code plus a shipped `.PRT` file:

| Size | Layout | Origin | Corpus |
|---|---|---|---|
| 458 | 0x2C header + 0x198 data + end mark (6) | created in the program (creator not located) | 6 |
| 470 | 464-byte `.PRT` file image + `00 0F FF FF xx xx` | import of a current `.PRT` | 6 (+1 copy in undo slot 2) |
| 464 | 312-byte `.PRT` image + `00 0F FF FF xx xx`, then 0x92 bytes inserted at body+0xFC | import of an old `.PRT`, upgraded by `C:0x2b0fc` | 2 |

* `.PRT` save writes a fixed 0x1D0 = 464 bytes from the block start
  (`C:0x18e70-0x18e7c`), 6 bytes more than a 458-byte block, so the file ends
  with the first 6 bytes of whatever block followed in memory.
* `.PRT` load goes through the generic importer, which appends the import end
  mark (§3.2): 464 + 6 = 470.
* **This is the "18 bytes instead of 6" in `EXAMPLE.SON`.** Slot 6 there is 470
  bytes: end mark at +0x1C4, then `00 00 2C 0D 0A 00` (start of the header of
  the block that followed when the `.PRT` was written), then
  `00 0F FF FF 80 90` (import end mark + 2 stale bytes).
* File matches: the first 464 bytes of the 470-byte blocks equal shipped
  `.PRT` files apart from header bytes 0–2 — `EPS_FX85.PRT` (`BASIC_GB`,
  `BASC_AGB`), `JET_300.PRT` (`DRUMMAP`, `N_TUPLET`; `EXAMPLE` differs in 4
  header bytes only), `SMM804.PRT` (`PASTLIFE`), `LASER_A4.PRT` (`CHD_DEMO`
  slot 2).
* The 464-byte blocks in `CHD_DEMO.SON` and `SYB_DEMO.SON` are reproduced
  **byte for byte** from `PRINTER/NEC/NEC_P6.PRT` (312 bytes) by: append
  `00 0F FF FF` + 2 bytes; insert 0x92 bytes at body+0xFC (the first 14 keep
  the old bytes, as a memmove leaves them); `body[9] = 1`; 0x10A–0x169 = 0xFF;
  0x16A–0x18F = 0. That is exactly `C:0x2b0fc`. These blocks have no end mark
  at +0x1C4; they end with the import mark.
* Of the 195 `.PRT` files under the corpus roots, 189 are 464 bytes and 6 are
  312 bytes; all have header byte 2 = 0xFF.

### 3.5 Slot 1 sentinel — CONFIRMED

0x2C header + `7F FF FF FF` + 2 bytes = 0x32. The header is a copy of slot 0's
header taken whenever the sentinel is re-created (`N:0x165d4`), but it is also
the record/import scratch area, so it drifts: it equals slot 0's header in
only 18 of 117 files. Body long is `7FFFFFFF` in 117/117. The 2 tail bytes are
never written.

---

## 4. Save Song — `C:0x197fe` → `C:0x1966a`

Only caller of `C:0x1966a` is `C:0x197fe` (menu dispatch `C:0x1496a`).

```
save_song():
    param_w[0x00] = 0x3B9E                                    # C:0x197fe-0x19806
    for n in 0 .. 0x64F:  normalise(n)                        # C:0x1966e-0x1967e
    engine_idle()        # C:0x1a596: N cmd 0x500, wait for ack
    loop:
        if file_selector("\*.SON", path, name) != 0: return   # C:0x19692-0x196b2
        if not force_extension(name, "SON"): break            # C:0x197ac; empty name -> ask again
    length = (base + slot[1] + 0x32) - base                   # C:0x196c8-0x196e4  trap 0x15(0x32, 1)
    param_w[0x02] = word at *(0x4b2d8)+6                      # C:0x196e6-0x196f6
    param_l[0x3DC] = long at *(0x4b2d8)+8                     # C:0x196fc-0x1970c
    if disk_free(path) < length + 0x400: alert; return        # C:0x19762
    if exists(path,name):                                     # C:0x19334
        alert 3 buttons: 1 = cancel -> return
                         3 = keep backup: delete "name.B??", rename existing to it
                         else delete existing
    Fcreate(name); Fseek(0); Fwrite(handle, length, base); Fclose   # C:0x3f000 -> C:0x3ef98
    if written != length: Fdelete(name); alert                # C:0x3f026-0x3f036

normalise(n):                                                 # C:0x195f0
    if n == 6 or n == 7: return
    if n == 0 and addr(slot 0) > addr(slot 1):                # corrupt-table repair
        slot[0] = long at base+0x1000                         # C:0x1962e-0x19648  (= slot[0x300])
    if (signed byte) block(n)[2] != 0x2C: block(n)[2] = 0x2C  # C:0x1964a-0x19660
```

Nothing else is transformed: no pointer conversion, no compaction, no
checksum, no version byte, no length field. CONFIRMED.

Side effect of `normalise`: a printer block parked in the undo slot 2 gets
header byte 2 rewritten from 0xFF to 0x2C (matches `CHD_DEMO.SON` slot 2).

---

## 5. Load Song — `C:0x198b4` (and `AUTOLOAD.SON`: `C:0x19bea`)

```
load_song(mode):
 1  size = Fsfirst size of chosen file                        # C:0x19812 / C:0x19908
 2  if base + size >= mem_limit: alert; return                # C:0x19934-0x19946, C:0x19eee
 3  if sequencer running: read to heap_end+0x3C, confirm, then copy to base   # C:0x19954-0x199b8, C:0x19a82-0x19aa0
    else: engine cmd 0x100; Fopen; Fseek 0; Fread(size) -> base               # C:0x199ba-0x199d8, C:0x3eed2
 4  read error: alert; new_song(); return                     # C:0x199e6-0x19a08
 5  if not (word0 == 0x3B9D + keytest(l[0x3DC]) and keytest(l[0x3DC])):
        new_song(); alert; return                             # C:0x19aae-0x19b0a
 6  engine: position := 0x1E00; trap 0x0c(0x72) -> N:0x165d4: # C:0x19b0e-0x19b26, C:0x1a5c0
        sentinel header := slot 0 header (0x2C bytes)
        heap_end := base + slot[1] + 0x2C;  long there := 7FFFFFFF
 7  if slot[1] + 0x32 != bytes_read:                          # C:0x19b34-0x19b78
        if block(0)[2] == 0x2C: alert; if bytes_read < 0x1DA4: new_song(); return
        # else: old-format file (track header length != 0x2C) -> carry on
 8  post_load_fixups()                                        # C:0x185f2
 9  UI: current edit track := slot 3, arrangement format check (C:0x1815e, C:0x182d8)
```

`post_load_fixups` (`C:0x185f2`), in order. All steps are now CONFIRMED
against Notator 3.21 itself: `crates/son-parser/src/upgrade.rs` implements
them, and the result equals 3.21's own load-and-save of all 136 corpus songs
it can load (see 5.1).

| # | Action | Addr |
|---|---|---|
| a | slot 6: if `body[9] == 0`, set 1, insert 0x92 bytes at body+0xFC, fill 0x10A–0x169 with 0xFFFF, zero 0x16A–0x18F (reproduced on two corpus blocks, §3.4) | C:0x2b0fc |
| b | slot 5 refresh | C:0x2c2c0 |
| c | `l[0x3F0] < 250000` → `l[0x3F0] = w[6] * 10000` | C:0x18604-0x18636 |
| d | slot 7 missing (`slot[7] == slot[0]`): create, header byte 2 := 0xF5, insert 0x1518 zero bytes, write defaults; all track headers get +0x27 = 0x21, +0x2A = 2, +0x2B = 0x23. The block is made from the old sentinel (trap 0x0b), so it keeps the sentinel's word after the end mark and the fresh sentinel gets 0 there (DEADNITE.SON: 0x3580) | C:0x18654-0x187f6 |
| e | slot 7 size < 0x1EAA: grow to 0x1EAA with zeros (inserted before the end mark), version := 1 | C:0x18848-0x188ac |
| f | slot 7 size < 0x39EE: grow to 0x39EE with zeros | C:0x188b2-0x1890e |
| g | version < 3 → 3; `w[body+0x1288] < 6` → 0x13, `w[body+0x128E]` := 0x64 | C:0x18910-0x1892c |
| h | fill unset sub-tables with defaults: `C:0x23034` staff pages (headers body 0x1E10+8·p, 16 records of 16 bytes at 0x1E50+0x100·p; pages visited 7..0 and the first page already set **ends the routine**, so its final writes to page 0's records and page 1's header only happen when all 8 pages were empty); `C:0x3ba88` the 8 Adaptive Groove sets at body 0x283C (when set 0 byte 0x3B is 0); `C:0x3b9ea` bytes 0x27B0–0x2837 (when body 0x283B is 0) | C:0x23034, C:0x3ba88, C:0x3b9ea |
| i | version < 0x1F → 0x1F; `body[0x1283]` := 3; header 0x3F6 := 1, 0x3F7 := 3; for each track block with `hdr[0x20] & 0x40 == 0`: `hdr[0x2B] &= 0x7F` | C:0x18944-0x189c4 |
| j | `body[0x1310] == 0` → initialise that 0x800-byte table | C:0x189c6-0x18a06 |
| k | per slot 0..0x64F: `convert_slot(n)`; if any converted, alert "Data has been converted to new format" | C:0x18a1a-0x18a42 |

### 5.1 Checked against 3.21, and the other load-time writes

Every corpus song was loaded and saved by unmodified Notator SL 3.21 in
Hatari. Ignoring the save stamps (0x002, 0x326, 0x384, 0x3D8–0x3DF) and the
two never-written bytes after a raw block's end mark, `upgrade::upgrade`
reproduces all 136 resaves (4 more files are 1 KB fragments 3.21 cannot
load). Besides `post_load_fixups`:

* (d) creates the **same block for every song** (14 corpus songs, equal
  apart from the 2 tail bytes): the library inserts that block, taken from a
  3.21 save, before the sentinel, and still applies (i)'s header part
  (0x3F6 := 1, 0x3F7 := 3). The (d) and (i) track-header loops reach every
  block whose header byte 2 is 0x2C, including blocks too damaged to decode,
  and slot 0 (empty slots point at it).
* Header refresh `C:0x13fa4`: groove table defaults when byte 0x340 < 1
  (0x330+i = i, 0x340+i = 99, 0x350+i = 0x30, 0x360+i = 100); word 0x40 = 0
  → 50; word 0x5A & 0xF00 = 0 → 0x3315; long 0x3E8 top byte 0 → 0x3E4 =
  0xC00, 0x3E8 = 0x01000104; then `C:0x2b274`: 0x3EA bit 3 clear → 0x3EA =
  (0x3EA & 1) | ((0x3F7 << 1) & 6) | 8.
* Score module start-up (FTN 0x18558): signed word 0x3C below 10 (the only
  writer of the minimum, FTN 0x17f42) → 50.
* Font path, setup body 0x2650 (`C:0x3b840` → `C:0x3b790` → `C:0x3ee9c`):
  when it differs from the previously loaded song's, a non-empty path is cut
  back to its last `\` in place (`A:\*.FNT` → `A:\`). Depends on the
  previous song; a path that already ends in `\` is unaffected.

`convert_slot(n)` (`C:0x18a5e`):

```
if n > 1:
    if slot[n] < slot[0] or slot[n] >= slot[1]: slot[n] = slot[0]      # C:0x18a70-0x18aba
if w[block+0x14] not in 0..0x64F: w[block+0x14] = 0                    # C:0x18abe-0x18ae4
h = (signed byte) block[2]
if h == 0x2C or h < 0: return                                          # current format, or 0xF5 / 0xFF
h = max(h, 0x20);  if h > 0x2C: alert; return
block[2] = 0x2C; insert 12 zero bytes at block+h; set header defaults  # C:0x18b60-0x18ba4, C:0x1456e
```

So header byte 2 is the **track header length**, and files from before the
0x2C header had 0x20-byte headers. Such a file also fails the step-7 length
test (its sentinel is 0x26 bytes), which is why that test is waived when
`block(0)[2] != 0x2C`.

---

## 6. Versions and `C:0x17cfc`

### 6.1 What `C:0x17cfc` is — CONFIRMED

"Load setup sections from another song". `C:0x17fb6` shows a dialog with 11
check items (flag array at `C:0x4b91a`; a section is copied when its flag byte
is 0), then `C:0x17cfc` streams the chosen `.SON` once, front to back, through
the buffered reader (`C:0x3f9f4` skip, `C:0x3f9ca` read):

```
flag[0]: file[0x64 .. 0x2E4)  ->  base + 0x64                   # header bytes, C:0x17d38-0x17d44
skip 0x138 -> file pos 0x41C; read long S = slot[7]             # C:0x17d4c-0x17d5e
skip S - 0x3F4 -> file pos S + 0x2C  (start of slot-7 body)     # C:0x17d6a-0x17d74
skip 0xFF; read byte V = body[0xFF]                             # C:0x17d7a-0x17d8c
dst = base + slot[7] + 0x2C of the *current* song               # C:0x17d92-0x17da6, trap 0x15(0x2C, 7)
```

Every later constant is an offset inside the slot-7 body (the stream position
equals `S + 0x2C + offset` at each call, e.g. `0x1258 + 0xB8 = 0x1310`):

| flag | body range | size | V ≥ 2 | V == 1 |
|---|---|---|---|---|
| 0 | 0x04E8–0x05E8 | 0x100 | yes | yes |
| 1 | 0x05E8–0x0958 | 0x370 | yes | yes |
| 3 | 0x0958–0x0B58 | 0x200 | yes | yes |
| 4 | 0x0B58–0x0E58 | 0x300 | yes | yes |
| 5 | 0x0E58–0x1258 | 0x400 | yes | yes |
| 2 | 0x1310–0x1B10 | 0x800 | yes | only 0x1310–0x1510 |
| 2 | 0x1B10–0x1D10 | 0x200 | yes | yes |
| 6 | 0x1D10–0x1E10 | 0x100 | yes | yes |
| 7 | 0x1E10–0x2650 | 0x840 | yes | — |
| 8 | 0x2650–0x2826 | 0x1D6 | yes | — |
| 9 | 0x283C–0x2A1C | 0x1E0 | yes | — |
| 10 | 0x2A1C–0x39BC | 0xFA0 | yes | — |

`V < 1`: alert, nothing more is copied (`C:0x17e1a-0x17e30`). `V < 2`: reduced
set, then an alert (`C:0x17e34-0x17e90`). `0x2A1C + 0xFA0 = 0x39BC = 0x39EE −
0x32`, the 3.21 body size. Section names are UNKNOWN (dialog tree at
`C:0x43d34` not decoded).

`FUN_0004227c(0x15, 0x2c, 7)` is `trap #8` function 0x15 = `base + slot[7] +
0x2C`: the address of the slot-7 body of the song in memory.

Two caveats, both INFERRED from the code: a source file whose slot 7 is
0x39D0 is read 24 bytes past its body for flag 10, and a source file without
slot 7 is read from `0x1D40 + 0x2C` with no check.

### 6.2 On-disk variants

There is **one container layout** (header 0x400, table 0x1940, heap). What
varies with program age is block content:

| Variant | How to recognise | Corpus |
|---|---|---|
| Track header 0x20 bytes instead of 0x2C | header byte 2 of slot 0 ≠ 0x2C; `slot[1] + 0x32 ≠ length` | 0 files — known only from `C:0x18a5e` and `C:0x19b54-0x19b62` |
| No slot 7 | `slot[7] == slot[0]` | 18 |
| Slot 7 = 0x1EAA, version 1 | | 40 |
| Slot 7 = 0x39D0, version 3 or 0x1F | | 6 |
| Slot 7 = 0x39EE, version 0x1F (3.16 / 3.21) | | 53 |

No corpus file has version byte 0 or 2.

---

## 7. Sibling formats (brief)

| Ext | Content | Evidence | Status |
|---|---|---|---|
| `.SEQ` | one track block exactly as in the heap: 0x2C header + events + first end mark (6 bytes). Length found by scanning for the end mark (`C:0x1838e`) | C:0x1921a | CONFIRMED |
| `.ARR` | same, slot 3 | C:0x18be2 | CONFIRMED |
| `.REF` | same, slot 5 | C:0x18ca2 | CONFIRMED |
| `.PRT` | slot 6 block, fixed 464 bytes (§3.4) | C:0x18ddc | CONFIRMED |
| `.PAT` | one block built in the sentinel area from the 16 tracks of a pattern (`C:0x31b5a`), saved up to its end mark. Both corpus files are 0x2C header + 6-byte records with exactly one end mark, in the last 6 bytes. The records are not plain track events (track headers are embedded in the stream) | C:0x1903c | container CONFIRMED, inner format UNKNOWN |

All are loaded by `C:0x19422`: read the file at the sentinel address, append
end marks, `convert_slot(1)`, commit into the target slot with trap 0x0b. None
has the 0x400 header or the slot table.

---

## 8. Writing a byte-identical file

Two different targets:

**A. Round-trip (parse a file, write the same bytes).** Regenerate only what
is derivable; carry the rest.

| Regenerate | Carry verbatim |
|---|---|
| `word[0] = 0x3B9E`, `word[4] = 0x0650` | `word[2]` and `long[0x3DC]` (pair; must pass the key test or 3.21 refuses the file) |
| slot table from the block list (`slot[n] = slot[0]` for empty) | `long[0x3D8]` (absolute RAM address of the writing session) |
| file length = `slot[1] + 0x32` | all other header bytes |
| header byte 2 = 0x2C on every block except slots 6, 7 | **block order in the heap** |
| | end-mark long form (`7FFFFFFF` vs `000FFFFF`) and the 2 bytes after it, per block |
| | slot 0 block (header is live data), sentinel header and its 2 tail bytes |
| | slot 6 / slot 7 blocks whole, including slot 6's tail (458 / 464 / 470) |
| | undo block (slot 2) and `word[0x24]` |
| | orphan blocks and appended import end marks, where present |

**B. "What 3.21 would write after loading file X and saving".** Not equal to X
in general. Load rewrites the sentinel header from slot 0 (§5 step 6),
upgrades slot 7 to 0x39EE/0x1F and touches track headers (§5 step 8), fixes
`long[0x3F0]`; save restamps `word[2]`/`long[0x3DC]` with the running copy's
values and forces header byte 2. The stamp values and the 2-byte end-mark
tails of newly created blocks depend on the machine, so target B is only
reproducible against an emulator capture.

For a newly authored song, the safe recipe is to start from `AUTOLOAD.SON`
(3.21: pair `0003/0000DE32`, `long[0x3D8] = 0x0011DF62`, slot 7 = 0x39EE) and
append blocks in creation order before the sentinel.

---

## 9. Validator results

`python3 tools/re/son_layout_check.py` (default roots: `st/` and
`tools/notator-floppy/floppy_archive/` of the main checkout; `st/hatari_work`
is skipped unless `--all`, because emulator runs write there).

Block sizes are derived from block contents (end-mark walk at 6-byte stride;
0x32 for the sentinel; {0x1EAA, 0x39D0, 0x39EE} tied to the version byte for
slot 7; {458, 464, 470} with the markers of §3.4 for printer blocks) and must
then coincide with the next slot offset.

| | |
|---|---|
| `.SON` files found | 133 |
| byte-identical duplicates | 14 |
| invalid | 2 — `disk_013/FUNSONG.SON` (0 bytes), `disk_033/BILLBORD.SON` (1024 bytes) |
| unique valid files | 117 (10,524,430 bytes) |
| files violating a file-level invariant of §1 | 0 |
| bytes explained by the rules | 10,524,014 (99.9960 %) |
| blocks | 117 slot-0, 117 sentinel, 10,615 track, 99 slot-7, 15 printer, 1 orphan |
| unexplained | **1 block, 416 bytes**: `disk_026/BADATTIT.SON` slot 64 (pattern 4 track 1) at 0x30AA–0x324A — 62 six-byte records with no end mark; the track is corrupt (the program would report "End Mark created", `C:0x182b0`) |
| explained but irregular | `disk_032/HEATOFTH.SON` orphan block 0x4A88–0x4ABA (50 bytes) |

With `--all` (snapshot; that directory is being written by emulator runs):
138 found, 119 unique valid, same single exception, plus one appended import
end mark (§3.2). `st/hatari_work/c30hd/SONGS/TEST1.SON` is byte-identical to
the 3.21 `AUTOLOAD.SON` and has the mode bits of the host-copied program
files, so it is taken to be a host copy, not a save made by the emulated
program; it is not evidence for or against §8-B.

---

## 10. Open questions

1. `long[0x3D8]`: what the engine does with it (`N:0x15b3e` copies it into a
   call-vector slot) and whether a stale value from another machine is ever
   dereferenced after load. The only writer found in `CREATOR.RSC`,
   `C:0x20f96`, is behind a flag (`C:0x438b4`) initialised to 1; no absolute
   reference clears it, but register-relative accesses were not ruled out.
2. Origin of the licence word/long at `*(C:0x4b2d8)+6/+8` (dongle?), and
   whether `word[2]` is derivable from `long[0x3DC]`.
3. Which program version wrote slot 7 = 0x39D0.
4. Meaning of slots 5 (`.REF`) and 15; whether slots 8–14 are ever used.
5. Whether anything reads the 2 bytes after an end mark.
6. Inner format of `.PAT`.
7. Engine commands written to `*(C:0x4b19c)` around load (0x100, 0x300,
   0xB00) and `*(C:0x4b1b0)` (0x500): treated here as stop/sync requests.
8. The 0x20-byte-header format is known only from the conversion code; no
   sample file.
9. Target B of §8 needs an emulator capture to confirm (headless Hatari
   currently stops before the UI, see FINDINGS.md).

---

## 11. Milestone 3 slot & blob resolution

- **Slots 4 and 8–14**: Slot 4 is used only as temporary `.PAT` import staging (`C:0x17cfc`/load path). Slots 8–14 have 0 references across `NOTATOR.PRG`, `CREATOR.RSC`, `NOTATOR.FTN`, and all 167 unique valid `.SON` corpus files.
- **Slot 7 upper region (`0x2E04..0x39BB`) & `0x39D0`**: The 3,000 bytes after the 1,000-byte Keyboard Macro table (`0x2A1C..0x2E03`) are unused zero-filled slack across 167/167 corpus files; `0x39D0` (14,800 bytes) is an intermediate 3.1x Slot 7 layout size.
- **Slot 6 Printer Adaptation blob (`CR3 Tree 3`)**: Decoded in `score_layout.rs::PrinterAdaptation` — holds `default_nec_p6`, `speeder` (inverted bit 1), `single_paper`, `fixed_font`, SLM `copy/dev/fmt` fields, and 6×16 ESC/P printer control words.
