# Historical 3.0 emulator harness

For the current 3.21 comparisons, see the [capture guide](../../tools/oracle/321.md) and the [compatibility report](../parity.md). The investigation below describes the older 3.0 setup.

Goal: run C-Lab Notator headless in Hatari and use it as a format oracle — load a
`.SON`, save it under a new name, collect the re-saved bytes — to discover which
fields the program stamps from machine state at save time.

**Status: working.** The oracle runs fully headless and scripted. It uses the
dongle-free **cracked Notator SL 3.0** build (not 3.21 — see root cause below),
which shares the same `.SON` engine.

Tool: `tools/oracle/notator_oracle.py resave IN.SON OUT.SON` (exit non-zero on
failure, `--screenshot` for debugging).

---

## 1. Root cause of the 3.21 crash: a cartridge-port dongle check

The archived Notator SL 3.21 crashes on boot under Hatari with
`Address Error reading at $b0173, PC=$302b2` → double fault. This is **copy
protection reading a hardware key on the ST cartridge port**, not a missing file
or a headless artefact.

### Evidence chain (TOS 2.06, STE, 4 MB; CREATOR.RSC text base = runtime 0x2599A)

The faulting instruction is the song-parameter accessor `FUN_0001a91c`
(`move.w (A1),D2`, ghidra 0x1a932) dereferencing the song base
`*(0x4b2ac)`, which has become **odd** (`$b0117`).

Tracking writes to the song-base slot (runtime `$229f0`) shows it go
`$ffffffff → $b020a (valid, even) → $b0117 (odd, garbage)`. The corrupting write
is in `FUN_00013fa4` (song-parameter rewrite):

```
ghidra 0x14076  move.w (0x52e,A4),D0   ; D0 = challenge $3D
        0x14076  jsr   0x00029f36       ; DONGLE routine(D0=$3D, D1=$28)
        0x1407c  moveq 0xc,D1 ; sub.w D0,D1 ; ext.l D1   ; D1 = 0xC - response
        0x14088  jsr   0x0004227c (trap #8, service 0xe)  ; A0 = song-base slot
        0x14094  add.l D0,(A0)           ; *songbase += (0xC - response)
```

`FUN_00029f36` calls, through the A5 jump table, a routine resident in
`NOTATOR.PRG` (`$1c860`) that **self-decrypts a reader into low RAM at `$8`** and
reads the cartridge port:

```
00000008 tst.b  $00fb00f2         ; cartridge ROM port
00000010 move.w ($00fb0028),d0    ; a4 = $fb0028 + offset  -> key response
```

With no dongle, `$fb0000..$fb0040` all read `$ffff`, so the routine returns a
wrong response. The bogus `0xC - response = -243` is added to the song base
(`$b020a → $b0117`, odd) and the next `move.w` address-errors.

Confirmation: forcing `D0=0` at the `add.l` removes this crash but the next
dongle-dependent pointer corrupts instead (`Address Error at $a7cd1,
PC=$890f8`). The key response is **woven into pointer arithmetic in several
places**, so a single-site patch is not enough — the emulated environment would
have to supply genuine dongle responses (a real C-Lab cartridge ROM image, which
we do not have). `NOTATOR.PRG` reads the cartridge at `$fa0000`/`$fa4200`/
`$fa8020` as well (`FUN_000107c4`, the MIDI/key I/O).

The crash is identical on EmuTOS/ST/1 MB and TOS 2.06/STE/4 MB — it is the
dongle, not memory or TOS.

### Why we use the 3.0 crack instead

`Downloads/Notator v3.0 (1991)…[cr MCA][a].st` is a dongle-free crack
("CRACKED BY THE MCA"). It boots straight to the Notator main screen headless
and runs the same `.SON` engine. Hatari's own `--cartridge` option can't help
here: the manual states it is disabled when GEMDOS HD emulation is used (which we
need for file I/O), and we have no genuine dongle ROM to supply anyway.

---

## 2. Working configuration

- Emulator: Hatari 2.6.1, `SDL_VIDEODRIVER=dummy SDL_AUDIODRIVER=dummy`, `-c /dev/null`.
- TOS: `tos_us/Tos206us.img` (real TOS 2.06).
- Machine `ste`, `--memsize 4`, `--monitor mono`, `--fast-boot on`, `--fast-forward on`.
- Program files: the cracked 3.0 build extracted from the floppy to a GEMDOS
  hard-drive directory (`--harddrive <dir> --gemdos-case upper`), auto-started
  with `--auto 'C:\NOTATOR.PRG'`. Template dir on this machine:
  `st/hatari_work/notator30_prog/` (CREATOR.RSC md5 `a1edb34b52db14b9c3275cbf7784ebf9`).
- All runs bounded with `--run-vbls 9000`; screenshots and injection via
  `--parse` debugger scripts and VBL/PC breakpoints. No window, no sound, the
  user's own Hatari config untouched.

The cracked 3.0 files were recovered from the `.ST` floppy image by parsing its
FAT12 (Atari BPB has `rsvd=1`); the program also runs unchanged straight from
the floppy with `--disk-a`.

---

## 3. How the automation works (deterministic, no real-time input)

Hatari can inject keyboard/`doubleclick`/`rightdown`/`rightup` events over
`--cmd-fifo`, but has **no mouse-move event**, so GEM menus can't be clicked, and
fast-forward makes real-time event timing racy. Instead the oracle drives the
program's **own routines** via scripted CPU breakpoints (deterministic, fires at
exact VBL/PC regardless of speed):

