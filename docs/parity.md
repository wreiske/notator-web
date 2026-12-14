# Compatibility with Notator SL 3.21

This report compares the player and its Rust library with Notator SL 3.21 running under Hatari. Each result has a specific scope. An exact event comparison establishes what will be sent or saved. Audio latency, a device's sound, page appearance and interaction with the physical equipment need separate checks.

| Area | What was measured | Remaining uncertainty |
| --- | --- | --- |
| [Playback](#playback) | Both 129-song MIDI passes matched their Atari capture in order and content. All 67 open songs also matched over longer windows. | Physical device latency, tab suspension, bursts during startup and the exact foreground Stop time |
| [Editing](#editing) | Saved bytes from Matrix, Graphic, Hyper, Step Input, MIDI In, Transform and other edits were checked against the original program. | Unmeasured gesture combinations, keyboard layouts and live device input |
| [Groove](#groove) | 876,150 complete track comparisons matched across 118 timing settings. Saved Adaptive and Groove operations also matched. | Recovering an unknown performance or reconstructing the editing history of a changed song |
| [Score](#score) | Original screens and print output were compared for pitch spelling, rhythm, symbols, spacing, staff positions and breaks. | Exact glyph shapes, every font or printer, pathological layouts and full-page visual identity |
| [Hardware](#hardware) | File and MIDI checks cover setup dumps, port routing, instrument banks, sync, recording and live transforms. The browser synth was rendered offline. | Physical device behavior, replies, electrical signals, ROM samples and exact hardware timbre |

## Playback

In [129 recorded starts](../tools/oracle/321.md#running-status-with-a-recorded-timer) the player matched every channel message length, including all 216,005 omitted status bytes. Without that run’s clock readings the estimate differed at 667 of 918,866 messages. Those readings depend on the Atari’s workload and cannot be recovered from a song alone.

Use **MIDI → Studio check → Playback** with DIN timing enabled to see the paced message count, estimated cable bytes, status byte savings and longest wait behind earlier messages on one output. These counters leave out direct sends, failed requests, cancelled packets and the opening hold. They measure the scheduler’s reservations. A physical MIDI interface can use different framing.

For a repeatable comparison with a specific launch, use **Atari ST** timing and **DIN running status → Assume on**. Under **Atari running status**, choose **Check counter…** and select the [counter.json from that run](../tools/oracle/321.md#running-status-with-a-recorded-timer). Review the result, choose **Use recorded counter**, then Start from the saved position. Only the matching song revision can use the recording. A seek or Continue still uses the estimate. **Use estimated counter** restores normal behavior.

The [recorded timer check](../tools/oracle/321.md#running-status-with-a-recorded-timer) reconstructs the 3.21 service counter from its initial value and interrupted scans. In 90 uninterrupted captures, all 5,370 scheduled channel lengths matched, including 4,395 omitted status bytes. The normal player has to estimate the counter from the song. The same runs had 415 one-byte differences with this estimate. Six other captures took a different playback path at note release.

Play a passage and open **MIDI → Studio check**. The Playback panel reports scheduler gaps, late starts, skipped attacks and recoveries since load or reset. A gap past the previous target queue can land in a rest. A long-stall position recovery can jump past many starts without visiting each one. Neither counter alone measures what you heard.

With transport stopped, **Audio return** can measure four quiet chirps through the default output and microphone or loopback input. Input access starts only on request. A [simulated return](../tools/oracle/321.md#studio-check) checks the detector. The live number includes both directions and depends on the devices you use.

Songs without a saved Stop can still end in 3.21. **Flags → Playback end → Atari limit** includes the interrupt at file tick 1,038,848. It leaves the saved song untouched. The [extended comparison](../tools/oracle/321.md#open-playback-and-the-atari-stop-limit) matched 788,834 messages and 3,324,428 clock pulses in two independent runs of 67 songs. On four additional runs from bar one, two reached that precise limit. Earlier foreground stops left a difference of up to four messages and 83 pulses in the others. **Manual stop** keeps playing beyond the Atari range. Both positions and Cycle repeats omit an out-of-range Song Position Pointer.

In **MIDI → Studio check → Playback → Atari playback limit**, compare the early screen check with the later timer check. If you have the original interrupt recording, choose **Check recording** and then **Use recorded end** to apply the calculated last event tick. The ordinary .SON contains no record of the Atari's CPU activity.

The [recorded ending comparison](../tools/oracle/321.md#recorded-playback-limits) matched all 458 MIDI sequences, including four full runs from bar one, 87 early display stops and all 330 releases in the held-key tests. The player closes keys in the Atari's order before All Notes Off, even if they first sounded on the last tick. The fixed limit alone matched 196 of these 458 sequences.

In a second run of the 382 short cases, the Atari itself produced 43 different sequences. One test song produced 52 messages on the first pass and four on the second. With a timing capture for each pass the player matched both, and all 382 repeats.

With a Stop marker beyond the Atari timer range, choose **Flags → Playback end** to switch between **Saved Stop** and **Atari limit**. The default keeps the marker. The timer can cut through an Arrange row. A new row starting on the final tick can play its first event. [Two sets of 28 row comparisons](../tools/oracle/321.md#open-playback-and-the-atari-stop-limit) agreed on all 1,552 clock pulses. In six cases the Atari sent one additional controller while changing rows.

- **Original MIDI.** The first 129-song comparison covered 919,430 messages, including 381,404 note attacks and 563 system exclusive messages, plus 1,130,821 clock pulses. A second independent capture covered 919,399 messages, 381,389 attacks, 563 dumps and 1,130,652 clocks. In each pass 62 runs reached Stop and 67 were cut off manually. Different cutoffs change the totals. Both passes matched their own reference. The test keeps the startup position preamble and additional sustain clearing separate. See [MIDI comparisons](../tools/oracle/321.md).
- **Clock timing.** With Atari ST timing and a modeled serial MIDI link, the first pass had a 19.044 ms 99th percentile message-start difference and 21.919 ms maximum. Measured from the second beat to the last clock, the longest interval discrepancy was 2.041 ms. Raw dispatch can diverge substantially when a long setup dump occupies the cable. See [clock rate and cable time](../tools/oracle/321.md#clock-rate-and-cable-time).
- **External MIDI.** Under **Flags → MIDI output timing**, choose **DIN cable** for a serial connection. The default is **Direct**. The [two cable runs](../tools/oracle/321.md#optional-din-output-timing) kept the full MIDI message order and count. With both modes aligned at the first pulse, the 99th percentile message-start difference went from 19.039 ms in the Direct cable model to 4.406 ms and 4.659 ms in the paced player. Two sets of 90 generated starts checked the change at 144.01 BPM in high resolution. The web synth keeps its regular deadlines.
- **Running status.** A DIN interface can shorten adjacent messages that share a status byte. Set **Flags → DIN running status** to **Assume on** only if the interface does this. The [wire comparison](../tools/oracle/321.md#running-status-on-a-din-cable) caught every observed omission and predicted 680 and 684 extra ones across 918,867 and 918,836 scheduled channel messages. The largest message errors fell in both 129-song passes, while the 99th percentile clock errors rose. Web MIDI still receives full packets.
- **Held keys and automation.** A loop, mute or pattern cut can force a note off. The Atari sends the full three bytes for each of those releases. The player also [reserves full status bytes for mixer and RMG writes](../tools/oracle/321.md#held-keys-and-literal-status-bytes). All 3,072 repeated writes matched at 192 and 384 PPQN with MIDI Clock on and off. An internal Atari counter can reset the status between messages.
- **Long rests.** With Atari ST timing and the saved tempo, running status [accounts for gaps on a quiet cable](../tools/oracle/321.md#running-status-after-a-rest). Both 48-song runs matched all 228 long rests and 576 immediate repeats per run. For 79 of 396 shorter gaps per run, the estimate differed by one byte. The counter can start at a different phase on the Atari.
- **Setup timing.** [Traced starts and large SysEx dumps](../tools/oracle/321.md#setup-dumps-and-overload) distinguish the first click and clock from the later track scan. On 16 additional setups, all 2,368 messages matched in order. The largest message and clock differences were 23.656 ms and 5.271 ms with full status bytes, or 5.260 and 5.205 ms with running status assumed. The [SysEx editor](device-setup.md#setup-time-and-the-first-notes) estimates transmission time and warns when 3.21 could jump past notes. Normal Start keeps those events. Repeated resets on some Atari note releases remain a difference.
- **Atari jump replay.** On a local song, choose **Compare Atari jump** or **Check opening tracks** in the SysEx editor. A separate playback action skips the affected notes once. [Two runs of 48 single dumps](../tools/oracle/321.md#replaying-an-opening-jump) matched all 96 positions and the remaining notes and clocks. Maximum differences were 3.630 ms for MIDI messages and 3.671 ms for pulses.
- **Arrange changes during setup.** Select a setup track in an opening or later pattern. The [cross-row comparison](../tools/oracle/321.md#setup-jumps-across-arrange-rows) follows earlier transfers and reports the restart row and pattern. Across 272 captures the first prediction matched all 336 restarts. Both DIN modes matched all 41,988 messages in order including 1,616 held-key releases, even with tracks in unison. A skipped packet kept 24 replays on the built-in synth.
- **Transfers after the music starts.** The [later jump comparison](../tools/oracle/321.md#replaying-a-later-jump) keeps notes through the transfer tick and releases keys at the restart. In 336 captures the player offered the correct position every time. The first choice matched 327 and the adjacent sixteenth matched nine. At those positions both DIN modes matched 43,397 messages in order, including 1,670 key releases, and the count of 122,934 clocks.
- **Repeated jumps.** The [series comparison](../tools/oracle/321.md#repeated-jumps-and-notes-on-the-transfer-tick) tests up to three transfers in one window. Each restart has its own choice of position. In 432 runs the first choice matched 632 of 684 restarts. The adjacent sixteenth matched the other 52. At those positions both DIN modes reproduced 41,678 messages, including 2,045 held-key releases, and the count of 48,810 pulses.
- **Open patterns.** The [128 comparisons without a Stop marker](../tools/oracle/321.md#setup-jumps-without-a-stop-marker) include late transfers, loops and packets on either side of a playback window boundary. The first restart, all 10,496 messages and the count of 40,816 pulses matched through the test bars in both DIN modes.
- **Short gaps.** In [504 additional runs](../tools/oracle/321.md#nearby-transfers-on-a-busy-cable), the estimated restart matched 486 times and the adjacent sixteenth covered 18. The check counts notes and clock bytes between packets. When a packet would be skipped, replay uses the built-in synth. All 5,828 synth attacks matched in 180 such runs.
- **Close transfers.** [Packets within half a beat](../tools/oracle/321.md#nearby-transfers-on-a-busy-cable) can share the Atari transmit queue. The estimate includes intervening note and clock bytes. When both possible restarts skip a packet the player marks it in the list and allows only the built-in synth.
- **Programs and levels.** In [jumps over channel messages](../tools/oracle/321.md#channel-messages-during-a-jump), the original sends position, releases held notes, restores the last program and CC7 where enabled, then resumes. **Restored at restart** shows the saved channels and values. Other changes inside the skipped section stay skipped. In 256 runs the estimate matched 245 of 288 restarts. With the recorded choice, all 33,624 messages matched, including 448 restored settings.
- **Multiple packets.** The [opening check](../tools/oracle/321.md#multiple-packets-and-timer-stops) combines active setup tracks and shows which packets the Atari could skip. Only the built-in synth can audition an incomplete setup. Across 666 launches the check warned on all 344 observed timer stops and on 69 starts that kept playing. It matched all 253 remaining positions. In 396 separate starts near a sixteenth boundary the estimate matched 367. The other 29 matched the adjacent position you can select. Device replies and later overloads remain separate.
- **Browser scheduling.** The 145-file stress run covered 405,299 attacks, 405,976 releases and 1,236,400 clock pulses per pass. Scheduled times agreed with the steady timer to the microsecond with recurring 320 ms stalls and separately with 1,000–1,050 ms hidden-page callbacks. These are simulated timers. The browser can still suspend an audio context or a tab. [Automatic buffering](../tools/oracle/321.md#browser-synth-timing) increases the scheduling horizon during listening. Live input and external hardware use a shorter horizon.
- **Live edits.** Note-only edits keep the clock, live tempo and other sounding tracks running. At the first unscheduled tick, the player releases keys that the edited source or a linked track no longer holds. The [held-note check](../tools/oracle/321.md#editing-during-playback) matched the scheduled stream at 11,095 positions. The web player also matched every note and clock deadline in the 145-file stress test when repeatedly refreshing the current sequence.
- **Export.** A finite pass through the 129 input songs reproduced 888,040 ordered musical messages with their file ticks in the original-port MIDI export. This pass omits repeated Cycle playback. See [MIDI export](../tools/oracle/321.md#ordered-standard-midi-file-export).

## Editing

Before editing an archive file, try **Edit → Compare Undo track**. This reads the file's other take without consuming the slot. All [254 Undo and Redo comparisons](../tools/oracle/321.md#saved-undo-tracks) matched the original service. Of 127 pattern targets, 117 had a usable alternate. The player compares attacks by pitch, file tick, channel and velocity. **Download Undo copy** performs the swap only in the copy. A ghost, an unreadable track, an empty backup or a special slot such as the arrangement has no ordinary take to compare.

Use the horizontal piano roll to edit the source behind repeated notes. Open **Edit → Event List** or press **E** for the individual file records. **K** in that editor opens Matrix. **G** toggles the graphic timing column. **J** opens Hyper Edit. From the main page, **K** instead opens [Graphic Arrange](re/15-arrange.md).

A **Recovered** badge marks a track with a readable start and a damaged ending. Select it or open its editor to make a separate, editable local copy. Recovery keeps consecutive, time-ordered MIDI channel events up to the first unsupported record. It replaces only the damaged track’s ending, preserves the other blocks and leaves the original and its Undo slot intact. A privately tested copy reopened and resaved in 3.21. Original and repaired runs had identical decoded messages and clock counts, including 3,287 attacks.

| Capture | Reference |
| --- | --- |
| [Matrix and graphic rows](../tools/oracle/321.md#matrix-and-the-graphic-event-list) | 331 gestures including 36 stationary right-button holds, off-grid boundaries, chord lengths, zoom, sampling and both tick resolutions |
| [Matrix navigation](../tools/oracle/321.md#matrix-mouse-and-keyboard) | 122 keyboard sequences, 42 placements near snap boundaries and 112 cases where lifting a note can move the page. All saved event bytes matched. |
| [Atari mouse](../tools/oracle/321.md#matrix-mouse-and-keyboard) | 665 gestures including the 42 placements and 112 lifts. 651 matched on the first run, 662 within three starts and all 665 at some tested start. Shifting the initial press gave different Atari results on 40 trails. |
| [Matrix pointer replay](../tools/oracle/321.md#matrix-pointer-replay) | A second set of 1,527 saves includes 5,904 right-button samples. Every event byte matched with those samples. Estimating the sampling times instead changed 90 results. |
| [Matrix redraw time](../tools/oracle/321.md#matrix-redraw-time) | The Atari mouse timer accounts for visible notes, the events it scans to find releases and a change of page. Timing differences fell from 377 to 58 across 768 holds, including 105 to 11 on an independent 192-case zoom sweep. Replaying the 5,747 actual samples matched all 768 saves. |
| [Matrix velocity buttons](../tools/oracle/321.md#matrix-velocity-buttons) | 8,370 pointer samples in 248 saved tracks at both resolutions. Replaying these samples matched every event byte. Repeat speed in the browser is approximate. |
| [Matrix pitch and zoom fields](../tools/oracle/321.md#matrix-numeric-controls) | Replayed 1,807 button presses and matched all 180 tracks at both resolutions. Holding a value uses measured repeat delays. |
| [Matrix divider](../tools/oracle/321.md#matrix-divider) | 122 checks of the divider position and saved track at both resolutions. Includes all 17 heights and 32 cases where lifting a note can move the page. |
| [Arrange shortcut](../tools/oracle/321.md#arrange-key) | 72 header and track comparisons across the player, list and Matrix. A toggles Arrange. Shift+A raises the pitch range in Atari mouse mode. |
| [Matrix drags and stamps](../tools/oracle/321.md#matrix-drags-and-stamps) | 240 drags and clicks near the edges of gates, 96 sequences of separate edits, and 80 insertions sharing a tick with a note or controller. All 416 saved event streams matched. |
| [Cue and Catch](../tools/oracle/321.md#cue-and-catch) | Eight Atari interactions and a separate comparison against 417,566 scheduled attacks on editable tracks |
| [Insert Mode, Pickup Clock and comments](../tools/oracle/321.md#insert-mode-pickup-clock-and-comments) | 296 saves including the stored loop interval and complete event stream |
| [Single events](../tools/oracle/321.md#single-events-in-the-list-and-matrix) | 196 Q, Shift+Q, Insert, Shift+Insert and deletion saves, including chords and both resolutions |
| [Hyper Edit](../tools/oracle/321.md#hyper-edit) | 120 gestures and instrument operations |
| [Opening meter and count-in](../tools/oracle/321.md#opening-meter-and-count-in) | 226 saves covering all nine denominator codes, both resolutions, locator positions, count-in and 408 signature records |
| [Locators, mute groups and pattern numbers](../tools/oracle/321.md#locator-memories-and-mute-groups) | 142 saves including both track banks, stopped and running takes, and pattern selection with Arrange on and off |
| [Keyboard macros](../tools/oracle/321.md#keyboard-macros) | 32 comparisons through the original File menu, including track and pattern names, fresh loads, pointer inspection and both Shift keys |
| [Realtime MIDI Generator](../tools/oracle/321.md#realtime-midi-generator) | 120 saved tracks, 638 movements, 382 added records and 548 MIDI messages |
| [Recording with Quantize and Groove](../tools/oracle/321.md#recording-with-quantize-and-groove) | 272 saved tracks and 1,722 events matched byte for byte. The 1,029 MIDI messages checked during repeats matched in order and content, with less than 1.472 file ticks of timing error. |
| [Buffer recording](../tools/oracle/321.md#buffer-recording) | 52 Shift+Return saves, including pickup timing, track 17, controller data and separate checks on held-key releases. A further 48 cases checked 632 retained SysEx packets. |
| [Step Input](../tools/oracle/321.md#midi-step-input) | 40 cases and 328 saved records |
| [Record Cycle Replace](../tools/oracle/321.md#layer-undo-and-cycle-replace) | The live policy matched 120 then 121 of 132 tracks. With the Atari clock all 132 tracks and 1,508 note messages matched. |
| [Held notes and Stop](../tools/oracle/321.md#held-keys-and-the-stop-clock) | Replaying the original service times matched both runs of 88 held-note takes and 54 Stop tests, including every outgoing note-on and note-off. |
| [Punch Cycle Overdub](../tools/oracle/321.md#punch-cycle-overdub) | The original panel and sequencer clocks reproduced 204 Punch transitions, 104 saved tracks and all 738 monitored attacks. Another 48 key and pedal sequences matched all 104 transitions. |
| [MIDI In](../tools/oracle/321.md#midi-in-in-the-event-list) | 33 captures of MIDI edits to event fields |
| [Fast Transform, Delete and Keep](../tools/oracle/321.md#fast-transform-and-delete--keep) | 89 original saves |
| [Transform, Delete and TransCOPY](../tools/oracle/321.md#transform-delete-and-transcopy) | 23,844 archive track comparisons |
| [Realtime Transform](../tools/oracle/321.md#realtime-transform) | 55 monitored and recorded input runs |
| [SysEx input and recording thinning](../tools/oracle/321.md#sysex-input-and-recording-thinning) | Two passes over 112 takes each. All 1,572 then 1,570 musical events matched in order, file tick and data with 3.21 thinning enabled. One additional Stop release was checked separately. |

Arm **Record** or **Punch** and select **3.21 MIDI thinning** to keep the last of rapid controller, pressure, program and bend changes at Stop. The setting starts off. Thru and the current pass play the full input. The reduction runs on the new take before track timing and overdub. An older layer stays intact. The recorder reports how many changes it removed. Undo returns to the track before the take.

A program change or channel pressure event has only one data byte. Transform may use the receiver’s previous second byte to create a new controller value. A SysEx message updates that byte on its own input. A filtered status leaves it alone. The browser always ends a complete two-byte payload with F7 and protects the lower staff transpose from an empty packet.

Open **Song memories** below the locators. **F3–F10** recall both positions and jump to the left one without switching Cycle. **Alt+F1–F10** recall the selected chain’s Arrange mutes. Hold **Shift** to store instead. The panel provides the same controls if your computer reserves a key. **Groups** above the Arrange mute buttons uses that same chain. Track Hide, local mute and solo are separate.

During MIDI recording, the original writes changes on tracks 1–15 as timed events. The complete group is saved in the Arrange entry when the take is committed. A cancelled take leaves both unchanged. If the arrangement changes during recording, the current entry takes precedence and the MIDI events are kept. Changes begin at the first tick the player has not already sent to the audio or MIDI output.

In **Cycle**, choose **Replace from input** to redo an ending. After a wrap, the first note, note release, ordinary controller, pitch bend or polyphonic pressure message cuts the unplayed part of the take. A silent lap keeps it. Input channels survive even on a fixed output. **Add a layer** uses those channel bits for layer numbers on fixed outputs.

The player closes each held attack at the cut on its own recorded channel. If two presses of the same key are still down, both get releases. The recording notice counts how many notes were clipped during the take. Undo restores your previous take. A physical device may already have received MIDI scheduled before the cut.

The Atari can send one release to the synth and save another channel in the song. It can even skip monitoring the next attack. The offline comparison replays those behaviors from measured service times. Live recording keeps the new attack audible and leaves transport keys out of the take.

**Record** starts with **Add a layer**. **Punch** has a separate setting that starts with **Replace from input**. These settings control successive passes of the incoming take. With either choice, Punch erases the original inside the open range. Player checks cover both Drop and Autodrop, locking the selector while recording and Undo after Stop.

For a MIDI pedal, use **MIDI Options → Flags → MIDI Key Remote**. Set **Drop pedal** to its controller number. **MIDI arrival** opens and closes the recording range at the input timestamps even when the browser handles a batch late. **Display polls** waits two browser frames and processes the last key and the last pedal press, in that order. Press Drop before the pickup to avoid losing the start. Choose **Apply Song Flags**. The timing preference lasts for this player session. Stop still takes priority, and a hidden tab handles incoming commands immediately. The emulator comparison uses actual Atari polls. The browser's frame rate cannot reproduce their precise spacing.

Type a pattern number from **1–99** on the number row. The second digit has a one-second window. With Arrange on, this lets you inspect another pattern while the arrangement plays. With Arrange off, you hear that pattern through the selected row’s mutes. A standalone **0** keeps its Start shortcut. Opening an empty pattern does not allocate tracks or write a cloud revision.

Use **Options → Keyboard macros** to inspect stored shortcuts, or press **Alt+Space** to record. Hold right Shift with a letter to choose a trigger. Enter the keys, press **Alt+Space** again and check the preview. Try **Down, O** for the next track and Solo. Choose **Event list** as the starting screen and record **E, M** to open Live faders from Events. Naming commands can initialize an empty track. **Shift+Backspace** and **Shift+N** name the track and pattern directly.

Saving a shortcut writes it to the song. **Save & enable** also enables its reviewed commands for this session on the selected screen. Reopening the song requires enabling it again. During Buffer recording, the note keys keep priority. A shortcut cannot synthesize keyboard or mouse input, call another macro or access files or devices. Unsupported actions remain available for inspection. Across 129 files, 9 had a total of 21 readable macros (64 keys, 168 pointer records and 30 waits). Three held unrecognized data, 57 had empty banks and 60 lacked a complete bank. All 129 reopened and reserialized without changing any bytes.

**Live faders** opens with **M** on the main screen. Select an empty track to choose a destination port, or use an existing track to overdub. Press **Space** to record at the cursor, or play the song first to record in time. **Save take** or **Enter** finishes recording. **Undo** swaps the last take. The source position follows the pattern, its delay and its loops. While the pattern is absent, movements can still be monitored but are left out of the take.

Link faders to move them together. **Store linked** saves just those channels in a snapshot. **Follow** shows recorded changes during playback without sending them twice. **Delete movements** removes the selected control on the selected channel, keeping any new moves in the current take. Live faders leave direct SysEx preview off.

**Recording with Quantize or Groove** uses the destination track’s timing and the current Quantize menu mode. During Cycle, the player retimes the new part when the position display moves backwards. Stop applies timing before merging with the old part. Choose **Musical Quantize II** to keep controller movements at the times you played them. **All** also snaps faders and program changes. In 3.21 that can add 128 file ticks before rounding.

**Buffer recording** remembers MIDI during playback. Play a controller or use **Shift+A–K**. Pick an empty track in the transport and use **Keep take** or **Shift+Enter** before Stop or the next loop. Undo restores the track. Stop or disable Buffer recording to clear it.

Device dumps are off by default. In a local song, enable system exclusive access in MIDI Settings and choose **Include SysEx**. Existing Thru settings still apply. Review the packet count before **Keep with SysEx**. Playback can send saved messages to hardware. Unchecking discards only the buffered packets. The local limit is 16,384 six-byte records, including payload extensions. The player discards whole events when full. Use Record for a single larger dump.

**Cue** or **Backslash** plays from the highlighted event. Drag across Cue to audition notes locally. Hold the right button and drag up or down for a temporary tempo. **L** toggles Catch. **O** solos the open track and **M** mutes it. If two chains play the same pattern, use the chain selector to choose which occurrence to follow.

In the event list, **Q** quantizes the current event to Snap and advances. Snap initially follows the file's display format. **Shift+Q** restores the offset stored in the file. Use **Undo** for an exact reversal since some offsets exceed the available bits. **Insert** adds a controller, **Shift+Insert** adds a note and **Delete** marks events for **Space** to remove. Closing cancels unconfirmed marks.

**Insert mode** (Shift+I) moves the rest of the source track along with a change to the selected file tick, including hidden records and note releases. **Pickup clock** (keypad /) uses the current pass of the monitored chain. **Display** can show positions relative to the song and any combination of MIDI event types. File ticks stay relative to the track.

**Shift+Esc** or the comment button attaches a searchable label to a MIDI event. Show the original MIDI fields through **Display** or **Shift+C** outside Matrix. Program comments also appear in [MIDI Map](device-setup.md#program-comments).

Within a gesture, Rust checks source identity and revision before committing to the track. Edits to an occurrence of a linked or looping note stay on its source.

The **Mouse** selector in Matrix starts in **Direct** mode. **Right-button repeat** alternates between placing and lifting while the mouse stays still. Move to another cell to continue drawing. **Atari mouse** keeps sampling as you drag. It can lift several notes, pick up a new length, velocity and channel, and move the view to the next event. Ctrl or Command with the right button gives two actions at the initial position. On a blank, a quick tap can leave the track unchanged. Release to keep the preview in one edit or press **Esc** to discard it and return to the initial view. The timer estimates the original redraw cost. Slow browser frames can change the result.

In **Atari mouse**, the whole key column counts, including two rows before and after the gate. Drag the body four pixels across for pitch or vertically for time. Press and hold the other button during that left drag to change both. Drag the tip to set the length. A left click samples the note without removing it. After a lift, resize or move, right-click on blank cells to reuse the channel, velocity and length. Each separate click has its own Undo. Changing the source or filter channel, leaving Atari mouse or receiving an unrelated revision clears the sample.

To change the lowest pitch or zoom in **Atari mouse**, click the value. Left raises it and right lowers it. Hold to repeat, or focus the field and press an arrow. The first and subsequent delays are estimates.

In **Velocity** with **Atari mouse**, the first click can select the note or the velocity field. Hold left for louder attacks or right for softer ones. Hold both to continue in steps of ten. Move between notes, release for one edit or press **Esc** to discard the stroke. Ctrl + click sets velocity to 1. A mouse in Direct or Right-button repeat, a finger and a pen all use a vertical drag. Alt-drag is also a shortcut in the other two mouse modes.

Drag the horizontal divider between the list and the Matrix on larger screens. Each list line occupies 16 rows. Focus the divider to use the up and down arrows, Home for the largest grid or End for just the keyboard. Double-click or press Enter for 144 rows.

**A** switches between Arrange and Pattern. In the event editor you can also use **Arrange** in the transport under **Tools** on narrow screens. The track stays open. Switching to Pattern plays the pattern being edited, even when Arrange has reached a different row. Finish recording or stop following an external clock before using this shortcut.

Use the keypad parentheses or **Page Up / Page Down** for a bar and hold Shift for 16 rows. **Shift+A** moves up an octave. The ISO key next to left Shift zooms out and its shifted form zooms in. **Z**, **Shift+Z** and **C** also work. Keyboard bindings saved in the song can take priority when enabled.

## Groove

Use **Edit → Compare backup** with a selected source track to check the same position in a local .SON. **Edit → Compare Undo track** checks the saved alternative within one file. When both versions contain the same events, **Download timing copy** takes the positions, order, displacements and two grid settings from the other version, preserving the name, routing and current Undo slot. The player leaves both originals alone.

**Timing command check** tries to reproduce one take from the other in both directions. The [two-way replay](../tools/oracle/321.md#replaying-timing-commands-in-both-directions) found the command in all 948 changed Quantize, Adaptive, Groove and Dynamic examples. In 98 of them a different command could make the same change. Two Humanize examples matched Fix. The individual trials agreed with 12,977 distinct Atari saves across three sets. Only one of 44 eligible archive pairs had any single-command match. Even matching every record cannot prove when a performance was recorded.

The [whole-file comparison](../tools/oracle/321.md#timing-from-a-second-take) matched all 858 eligible downloads from 1,032 timing edits and 26 from 93 archive tracks. After opening and saving all 395 distinct copies in Notator 3.21, we checked the target headers, 72,131 target records and the Undo slot. All matched byte for byte.

**Quantize → Preview quantize & capture → Grid → Off** compares the linked and independent readings of [stored timing offsets](../tools/oracle/321.md#reading-timing-memory). All six modes matched the program on 1,032 test saves and 93 archive tracks, for 6,750 comparisons. Different choices changed the attacks on 76 of the archive tracks. Where the file contains a second version, the comparison counts identical attacks in the Undo slot. It cannot establish the recording order or recover offsets overwritten by an edit. Previewing a correction also reports any positions that would differ from the current track if you immediately switched it off.

The [main screen controls](../tools/oracle/321.md#main-screen-timing-commands) matched 272 original input sequences. These include Quantize, Groove, Dynamic, Fix, repeated commands, and modifier clicks affecting muted and linked tracks. The web player adds a preview and an in-session Undo for the whole group. Timing changes are made to the stored events, so repeats play the new source.

The [full timing sweep](../tools/oracle/321.md) used the 122 eligible files from 129 originals. Each pass exercised 7,425 tracks with 536,872 note attacks.

| Operation | Settings | Matching track images |
| --- | ---: | ---: |
| Adaptive | 8 | 59,400 |
| Preset grooves | 18 | 133,650 |
| Six quantization modes on ten grids | 60 | 445,500 |
| User groove slots | 16 | 118,800 |
| Dynamic slots | 16 | 118,800 |
| **Total** | **118** | **876,150** |

These are repeated operations on the same inputs. The user and Dynamic passes build templates from the music in each file and include edits to the template itself. On one source a comment made 3.21 stop before saving. For that template the comparison uses a separate copy of the notes and keeps the original comments in the target. Rust also handles the [original input](re/06-quantize-groove.md#user-grooves-on-written-parts). Reapplying saved settings also matched 369 Adaptive edits and 72 groove edits on the original program. A separate historical test asks if a song still contains the result of its last recorded Adaptive operation. It reconstructed 1,572 of 1,688 displaced attacks. Edits made after quantizing can change that result even in the original program. The historical ratio does not measure implementation coverage.

**Quantize → Groove Design / User Grooves** checks a source before you take it to an Atari. The warning offers a [clean copy](../tools/oracle/321.md#malformed-template-loops) with a separate muted grid and the original score. Both saves matched 3.21 for all 64 generated scenarios. All 46 edits using 23 templates from the collection also matched. The guard skips nonadvancing annotations and ends the grid on a nonpositive loop.

In [Cycle Replace with timing correction](../tools/oracle/321.md#cycle-replace-with-timing-correction), the cut keeps the notes that precede it **after** any live Quantize or Groove change. To keep a pickup at exactly the played time, apply the correction after recording. Using the Atari service times, all 112 tracks, 862 attacks and 866 releases matched. In four cases live recording deliberately closes a note once on its own channel where the original also saves a release on another channel.

## Score

The [print comparison](re/score-image.md) reads real GEM images. The rhythm tests checked 1,832 bars with 4,783 noteheads and 2,070 dots. The staff tests covered 598 pages with 1,132 staves, 1,713 closing barline positions and 6,817 stem positions. On 231 of those pages the web artwork also passed a raster check of 1,020 accidentals on notes and in key signatures, 1,848 stems and 462 barlines. The full set includes 54 pages beyond page one and the [clipping on narrow sheets](../tools/oracle/321.md#staff-and-continuation-positions). Separate runs cover 30 key signatures, enharmonic shifts, chord roots, guitar grids, note signs, part formats, joined staves, pickup bars and bar continuations. These assertions cover particular positions, counts and stored fields. On sheets too narrow for even a beat, the web layout always advances to avoid repeatedly printing the same material.

The [unbeamed stem tests](../tools/oracle/321.md#unbeamed-stems-and-full-page-comparisons) cover five staff spacings, notes as short as a 64th, ledger lines and large pitch changes. The whole-page comparisons include two narrow layouts where 3.21 repeated notes. Both now pass with **IMG → Match the 3.21 narrow page**, along with [58 additional sheets](../tools/oracle/321.md#narrow-sheets). A repeated beat can cut off later music. Normal layout still advances through the passage once.

The [beam comparison](../tools/oracle/321.md#beams-seconds-and-dots) covers 554 printed pages with different resolutions, staff sizes, slope settings, dotted rhythms, stacked chords and manual overrides. The player follows the next-note link stored by the original and moves the displaced heads and their ledger lines together. The comparison includes full sheets and has separate checks for individual beam calculations.

The [clef and meter comparison](../tools/oracle/321.md#clefs-and-time-signatures) uses 408 additional pages. The score draws all eight clefs, numeric signatures, common time and cut time with scalable outlines. Parts of different sizes share one opening meter column. The check measures the shapes independently of the staff lines. It also reports differences on the rest of each page.

The [rest and tie tests](../tools/oracle/321.md#rests-compound-pulses-and-ties) checked 812 more pages. They cover manual rests, dotted rhythms, compound meters, chord ties and notes crossing a system break. With the optional 3.21 print mark, every ink dot on all 812 pages was within four printer dots of ink on the other sheet, in both directions.

To match an old printout, choose **IMG → Match the 3.21 end bracket** on [eligible parts](re/score-image.md#the-extra-3-at-the-end-of-a-part). On 72 pages the original printed an extra 3 and bracket below a single bar. The option starts off. It leaves the score, song data and playback alone.

The [display grid comparison](../tools/oracle/321.md#triplet-meters-and-end-marks) now passes on five formerly different prints and 137 more pages, including carried columns, short ties and silent second bars. When a step is longer than a bar, the normal score preserves each downbeat. Matching an archival print can hide the last bar, so IMG warns before applying it. Individual printer strips on three-bar parts with changing pitches can differ even between identical Atari runs.

Use **IMG / PDF → Compare .IMG…** to check the current sheet against a local monochrome print. The [split bracket tests](../tools/oracle/321.md#printer-strips-and-the-off-page-stem) compare 162 original pages in both directions. Using the final stem put all ink within four dots on 88 pages. Replaying 2,520 sampled inputs met that tolerance on all 162. Selecting **Match original .IMG** also met it on all 162 using only the saved print to choose the bracket positions. The placement can vary with a temporary word outside the song. All 162 reference files decoded and encoded again byte for byte. A new drawing can still have small differences at individual dots.

The [tuplet and accidental comparison](../tools/oracle/321.md#tuplet-groups-and-accidentals) covers 470 pages of explicit and inferred groups, plus 132 pages of key signatures and signs. The score retains authored rests, interrupts beams at gaps and keeps the performed attack separate from its written column. The tests include groups of 2 to 15, miniature staves, vocal mode and hidden or repositioned numbers.

The [notehead comparison](../tools/oracle/321.md#ordinary-miniature-and-hidden-heads) covers 264 pages, all fourteen styles and both stem directions. The Shaded head stays visible while editing. Printing it leaves the stem, or an empty position for a whole note. Miniature Size uses the next smaller available note size.

The [slur and line comparison](re/score-image.md#slurs-and-lines) covers 183 marked sheets and 72 additional short continuations at three printer resolutions. Isolated marks on 193 of the 255 sheets matched dot for dot. **IMG → Match the 3.21 slur** reproduces signed word wraparound, including the previously different 845 dots. The normal score keeps the curve within the phrase.

The [partbox comparison](../tools/oracle/321.md#independent-music-signs) uses 130 sheets for dynamics, accents, directions and ornaments. All 463 visible signs were within two printer dots of their measured bounds. The symbol picker shows the same vector signs as the score. It also keeps named controls for keyboard entry.

[Guitar grids, arpeggios, tempo marks, grace notes, chord names, lyrics and text](../tools/oracle/321.md#compound-signs-and-lyric-spacing) were checked separately on 156 sheets. Of 564 visible marks, 443 matched all four edges exactly and the rest were within two dots.

The [GDOS comparison](../tools/oracle/321.md#gdos-lettering) checks the actual exposed ink. On 198 marked pages, 91 matched exactly and all stayed within four dots. It covers two local font families, the three built-in slots, the five scales, 72/180/300 dpi, five text anchors, chord settings and lyrics. Lettering outside these samples can differ. In **IMG** the optional 3.21 font reduction can lose strokes as it did on the original.

Use the original printer adaptation and local font files when comparing stored sizes. **IMG / PDF** can save a [PDF at the selected printer size](re/score-image.md#pdf-page-size). Its six Atari-size test pages rendered dot for dot in two readers. Select 100% when printing. A physical printer can still scale the result or clip the margins.

Choose **IMG / PDF → Song printer** for a [parallel printer adaptation](re/score-image.md#parallel-printers) or [SLM laser frame](re/score-image.md#slm-laser-frames). All [136 sample pages](../tools/oracle/321.md#parallel-printer-pages) matched within four dots in both directions using the original draft settings. **Compare print…** also opens [multi-page .PRN and .BIN jobs](../tools/oracle/321.md#multi-page-printer-jobs). Use **Capture page** to compare a different archived sheet. All 148 pages from 65 additional jobs matched within four dots, including two manual-feed profiles. The player recognizes the pitch for all 68 profiles and allows manual settings. Draft reduction and overlapping rows on the SMM804 are optional. Five additional PDF masks kept every dot at the selected horizontal and vertical resolutions. Physical margins and paper feed still depend on the printer.

[Repeat signs and multibar rests](../tools/oracle/321.md#repeats-and-multibar-rests) matched the positions of all 294 closing rules and the visible bounds of all 99 signs and 63 counts on 102 pages.

## Hardware

[Handshake editing](../tools/oracle/321.md#handshake-edits-and-the-reply-count) matched 152 changed tracks and 18 presses at a limit. Another 26 short clicks made no edit on the Atari. Longer presses worked in those cases. Across 32 captures the player matched all 800 bytes and 64 wait points. **Edit wait** changes the command and stored value in one Undo step.

The [stored packet comparison](../tools/oracle/321.md#packet-storage-and-byte-edits) matched 6,912 bytes and 576 waits in 288 Atari transfers, plus 192 event list saves. Press **E** for the first two bytes or expand **Packet storage** in the bulk editor to inspect unusual layouts. Same-length edits keep markers and padding. Counts outside 1–6 block that track’s dump until repaired.

In **SysEx Bulk Dump Editor**, [3.21 packet framing](../tools/oracle/321.md#three-packet-chains) shows how the sequencer reads past a saved tick, continues a message or leaves it open. All 216 three-packet sequences matched 4,848 bytes and 288 wait points. Review warnings to find a missing ending or one of the 144 cases where a short packet caused the wait to be skipped.

Under **MIDI → Studio check → MIDI clock**, choose an input already assigned in MIDI Settings. The [meter comparison](../tools/oracle/321.md#studio-check) replayed 5,585,901 recorded Atari pulses. Tempo, timestamp grouping and long intervals can help diagnose sync trouble on your own setup. The meter sends no test traffic. Existing Thru and transport routes remain active.

The [64-fader comparison](../tools/oracle/321.md#midi-mixer-and-cycle-chase) matched 9,539 proprietary mixer messages on port A, including muted level changes and restores. **Notator 3.21** Cycle timing retains the previous pass’s mix on a rewind. A manual locate restores earlier settings. The first position, program, volume and fader messages now share the paced output with Continue and the first notes. Hardware response remains unmeasured.

The [bulk dump comparison](../tools/oracle/321.md#bulk-dump-replies) replayed 62 cases twice on the emulated ST. Each run matched the reconstructed bytes of 166 complete packets. Adding 44 [chained and interrupted transfers](../tools/oracle/321.md#chained-and-interrupted-transfers) brought the comparison to 3,078 outgoing bytes and 188 wait or discard points, including short and incomplete messages. Simulated duplex streams checked 128 successful transfers, 28 with pauses inside a packet. [Check replies offline](device-setup.md#check-replies-offline) shows original processing positions and the web stopping point. A live transfer stops on a missing reply and keeps other tracks moving. The original can stall and continue sending.

**Compare transfer bytes** shows the original output, the web preflight and an optional local capture side by side. The [track end tests](../tools/oracle/321.md#track-ends-and-outgoing-bytes) matched 300 bytes in 36 more captures. On the web, all 18 missing continuations were blocked and all 18 restarts retained only the complete packet. The original could send data from a track end or an extra F7. Those differences are visible offline.

**Test reply bytes** accepts one line of hex per wait. In [140 additional captures](../tools/oracle/321.md#which-reply-bytes-count), the check matched 464 counted bytes, 76 discards and 68 timeouts. F7 ends SysEx and does not count toward a byte wait. The live queue also stopped on 28 interrupted messages where 3.21 released the EOX wait without F7.

**Keep ST input status between replies** carries the last status across lines from one device. In [88 more captures](../tools/oracle/321.md#input-status-between-device-replies) it matched all 30 timeouts. Resetting the input after each reply led to 18 extra timeouts.

**Review 3.21 replies** can pause a manual serial send from a local song. Choose **Stop transfer** or **Continue once** at each exception. **Continue automatically for this send** follows the Atari through all waits on a complete sequence. It can overwrite device memory even after a reply fails. See the [serial instructions](device-setup.md#review-a-reply-on-a-dedicated-serial-adapter) before connecting a device.

In [324 recordings replayed through a simulated serial adapter](../tools/oracle/321.md#reviewing-serial-replies), both manual and automatic continuation reproduced all 6,084 bytes with early and late write acknowledgments. Stopping at the 238 exceptions closed 22 unfinished packets. Standard sends still stop on timeout.

Use **M → Name** to change a channel label for a specific port. All [96 names](../tools/oracle/321.md#midi-port-labels) were checked against 3.21. Auto Map considers labels on ports that play notes. [MIDI Map](device-setup.md#port-assignments) keeps the six sets of sixteen channels separate through playback, live input, cueing and studio export. The 129 archived songs exercise single-port output. An additional generated song plays six instruments at once on A1 through F1. Tests check its program changes, bank selection, attacks, releases, chase, kit routing, volume, pan and reset with simulated devices.

[Device setup](device-setup.md) distinguishes recorded bytes, matched patches and inferred sounds. The implementation covers selected Korg M1, Kawai K1/K1m, Alesis HR-16/16B, Roland U-20/U-220 and Sound Canvas data. A program number alone cannot identify the contents of a user's rewritable bank. The browser uses General MIDI instruments, layers, splits, rhythm assignments and effects where the data supports them.

[Korg M1 playback](../tools/oracle/321.md#m1-bank-playback) matched all 6,528 messages and 43,264 clock pulses across two sets of 128 Atari runs. Audition either oscillator in **Browse saved sounds** and inspect [pitch, filter, aftertouch and modulation](device-setup.md#a-held-m1-note-changes-sound). Separate tests check the audio response using known tones. The local renderer uses approximate GM sounds.

[Eight larger M1 setups](../tools/oracle/321.md#m1-full-dumps-and-overloaded-playback) matched six uninterrupted runs and reproduced two overloads with **Compare Atari jump**. In both overloads 3.21 skipped a mode message. Normal playback keeps the complete bank and mode change.

[Sound Canvas playback](../tools/oracle/321.md#sound-canvas-bank-playback) matched all 6,784 scheduled messages and 21,632 clock pulses across 128 Atari runs. The editor also recognized 528 GS messages in 784 packets and correctly flagged a changed checksum in each message.

**Layer K1 sources** plays individual waves with their own tuning, delay and envelope. The [K1 MIDI comparison](../tools/oracle/321.md#k1-bank-playback) matched 4,410 scheduled messages including 618 packets, plus 32,448 clocks across 192 Atari runs. Offline tests rendered all 134 parts in each preview mode. Hardware sound remains approximate.

Use **MIDI Map → Device setup** to inspect the source. For example, the tested DEADNITE file contains setup program changes and no embedded patch bank. Choose [Load a local sound bank](device-setup.md#using-another-file-as-a-sound-bank) to compare a separate SON, MIDI or SysEx backup. A candidate HR-16 kit can show how many active keys have pads and how many mapped sounds agree with unambiguous track names. The fixed M1 audition handles stacked parts and both oscillators. These are listening approximations. Local patch changes preserve queued attacks and leave the MIDI output running.

The [offline listening tests](../tools/oracle/321.md#offline-sound-canvas-listening-checks) measure signal output, pitch, levels and routing. The [clock](../tools/oracle/321.md), [timecode](../tools/oracle/321.md#sync-reference-fittime-and-midi-time-code), [tape sync](../tools/oracle/321.md#tape-sync-and-ltc-stripes) and [Human Touch](../tools/oracle/321.md#human-touch) tests use captured or generated input. Hardware validation still requires the actual interfaces, peripherals and banks.

For Roland U-20 and U-220, select a timbre to hear velocity switches, blends, detune and lower octaves. Parts can independently follow volume, pan and hold. [128 sequencer runs](../tools/oracle/321.md#u-20-bank-playback) matched all 6,568 messages and 21,632 clock pulses. Separate offline renders checked the local response of all 128 internal tones. The samples and envelope times are approximations.

An HR-16 pattern supplies its saved tuning, level and pan. The local player keeps pad identity when a kit moves a sound. Two pads can play the same sample independently, the three hats interrupt each other and Crash alternates voices. The [3.21 comparison](../tools/oracle/321.md#hr-16-bank-playback) checks the outgoing messages separately from the [estimated pitch and samples](device-setup.md#alesis-hr-16-and-hr-16b-memory).

## Repeating the checks

Run these from the repository root after installing dependencies.

```sh
cargo test --locked --manifest-path crates/son-parser/Cargo.toml --all-features
npm test
npm run lint
npm run build
```

[Rebuild the WebAssembly package](../README.md#-round-trip-serialization) after a Rust change. The public tests use generated songs, bundled demos and saved reference fingerprints. The [capture guide](../tools/oracle/321.md) describes the additional local tests. The Atari software, ROMs, user songs, recovered disk material, device banks and raw captures stay out of the published reference data.
