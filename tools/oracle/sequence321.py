"""Invoke a sequence of normal 3.21 calls before a single Save Song.

Each call returns to the same idle point as run_321_fn.py. Hatari advances
to the next debugger command file on that return. No machine code patches.
The adapter supplies the original program, boot, selector and save logic.
"""
import importlib.util
from pathlib import Path
import struct
import subprocess
import tempfile
from types import SimpleNamespace

from check321 import RUNNER


def capture(song, target, steps, skips=()):
    """Step = (CREATOR address, data registers from D0, word arguments, word settings)."""
    if not steps:
        raise ValueError('Empty edit sequence')
    spec = importlib.util.spec_from_file_location('local_fn', RUNNER)
    core = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(core)

    # Adaptive Groove can exhaust a single edit's frame budget when applied
    # to dozens of long tracks. The adapter still quits immediately on Save.
    # Each added notation record shifts the remaining song in memory.
    # Editing thousands of attacks on the emulated ST can take many frames.
    # TransCOPY can nearly double the heap, sorting once per merge.
    # In particular, the second run of a merge can require an
    # insertion sort over two interleaved copies of a 12,672-event track.
    copying = any(addr == 0x32d94 and (0x4b16c, 1) in settings
                  for addr, _, _, settings in steps)
    attributes = any(addr == 0x3b092 for addr, *_ in steps)
    budget = 2400000 if copying else 480000 if attributes else 60000
    core.RUN_VBLS = max(core.RUN_VBLS, budget)

    def run(cmd, **options):
        # The adapter has prepared all debugger scripts in an isolated
        # temporary directory. Leave its final return and save unchanged.
        root = Path(cmd[cmd.index('--parse') + 1]).parent
        entry = root / 'step1_main.ini'
        save = root / 'step2_main.ini'
        if not entry.is_file() or not save.is_file():
            raise RuntimeError('Sequence capture needs the step1/step2 version of run_321_fn.py')
        paths = [entry, *(root / f'step-{i}.ini' for i in range(1, len(steps))), save]
        pop = 0
        for i, (addr, regs, words, settings) in enumerate(steps):
            with paths[i].open('w') as script:
                if pop:
                    script.write(f'r a7 = "a7+{pop}"\n')
                for offset, value in settings:
                    words_to_write = value if isinstance(value, (list, tuple)) else [value]
                    pair = core.ini_bytes(struct.pack('>' + 'H'*len(words_to_write), *words_to_write))
                    script.write(f'w ${core.RELOC + offset:x} {pair}\n')
                payload = struct.pack('>I', core.MAIN_LOOP_RET)
                payload += b''.join(struct.pack('>H', x & 65535) for x in words)
                script.write(f'r a7 = "a7-{len(payload)}"\n')
                script.write(f'w "a7" {core.ini_bytes(payload)}\n')
                for reg, val in enumerate(regs):
                    if isinstance(val, tuple):
                        name, relative = val
                        if name not in ('a0', 'a1'):
                            raise ValueError('Use a0 or a1 for a parameter block')
                        script.write(f'r {name} = ${core.RELOC + relative:x}\n')
                        continue
                    script.write(f'r d{reg} = ${val & 0xffffffff:x}\n')
                script.write(f'b pc = ${core.MAIN_LOOP_RET:x} :once :file {paths[i+1]} :noinit\n')
                script.write(f'r pc = ${core.RELOC + addr:x}\n')
                pop = 2 * len(words)
        if pop:
            save.write_text(f'r a7 = "a7+{pop}"\n' + save.read_text())
        if copying or attributes:
            options["timeout"] = 3000 if copying else 640
        return subprocess.run(cmd, **options)

    # Swap only the loaded adapter's process launcher. Parallel runs do
    # not share working directories, scripts or module globals.
    core.subprocess = SimpleNamespace(run=run, PIPE=subprocess.PIPE,
                                       STDOUT=subprocess.STDOUT, DEVNULL=subprocess.DEVNULL)
    skips = [(core.RELOC + a, core.RELOC + b, v) for a, b, v in skips]
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        saved = Path(tmp) / 'saved.SON'
        rc = core.run_fn(str(song), str(saved), core.RELOC + steps[0][0], skips=skips)
        if rc or not saved.is_file():
            raise RuntimeError(f'3.21 did not save {target.name}')
        saved.replace(target)