1. **Load** is free: the input is copied to `C:\AUTOLOAD.SON`, which Notator
   auto-loads into the song heap at boot. (Verified: track names / tempo reflect
   the loaded file.)

2. **Save** is injected. Key runtime addresses in the loaded 3.0 CREATOR.RSC
   (A4 global base = `0x60A5E`, A5 jump-table = `0x23FA8`):
   - `0x2A026` — instruction just after the AES `evnt_multi` returns in the main
     loop: a clean user-mode point. Breakpoint `pc=0x2A026 && VBL>7500 :once`.
     On hit: push return address `0x2A026`, set `PC=0x46956` (the Save-Song menu
     handler) — a nested call that returns to the main loop afterwards.
   - `0x466FA` — the `jsr (file selector)` inside the save routine. Breakpoint
     fills the path buffer `-$2af2(A4)=0x5DF6C` with `C:\*.SON`, the filename
     buffer `-$2bb2(A4)=0x5DEAC` with `OUT.SON`, forces the selector's OK return
     `d0=0`, and skips the call (`PC=0x466FE`).
   The save routine (`0x466BE`) rebases the song pointers (abs→file offset over
   its 0x650-entry table), then writes via `$9ea(a5)`→`0x4D444`→`0x4D3AA`
   (`Fcreate`/`Fwrite`/`Fclose` the song heap). Result: `C:\OUT.SON` =
   host `<workdir>/OUT.SON`, copied out to the requested path.

The tool copies the program template to a fresh temp dir per run, so runs are
isolated and repeatable.

---

## 4. Resave diff results

8 corpus files, `IN.SON` (as stored) → `OUT.SON` (3.0 resave). **Every file
resaves to the identical size**; differences are a small, consistent set of
fields. Resaving a 3.0 output again is **byte-for-byte idempotent** (0 diffs),
so there are no random/timestamp fields — every stamp is deterministic on this
machine config.

| File | size | bytes differing | differing offsets |
|---|---|---|---|
| NOTATOR.321/AUTOLOAD.SON | 26358 | 11 | 0x2-0x3, 0x3d9-0x3df, 0x66da, 0x66e1 |
| CREATOR.316/AUTOLOAD.SON | 23342 | 11 | 0x2-0x3, 0x3da-0x3df, 0x5b12, 0x5b19, 0x5b2d |
| FONTS1/FONTDEMO.SON | 29452 | 14 | 0x2-0x3, 0x3da-0x3df, 0x72f0.. |
| disk_011/CONCEALD.SON | 272626 | 14 | 0x2-0x3, 0x3d9-0x3df, 0x428d6.. |
| disk_008/MONA.SON | 29512 | 14 | 0x2-0x3, 0x3da-0x3df, 0x732c.. |
| disk_042/DREAM.SON | 126192 | 15 | 0x2-0x3, 0x3d9-0x3df, 0x1ecd4.. |
| disk_030/JUMP.SON | 52234 | 18 | 0x2-0x3, 0x326, 0x385-0x387, 0x3d9-0x3df, 0xcbee.. |
| disk_001/SAVINGRC.SON | 79208 | 17 | 0x2-0x3, 0x385-0x386, 0x3d9-0x3df, 0x1354c.. |

### What each volatile field is

- **0x02-0x03 (always):** header word. Original files hold various values
  (3.21 AUTOLOAD `0x0003`, DREAM `0x107D`, …); 3.0 **always writes `0x9999`**.
  A constant save marker/flag, not machine state. (This resolves the
  "unexplained bytes 2-3" noted in FINDINGS.)
- **0x3D8-0x3DF (always):** two big-endian longs at 0x3D8 and 0x3DC. The 3.0
  save writes **the same values on every file** — `0x000A54F0` and `0x0BED35C2`
  on this 4 MB STE config — regardless of the song. These are **absolute memory
  addresses / free-heap sizes captured from machine state at save time**; they
  would differ on a machine with different RAM. (FINDINGS guessed 0x3D8/0x3F0
  were memory sizes — confirmed as machine-state stamps.)
- **A ~6-byte cluster near the end of the song data** (position is per-file,
  e.g. 0x66da/0x66e1, 0x1ecd4.., 0x428d6..): another memory-pointer/size stamp
  written at the tail of the heap image, same deterministic machine-state origin.
- **0x326, 0x385-0x387 (some files only):** a couple of header words (arrange /
  position fields) that 3.0 normalises for some songs. Likely a 3.0-vs-3.21
  interpretation difference rather than pure volatility.

### Takeaway for the format work

When comparing two `.SON` files, treat **0x02-0x03**, the **0x3D8-0x3DF longs**,
and the **tail pointer cluster** as volatile (machine/save-state), not song
content. Everything else round-trips byte-for-byte through the engine.

Caveat: the oracle runs 3.0, not 3.21. The engine and heap layout are the same
(all 8 files, 3.21-era included, load and resave cleanly at identical size), but
the `0x9999` marker and the occasional 0x326/0x385 fields are 3.0's output
convention; a pure-3.21 oracle would require satisfying the dongle.

---

## Reproduce

```sh
python3 tools/oracle/notator_oracle.py resave \
    /path/to/IN.SON /tmp/OUT.SON [--screenshot /tmp/boot.png]
```

Paths are configurable via `NOTATOR_HATARI`, `NOTATOR_TOS`,
`NOTATOR_PROGRAM_DIR`, `NOTATOR_MACHINE`, `NOTATOR_MEMSIZE`. The injection
addresses are specific to the cracked-3.0 CREATOR.RSC above under TOS 2.06 /
STE / 4 MB; changing the binary, TOS, machine or memory size moves them.
