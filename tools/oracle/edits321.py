#!/usr/bin/env python3
"""Capture 3.21 edit results on bundled demo songs for tests/oracle_edits.rs."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import struct
import subprocess
import sys

from check321 import ROOT, RUST, RUNNER, run_original, scratch_dir


def track(data, slot):
    return struct.unpack_from('>I', data, 0x400 + 4 * slot)[0]


def cases():
    # One untouched track at 192 PPQN and one previously quantized at 384.
    for name, slot, template in [('EXAMPLE.SON', 337, 336), ("ALEXA'S.SON", 84, 96)]:
        for mode in range(6):
            for grid in range(11):
                yield name, slot, 'quantize', grid, mode
        for grid in range(11, 19):
            yield name, slot, 'quantize', grid, 1
        for groove in range(-18, 1):
            yield name, slot, 'groove', groove, 0
        for index in range(1, 17):
            yield name, slot, 'groove', index, template
        for mode in range(10, 17):
            yield name, slot, 'length', mode, 48
        for op, arg in [('speed', 1), ('speed', 0), ('short', 24), ('legato', 2)]:
            yield name, slot, op, arg, 0
        for answer in (1, 2):
            yield name, slot, 'overlap', 3, answer
        for amount in (1, 5, 8, 12, 15):
            yield name, slot, 'dynamic', amount, template
    # Dense controllers, overlapping notes and previously displaced material.
    for name, slot in [("ALEXA'S.SON", 51), ("ALEXA'S.SON", 227), ("ALEXA'S.SON", 204),
                       ('N_TUPLET.SON', 82), ('POLYPHON.SON', 54), ('DRUMMAP.SON', 34),
                       ('EXAMPLE.SON', 354), ('SAVINGRC.SON', 49)]:
        for grid in range(11, 19):
            yield name, slot, 'quantize', grid, 1
        for mode in range(6):
            for grid in (0, 4, 10):
                yield name, slot, 'quantize', grid, mode
        for groove in range(-18, 0):
            yield name, slot, 'groove', groove, 0


def capture(work, reuse, case):
    name, slot, op, value, arg = case
    prefix = f'{name[:-4]}-{slot}-{op}-{value}-{arg}'
    before, after = (work / f'{prefix}.{suffix}.SON' for suffix in ('in', 'out'))
    data = bytearray((ROOT / 'public/demos' / name).read_bytes())
    offset = track(data, slot)
    args = []

    def registers(d0, d1, d2=0):
        for i, v in enumerate((d0, d1, d2)):
            args.extend(['--reg', f'd{i}={v}'])

    if op == 'quantize':
        fn = 'C:0x30b62'
        registers(slot, data[offset+4], value)
        args.extend(['--mem', f'C:0x4b856={arg:04x}'])
        if arg == 2:
            data[0x32d:0x32f] = bytes([24, 30])
    elif op == 'groove':
        fn = 'C:0x323ca'
        # The track parameter box sets the header before invoking the worker.
        data[offset+8] = value & 255
        if value > 0:
            index = value - 1
            data[0x330+index] = arg % 16
            data[0x340+index] = arg // 16 - 1
            data[0x350+index] = 48
            data[0x360+index] = 75
        args.extend(['--stack', f'w:{slot}', '--stack', f'w:{value}'])
    elif op == 'dynamic':
        fn = 'C:0x3231e'
        data[offset+8] = 1
        data[0x330] = (value << 4) | (arg % 16)
        data[0x340] = arg // 16 - 1
        data[0x350] = 48
        data[0x360] = 75
        # Supply the selected track both times the command queries the UI.
        args.extend(['--skip', f'C:0x32322,C:0x32328,{slot}', '--skip', f'C:0x32382,C:0x32388,{slot}'])
    elif op == 'length':
        fn = 'C:0x30bfc'
        registers(slot, 0)
        args.extend(['--stack', f'w:{arg}', '--stack', f'w:{value}'])
    elif op == 'speed':
        fn = 'C:0x2f856'
        registers(slot, value)
    elif op == 'short':
        fn = 'C:0x2cd4e'
        registers(slot, 0, value)
    elif op in ('legato', 'overlap'):
        fn = 'C:0x3c924'
        registers(slot, value)
        if op == 'overlap':
            # If chord notes occur, reply to the Delete simultaneous notes? alert.
            args.extend(['--skip', f'C:0x3c98a,C:0x3c990,{arg}'])
    else:
        raise ValueError(op)
    if not (reuse and before.is_file() and before.read_bytes() == data and after.is_file()):
        before.write_bytes(data)
        run_original(before, after, fn, *args)
    return after


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--work', type=Path, default=ROOT / 'tmp/parity/edits')
    parser.add_argument('--jobs', type=int, choices=range(1, 5), default=2)
    parser.add_argument('--reuse', action='store_true')
    args = parser.parse_args()
    if not RUNNER.is_file():
        parser.error('Set NOTATOR321_RUNNER to the local Hatari run_321_fn.py adapter')
    work = scratch_dir(args.work, "edits")
    matrix = list(cases())
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        captures = list(pool.map(lambda c: capture(work, args.reuse, c), matrix))
    # Fingerprint only the files saved by Notator, never Rust's edit results.
    result = subprocess.run(['cargo', 'run', '--quiet', '--locked', '--example', 'reference_hash',
                             '--', *captures], cwd=RUST, text=True, stdout=subprocess.PIPE, check=True)
    rows = [' '.join(map(str, (*c, h))) for c, h in zip(matrix, result.stdout.splitlines(), strict=True)]
    candidate = work / 'edits321.txt'
    candidate.write_text('\n'.join(rows) + '\n')
    print(f'Captured {len(rows)} operations in {candidate}')
    fixture = RUST / 'tests/fixtures/edits321.txt'
    if not fixture.is_file() or fixture.read_bytes() != candidate.read_bytes():
        sys.exit('Captures differ from the stored reference. Inspect the results before updating it.')


if __name__ == '__main__':
    main()
