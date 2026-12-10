# Notator SL 3.21 reverse-engineering — ground truth log

Working notes for the second-pass RE. `docs/SON_FORMAT.md` (first pass) is
**superseded where it conflicts with this file** — it was derived from the wrong
binary and from pattern-matching on hex dumps.

## Binaries

| File | Role | Ghidra range |
|---|---|---|
| `NOTATOR.PRG` (48 KB) | Loader + real-time MIDI engine (interrupt side). First pass only analysed this. | TEXT 0x1001c–0x1ace7 |
| `CREATOR.RSC` (254 KB) | **The actual application** (GEMDOS executable, `601a` header, Pexec'd by NOTATOR.PRG). UI, editors, all file I/O (`*.SON *.ARR *.REF *.PRT *.PAT *.SEQ *.FNT *.MID`). | TEXT 0x1001c–0x4349f, DATA 0x434a0–0x4b0cb, BSS 0x4b0cc–0x4edef |
| `CREAT_02.RSC`, `CR3.RSC`, `SUP16.RSC` | Real GEM resource files | — |
| `PAR.TAB`, `NOTATOR.FTN` | Executables loaded via Pexec (TSR / font) | — |

Reference material lives in the **main checkout** (gitignored, not in worktrees):

- Program files: `/Users/wreiske/prj/notator/st/NOTATOR.321/`
- Ghidra 12.0.4: `/Users/wreiske/prj/ghidra_12.0.4_PUBLIC` (AtariSt loader extension installed)
- Ghidra project: `/Users/wreiske/prj/notator/st/ghidra_proj/notator.gpr` (both binaries imported + analysed)
- Text dumps (grep these first): `/Users/wreiske/prj/notator/st/ghidra_proj/dump/`
  - `CREATOR.RSC.asm.txt` — full listing with xrefs (authoritative; args are passed in D0/D1/D2/A0/A1, which the decompiler loses)
  - `CREATOR.RSC.c.txt` — decompiler output (use for control flow only)
  - same pair for `NOTATOR.PRG`
- Dump script: `st/ghidra_proj/scripts/DumpAll.java`
- SON corpus: 133 files (119 unique) under `st/` and `tools/notator-floppy/floppy_archive/`
- Hatari 2.6.1: `/Users/wreiske/Downloads/hatari-2.6.1_macos/` ; headless harness `st/hatari_work/run.sh`

Runtime load address under Hatari (TOS 2.06, 4 MB): CREATOR.RSC text base = 0x2599A,
so `ghidra_addr = runtime_pc - 0x2599A + 0x1001C`.

## GEMDOS wrappers in CREATOR.RSC

| Addr | Call |
|---|---|
| 0x4290a | Fread | 
| 0x4299e | Fwrite |
| 0x429f6 | Fcreate |
| 0x42a08 | Fopen |
| 0x4295c | Fclose |
| 0x42a1a | Fseek |
| 0x4292c | Fsfirst |
| 0x4291c | Fsetdta |
| 0x4298e | Fdelete |
| 0x429c0 | Frename |
| 0x4296c | Malloc |

File layer on top: 0x3eed2 (read N bytes at offset from named file), 0x3ef50 (open),
0x3ef98 (create), 0x3f000 (create+write+close whole buffer), 0x3f112 (buffered
byte writer), 0x3f1ee (buffered byte reader), 0x3f29a (file selector + open),
0x3f9ca / 0x3f9f4 (read N bytes / skip N bytes on the buffered reader).

`\*.SON` string at 0x4429a, referenced from 0x17d10 0x18186 0x1849e 0x1864e
0x1906c 0x19234 0x196a2 0x1983c 0x198c4 0x19bee 0x19e30 0x1c318.
`AUTOLOAD.SON` at 0x4454e (refs 0x19c18, 0x19c70).

## Song memory model (confirmed against files)

A `.SON` file is an image of the song heap with absolute pointers rebased to
file offsets.

- `*(0x4b2ac)` → pointer to song base.
- **Parameter accessor `FUN_0001a91c(D0 = offset)`**: offset < 0x60 → 16-bit word;
  0x60 ≤ offset < 0x379 → signed byte; otherwise 32-bit long. So the header is
  words 0x00–0x5F, bytes 0x60–0x378, longs 0x37C–0x3FF.
- **Track pointer table at base+0x400**: 0x650 (=1616) big-endian u32 entries,
  ending at 0x1D40. Header word at offset 4 is 0x0650 (the table size).
  Entry value = offset of the track block from song base. `ptr[n] == ptr[0]`
  means "slot n is empty" (`FUN_0001a8ee`). ptr[0] is 0x1D40 in every file.
- Track slot index for (pattern P, track T) = `P*16 + T + 0x10` (`FUN_00017cb0`).
  Slots 0–15 are special (1,2,3,6,7 seen in use — arrangement etc., to be determined).
- **Track block** = 0x2C-byte header + 6-byte events + terminator event
  `7F FF FF FF xx xx`. Block header byte +2 is 0x2C (header length), byte +3 is channel + port (see 03-tracks-events.md),
  name is 8 bytes at +0x16. An empty track is 0x32 bytes.
- **Event** = 6 bytes. First long: low 20 bits are the tick position
  (`and.l #0xfffff`), pattern time origin is 0x1E00 (7680). The first pass treated
  position as 16-bit and so mis-times anything past 65535 ticks.
  Byte 0 = note/data1, high nibble of byte 1 = status, bytes 4–5 = data.
- Bytes 2–3 of the file vary per file (0x0003, 0x107D, 0x261D, …) — unexplained.
- Header longs at 0x384… hold per-arrange-row positions (0x1E00-based); 0x3D8,
  0x3F0 look like memory sizes — to be confirmed.

The old "boundary-delimited slot with 46-byte preamble" model is the same data
misaligned by two bytes (terminator's trailing 2 bytes + 44-byte header).

## Emulator oracle status

Headless Hatari boots NOTATOR.PRG → CREATOR.RSC → CR3.RSC, SUP16.RSC, PAR.TAB,
NOTATOR.FTN, then tries `language.t` and dies with an address error at
Ghidra 0x1a932 (`FUN_0001a91c`, song base pointer garbage). Cause not yet known
(dongle check, missing file, or headless artefact).
