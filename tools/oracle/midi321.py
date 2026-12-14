#!/usr/bin/env python3
"""Capture MIDI or the score editor from 3.21. Never opens a host MIDI device."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile
import time

from check321 import RESAVE

# Hatari STE, PAL oscillator, monochrome. Time is measured in video lines,
# not wall time. The emulator can run with fast-forward enabled.
LINES_PER_FRAME = 501
LINES_PER_SECOND = 8_021_247 / 224
READY_FRAME = 1300
START_FRAME = 2600
if os.getenv('ORACLE_STATUS') == 'counter':
    # Delaying the simulated keypress varies the clock phase without
    # modifying the sequencer, the input file or the emulated registers.
    delay = int(os.getenv('ORACLE_COUNTER_DELAY', '0'))
    if not 0 <= delay <= 200:
        raise ValueError('Expected a keypress delay from 0 to 200 frames')
    START_FRAME += delay
WRITE = re.compile(rb'midi write fffc06 tdr=0x([0-9a-f]+) VBL=(\d+) HBL=(\d+)')


READ = re.compile(rb'midi read fffc06 rdr=0x([0-9a-f]+) VBL=(\d+) HBL=(\d+)')


def export_input(trace, output, stream):
    """Verify receipt of the synthetic stream and keep actual emulated ACIA times."""
    observed = bytearray()
    rows = []
    with trace.open('rb') as log:
        for line in log:
            m = READ.search(line)
            if not m:
                continue
            byte, vbl, hbl = m.groups()
            if int(vbl) < START_FRAME:
                continue
            observed.append(int(byte, 16))
            if byte != b'fe':
                lines = (int(vbl) - START_FRAME) * LINES_PER_FRAME + int(hbl)
                rows.append(f'{lines} {byte.decode()}\n')
    # Ignore Active Sensing filler, which may be squelched on a busy CPU.
    if bytes(observed).replace(b'\xfe', b'') != stream.replace(b'\xfe', b''):
        raise ValueError('MIDI input capture was incomplete')
    output.write_text(''.join(rows))


def export(trace, output, raw, allow_silence=False):
    recorded = bytearray()
    rows = []
    with trace.open('rb') as log:
        for line in log:
            m = WRITE.search(line)
            if not m:
                continue
            byte, vbl, hbl = m.groups()
            recorded.append(int(byte, 16))
            if int(vbl) >= START_FRAME:
                lines = (int(vbl) - START_FRAME) * LINES_PER_FRAME + int(hbl)
                rows.append(f'{lines} {byte.decode()}\n')
    if raw.read_bytes() != recorded:
        raise ValueError('The ACIA trace and the MIDI output file disagree')
    if not rows and not allow_silence:
        raise ValueError('No MIDI writes recorded after Start. Check the screenshot.')
    output.write_text(''.join(rows))


# 3.21, STE 4 MB, EmuTOS 1.3. Read timers at entry to each branch of
# the tap handler. Emulated HZ_200 can miss interrupts under load.
# Host time, VBL and HZ_200 cannot be substituted for one another.
def tap_trace(init, root):
    marker = root / 'timer.ini'
    marker.write_text('m $4ba-$4be\nm $2013e-$20142\n')
    for address in (0x10da6, 0x10e82):
        runtime = address + 0x5f94
        init.write(f'b pc = ${runtime:x} && VBL > {START_FRAME} :trace :file {marker} :noinit\n')


def tap_inputs(log, target):
    taps = []
    playing = None
    for line in log.read_bytes().splitlines():
        if b'pc = $16d3a' in line or b'pc = $16e16' in line:
            playing = b'16e16' in line
        elif line.startswith(b'000004BA:'):
            timer = int(b''.join(line.split()[1:5]), 16)
        elif line.startswith(b'0002013E:'):
            tick = int(b''.join(line.split()[1:5]), 16)
            taps.append(dict(playing=playing, hz200=timer, fileTick=tick - 7680))
    target.write_text(json.dumps(taps) + '\n')


# N:148ac has just enqueued the final F7. Distinguish the lag branch
# from the interrupt watchdog and the separate note-off relocation.
SETUP = {0x148ac: 'queued', 0x15be8: 'lag', 0x15c06: 'watchdog',
         0x14bc2: 'release', 0x15c7c: 'locate'}
# N:163fc clears the nested interrupt count at the end of a scan.
# Sample only the first long scan after Start.
SETUP_TIMER = {**SETUP, 0x163fc: 'done', 0x17514: 'align'}
# Compare the branch predicate on the first locate with the same words
# at each ordinary release. Observe only, without modifying either word.
SETUP_OFF = {**SETUP, 0x14bac: 'off'}

# Stop reasons at the end of an open run. Sample the live and processed
# counters before each branch clears PLAY. Leave the interrupt untouched.
LIMIT = {0x16418: 'limit', 0x171b6: 'stop', 0x1b676 + 0x130ba - 0x5f94: 'poll'}

# Identify messages which bypass the channel writer and internal
# resets which need not have a corresponding byte on the cable.
STATUS = {0x14786: 'channel', 0x157c0: 'wrap', 0x16a82: 'arrange',
          0x14d98: 'release', 0x1736c: 'click', 0x189da: 'sweep',
          0x17cf2: 'port', 0x17b8c: 'select', 0x19264: 'program',
          0x19290: 'volume', 0x141a6: 'template'}


def status_trace(init, root):
    marker = root / 'status.ini'
    marker.write_text('e D0\nm $20006-$20008\n')
    for address, kind in STATUS.items():
        extra = f' :file {marker}' if kind in ('channel', 'template') else ''
        init.write(f'b pc = ${address+0x5f94:x} && VBL > {START_FRAME} :trace{extra} :noinit\n')
    if os.getenv('ORACLE_STATUS') == 'counter':
        # Read the seed once, just after Start restores the tick at N:175c6.
        # All subsequent inputs come from interrupt entry, before scanning
        # for events. They contain no dispatch or outgoing MIDI data.
        # At N:174a8, D0 holds the live timer read by N:174a2, before
        # alignment, the low-bit mask and any position or Start bytes.
        launch = root / 'launch.ini'
        launch.write_text('e D0\ne VBL\ne FrameCycles\n')
        init.write(f'b pc = $1d43c && VBL > {START_FRAME} :trace :once :file {launch} :noinit\n')
        # Sample the live tick before the rewind and elapsed CPU cycles
        # before the first scan. Neither reads MIDI output.
        rewind = root / 'rewind.ini'
        rewind.write_text('m $2013e-$20142\n')
        init.write(f'b pc = $1d55a && VBL > {START_FRAME} :trace :once :file {rewind} :noinit\n')
        scan = root / 'scan.ini'
        scan.write_text('e VBL\ne FrameCycles\n')
        init.write(f'b pc = $1bda8 && VBL > {START_FRAME} :trace :once :file {scan} :noinit\n')
        # N:16074 drains deferred work. Arm only after the rewind to
        # exclude idle scans. Read the next file tick, never the data.
        drain = root / 'drain.ini'
        drain.write_text('m $20146-$2014a\n')
        seed = root / 'seed.ini'
        seed.write_text('m w $20abe-$20ac0\nm $2013e-$20142\n'
                        f'b pc = $1c008 :trace :once :file {drain} :noinit\n')
        init.write(f'b pc = $1d562 && VBL > {START_FRAME} :trace :once :file {seed} :noinit\n')
        busy = root / 'busy.ini'
        busy.write_text('m $2013e-$2014a\nm w $200c2-$200c4\nm $20010-$20012\n')
        for test in ['($200c2).w > 0', '($200c2).w = 0 && ($20010).b & 2 = 2']:
            init.write(f'b pc = $1baea && VBL > {START_FRAME} && {test} :trace :file {busy} :noinit\n')


def opening_scan(skips, heads, drain):
    """Only a contiguous first group of same-stride, nested timer entries."""
    if not skips or drain is None or skips[0][0] not in (1, 2):
        return
    stride = skips[0][0]
    samples = []
    for (tick, depth, _), position in zip(skips, heads):
        # N:163fc clears depth before the service guard at N:16402.
        # A guarded tick at depth zero can still begin a new event scan.
        if not depth or tick != stride * (len(samples) + 1):
            break
        if (len(samples) >= 192 or position > min(tick, drain)
                or position < (samples[-1] if samples else 0)):
            return
        samples.append(position)
    if samples and 1 <= drain <= stride * len(samples) + 1:
        return dict(heads=samples, drain=drain)


def counter_inputs(log, target):
    seed = tick = start = rewind_tick = None
    rewinding = False
    launch, scan = [], []
    readings = None
    skips, heads = [], []
    drain = None
    with log.open('rb') as source:
        for line in source:
            # A removed one-shot echoes the same PC a second time.
            if line.startswith(b'\tpc = $') and b' :trace' in line:
                readings = None
                rewinding = rewind_tick is None and line.startswith(b'\tpc = $1d55a ')
                if not launch and line.startswith(b'\tpc = $1d43c '):
                    readings = launch
                elif not scan and line.startswith(b'\tpc = $1bda8 '):
                    readings = scan
            elif readings is not None and line.startswith(b'= %') and (match := re.search(rb'#(\d+) \(dec\)', line)):
                readings.append(int(match[1]))
            elif line.startswith(b'00020ABE:'):
                if seed is not None:
                    raise ValueError('Duplicate ST counter seed')
                seed = int(line.split()[1], 16)
            elif rewinding and line.startswith(b'0002013E:'):
                rewind_tick = int(b''.join(line.split()[1:5]), 16) - 7680
                rewinding = False
            elif seed is not None and line.startswith(b'0002013E:'):
                tick = int(b''.join(line.split()[1:5]), 16) - 7680
                if start is None:
                    start = tick
                elif len(heads) < 193:
                    # N:16eca temporarily increments the locate cursor.
                    # No file ticks have been scanned before N:15e14.
                    heads.append(int(b''.join(line.split()[9:13]), 16) - 7680 if scan else 0)
            elif seed is not None and line.startswith(b'00020146:'):
                drain = int(b''.join(line.split()[1:5]), 16) - 7680
            elif seed is not None and line.startswith(b'000200C2:'):
                depth = int(line.split()[1], 16)
            elif seed is not None and line.startswith(b'00020010:'):
                busy = bool(int(line.split()[1], 16) & 2)
                if not (busy or depth):
                    raise ValueError('Unexpected interrupt entry')
                skips.append([tick, depth, busy])
    if start is None:
        raise ValueError('No counter input at Start')
    data = dict(seed=seed, start=start, skips=skips)
    if start == 0 and launch:
        raw, vbl, cycles = launch
        data['launchTick'] = raw - 7680
        if rewind_tick is not None and scan:
            end_vbl, end_cycles = scan
            data['rewindTick'] = rewind_tick
            data['scanCycles'] = (end_vbl - vbl) * LINES_PER_FRAME * 224 + end_cycles - cycles
            if window := opening_scan(skips, heads, drain):
                data['openingScan'] = window
    target.write_text(json.dumps(data) + '\n')


def status_events(log, target):
    # No timing inference from the outgoing bytes. Keep dispatch order
    # even while a queued message is still waiting for the transmitter.
    with log.open('rb') as source, target.open('w') as output:
        pending = False
        for line in source:
            if line.startswith(b'\tpc = $') and b' :trace' in line:
                address = int(line.split()[2][1:], 16) - 0x5f94
                branch = STATUS.get(address)
                if branch in ('channel', 'template'):
                    pending = branch
                    value = None
                elif branch:
                    print(branch, file=output)
            elif pending and line.startswith(b'= %'):
                value = int(line.split(b'(dec), $')[1].split()[0], 16) & 255
            elif pending and line.startswith(b'00020006:'):
                if pending == 'channel':
                    print(f'{value:02x}', line.split()[1].decode(), file=output)
                elif 0x80 <= value < 0xf0:
                    print('template', file=output)
                pending = False
        if pending:
            raise RuntimeError('Incomplete channel status trace')


# The byte counter at 148b8 changes on partial responses. Capture the
# EOX budget at 1448e, after 145be has merged bit 7, before the shift.
BULK = {0x14548: 'ignore', 0x1448e: 'eox', 0x144a2: 'eoxTimeout',
        0x144aa: 'eoxDone', 0x148b8: 'bytes', 0x148d4: 'byteTimeout',
        0x148dc: 'byteDone'}
REPLIES = {**BULK, 0x181c8: 'data', 0x1838a: 'status', 0x18b72: 'end',
           0x181d6: 'dropData', 0x183de: 'dropStatus'}


def setup_trace(init, root, branches):
    marker = root / 'setup.ini'
    extra = ('m $200c2-$200c6\n' if branches is SETUP_TIMER
             else 'm $2002e-$20034\n' if branches is SETUP_OFF
             else 'm $20100-$20108\nr\n' if branches is REPLIES
             else 'r\n' if branches is BULK else '')
    marker.write_text('m $2013e-$2014a\n' + extra)
    for address in branches:
        runtime = address + 0x5f94
        long_scan = branches is SETUP_TIMER and address == 0x163fc
        predicate = ' && ($200c2).w > $200' if long_scan else ''
        once = ' :once' if branches is LIMIT or long_scan else ''
        init.write(f'b pc = ${runtime:x} && VBL > {START_FRAME}{predicate} :trace{once} :file {marker} :noinit\n')


def setup_positions(log, target, branches):
    reports = []
    branch = None
    with log.open('rb') as debug:
        for line in debug:
            pc = re.search(rb'pc = \$([0-9a-f]+)', line, re.I)
            if pc:
                branch = branches.get(int(pc[1], 16) - 0x5f94)
            elif branch and line.startswith(b'0002013E:'):
                values = line.split()
                live = int(b''.join(values[1:5]), 16)
                processed = int(b''.join(values[9:13]), 16)
                reports.append(dict(branch=branch, live=live - 7680, processed=processed - 7680))
            elif branch and branches is SETUP_TIMER and line.startswith(b'000200C2:') and reports:
                reports[-1]['carries'] = int(b''.join(line.split()[1:3]), 16)
            elif branch and branches is SETUP_OFF and line.startswith(b'0002002E:') and reports:
                values = line.split()
                reports[-1]['releaseSeek'] = values[1:3] != values[5:7]
                branch = None
            elif branch and branches is REPLIES and line.startswith(b'00020100:') and reports:
                values = line.split()
                reports[-1].update(count=int(b''.join(values[1:3]), 16),
                                   discard=int(b''.join(values[3:5]), 16),
                                   waiting=int(b''.join(values[7:9]), 16))
            elif branch and (branches is BULK or branches is REPLIES) and line.startswith(b'  D0 ') and reports:
                reports[-1]['value'] = int(line.split()[5], 16) & 255
                if branches is REPLIES:
                    reports[-1]['input'] = int(line.split()[1], 16) & 255
                branch = None
    target.write_text(json.dumps(reports) + '\n')


# Trace the software calls before the Unitor presence check. Both click
# and clock enter 10fc4 after shifting the line mask. 11006 sees the
# combined release and explicit P_USER 23 gates in the same layout.
TOUCH = {0x10fc4: 'pulse', 0x10fd2: 'raise', 0x11006: 'lower',
         0x1100e: 'strobe', 0x14182: 'sync'}


def touch_trace(init, root):
    marker = root / 'touch.ini'
    marker.write_text('m $20146-$2014a\nr\n')
    for address in TOUCH:
        runtime = address + 0x5f94
        init.write(f'b pc = ${runtime:x} && VBL > {START_FRAME} :trace :file {marker} :noinit\n')


def touch_writes(log, target):
    actions = []
    addr = tick = None
    for line in log.read_text(errors='replace').splitlines():
        if m := re.search(rf'pc = \$(\w+) && VBL > {START_FRAME} :trace', line):
            addr = int(m[1], 16) - 0x5f94
        elif line.startswith('00020146:'):
            tick = int(''.join(line.split()[1:5]), 16) - 7680
        elif line.startswith('  D0 ') and addr in TOUCH and tick is not None:
            op = TOUCH[addr]
            value = int(line.split()[5], 16) & 255
            if op in ('pulse', 'lower'):
                value >>= 5
            actions.append([tick, op, value])
            addr = tick = None
    target.write_text(json.dumps(actions) + '\n')


# C:178c6 still holds the three fader arguments in D0, D1 and D3.
# Capture before buffer compaction, sorting, naming and merging.
RMG_WRITE = 0x178c6 + 0x130ba


def stem_trace(init, root):
    # F:217cc frame entry, 2196a in-range initializer, 21a16 reader.
    # Observe the stack word *before* the original picks a direction.
    marker = root / 'stem.ini'
    marker.write_text('e VBL\nm w "a7+1198"-"a7+1200"\nm w $aa97e-$aa988\nm w $aa9b4-$aa9ba\n')
    for pc in (0x217cc, 0x2196a, 0x21a16):
        runtime = pc + 0x6376c
        init.write(f'b pc = ${runtime:x} && VBL > 1550 :trace :file {marker} :noinit\n')


def stem_events(log, target):
    events = []
    entry = pc = None
    for line in log.read_text(errors='replace').splitlines():
        if m := re.search(r'pc = \$(84f38|850d6|85182) && VBL > 1550 :trace :noinit', line):
            pc = int(m[1], 16) - 0x6376c
            words = []
        elif pc and (m := re.search(r'#(\d+) \(dec\)', line)):
            vbl = int(m[1])
        elif pc and re.match(r'^\w{8}: ', line):
            words.append(line.split()[1:])
            if len(words) < 3:
                continue
            raw = int(words[0][0], 16)
            if pc == 0x217cc:
                tick, limit = [int(''.join(row[:2]), 16) for row in words[1:]]
                entry = [vbl, tick, limit, raw]
            elif pc == 0x2196a:
                entry = None
            elif entry:
                if entry[-1] != raw:
                    raise ValueError('Unexpected change to bracket scratch word')
                events.append(entry)
                entry = None
            pc = None
    target.write_text(json.dumps(events) + '\n')


def matrix_trace(init, root):
    # Input to the global dispatch and to the Matrix. Ctrl-held polls
    # can bypass the global dispatch. Never read the note under the
    # pointer, the template, editor state, or the eventual edit.
    marker = root / 'matrix.ini'
    marker.write_text('e VBL\ne HBL\nm $5f35a-$5f364\n')
    for pc in (0x36bb4, 0x3d5e8):
        runtime = pc + 0x130ba
        init.write(f'b pc = ${runtime:x} && VBL > 1850 :trace :file {marker} :noinit\n')
    if os.getenv('ORACLE_MATRIX_INPUT') == 'fields':
        # Numeric editor input, before LOWEST/ZOOM become Matrix keys.
        marker = root / 'field.ini'
        marker.write_text('e VBL\ne HBL\ne d4\n')
        for pc in (0x22d7e, 0x22d88):
            runtime = pc + 0x130ba
            init.write(f'b pc = ${runtime:x} && VBL > 1850 :trace :file {marker} :noinit\n')
    if os.getenv('ORACLE_MATRIX_INPUT') == 'redraw':
        # Count release searches and GEM calls separately from the
        # input. No event values or rendered notes enter the replay.
        marker = root / 'redraw.ini'
        marker.write_text('e VBL\n')
        for pc in (0x4114c, 0x41172, 0x3e1de, 0x3e292):
            runtime = pc + 0x130ba
            init.write(f'b pc = ${runtime:x} && VBL > 1850 :trace :file {marker} :noinit\n')


def matrix_events(log, target):
    events = []
    redraws = []
    counting = os.getenv('ORACLE_MATRIX_INPUT') == 'redraw'
    active = False
    pending = None
    for line in log.read_text(errors='replace').splitlines():
        if active and (m := re.search(r'pc = \$([a-f0-9]+) && VBL > 1850 :trace :noinit', line)):
            pc = int(m[1], 16) - 0x130ba
            if pc == 0x4114c:
                updates |= 1
            elif pc == 0x41172:
                updates |= 2
            elif pc == 0x3e1de:
                gates += 1
            elif pc == 0x3e292:
                redraws.append([gates, updates])
                active = False
        if m := re.search(r'pc = \$(49c6e|506a2) && VBL > 1850 :trace :noinit', line):
            pending = 'poll' if m[1] == '49c6e' else 'matrix'
            time = []
        elif m := re.search(r'pc = \$(35e38|35e42) && VBL > 1850 :trace :noinit', line):
            pending = 'lowest' if m[1] == '35e38' else 'zoom'
            time = []
        elif pending and (m := re.search(r'#(-?\d+) \(dec\)', line)):
            time.append(int(m[1]))
            if pending in ('lowest', 'zoom') and len(time) == 3:
                vbl, hbl, value = time
                value &= 0xffff
                events.append([vbl, hbl, pending, value - 0x10000 if value & 0x8000 else value])
                pending = None
        elif pending and line.startswith('0005F35A:'):
            vbl, hbl = time
            b = bytes.fromhex(''.join(line.split()[1:11]))
            button, modifiers, _, x, y = [int.from_bytes(b[i:i+2], 'big') for i in range(0, 10, 2)]
            if counting and pending == 'matrix':
                active = button == 2
                gates = updates = 0
            if button or (pending == 'matrix' and os.getenv('ORACLE_MATRIX_HOVER')):
                # gesture321 starts at (320,200). The observed GEM
                # position for that point is zero-based (319,199).
                events.append([vbl, hbl, pending, button, modifiers, x + 1, y + 1])
            pending = None
    target.write_text(json.dumps(events) + '\n')
    if counting:
        target.with_name('redraw.json').write_text(json.dumps(redraws) + '\n')


def fader_trace(init, root):
    marker = root / 'fader.ini'
    marker.write_text('m $2013e-$20142\nr\n')
    init.write(f'b pc = ${RMG_WRITE:x} && VBL > {START_FRAME} :trace :file {marker} :noinit\n')


def fader_moves(log, target):
    actions = []
    pending = False
    tick = None
    for line in log.read_text(errors='replace').splitlines():
        if m := re.search(rf'pc = \$(\w+) && VBL > {START_FRAME} :trace', line):
            pending = int(m[1], 16) == RMG_WRITE
        elif pending and line.startswith('0002013E:'):
            tick = int(''.join(line.split()[1:5]), 16) - 7680
        elif pending and tick is not None and line.startswith('  D0 '):
            data = [int(line.split()[i], 16) & 255 for i in (1, 3, 7)]
            actions.append([tick, *data])
            tick = None
            pending = False
    target.write_text(json.dumps(actions) + '\n')


# Trace the unprocessed input clock just before the ST builds each
# channel record, and any automatic held-key releases. The samples are
# taken before track sorting, transform, groove and arrange correction.
def record_trace(init, root):
    marker = root / 'record.ini'
    marker.write_text('m $2013e-$20142\nr\n')
    for address in (0x1827a, 0x14d30, 0x145ce):
        runtime = address + 0x5f94
        init.write(f'b pc = ${runtime:x} && VBL > {START_FRAME} :trace :file {marker} :noinit\n')

    if os.getenv('ORACLE_MONITOR_CLOCK'):
        # The live voice and key-release service run on the foreground
        # clock. Keep their order relative to the ACIA interrupt. Never
        # sample the monitor decision, the key bitmap or the stored data.
        for address in (0x17762, 0x1607a, 0x15162):
            runtime = address + 0x5f94
            init.write(f'b pc = ${runtime:x} && VBL > {START_FRAME} :trace :file {marker} :noinit\n')

    if os.getenv('ORACLE_PUNCH'):
        # The screen polls the remote command asynchronously. Record
        # the interrupt that observes the new Punch state (D0).
        runtime = 0x15fe0 + 0x5f94
        init.write(f'b pc = ${runtime:x} && VBL > {START_FRAME} :trace :file {marker} :noinit\n')

    if os.getenv('ORACLE_PANEL_CLOCK'):
        # Timestamp the polls without inspecting the pressed key, the
        # pedal value, the gate word or the result of either comparison.
        panel = root / 'panel.ini'
        panel.write_text('m $2013e-$20142\n')
        for pc in PANEL:
            runtime = pc + 0x5f94
            init.write(f'b pc = ${runtime:x} && VBL > {START_FRAME} :trace :file {panel} :noinit\n')

    if 'ORACLE_QUANTIZE_MODE' in os.environ:
        # C:1a68c compares the clock with the previous display sample.
        # Observe the input, never the decision or the edited take.
        # Sample the clock at the end of the sort, before either
        # caller tests the flags. No sort result is read.
        runtime = 0x154b0 + 0x5f94
        init.write(f'b pc = ${runtime:x} && VBL > {START_FRAME} :trace :file {marker} :noinit\n')
        for address in (0x1a68c, 0x1a6dc):
            runtime = address + 0x130ba
            init.write(f'b pc = ${runtime:x} && VBL > {START_FRAME} :trace :file {marker} :noinit\n')


PANEL = {
    0x1b07c + 0x130ba - 0x5f94: 'keyPoll',
    0x1b08a + 0x130ba - 0x5f94: 'pedalPoll',
    0x11350 + 0x130ba - 0x5f94: 'dispatch',
    0x11220 + 0x130ba - 0x5f94: 'dispatch',
    0x15fd0: 'beat',
}


def record_ticks(log, target):
    actions = []
    pc = gate_tick = None
    panel = []
    display_pending = sort_pending = False
    for line in log.read_text(errors='replace').splitlines():
        if m := re.search(rf'pc = \$(\w+) && VBL > {START_FRAME} :trace', line):
            pc = int(m[1], 16) - 0x5f94
        elif pc in PANEL and line.startswith('0002013E:'):
            panel.append([len(actions), PANEL[pc], int(''.join(line.split()[1:5]), 16) - 7680])
            pc = None
        elif line.startswith('0002013E:') and pc in (0x17762, 0x1607a, 0x15162):
            tick = int(''.join(line.split()[1:5]), 16) - 7680
            actions.append([{0x17762: 'poll', 0x1607a: 'service', 0x15162: 'seal'}[pc], tick])
            pc = None
        elif pc == 0x15fe0 and line.startswith('0002013E:'):
            gate_tick = int(''.join(line.split()[1:5]), 16) - 7680
        elif pc == 0x15fe0 and line.startswith('  D0 ') and gate_tick is not None:
            actions.append(['open' if int(line.split()[1], 16) & 0xffff else 'shut', gate_tick])
            pc = gate_tick = None
        elif line.startswith('  D0 ') and pc == 0x1a68c + 0x130ba - 0x5f94:
            actions.append(['display', (int(line.split()[5], 16) & 0xfffff) - 7680])
            display_pending = sort_pending = True
            pc = None
        elif line.startswith('0002013E:') and pc == 0x154b0:
            if sort_pending:
                actions.append(['sorted', int(''.join(line.split()[1:5]), 16) - 7680])
                sort_pending = False
            pc = None
        elif line.startswith('0002013E:') and pc == 0x1a6dc + 0x130ba - 0x5f94:
            if display_pending:
                actions.append(['ready', int(''.join(line.split()[1:5]), 16) - 7680])
                display_pending = sort_pending = False
            pc = None
        elif line.startswith('0002013E:') and pc == 0x145ce:
            tick = int(''.join(line.split()[1:5]), 16) - 7680
            actions.append(['close', tick])
            pc = None
        elif line.startswith('  D0 ') and pc in (0x1827a, 0x14d30):
            tick = (int(line.split()[5], 16) & 0xfffff) - 7680
            actions.append(['midi' if pc == 0x1827a else 'release', tick])
            pc = None
    target.write_text(json.dumps(actions) + '\n')
    if panel:
        target.with_name('panel.json').write_text(json.dumps(panel) + '\n')


def editor_plan(path):
    """((frames from the first MIDI byte, key action), ...) in the test emulator."""
    if not path:
        return []
    plan = json.loads(Path(path).read_text())
    used = {0}
    for offset, action in plan:
        if type(offset) is not int or offset in used or offset < -1100:
            raise ValueError('Invalid or duplicate editor key frame')
        used.add(offset)
        # Optional IKBD mouse test adapter for direct partbox gestures.
        motion = re.fullmatch(r'relmouse (-?[0-9]{1,2}) (-?[0-9]{1,2})', action)
        if motion or action in ('leftdown', 'leftup', 'rightdown', 'rightup'):
            continue
        if not re.fullmatch(r'(?:key(?:down|up|press)|gate) [0-9]+|capture', action):
            raise ValueError('Unknown editor action')
        if action != 'capture':
            value = int(action.split()[1])
            if not 0 <= value <= (0xffff if action.startswith('gate ') else 127):
                raise ValueError('Out of range gate or scancode')
    return [(START_FRAME + offset, action) for offset, action in plan]


def instrument(hatari, work, options):
    """Use the adapter's isolated boot, with a private control socket and MIDI file."""
    with tempfile.TemporaryDirectory(dir='/tmp') as tmp:
        root = Path(tmp)
        endpoint = str(root / 'control')
        trace = root / 'trace'
        raw = root / 'midi'
        stream = os.getenv('ORACLE_INPUT')
        if stream:
            input_file = root / 'stream'
            input_file.write_bytes(b'')
            data = Path(stream).read_bytes()
        score = bool(os.getenv('ORACLE_SCORE'))
        psg = os.getenv('ORACLE_PSG') == '1'
        signals = [(START_FRAME, 'keypress 18' if score else 'keypress 112')]  # E or keypad 0
        if os.getenv('ORACLE_DISMISS'):
            signals[0:0] = [(READY_FRAME, 'keypress 28'), (1900, 'keypress 114')]  # Return closes the startup Notepad
        if os.getenv('ORACLE_PREVIEW'):
            signals.append((START_FRAME + 240, 'keypress 25'))  # P opens Page Preview
        edits = editor_plan(os.getenv('ORACLE_EDITOR'))
        if edits:
            # Long pointer scripts can span the MIDI baseline. Keep the
            # screenshot and time origin without injecting keypad 0 mid-drag.
            if os.getenv('ORACLE_NO_ENTRY_KEY') and not score:
                signals[0] = (START_FRAME, 'capture')
            signals.extend(edits)
            signals.sort()
        if psg:
            import psg321
            signals.insert(0, (START_FRAME-25, 'capture'))
            options[options.index('--sound')+1] = '44100'
        boot = Path(options[options.index('--parse')+1])
        with boot.open('a') as init:
            if psg:
                psg321.capture(init, root)
            matrix = bool(os.getenv('ORACLE_MATRIX_INPUT'))
            if matrix:
                matrix_trace(init, root)
            if os.getenv('ORACLE_SLM'):
                # F:2e2ec calls the SLM device routine after zeroing the
                # unused bottom rows. A0 points at the finished page.
                marker = root / 'laser.ini'
                marker.write_text(f'savebin {root}/laser.bin "a0" "(a2+8)"\n')
                init.write(f'b pc = ${0x2e2ec + 0x6376c:x} && a2 = $a3b3a && VBL > 1550 '
                           f'&& ($a3b42).l < $140000 :once :trace :file {marker} :noinit\n')
            stems = bool(os.getenv('ORACLE_STEM_INPUT'))
            if stems:
                stem_trace(init, root)
            status = bool(os.getenv('ORACLE_STATUS'))
            if status:
                status_trace(init, root)
            taps = bool(os.getenv('ORACLE_TAPS'))
            touch = bool(os.getenv('ORACLE_TOUCH'))
            record = bool(os.getenv('ORACLE_RECORD'))
            faders = bool(os.getenv('ORACLE_FADERS'))
            setup = (REPLIES if os.getenv('ORACLE_BULK') == 'replies'
                     else BULK if os.getenv('ORACLE_BULK') else LIMIT if os.getenv('ORACLE_LIMIT')
                     else SETUP_TIMER if os.getenv('ORACLE_SETUP') == 'timer'
                     else SETUP_OFF if os.getenv('ORACLE_SETUP') == 'releases'
                     else SETUP if os.getenv('ORACLE_SETUP') else None)
            if setup:
                setup_trace(init, root, setup)
            if os.getenv('ORACLE_LIMIT') == 'inputs':
                import limit321
                limit321.capture(init, START_FRAME)
            if faders:
                fader_trace(init, root)
            if record:
                record_trace(init, root)
            if touch:
                touch_trace(init, root)
            if taps:
                tap_trace(init, root)
            for frame, action in signals:
                marker = root / f'{frame}.ini'
                command = ''
                if frame == START_FRAME and 'ORACLE_QUANTIZE_MODE' in os.environ:
                    # Functions menu session word C:4b856. The song has no
                    # field for this setting. Leave the grid, take and MIDI alone.
                    mode = int(os.environ['ORACLE_QUANTIZE_MODE'])
                    command = f'w $5e910 0x00 0x{mode:02x}\n'
                if action.startswith('gate '):
                    # Active partbox length in file ticks, C:4ba56. Leave
                    # the UI handler, cursor and MIDI logic untouched.
                    gate = int(action.split()[1]).to_bytes(4, 'big')
                    command = 'w $5eb10 ' + ' '.join(f'0x{b:02x}' for b in gate) + '\n'
                marker.write_text(command + f'screenshot {root}/{frame}.png\n')
                init.write(f'b VBL = {frame} :once :file {marker} :noinit\n')
        cmd = [hatari, *options, '--control-socket', endpoint, '--midi-in', str(input_file) if stream else '/dev/null',
               '--midi-out', str(raw), '--trace', 'midi_raw', '--trace-file', str(trace)]
        if psg:
            cmd[cmd.index('--trace')+1] = 'midi_raw,psg_write'
        if os.getenv('ORACLE_PARALLEL'):
            cmd.extend(['--printer', str(work / 'parallel.bin')])
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as server:
            server.bind(endpoint)
            server.listen()
            server.settimeout(10)
            log = root / 'debug'
            with log.open('wb') as debug:
                capture_debug = taps or touch or record or faders or setup or status or matrix or stems or psg
                process = subprocess.Popen(cmd, stderr=debug if capture_debug else None,
                                           env={**os.environ, 'SDL_AUDIODRIVER': 'dummy'} if psg else None)
            try:
                conn, _ = server.accept()
                with conn:
                    for frame, key in signals:
                        marker = root / f'{frame}.png'
                        timeout = time.monotonic() + 25
                        while not marker.exists():
                            if process.poll() is not None or time.monotonic() >= timeout:
                                raise RuntimeError(f'Hatari did not reach frame {frame}')
                            time.sleep(.001)
                        if psg and frame == START_FRAME-25:
                            conn.sendall(f'hatari-path soundout {root}/click.wav\nhatari-shortcut recsound\n'.encode())
                        if stream and frame == START_FRAME:
                            input_file.write_bytes(data)
                        elif key != 'capture' and not key.startswith('gate '):
                            conn.sendall(f'hatari-event {key}\n'.encode())
                    # Full interrupt traces can span 22 minutes in Atari time.
                    long_trace = os.getenv('ORACLE_TRACE_FROM_VBL') or os.getenv('ORACLE_STATUS') == 'counter'
                    wait = 720 if long_trace else 135
                    if process.wait(timeout=wait):
                        raise RuntimeError('Hatari exited abnormally')
            finally:
                if process.poll() is None:
                    process.kill()
                    process.wait()
        (work / 'start.png').write_bytes((root / f'{START_FRAME}.png').read_bytes())
        for frame, action in edits:
            if action == 'capture':
                (work/f'{frame}.png').write_bytes((root/f'{frame}.png').read_bytes())
        if os.getenv('ORACLE_SLM') and (root / 'laser.bin').is_file():
            (work / 'slm.bin').write_bytes((root / 'laser.bin').read_bytes())
        if os.getenv('ORACLE_PRINT_IMG'):
            drive = Path(options[options.index('--harddrive') + 1])
            image = drive / 'PROBE.IMG'
            if image.is_file() and not image.is_symlink():
                (work / 'PROBE.IMG').write_bytes(image.read_bytes())
        if matrix:
            matrix_events(log, work / 'pointer.json')
        if stems:
            stem_events(log, work / 'stems.json')
        if status:
            status_events(log, work / 'status.txt')
            if os.getenv('ORACLE_STATUS') == 'counter':
                counter_inputs(log, work / 'counter.json')
        if setup:
            setup_positions(log, work / 'setup.json', setup)
        if os.getenv('ORACLE_LIMIT') == 'inputs':
            limit321.export(log, work / 'interrupts.json')
        if touch:
            touch_writes(log, work / 'touch.json')
        if faders:
            fader_moves(log, work / 'faders.json')
        if record:
            record_ticks(log, work / 'record.json')
        if taps:
            tap_inputs(log, work / 'taps.json')
        if stream:
            export_input(trace, work / 'input.txt', data)
        if psg:
            psg321.export(log, trace, root, work, START_FRAME)
        if not score:
            export(trace, work / 'midi.txt', raw, allow_silence=bool(edits))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('song', type=Path)
    parser.add_argument('--work', type=Path, required=True, help='Fresh directory for private output')
    parser.add_argument('--seconds', type=int, default=40)
    parser.add_argument('--verbose', action='store_true')
    parser.add_argument('--dismiss', action='store_true', help='Dismiss Notepad before Start')
    parser.add_argument('--score', action='store_true', help='Capture the current track in the editor')
    parser.add_argument('--save-result', action='store_true', help='Keep the emulator resave as result.SON in the new work folder')
    parser.add_argument('--preview', action='store_true', help='Capture Page Preview from the score editor')
    parser.add_argument('--editor', type=Path, help='Scripted editor keys and partbox gates to accompany a MIDI input file')
    parser.add_argument('--input', type=Path, help='Send a raw MIDI stream to the emulated ST instead of pressing Start')
    parser.add_argument('--print-img', action='store_true', help='Keep the generated PROBE.IMG from a scripted printer test')
    parser.add_argument('--parallel', action='store_true', help='Record the Atari printer port to parallel.bin in the work folder')
    parser.add_argument('--slm', action='store_true', help='Record the first SLM page at the 3.21 device call')
    parser.add_argument('--taps', action='store_true', help='Capture ST timer values at the tap interpreter')
    parser.add_argument('--record-ticks', action='store_true', help='Capture file ticks at MIDI input and key release')
    parser.add_argument('--faders', action='store_true', help='Capture RMG writes before recording')
    parser.add_argument('--touch', action='store_true', help='Capture virtual Human Touch writes')
    parser.add_argument('--quantize-mode', type=int, choices=range(6), help='Set the recording session quantize mode')
    args = parser.parse_args()
    if args.quantize_mode is not None:
        if not (args.input and args.record_ticks):
            parser.error('--quantize-mode requires --input and --record-ticks')
        os.environ['ORACLE_QUANTIZE_MODE'] = str(args.quantize_mode)
    else:
        os.environ.pop('ORACLE_QUANTIZE_MODE', None)
    if args.slm:
        if not args.editor or args.parallel or args.print_img:
            parser.error('--slm requires --editor without --parallel or --print-img')
        os.environ['ORACLE_SLM'] = '1'
    else:
        os.environ.pop('ORACLE_SLM', None)
    if args.parallel:
        if not args.editor or args.print_img:
            parser.error('--parallel requires --editor without --print-img')
        os.environ['ORACLE_PARALLEL'] = '1'
    else:
        os.environ.pop('ORACLE_PARALLEL', None)
    if args.print_img:
        if not args.editor:
            parser.error('--print-img requires --editor')
        os.environ['ORACLE_PRINT_IMG'] = '1'
    else:
        os.environ.pop('ORACLE_PRINT_IMG', None)
    if args.editor:
        if not args.input or args.score or args.dismiss or args.preview:
            parser.error('--editor requires --input without --score, --preview or --dismiss')
        plan = editor_plan(args.editor)
        if not plan or max(a[0] for a in plan) >= START_FRAME + int(args.seconds * LINES_PER_SECOND / LINES_PER_FRAME) - 100:
            parser.error('Use a nonempty editor plan that finishes before the Save')
        os.environ['ORACLE_EDITOR'] = str(args.editor.resolve())
    else:
        os.environ.pop('ORACLE_EDITOR', None)
    if args.faders:
        os.environ['ORACLE_FADERS'] = '1'
    else:
        os.environ.pop('ORACLE_FADERS', None)
    if args.record_ticks:
        os.environ['ORACLE_RECORD'] = '1'
    else:
        os.environ.pop('ORACLE_RECORD', None)
    if args.touch:
        os.environ['ORACLE_TOUCH'] = '1'
    else:
        os.environ.pop('ORACLE_TOUCH', None)
    if args.taps:
        os.environ['ORACLE_TAPS'] = '1'
    else:
        os.environ.pop('ORACLE_TAPS', None)
    if args.input:
        if args.score or args.preview or not args.input.is_file():
            parser.error('A MIDI input file can only be used in playback mode')
        os.environ['ORACLE_INPUT'] = str(args.input.resolve())
    else:
        os.environ.pop('ORACLE_INPUT', None)
    if args.preview:
        os.environ['ORACLE_PREVIEW'] = '1'
        args.score = True
    if not 5 <= args.seconds <= 1500 or not args.song.is_file():
        parser.error('Provide a .SON and between 5 and 1500 seconds')
    if not RESAVE.is_file():
        parser.error('Set NOTATOR321_RESAVE to the local notator321_oracle.py adapter')
    spec = importlib.util.spec_from_file_location('adapter', RESAVE)
    adapter = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(adapter)
    help_text = subprocess.run([adapter.HATARI, '--help'], stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT).stdout
    if not re.search(rb'--midi-out\s+<file>', help_text):
        parser.error('Use a Hatari build with file MIDI output, without PortMidi')
    work = args.work.resolve()
    work.mkdir(parents=True, exist_ok=False)
    if args.dismiss:
        os.environ['ORACLE_DISMISS'] = '1'
    if args.score:
        os.environ['ORACLE_SCORE'] = '1'
    os.environ['ORACLE_HATARI'] = adapter.HATARI
    os.environ['ORACLE_WORK'] = str(work)
    os.environ['PYTHONDONTWRITEBYTECODE'] = '1'
    adapter.HATARI = str(Path(__file__).resolve())
    adapter.INJECT_VBL = START_FRAME + int(args.seconds * LINES_PER_SECOND / LINES_PER_FRAME)
    adapter.RUN_VBLS = adapter.INJECT_VBL + 2500
    with tempfile.TemporaryDirectory() as tmp:
        target = work / 'result.SON' if args.save_result else Path(tmp) / 'discard.SON'
        rc = adapter.resave(str(args.song), str(target), str(work / 'end.png'), verbose=args.verbose)
        if args.save_result and (rc or not target.is_file()):
            sys.exit('The emulator did not save a .SON. See the capture log.')
    if args.score:
        if not (work / 'end.png').is_file():
            sys.exit('No editor screenshot. Check the adapter output.')
        print(f'Captured {work / "end.png"}')
        return
    if args.print_img and not (work / 'PROBE.IMG').is_file():
        sys.exit('The Atari did not create PROBE.IMG. Check end.png.')
    if args.parallel and not (work / 'parallel.bin').is_file():
        sys.exit('No data reached the emulated parallel port. Check end.png.')
    if args.slm and not (work / 'slm.bin').is_file():
        sys.exit('No SLM bitmap reached the emulated driver. Check end.png.')
    if not (work / 'midi.txt').is_file():
        sys.exit('Capture failed. Check the adapter output.')
    if os.getenv('ORACLE_LIMIT') == 'inputs':
        import limit321
        limit321.package(args.song, work)
    if os.getenv('ORACLE_STATUS') == 'counter':
        # Give the player only pre-dispatch timer readings tied to this
        # source revision. Never package the measured wire or status trace.
        path = work / 'counter.json'
        readings = json.loads(path.read_text())
        readings['format'] = 'notator-3.21-counter-v1'
        readings['songSha256'] = hashlib.sha256(args.song.read_bytes()).hexdigest()
        path.write_text(json.dumps(readings, separators=(',', ':')) + '\n')
    if rc:
        print('Song could not be re-saved after playback. Check end.png.', file=sys.stderr)
    print(f'Recorded {work / "midi.txt"}')


if __name__ == '__main__':
    if 'ORACLE_HATARI' in os.environ:
        instrument(os.environ['ORACLE_HATARI'], Path(os.environ['ORACLE_WORK']), sys.argv[1:])
    else:
        main()
