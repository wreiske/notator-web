#!/usr/bin/env python3
"""Save full velocity sweeps through 3.21 Dynamic, then compare the result."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess
from check321 import run_original, scratch_dir


def record(before):
    suffix = '.replay.SON' if before.name.endswith('.copy.SON') else '.out.SON'
    after = before.with_suffix('').with_suffix(suffix)
    run_original(before, after, 'C:0x3231e', '--skip', 'C:0x32322,C:0x32328,36',
                 '--skip', 'C:0x32382,C:0x32388,36')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('work', type=Path)
    parser.add_argument('--jobs', type=int, default=2)
    args = parser.parse_args()
    work = scratch_dir(args.work, 'velocity sweeps')
    cli = ['node', str(Path(__file__).with_suffix('.cjs')), str(work)]
    subprocess.run([*cli, 'make'], check=True)
    with ThreadPoolExecutor(max_workers=args.jobs) as workers:
        for count, _ in enumerate(workers.map(record, sorted(work.glob('*.in.SON'))), 1):
            if count % 16 == 0:
                print(count, flush=True)
    subprocess.run([*cli, 'compare'], check=True)
    subprocess.run([*cli, 'copies'], check=True)
    with ThreadPoolExecutor(max_workers=args.jobs) as workers:
        list(workers.map(record, sorted(work.glob('*.copy.SON'))))
    subprocess.run([*cli, 'replay'], check=True)
