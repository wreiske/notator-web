# notator_oracle

For the current Rust library, see [the Notator SL 3.21 comparisons](321.md). The instructions below describe the historical 3.0 workflow.

Run C-Lab Notator headless in Hatari and use it as a load→save oracle for `.SON`
files: load a song, let the program save it back out, collect the re-saved bytes.
Used to discover which fields Notator stamps from machine state at save time.

```sh
python3 notator_oracle.py resave IN.SON OUT.SON [--screenshot boot.png] [-v]
```

Exit status is non-zero on failure. On success it prints the in/out sizes and
writes `OUT.SON`.

## How it works

It boots the **dongle-free cracked Notator SL 3.0** build inside Hatari
(fully headless: dummy SDL drivers, `-c /dev/null`, bounded by `--run-vbls`),
with a GEMDOS hard-drive holding the program files. The input is copied in as
`AUTOLOAD.SON`, which Notator auto-loads at boot. Scripted CPU breakpoints then
inject a call to the program's own Save-Song routine and bypass the GEM file
selector, so the song is written back to `OUT.SON` with no GUI interaction.

Why 3.0 and not the archived 3.21: Notator SL 3.21 performs a cartridge/dongle
hardware-key check that corrupts the song pointer and crashes with no dongle
present. The 3.0 crack has that removed and runs the same `.SON` engine. Full
analysis: `docs/re/04-emulator-oracle.md`.

## Configuration

Defaults target this machine; override via environment variables:

| var | default |
|---|---|
| `NOTATOR_HATARI` | `…/hatari-2.6.1_macos/Hatari.app/Contents/MacOS/hatari` |
| `NOTATOR_TOS` | `…/hatari-2.6.1_macos/tos_us/Tos206us.img` |
| `NOTATOR_PROGRAM_DIR` | `…/st/hatari_work/notator30_prog` (cracked 3.0 files) |
| `NOTATOR_MACHINE` | `ste` |
| `NOTATOR_MEMSIZE` | `4` |

`NOTATOR_PROGRAM_DIR` must contain the cracked-3.0 CREATOR.RSC
(md5 `a1edb34b52db14b9c3275cbf7784ebf9`), NOTATOR.PRG, CR3.RSC, SUP16.RSC,
CREAT_02.RSC, PAR.TAB, NOTATOR.FNT. **The injection addresses hard-coded in the
script are specific to that exact binary under TOS 2.06 / STE / 4 MB.** Changing
the program binary, TOS image, machine type, or memory size will move the runtime
addresses and break the injection.

## Notes / limitations

- Deterministic and idempotent: resaving an output again is byte-for-byte
  identical; there are no random/timestamp fields.
- Known volatile (machine/save-state) fields reproduced by the oracle: header
  `0x02-0x03` (3.0 writes `0x9999`), the two longs at `0x3D8-0x3DF` (free-memory
  / heap stamps), and a small pointer cluster near the end of the song data.
- Runs 3.0, not 3.21; see the caveat in `docs/re/04-emulator-oracle.md`.
- Each run copies the program dir to a fresh temp dir, so runs are isolated.
  Typical wall time per file: a few seconds.
