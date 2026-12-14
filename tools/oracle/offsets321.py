#!/usr/bin/env python3
"""Reopen each real 3.21 timing save in every interpretation of Quantize Off."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from check321 import run_original, scratch_dir
from edits321 import track
from groove321 import cases


def attacks(data, slot):
    off = track(data, slot)
    if off == track(data, 0) or data[off+2] != 44:
        return False
    for i in range(off + 44, len(data) - 5, 6):
        if int.from_bytes(data[i:i+4], "big") in (0x7fffffff, 0xfffff):
            return False
        if data[i] < 128 and data[i+1] >> 4 == 9 and data[i+4] >> 1:
            return True
    return False


def sources(args):
    if args.undo:
        for path in sorted(args.inputs.glob("*.out.SON")):
            data = path.read_bytes()
            slot = int.from_bytes(data[0x24:0x26], "big")
            if 32 <= slot < 1616 and attacks(data, slot) and attacks(data, 2):
                yield path.name.removesuffix(".out.SON"), data, slot
    else:
        for case in cases():
            key = "-".join(map(str, case))
            yield key, (args.inputs / (key + ".out.SON")).read_bytes(), 36


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs", type=Path, help="Capture directory from groove321.py, or resaves with --undo")
    parser.add_argument("--undo", action="store_true", help="Study archive tracks with notes in both versions")
    parser.add_argument("work", type=Path)
    parser.add_argument("--jobs", type=int, choices=range(1, 5), default=2)
    parser.add_argument("--reuse", action="store_true")
    args = parser.parse_args()
    work = scratch_dir(args.work, "Undo offsets" if args.undo else "Quantize Off")
    jobs = []
    for key, source, slot in sources(args):
        before = work / (key + ".in.SON")
        old = source[track(source, slot) + 4]
        outputs = [work / f"{key}-mode{mode}.SON" for mode in range(6)]
        if not before.exists() or before.read_bytes() != source:
            for path in outputs:
                path.unlink(missing_ok=True)
            before.write_bytes(source)
        for mode, path in enumerate(outputs):
            if not args.reuse or not path.is_file():
                jobs.append((before, path, mode, old, slot))

    def off(job):
        before, after, mode, old, slot = job
        run_original(before, after, "C:0x30b62", "--reg", f"d0={slot}",
                     "--reg", f"d1={old}", "--reg", "d2=10",
                     "--mem", f"C:0x4b856={mode:04x}")

    print(f"Capturing {len(jobs)} switch-offs", flush=True)
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        for n, _ in enumerate(pool.map(off, jobs), start=1):
            if n % 100 == 0 or n == len(jobs):
                print(f"{n}/{len(jobs)}", flush=True)


if __name__ == "__main__":
    main()
