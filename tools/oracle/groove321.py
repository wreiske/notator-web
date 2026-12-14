#!/usr/bin/env python3
"""Measure new, known performances against the 3.21 quantize and groove routines."""
import argparse
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess
import sys

from check321 import ROOT, RUST, run_original, scratch_dir
from edits321 import track


def cases():
    for scale in [1, 2]:
        for variant in [0, 1]:
            for index in range(11, 19):
                yield scale, variant, 'adaptive', index, 0
            for arg in range(26 if not variant else 8):
                yield scale, variant, 'custom', 11 + arg % 8, arg
            for index in range(-18, 0):
                yield scale, variant, 'groove', index, 0
            for mode in range(6):
                for index in range(11):
                    yield scale, variant, 'quantize', index, mode
        for variant in range(6):
            for index in (1, 8, 16):
                yield scale, variant, 'groove', index, 0
            for amount in (0, 1, 3, 8, 13, 15):
                yield scale, variant, 'dynamic', 1, amount
        for variant in range(2):
            for amount in (1, 7, 20, 40, 55, 99, 100):
                yield scale, variant, 'humanize', amount, 0
        for variant in range(6, 12):
            for mode in range(6):
                yield scale, variant, 'quantize', 4, mode
            yield scale, variant, 'adaptive', 16, 0
            yield scale, variant, 'groove', -3, 0
            yield scale, variant, 'humanize', 47, 0
        for variant in range(12, 16):
            for mode in [1, 3, 5]:
                for index in [4, 10]:
                    yield scale, variant, 'quantize', index, mode
            yield scale, variant, 'adaptive', 16, 0
            yield scale, variant, 'groove', -3, 0
            yield scale, variant, 'humanize', 47, 0
        for variant in (2, 3):
            for index in range(11):
                yield scale, variant, 'quantize', index, 2
            for arg in range(8):
                yield scale, variant, 'custom', 11 + arg, arg

    for scale in [1, 2]:
        for variant in range(16, 24):
            yield scale, variant, 'groove', 1, 0
            yield scale, variant, 'groove', 16, 0
            for amount in [0, 7, 15]:
                yield scale, variant, 'dynamic', 1, amount
            for arg in [0, 2, 4]:
                yield scale, variant, 'custom', 11 + arg, arg

    for scale in [1, 2]:
        for variant in range(24, 32):
            for index in [1, 16]:
                yield scale, variant, 'groove', index, 0
            for amount in [7, 15]:
                yield scale, variant, 'dynamic', 1, amount

    for scale in [1, 2]:
        for mode in range(6):
            yield scale, 32, 'quantize', 4, mode


def capture(work, reuse, case):
    prefix = '-'.join(map(str, case))
    before, after = (work / f'{prefix}.{suffix}.SON' for suffix in ('in', 'out'))
    if reuse and after.is_file():
        return after
    _, _, kind, value, arg = case
    data = before.read_bytes()
    slot = 36
    offset = track(data, slot)
    if kind == 'humanize':
        # The test image of EmuTOS 1.3 holds Random() state here. Never
        # write into an unknown ROM's RAM layout. No OS file is changed.
        rom = Path(os.environ.get('NOTATOR321_TOS', ROOT / 'st/emutos/emutos-512k-1.3/etos512us.img'))
        if rom.read_bytes()[0x1a90:0x1a9a] != bytes.fromhex('23c000003140e0884e75'):
            raise RuntimeError('Humanize captures require the EmuTOS 1.3 test image')
        run_original(before, after, 'C:0x30bfc', '--reg', f'd0={slot}', '--reg', 'd1=0',
                     '--stack', f'w:{value}', '--stack', 'w:9', '--mem', '0x3140=12345678')
    elif kind == 'groove':
        run_original(before, after, 'C:0x323ca', '--stack', f'w:{slot}', '--stack', f'w:{value}')
    elif kind == 'dynamic':
        run_original(before, after, 'C:0x3231e', '--skip', f'C:0x32322,C:0x32328,{slot}',
                     '--skip', f'C:0x32382,C:0x32388,{slot}')
    else:
        mode = arg if kind == 'quantize' else 1
        run_original(before, after, 'C:0x30b62', '--reg', f'd0={slot}',
                     '--reg', f'd1={data[offset+4]}', '--reg', f'd2={value}',
                     '--mem', f'C:0x4b856={mode:04x}',
                     # The only response to Irregular Qua-Slots is Cancel.
                     '--skip', 'C:0x3c7a8,C:0x3c7ae,1')
    return after


def restore(work, reuse, case):
    """Reopen the actual Atari save and turn timing correction off."""
    prefix = '-'.join(map(str, case))
    original = work / f'{prefix}.out.SON'
    before, after = (work / f'{prefix}-restore.{suffix}.SON' for suffix in ('in', 'out'))
    data = bytearray(original.read_bytes())
    slot = 36
    old = data[track(data, slot)+4]
    if case[2] == 'groove':
        data[track(data, slot)+8] = 0
    if reuse and after.is_file() and before.is_file() and data == before.read_bytes():
        return after
    before.write_bytes(data)
    if case[2] == 'groove':
        run_original(before, after, 'C:0x323ca', '--stack', f'w:{slot}', '--stack', 'w:0')
    else:
        mode = case[-1] if case[2] == 'quantize' else 1
        run_original(before, after, 'C:0x30b62', '--reg', f'd0={slot}',
                     '--reg', f'd1={old}', '--reg', 'd2=10',
                     '--mem', f'C:0x4b856={mode:04x}')
    return after


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--work', type=Path, default=ROOT / 'tmp/parity/grooves')
    parser.add_argument('--jobs', type=int, choices=range(1, 5), default=2)
    parser.add_argument('--reuse', action='store_true')
    args = parser.parse_args()
    work = scratch_dir(args.work, 'grooves')
    matrix = list(cases())
    manifest = [' '.join(map(str, c)) for c in matrix]
    cargo = ['cargo', 'run', '--locked', '--quiet', '--example']
    subprocess.run([*cargo, 'groove_probe', '--', work], input='\n'.join(manifest), text=True,
                   cwd=RUST, check=True)
    print(f'Comparing {len(matrix)} performances', flush=True)
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        captures = list(pool.map(lambda c: capture(work, args.reuse, c), matrix))
        restored = list(pool.map(lambda c: restore(work, args.reuse, c), matrix))

    def hashes(paths):
        result = subprocess.run([*cargo, 'reference_hash', '--', *paths], cwd=RUST, text=True,
                                stdout=subprocess.PIPE, check=True)
        return result.stdout.splitlines()
    rows = [f'{row} {h} {off}' for row, h, off in zip(manifest, hashes(captures), hashes(restored), strict=True)]
    candidate = work / 'groove321.txt'
    candidate.write_text('\n'.join(rows) + '\n')
    print(f'Captured {len(rows)*2} operations in {candidate}')
    fixture = RUST / 'tests/fixtures/groove321.txt'
    if not fixture.is_file() or fixture.read_bytes() != candidate.read_bytes():
        sys.exit('Captures differ from the stored reference. Inspect the results before updating it.')


if __name__ == '__main__':
    main()
