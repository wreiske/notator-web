#!/usr/bin/env python3
"""
notator_oracle.py - run C-Lab Notator (cracked v3.0) headless in Hatari and use
it as a load->save oracle for .SON files.

    notator_oracle.py resave IN.SON OUT.SON [options]

It boots Notator SL 3.0 (the dongle-free "MCA" crack) inside Hatari with a
GEMDOS hard-drive, auto-loads IN.SON as AUTOLOAD.SON, then drives the program's
own Save-Song routine (via scripted CPU breakpoints that inject a call and
bypass the GEM file selector) to write the song back out. The re-saved bytes are
copied to OUT.SON. Exit status is non-zero on any failure.

WHY v3.0 and not v3.21: the archived Notator SL 3.21 performs a hardware-key
(cartridge/dongle) check that corrupts the song-base pointer and crashes when no
dongle is present. The 3.0 crack has that check removed and runs the same SON
engine. See docs/re/04-emulator-oracle.md for the full root-cause analysis.

IMPORTANT: the injection addresses below are specific to the exact cracked 3.0
CREATOR.RSC (md5 a1edb34b52db14b9c3275cbf7784ebf9) loaded under TOS 2.06 on an
STE with 4 MB. Changing the program binary, TOS image, machine type or memory
size will move the runtime addresses and break the injection.
"""

import argparse
import os
import shutil
import subprocess
import sys
import tempfile

# ---- Defaults for this machine (override via env or CLI) --------------------
HATARI = os.environ.get(
    "NOTATOR_HATARI",
    "/Users/wreiske/Downloads/hatari-2.6.1_macos/Hatari.app/Contents/MacOS/hatari",
)
TOS = os.environ.get(
    "NOTATOR_TOS",
    "/Users/wreiske/Downloads/hatari-2.6.1_macos/tos_us/Tos206us.img",
)
PROGRAM_DIR = os.environ.get(
    "NOTATOR_PROGRAM_DIR",
    "/Users/wreiske/prj/notator/st/hatari_work/notator30_prog",
)
MACHINE = os.environ.get("NOTATOR_MACHINE", "ste")
MEMSIZE = os.environ.get("NOTATOR_MEMSIZE", "4")

# ---- Runtime addresses in the loaded CREATOR.RSC (see module docstring) -----
# AES evnt_multi return point - clean user-mode injection site (fires every
# main-loop iteration; we take the first one after VBL 7500, song is loaded).
AES_RETURN = 0x2A026
SAVE_WRAPPER = 0x46956  # Save-Song menu handler (link a6,#0; ...; jsr save)
SELECTOR_CALL = 0x466FA  # jsr (file selector) inside the save routine
SELECTOR_SKIP = 0x466FE  # instruction right after the selector jsr
PATH_BUF = 0x5DF6C       # -$2af2(a4): path/pattern buffer the selector fills
NAME_BUF = 0x5DEAC       # -$2bb2(a4): filename buffer the selector fills
INJECT_VBL = 7500        # trigger save on first AES return past this VBL
RUN_VBLS = 9000          # emulator exits after this many VBLs


def _ini_bytes(s: str) -> str:
    """Encode an ASCII string + NUL terminator as memwrite byte args."""
    return " ".join("0x%02x" % b for b in (s.encode("ascii") + b"\x00"))


