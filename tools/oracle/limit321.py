"""Service and display inputs for a run near the PLAY limit."""
import hashlib
import json
import os
import re

# N:15b22 starts a position advance. N:15c38 enters the outer scan,
# N:16074 starts its deferred writes and N:163fc clears its depth.
# Track the foreground display loop separately. No stop branch, outgoing
# byte, event index or processed counter is available to this recorder.
INPUTS = {
    0x175c6 + 0x5f94: 'start',
    0x15b22 + 0x5f94: 'pulse',
    0x15c38 + 0x5f94: 'scan',
    0x16074 + 0x5f94: 'drain',
    0x163fc + 0x5f94: 'free',
    0x16402 + 0x5f94: 'acquire',
    0x16410 + 0x5f94: 'read',
    0x16464 + 0x5f94: 'release',
    0x1b66e + 0x130ba: 'poll',
    0x1b6a2 + 0x130ba: 'return',
}


def capture(init, start):
    # Count all carries, but on a long uninterrupted run defer verbose
    # tracing until well before the last few bars. Never gate on a result.
    late = max(start, int(os.getenv('ORACLE_TRACE_FROM_VBL', '0')))
    for address, kind in INPUTS.items():
        once = ' :once' if kind == 'start' else ''
        frame = start if kind in ('start', 'pulse') else late
        init.write(f'b pc = ${address:x} && VBL > {frame} :trace{once} :noinit\n')


def export(log, target):
    busy = []
    polls = []
    phase = guard = 0
    index = None
    poll = None
    match = re.compile(rb'^\s+pc = \$([0-9a-f]+) && VBL > \d+ .*:trace')
    with log.open('rb') as source:
        for line in source:
            pc = match.search(line)
            if not pc:
                continue
            kind = INPUTS.get(int(pc[1], 16))
            if kind == 'start':
                index = 0
            if index is None:
                continue
            if kind == 'pulse':
                index += 1
                if phase or guard:
                    busy.append([index, phase or guard])
            elif kind == 'scan':
                phase = 1
            elif kind == 'drain':
                phase = 2
            elif kind == 'free':
                phase = 0
            elif kind == 'acquire' and not guard:
                # The scan depth can return to zero before the outer
                # interrupt reads the clock. Keep its lock independent.
                guard = 3
            elif kind == 'read':
                guard = 4
            elif kind == 'release':
                guard = 0
            elif kind == 'poll':
                poll = [index, 0]
                polls.append(poll)
            elif kind == 'return' and poll is not None:
                poll[1] = index - poll[0]
                poll = None
    if index is None:
        raise ValueError('Missing start of timer probe')
    target.write_text(json.dumps(dict(busy=busy, polls=polls)) + '\n')


def package(song, work):
    """Only offer a player import after the timer or display stopped Play."""
    reports = json.loads((work / 'setup.json').read_text())
    branches = {entry["branch"] for entry in reports}
    if "limit" not in branches and not {"poll", "stop"} <= branches:
        return
    inputs = json.loads((work / 'interrupts.json').read_text())
    payload = {
        "format": "notator-3.21-interrupts-v1",
        "songSha256": hashlib.sha256(song.read_bytes()).hexdigest(),
        "busy": inputs["busy"],
        "polls": inputs["polls"],
    }
    (work / 'ending.json').write_text(json.dumps(payload, separators=(',', ':')) + '\n')
