#!/usr/bin/env python3
"""Write every nearby tick through the three independent 3.21 grid modes."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess

from check321 import run_original, scratch_dir


def save(case):
    kind, scale, index, mode = case
    source = work / f'{scale}.{kind}.SON'
    dest = work / f'{kind}-{scale}-{index}-{mode}.SON'
    run_original(source, dest, 'C:0x30b62', '--reg', 'd0=36', '--reg', 'd1=10',
                 '--reg', f'd2={index}', '--mem', f'C:0x4b856={mode:04x}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('work', type=Path)
    parser.add_argument('--jobs', type=int, choices=range(1, 5), default=2)
    args = parser.parse_args()
    work = scratch_dir(args.work, 'Independent timing inputs')
    cli = ['node', str(Path(__file__).with_suffix('.cjs')), str(work)]
    subprocess.run([*cli, 'make'], check=True)
    jobs = [(kind, scale, grid, mode) for kind in ('normal', 'in')
            for scale in (1, 2) for grid in range(10) for mode in (3, 4, 5)]
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        for n, _ in enumerate(pool.map(save, jobs), 1):
            if n % 10 == 0:
                print(f'{n}/{len(jobs)}', flush=True)
    subprocess.run([*cli, 'compare'], check=True)