def resave(in_son, out_son, screenshot=None, keep=False, verbose=False):
    in_son = os.path.abspath(in_son)
    out_son = os.path.abspath(out_son)
    if not os.path.isfile(in_son):
        print("error: input not found: %s" % in_son, file=sys.stderr)
        return 2
    for p, what in ((HATARI, "hatari"), (TOS, "TOS image"),
                    (PROGRAM_DIR, "program dir")):
        if not os.path.exists(p):
            print("error: %s not found: %s" % (what, p), file=sys.stderr)
            return 2

    work = tempfile.mkdtemp(prefix="notator_oracle_")
    try:
        cdir = os.path.join(work, "c")
        shutil.copytree(PROGRAM_DIR, cdir)
        # Auto-load the input song at boot.
        shutil.copy(in_son, os.path.join(cdir, "AUTOLOAD.SON"))
        emu_out = os.path.join(cdir, "OUT.SON")      # written by the program
        if os.path.exists(emu_out):
            os.remove(emu_out)

        # The save output path, as the GEM selector would fill it: drive C root.
        path_val = _ini_bytes("C:\\*.SON")
        name_val = _ini_bytes("OUT.SON")

        # Debugger scripts.
        inj_call = os.path.join(work, "inj_call.ini")
        inj_sel = os.path.join(work, "inj_sel.ini")
        main_ini = os.path.join(work, "inj.ini")

        # On the AES-return breakpoint: push a return address back to the AES
        # return point, then jump into the Save-Song handler (nested call).
        with open(inj_call, "w") as f:
            f.write('r a7 = "a7-4"\n')
            f.write('w "a7" 0x%02x 0x%02x 0x%02x 0x%02x\n' % (
                (AES_RETURN >> 24) & 0xFF, (AES_RETURN >> 16) & 0xFF,
                (AES_RETURN >> 8) & 0xFF, AES_RETURN & 0xFF))
            f.write("r pc = $%x\n" % SAVE_WRAPPER)

        # On the file-selector breakpoint: fill path+filename buffers, force the
        # selector's "OK" return (d0=0), and skip the selector call.
        with open(inj_sel, "w") as f:
            f.write("w $%x %s\n" % (PATH_BUF, path_val))
            f.write("w $%x %s\n" % (NAME_BUF, name_val))
            f.write("r d0 = 0\n")
            f.write("r pc = $%x\n" % SELECTOR_SKIP)

        with open(main_ini, "w") as f:
            f.write("b pc = $%x && VBL > %d :once :file %s :noinit\n"
                    % (AES_RETURN, INJECT_VBL, inj_call))
            f.write("b pc = $%x :once :file %s :noinit\n"
                    % (SELECTOR_CALL, inj_sel))
            if screenshot:
                shot_ini = os.path.join(work, "shot.ini")
                with open(shot_ini, "w") as sf:
                    sf.write("screenshot %s\n" % os.path.abspath(screenshot))
                f.write("b VBL = %d :once :file %s :noinit\n"
                        % (INJECT_VBL - 100, shot_ini))

        cmd = [
            HATARI, "-c", "/dev/null",
            "--tos", TOS,
            "--machine", MACHINE, "--memsize", MEMSIZE, "--monitor", "mono",
            "--fast-boot", "on",
            "--harddrive", cdir, "--protect-hd", "off", "--gemdos-case", "upper",
            "--auto", "C:\\NOTATOR.PRG",
            "--fast-forward", "on", "--sound", "off", "--confirm-quit", "off",
            "--parse", main_ini, "--run-vbls", str(RUN_VBLS),
            "--log-level", "warn",
        ]
        env = dict(os.environ, SDL_VIDEODRIVER="dummy", SDL_AUDIODRIVER="dummy")
        if verbose:
            print(" ".join(cmd), file=sys.stderr)
        try:
            r = subprocess.run(cmd, env=env, stdin=subprocess.DEVNULL,
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                               timeout=180)
        except subprocess.TimeoutExpired:
            print("error: emulator timed out", file=sys.stderr)
            return 3
        if verbose:
            sys.stderr.write(r.stdout.decode("latin1", "replace"))

        if not os.path.isfile(emu_out) or os.path.getsize(emu_out) == 0:
            print("error: program did not write OUT.SON (save failed)",
                  file=sys.stderr)
            if verbose:
                sys.stderr.write(r.stdout.decode("latin1", "replace"))
            return 4
        shutil.copy(emu_out, out_son)
        print("ok: %s (%d bytes) -> %s (%d bytes)" % (
            os.path.basename(in_son), os.path.getsize(in_son),
            out_son, os.path.getsize(out_son)))
        return 0
    finally:
        if keep:
            print("work dir kept: %s" % work, file=sys.stderr)
        else:
            shutil.rmtree(work, ignore_errors=True)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    rs = sub.add_parser("resave", help="load IN.SON and save it as OUT.SON")
    rs.add_argument("in_son")
    rs.add_argument("out_son")
    rs.add_argument("--screenshot", metavar="PNG",
                    help="also write a boot screenshot (for debugging)")
    rs.add_argument("--keep", action="store_true",
                    help="keep the temp work dir")
    rs.add_argument("-v", "--verbose", action="store_true",
                    help="print the hatari command and its output")
    args = ap.parse_args(argv)
    if args.cmd == "resave":
        return resave(args.in_son, args.out_son, screenshot=args.screenshot,
                      keep=args.keep, verbose=args.verbose)
    return 1


if __name__ == "__main__":
    sys.exit(main())
