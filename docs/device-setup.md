# Reading vintage MIDI setups

`analyzeDeviceSetup(song)` in [device-setup.ts](../lib/midi/device-setup.ts) inspects each stored track once, including lead-ins and patterns outside the current selection. It returns summaries and suggestions. It never sends MIDI or returns a byte dump. The player decides whether to apply any suggestion.

Channels and program values in the API are zero-based. Evidence displays channels 1–16 and the original MIDI Program Change (PC) byte 0–127. A device ID addresses a unit. Each part can have a different receive channel.

- **Name** means a recognizable device label on a track containing a Program Change. The message supplies the channel and number. The label supplies the hardware hint.
- **SysEx** means a recognized message header. Unsupported formats can establish a manufacturer only. **Both** combines SysEx with a matching labeled PC.
- **High** indicates a decoded rhythm assignment or bank-zero GS part. **Medium** covers instrument-family approximations, GS defaults, labeled HR-16 selections and muted or filtered setup backups. **Low** describes patch information without a reliable GM assignment. Conflicting assignments retain their evidence and lose their static suggestion.

## Port assignments

In **MIDI Map**, choose **A** through **F** to review the channels on one output. The numbers beside the letters count active assignments, including program-only parts. **Auto Map all** scans the song and skips manual choices. Use **↶** to release one choice, or **Reset all** to restore the original programs, mixer defaults and GM drum channels. **Apply** uses the new settings for the session.

For example, a kick on A1 can play a drum kit while B1 plays bass and C1 plays brass. The opening suggestion preserves explicit programs, including piano 0. A program that selects a drum machine pattern can identify percussion. For external GM playback and studio MIDI export, the kit goes to channel 10 on port A. A melody on A10 may move to a free channel on A. B10 stays independent. If no channel is available, the automatic opening suggestion skips the melody and the detailed editor warns before applying it.

To hear independent sounds on hardware, select separate MIDI outputs or different destination channels. If two ports send to the same device on the same channel, the device receives one stream of patch and mixer changes. MIDI Map and playback warn about this overlap. The local player keeps six separate mixers. Ordered port export and the source song keep the original messages.

Rust and WebAssembly return 96 source entries for each of the four playback arrays. Index a source as `port * 16 + channel`, both zero-based. Each destination is a channel in 0–15 on that source port. Legacy 16-entry export maps still apply to every port.

## Program comments

The event list decodes attached program names from the song. **MIDI Map → Device setup** shows these next to the original program numbers. In **E**, click the comment icon next to a program change to add a name. The label stays with the MIDI message in a saved song.

**Auto Map** can use a clear comment such as “Slap Bass” on a single program feeding notes on the same output. Unknown or conflicting names, muted setup tracks and changing programs require review. A decoded patch takes priority. The opening prompt continues to preserve explicit MIDI programs. Use the full map editor to review suggestions before applying them.

## What DEADNITE contains

The checked-in [DEADNITE fixture](../crates/son-parser/tests/fixtures/DEADNITE.SON) has zero SysEx events. Pattern 16 sends PC 8 on channel 9 (HR-16), PC 2 on channel 11 (U-20) and PC 108 on channel 16 (K1). Pattern 12 repeats PC 108. A K1 in normal mode interprets 108 as Multi B-5. The contents of that programmable slot and the U-20's selected sounds require more information. The HR-16 label supports drums, corroborated by the kick and snare tracks on channel 9.

## Using another file as a sound bank

Open **MIDI Map → Load a local sound bank** and choose a `.SON` backup, a Standard MIDI file, or a set of complete `.syx` files together (up to 2 MB). You can leave the song open. The picker reads the backup in a separate document on this device. It never uploads or transmits it. Full memory dumps can replace a real instrument's memory if sent to hardware. Keep them private.

1. A single, unambiguous setup label and program can suggest a starting slot, port and channel. Review the suggested slot in the bank. Its program number alone cannot identify the original voices.
2. Preview the sound in the built-in synth. For an HR-16, **Hear pads** auditions the trigger assignments. **Preview** plays the drum machine pattern itself, with the tempo from its own memory.
3. Select the destination port and channel. Choose **Stage** and then **Apply**. A fixed local bank can coexist with a different part on the same channel of another port. The listening patch ends when the song is closed or reset.
4. A local patch leaves the MIDI routing and existing GM export choices intact. If you also change the GM route, program or mixer, that separate choice affects MIDI. Use **Reset all** and **Apply** for the original assignments.

A change confined to local patches keeps the clock running. Notes already scheduled through the audio buffer finish under the previous sound. The next unscheduled attack uses the new patch. A note released after a change still finds the original voice even if a drum kit has taken its place.

## Implemented formats and references

[device-dumps.ts](../lib/midi/device-dumps.ts) checks complete MIDI framing and seven-bit payloads. The [MIDI Association manufacturer registry](https://midi.org/wp-content/uploads/2024/05/SysEx-IDs-May-8-2024.html) identifies one-byte and extended vendor IDs.

- **Alesis HR-16** — Full banks, songs, patterns and kit selections are described below. The prefix alone can identify trigger assignments, even when an old backup lacks the full directory.
- **Kawai K1 / K1m** — Single and Multi dumps, full banks and manually loaded companion files are described below.
- **Roland U-20 / U-220** — Model 2B DT1 temporary and stored sound patches, timbres, rhythm setups and separate bank files are described below.
- **Roland GS / Sound Canvas** — The [SC-55 implementation](https://cdn.roland.com/assets/media/pdf/SC-55_OM.pdf#page=77) defines model `42`, Data Set 1, the seven-bit address-plus-data checksum and individual settings at `40 1n 00`, `02` and `15`. The [SC-55ST bulk map](https://cdn.roland.com/assets/media/pdf/SC-55ST_OM.pdf#page=39) and [SC-55 bulk analysis](https://sites.google.com/site/yyagisite/material/sc55bulk) describe the later `48 01 10` layout. Each complete part has 224 nibbles, high first. Decode bank, program, receive channel and rhythm mode. Bank-zero melodic patches follow GM numbering. Recognized variations use local GM approximations. Unknown slots stay informational. Each `49` map has 1,816 nibbles containing seven matrices and a kit name. Read keys 27–88 only from a complete, consistent map. The [GS bulk layout used by Recomposer converters](https://github.com/ValleyBell/MidiConverters/blob/master/rcp2mid.c#L2039-L2091) also documents the per-part level, pan, key range and modulation offsets.

Inspection is bounded to 1,024 SysEx messages, 64 KiB per message and 2 MiB total. Roland fragments are joined within one track and unit. Partial, conflicting or unsupported data never supplies missing bulk fields. Legacy device layouts and complete synthesis or effects settings are outside this reader. The Rust reader joins adjacent P_USER 126 continuations before analysis.

Run `node --test tests/device-setup.test.cjs`. The Rust regression in `crates/son-parser/tests/rmg_sysex.rs` covers both lead bytes, final-record marker removal and zero checksums.

## Alesis HR-16 and HR-16B memory

In the channel map, open **Device setup → Browse kits, patterns and drum songs**. Choose a pattern, listen to individual pads, or audition a stored song. Click a numbered song step to see its pattern. The preview plays one pass with the stored tempo changes through an isolated browser synth. It never runs the drum machine in parallel with the arrangement. **Save MIDI** writes a separate format-0 file at 96 PPQN with original trigger keys, one-clock gates and eight velocity bands. Omni exports use channel 10. Reimport this MIDI file to edit the hits. Empty songs, missing patterns and damaged entries show a reason when export is unavailable.

The [service manual, section 11](https://www.synfo.nl/servicemanuals/Alesis/ALESIS_HR-16_HR-16B_SERVICE_MANUAL.pdf#page=29) describes seven-bit MSB-first packing, the trigger table, mixed-endian addresses, settings and sequence records. The Rust reader checks the memory signature, free-space sum and consecutive directory boundaries before decoding any records. The next pointer bounds each record independently. A bad length, invalid voice, corrupt BCD or missing terminator isolates that entry. Real early images often store a beat number one greater than the duration. The accumulated 96-PPQN wait bytes determine the loop point. The inspector shows both values when they differ.

A single matching bank can supply a kit even if it is parked outside the active arrangement. Only scheduled, unmuted selections count. Command 01 distinguishes patterns from songs. A [program change](https://www.smemmusic.ch/sites/default/files/2025-10/alesis-hr16_hr16b_mmt8_manual.pdf#page=26) depends on the front-panel mode, so a matching pattern is labeled likely. Competing banks, ambiguous song slots, multiple changes, disabled triggers, Omni and Manual Voice/Tune/Mix block pattern-specific overrides. A shared trigger key stays unchanged in the song. Internal pattern audition addresses each pad separately.

You can use a single pattern as a fixed kit on one local channel. The review counts distinct played keys in the active patterns, including pickups. It excludes muted slots and notes beyond the source loop. Shared triggers, unknown assignments and unmatched keys keep their original GM drum keys. A separate check compares the sound family on each mapped key with specific percussion track names, excluding unclear or contradictory labels. This is a listening aid. Front-panel state and different ROMs can still change the sound.

The RAM has no PCM samples. Suggestions approximate the [original voice order](https://www.matrixsynth.com/2011/04/alesis-hr-16-custom-sounds-eproms-linn.html) with GM sounds, pad levels and pan. Without a version string the kick, snare, hats, ride and crash positions must all match that layout. Identified B units and unrecognized layouts use pad roles. Replacement ROMs, hardware tuning, output pairs and analog dynamics can sound different. The source dump and original trigger notes stay intact.

The browser follows the [HR-16 pad allocation](https://manuals.plus/m/d8234acf52b6ac148afaa8b8a87167beed4d1edf258781a7c2e5e5ea02d82770.pdf#page=5) for named pads. Closed, Mid and Open Hat interrupt one another. Hit Crash three times and the third takes the first voice back. The other twelve pads retrigger independently. Swap the sounds and the rules stay with the pads. A pattern change keeps that relationship during a song preview. Separate MIDI ports and channels keep separate kits.

The [service manual’s pitch field](https://audioschematics.dk/wp-content/uploads/media/manuals/instruments/ALESIS-HR-16-Service-Manual.pdf#page=32) has 32 settings from −16 through +15. The estimate spreads the documented octave and a half evenly between those endpoints with zero unchanged. The browser pitches the sample itself, so tuning a snare never selects the adjacent drum. Both output pairs feed one stereo preview. External MIDI keeps the original keys and tuning bytes.

## Recover block lengths with a recording

If a local song has invalid SysEx counts, select its track and open **MIDI → SysEx Bulk Dump Editor → Match MIDI capture…**. Use a known good recording of that entire track, in order, with no other SysEx traffic. Choose a raw `.syx` or `.bin` file, or a timestamped Hatari MIDI `.txt` log up to 4 MiB. Clock bytes can interrupt a message. In a log, notes between messages are fine too.

This [comparison](../tools/oracle/321.md#comparing-counts-with-a-capture) also works for manufacturers without a supported checksum. It never takes new data bytes from the recording. If several lengths fit the same bytes, select **Compare local backup…** and use a matching .SON or .BON. A recording cannot verify the original delays, flags or contents of unused storage. Keep the original and check a downloaded copy with MIDI output off.

## Kawai K1 and K1m

When the **SysEx Bulk Dump Editor** reports an invalid byte count, use **Check block lengths** on a local copy. The player can check one complete Single, one Multi, or a complete bank. It requires the exact message size and a separate checksum for every program, even across a wait. If more than one set of lengths fits, use **Compare local backup…**. [Recovery tests](../tools/oracle/321.md#recovering-damaged-sysex-counts) cover count errors with the other bytes intact. Keep the original file and check any proposed copy with MIDI output disabled.

Use **MIDI Map → Device setup** for embedded sounds. **Load a local sound bank** opens a separate `.SON`, `.syx` or `.mid` in a temporary document. Search by slot or name, follow a section to its Single, and audition the GM approximations. The player shows which channels a Multi actually uses. You can retarget a single-channel sound. Stage the channels you want and choose **Apply**. These local sounds last for this listening session. They preserve the source .SON, MIDI program numbers and hardware output.

The [Kawai MIDI implementation](https://phmodular.com/wp-content/uploads/downloads/K1%20Wave.PDF#page=11) specifies the header, per-patch checksum, 256-wave index and program aliases. The [factory MIDI download](https://www.kawai.co.uk/support/downloadcenter/k1/) confirms the parameter-major order of the eight sections, also documented in [Edisyn](https://github.com/eclab/edisyn/blob/master/edisyn/synth/kawaik1/KawaiK1Multi.java#L328-L366). The reader checks each of the 32 checksums in a block individually. Internal and card memory are kept separate. In Normal mode a single unambiguous program on the matching channel can identify a patch. Section, Link and Off settings depend on the receiving instrument, as described in the [owner’s manual](https://www2.kawai.co.jp/download_demo/product/ep/manual/K1_198804.pdf#page=45). A separate bank file only suggests a matching number, even for DEADNITE.

Each playable Multi section gets its own key and velocity range, pan, level, tuning, transpose and voice limit. Preview uses 64 as a soft/loud boundary. [Poly 1, Poly 2 and Solo](https://www.manualslib.com/manual/4047492/Kawai-K1.html?page=23) control how repeated notes interact. Poly 1 replaces an earlier strike on the same key. Poly 2 allows both to ring. Solo returns to the previous held key by starting a fresh sample. The pitch wheel uses the Single’s bend range. The browser budgets voices per layer. It does not emulate global voice stealing between sections.

Percussion pairs use [the measured curve 5 split](https://www.nilsschneider.de/wp/2020/06/18/kawai-k1-ampmod-velocity-key-scaling-vibrato-autobend/). Percussion patches can trigger more than one timed hit per key. The player preserves separate hits on the same drum, scales each by its source level and cancels pending hits on early release, subject to the pedal. The source table shows the raw [envelope parameters](https://www2.kawai.co.jp/download_demo/product/ep/manual/K1_198804.pdf#page=29). The named preview sounds show the estimated delays in milliseconds.

For factory Single A-8, *1 Key Beat*, the kick, hat, snare and second hat use delays 0, 39, 55 and 61. Measurements of the [SynthMania K1m demo](https://www.synthmania.com/k1m.htm) put these attacks at approximately 0, 226, 480 and 703 ms from the kick. The player interpolates between these points and uses a logarithmic tail to the [reported 15-second maximum](https://www.muzines.co.uk/articles/kawai-k1-synthesizer/3541). These are audible attack estimates for the example, including its attack envelopes. They are not a calibrated delay table for all K1 patches.

**Layer K1 sources** gives each unmuted source a separate sound, delay, pitch and envelope. Use the channel button to hear the combination or select one source to hear it alone. **Use on Ch** stages the whole part. **Apply** changes only local playback. The default compact sound still uses the name and dominant wave family for melodic patches.

The [frequency window](https://www2.kawai.co.jp/download_demo/product/ep/manual/K1_198804.pdf#page=25) and [Multi tuning](https://www2.kawai.co.jp/download_demo/product/ep/manual/K1_198804.pdf#page=38) specify 50 units per semitone. The browser uses two cents per unit. A fixed source key of 84 plays MIDI 60 because that window starts two octaves below the MIDI zone table. The [wave chart](https://analogpolyphonic.com/public/files/kawai-k1k1m-wave-list.pdf#page=2) identifies the first 12 harmonics and the 16th at wave 13. The preview generates those sines, noise and [26 harmonic shapes](../tools/oracle/321.md#k1-basic-waves) for waves 14–39, then uses individual GM sounds for other mapped waves. Saw 1–19 and Square 1–5 each have a separate harmonic balance. Web Audio limits the upper harmonics as pitch rises. The [K1 changes some waveforms with pitch](https://www.nilsschneider.de/wp/2020/06/11/kawai-k1-why-i-recorded-all-waveforms-again/) in ways that this model does not reproduce. The eight Omnibus loops are omitted. The browser does not include original samples, or reverse playback.

**AM S2 → S1** means that Source 2 varies the amplitude of Source 1. The second pair works the same way with S4 and S3. REV swaps their roles. See the [K1 AM diagram](https://www2.kawai.co.jp/download_demo/product/ep/manual/K1_198804.pdf#page=27) and the [MIDI parameter table](https://analogpolyphonic.com/public/files/kawai-k1k1m-wave-list.pdf#page=14). Try **Layer K1 sources** on factory Single C-3, **AnalogBras**, where S1 modulates S2. Tap a source to hear its unmodulated sound. Play the channel to hear it in the patch. An absent or muted partner leaves the remaining source audible.

The browser estimates AM by multiplying the carrier by one plus the modulating signal. The modulator’s level, envelope and playing dynamics control the depth. A short envelope lets the carrier ring on by itself. [Offline tests](../tools/oracle/321.md#k1-source-pairs) check the sidebands, release behavior and both directions. The instrument’s exact gain law, distortion and sample content remain unverified.

The local renderer estimates the [envelope](https://www2.kawai.co.jp/download_demo/product/ep/manual/K1_198804.pdf#page=29) with a smooth logarithmic time scale up to the [measured K1m decay maximum](https://www.nilsschneider.de/wp/2020/05/31/kawai-k1-analyzing-envelope-decay-release-level-velocity-using-tools/). It limits release tails to eight seconds. Short samples can finish earlier. Velocity and key curves are approximate. Overlapping sources share headroom within a Single.

All 64 Singles and 32 Multis produced playable parts in both modes. The [Atari playback test](../tools/oracle/321.md#k1-bank-playback) compared the MIDI data from the two sequencers at both file resolutions. No physical K1 was involved.

## Roland U-20 and U-220

Open the MIDI channel map and expand **Load a local sound bank**. Choose one SON or MIDI file or select multiple related .syx files from the same backup together. Search by slot, patch name or PCM card. A sound patch displays six melodic parts and the rhythm part. Timbres and rhythms can also be assigned separately. Preview or stage individual channels on the desired port, then choose **Apply**. A partial assignment leaves unresolved voices silent. The group button includes only complete parts.

The [Rust DT1 reader](../crates/son-parser/src/roland_u20.rs) implements the [Roland bulk map, tables 1 and 4–10](https://device.report/m/e5625a74328f601d13279060262b8fc3273786ba6b9c18d85c6e45c89828cb97.pdf#page=187). It verifies each checksum and uses the original 7-bit address, independent of packet order. Low nibbles arrive first. Stored sound patches span areas 03 and 04. Temporary timbres use a separate page per part. Overlapping writes must agree. The reader keeps tracks, ports and device IDs separate. It recognizes internal and card locations in instrument bulk messages. Raw RAM card images, keyboard patches, live parameter edits and mode changes remain outside the renderer.

DEADNITE’s PC 2 can suggest I-13 or I-A13 for review. Selecting a sound patch depends on the [instrument’s sound control channel](https://support.roland.com/hc/en-us/articles/201924049-U-20-Changing-Patches-by-sending-MIDI-Program-Changes). A bank write by itself makes no selection. The automatic suggestion requires a temporary sound patch or an unambiguous later selection of a complete slot. Multiple changes, loops, incomplete writes or uncertain timbre changes call for review.

In **Browse sounds and part routing**, check each part’s channel, key range and velocity limits. **Receives** tells you which parts follow volume (CC7), pan (CC10) and hold (CC64). Two parts on one channel can respond differently. A received level or pan replaces the saved part value where enabled. The local mixer still works on both. Rhythm uses the volume and hold switches. A key can select another PCM note and mute a specific key in one direction. See [the receive settings](https://device.report/m/e5625a74328f601d13279060262b8fc3273786ba6b9c18d85c6e45c89828cb97.pdf#page=108).

Choose a timbre to inspect its response to velocity and channel pressure, plus attack, decay, sustain and release. A dash means that the backup supplies no usable value. Zero is a valid neutral setting. The [reader](../crates/son-parser/src/roland_u20.rs) reads the two sensitivity nibbles separately, as in [Edisyn’s decoder](https://github.com/eclab/edisyn/blob/master/edisyn/synth/rolandu220/RolandU220Timbre.java#L910-L929). The envelope settings are [relative to the tone](https://device.report/m/e5625a74328f601d13279060262b8fc3273786ba6b9c18d85c6e45c89828cb97.pdf#page=64). Higher rate values shorten attack, decay and release. A higher sustain value increases level.

The [local renderer](../lib/midi/u20-voice.ts) maps all 128 internal tones. The [Roland tone list](https://device.report/m/e5625a74328f601d13279060262b8fc3273786ba6b9c18d85c6e45c89828cb97.pdf#page=168) identifies 25 with detune, six with a lower octave, six with a switch at velocity 100 and nine with a velocity mix. Try the same key at 99 and 100 to hear a switch. A blend changes gradually. These rules apply only to the internal set. Card references come from [Roland’s SN-U110 charts](https://llamamusic.com/u20/All_SN-U110_Sound_Charts.pdf#page=3), including the [Latin percussion card used in the original kits](https://support.roland.com/hc/en-us/articles/201924139-U-20-Missing-Drum-Sounds).

General MIDI instruments stand in for the samples. The local preview holds one patch fixed, centers random pan and estimates detune depth, velocity and pressure curves, blends and envelope times. The original samples, exact voice stealing, effects, output buses and some card tones remain outside this model. See [the 3.21 playback and offline render checks](../tools/oracle/321.md#u-20-bank-playback).

The synthetic tests generate both internal and card locations. For independent data, point SON_U220_INIT at the three RolandU220 Multi, Drum and Timbre .init files from [Edisyn](https://github.com/eclab/edisyn/tree/master/edisyn/synth/rolandu220). Run the Rust roland_u20 integration test and the Node roland-u20.test.cjs suite. These files are optional and excluded from the project.

## Roland Sound Canvas

The [Sound Canvas comparison](../tools/oracle/321.md#sound-canvas-bank-playback) covers 128 runs on 3.21 with two parts, controller changes and selected drum maps. For a patch split across packets, [check the complete Roland message](#check-a-roland-data-message) before you edit its last byte.

**MIDI Map → Device setup → Sound Canvas** opens one unit on one physical track and MIDI port. Choose a part or a drum map. Search a map by sound or key, play individual keys or preview a part in a separate local synth. Use a single part or stage the unambiguous channels on a port, then **Apply**. The companion bank picker also accepts a Standard MIDI file or a group of complete DT1 files. A standalone drum map needs a receive channel. A device ID never chooses one. Unit numbers in the panel are one-based, PC and bank values are raw MIDI numbers.

- The [native reader](../crates/son-parser/src/sound_canvas.rs) assembles the later Sound Canvas system, common, part and drum memory images. Incoming packets are checked for address, size, nibble range and Roland checksum. Identical overlaps are safe. Holes, contradictory writes, simultaneous bulk and live edits of the same part and malformed records are isolated. The reader also accepts individual part settings at `40 1n` and labels assumed routing defaults. It does not treat every GS model as having the same bulk format.
- Each part keeps its own [receive switches and mix](https://cdn.roland.com/assets/media/pdf/SC-55_OM.pdf#page=79). The local synth follows bank MSB on the next PC, including compatible RMG messages. The transport identifies the packet containing the end of each tone number. A seek uses the last such write and subsequent changes in file order, including simultaneous changes on different tracks. It does not resend a dump. Looping or unscheduled setups need manual review. Explicitly loading a companion bank stages its sounds from the beginning.
- The [tone lookup](../lib/midi/gs-tones.ts) follows the [SC-55 variation, MT-32 and rhythm tables](https://cdn.roland.com/assets/media/pdf/SC-55_OM.pdf#page=68). Percussion, pitched one-shots, sound effects, silence and note-off behavior depend on the kit. Saved play keys tune each pad relative to 60. A drum note retains its input key for mute groups, gate and release. MIDI outputs keep the original programs, channels and notes.
- Local playback handles mono and single assignment, channel and key pressure, key limits, transposition, scale offsets, pitch offset in tenths of Hz, bend and filtered controllers. Sensitivity uses a linear approximation around the [64/64 neutral depth and offset](https://cdn.roland.com/assets/media/pdf/SC-55MKII_OM.pdf#page=49). Soft pedal attenuates new strikes and sostenuto captures held notes. A part with note reception disabled is omitted. A duplicated receive channel needs manual selection.
- With a GS profile, the saved chorus and reverb sends and CC93 / CC91 feed shared Web Audio returns on the same logical output. A drum key's individual depth multiplies its part's send. The signal follows the level, expression and pan of the sending part. The returns use short modulated delays and damped reflections driven by the common patch settings, with approximate cutoff and resonance. **Stop** and panic clear delay memory. Other profiles keep their existing paths.
- The controller inspector decodes the six [controller destinations](https://cdn.roland.com/assets/media/pdf/SC-55_OM.pdf#page=80) from a bulk part or the corresponding `40 2n` data. The local player follows modulation, bend, channel pressure and the two assignable controllers for pitch, gain, filter cutoff and the two pitch LFOs. With no dedicated routing, the built-in melodic player uses the wheel for vibrato. Unassigned GS pressure leaves the sound alone. Pitch and level from poly pressure are per key. Filter and amplitude LFOs, poly pressure modulation and the envelope parameters remain inspection data.
- GM sounds are proxies. A named effect identifies the source even if its closest GM sample differs substantially. Limited multi shares the polyphonic path. ROM samples, the original voice stealing rules, arbitrary live parameter patches, partial reservations, master tuning and the device's DSP are not emulated exactly.

To include private regression songs in a local run, point `SON_GS_PAIRS` at the colon-separated oracle pair directories. Run `cargo test --manifest-path crates/son-parser/Cargo.toml --test sound_canvas` and `node --test tests/sound-canvas.test.cjs tests/synth.test.cjs`. The public tests synthesize their own packets.

## Korg M1 banks

Open **MIDI Map → Device setup → Browse saved sounds**. The [Rust reader](../crates/son-parser/src/korg_m1.rs) decodes the M1's 7-bit-packed program and combination banks in both memory sizes, the two edit buffers, global data and the sound sections of full dumps. It checks the length of the sequencer section and leaves the sequencer data in the original file. See the [M1 owner’s manual, MIDI implementation](https://cdn.korg.com/us/support/download/files/e223761dc7dee38a7c3c76983ddf2ea1.pdf#page=126) for functions 40, 49, 4C, 4D, 50 and 51 in hexadecimal.

A bank can hold 100 combinations. Loading it does not select one. The inspector checks the actual order of enabled setup tracks, including Program Changes sent from RMG templates. With one matching internal bank, an explicit Combination mode and a single selection on the global channel, it can identify the enabled parts of a MULTI. Ambiguous assignments, layered voices, looped or incomplete setups and card sounds stay available for review. There is no automatic rewrite of external MIDI, the song or the exported file.

Auto Map can follow the selected parts locally, including later changes on individual channels. A program change on an unambiguous pitched part can replace both sounds. Each oscillator uses an approximate GM family. In **Browse saved sounds → Programs**, search by name, slot or suggested instrument. Use **Hear** to isolate one oscillator, then **Preview** for the whole program. Only the whole program can be staged. A quick preview lets go of a held note automatically.

The decoder reads [program table 1](https://cdn.korg.com/us/support/download/files/e223761dc7dee38a7c3c76983ddf2ea1.pdf#page=128) including the second block 40 bytes after the first. The player applies the stored [octave, interval, detune and delay](https://cdn.korg.com/us/support/download/files/e223761dc7dee38a7c3c76983ddf2ea1.pdf#page=24), [voice assignment and Hold](https://cdn.korg.com/us/support/download/files/e223761dc7dee38a7c3c76983ddf2ea1.pdf#page=23), bend range, level, velocity and key tracking. **Envelope settings** shows the [volume stages](https://cdn.korg.com/us/support/download/files/e223761dc7dee38a7c3c76983ddf2ea1.pdf#page=29) and [filter stages](https://cdn.korg.com/us/support/download/files/e223761dc7dee38a7c3c76983ddf2ea1.pdf#page=26). The online instrument estimates gain, time curves and cutoff frequency. Voice limits apply per layer. It does not reproduce the shared voice allocator, PCM samples or effects.

Drum regions extend down to the next lower assignment and follow the drum oscillator octave, pitch and tune. Unavailable PCM card hits are silent. The decoder accepts the ±99 level and decay range found in the [drum editor](https://cdn.korg.com/us/support/download/files/e223761dc7dee38a7c3c76983ddf2ea1.pdf#page=114) and in saved memory. See also the [internal sound lists](https://cdn.korg.com/us/support/download/files/e223761dc7dee38a7c3c76983ddf2ea1.pdf#page=138).

For a fixed audition use **Browse saved sounds** and pick a program, combination or drum kit. Parts that share a channel stay together, with their own key limits, velocity switches, pan, levels, transpose and detune. Single, Layer, Keyboard split and Velocity switch follow the chosen channel. A Multi preserves its own channels. Internal and card numbering stay separate. Missing waves, silent ranges and absent banks appear in the review. The preview tries the assigned pitches of a drum kit before transpositions within its regions. Click a kit row to hear one assignment.

### A held M1 note changes sound

1. Open **Programs → Envelope settings** on each oscillator. Read the [pitch contour](https://cdn.korg.com/us/support/download/files/e223761dc7dee38a7c3c76983ddf2ea1.pdf#page=25) from start to peak, back to the played key and finally to the release level. The two velocity values can change its duration and range. A bend or pressure change adds to the contour while the note sounds.
2. Compare the [filter timing switches](https://cdn.korg.com/us/support/download/files/e223761dc7dee38a7c3c76983ddf2ea1.pdf#page=27) with the volume switches. A higher key or stronger strike can shorten the attack and lengthen the release independently. A dot beside a stage means that input leaves it alone.
3. Open **Aftertouch and modulation**. [Channel pressure](https://cdn.korg.com/us/support/download/files/e223761dc7dee38a7c3c76983ddf2ea1.pdf#page=33) can change pitch, filter and volume at the same time. Two layers on one channel can react in opposite directions. [The joystick](https://cdn.korg.com/us/support/download/files/e223761dc7dee38a7c3c76983ddf2ea1.pdf#page=34) can also sweep the filter during a pitch bend.
4. Check [the two modulation generators](https://cdn.korg.com/us/support/download/files/e223761dc7dee38a7c3c76983ddf2ea1.pdf#page=32). One moves pitch, the other moves the filter. With Key Sync on, a new key restarts its wave. With it off, overlapping notes in the same program on the same channel share a wave. The [MIDI chart](https://cdn.korg.com/us/support/download/files/e223761dc7dee38a7c3c76983ddf2ea1.pdf#page=124) assigns controller 1 to pitch modulation and controller 2 to filter modulation.

The player uses the stored settings with estimated curves and substitute samples. It smooths the combined filter movement to avoid a spike during sudden sweeps. The generated audio stays local. [File-backed comparisons](../tools/oracle/321.md#m1-bank-playback) cover the bytes sent by Notator.

Run `cargo test --manifest-path crates/son-parser/Cargo.toml --test korg_m1` and `node --test tests/korg-m1.test.cjs tests/m1-motion.test.cjs tests/synth.test.cjs`. The [MIDI corpus test](../tools/oracle/321.md) also runs active M1 profiles through a virtual output and compares against the unchanged hardware stream.

## Listening with a decoded setup

Use **MIDI Map → Auto Map** and expand **Device setup** to inspect the evidence per channel. A static preset requires a consistent routing and program on the part. The opening suggestion skips muted or filtered backups. The detailed editor can use those settings after review. The **Use device settings in the built-in synth** checkbox follows matched sounds and is cleared for a part when choosing a new sound by hand. It leaves the original song, external MIDI keys and exported keys untouched. The separate GM route and patch choices still apply to MIDI output and export.

- Each internal port A–F has 16 independent instrument and controller states. A part can supply level, pan, pitch bend range, key split and melodic transposition. The slider overrides take precedence over the part mix when changed from the file defaults. CC changes in the song can still update the mix during playback.
- The internal GM kit honors levels, panning, exclusive groups, receive flags and gated releases. The sound bank covers keys 35–81. Kit-specific waveforms, tuning, random pan and effects are approximations or display-only. A GS play key controls tuning and must never be used to select a different GM drum.
- An all-call [Universal Real-Time Master Volume](https://data.yamaha.com/files/download/other_assets/5/318155/CVP209E2.pdf#page=49) controls the addressed port's gain, before the listener's volume. Pausing cancels future volume changes and preserves the audible value. Locate Chase follows the original program and volume flags and does not replay stored SysEx.

## Playback and live connections

The MIDI panel maps ST In 1 and Unitor In 2–3 independently. One physical input can occupy one slot at a time. Logical output ports A–F can follow the default, point to their own device or use the built-in synth. Clock and click have independent destinations in Song Settings. The mixer always uses port A. Its pitch-bend-encoded fader and switch messages bypass GM channel remapping and the internal synth. Slot 7 controller templates use the track's output and the normal channel map. A controller can emit one well-formed channel or SysEx message. The synth approximates pressure with a modest gain change and supports RPN 0 pitch bend sensitivity.

Only local songs can transmit setup dumps. Select the output and enable SysEx before sending. Shared or drive songs remain inspectable. Manual transmission pauses playback. Replies are consumed before Thru and recording. A timeout aborts a standard transfer. The player keeps the rhythm running on the other tracks and ports during a wait. The [3.21 transfer comparisons](../tools/oracle/321.md#bulk-dump-replies) use simulated inputs at both file resolutions. Response time on a physical instrument can differ.

- P_USER 120 discards a count of ST input bytes. The same bytes count toward an outstanding byte wait. The Atari and the live transfer both count data bytes and statuses through F0. Statuses F1–FF, including F7 and real-time messages, count toward neither. For example, F2 adds nothing while its two position data bytes each count once.
- P_USER 125 waits for an end-of-exclusive byte (F7) on any of the three inputs. Choose 128–255 for an Atari-compatible wait. The Atari times out immediately on 0–127. The web player allows 1.8 seconds for the upper range and keeps 7 ms per unit for lower values in existing songs.
- P_USER 127 closes the message, waits for ST input bytes and starts a new message. When the command is directly between an extended packet and the next packet, 3.21 reads both ahead. Playback can send the second packet before its saved tick. The editor preserves the original positions.
- P_USER 126 preserves the split positions inside one message. Zero-byte waits work directly on Web MIDI. The [Web MIDI specification](https://www.w3.org/TR/webmidi/#dom-midioutput-send) requires complete messages, so a nonzero mid-packet wait is blocked before sending the packet. In supported browsers the editor can send that sequence on a dedicated half-duplex or full-duplex raw MIDI adapter with both read and write streams at 31,250 baud. The user explicitly chooses that adapter through [Web Serial](https://developer.mozilla.org/en-US/docs/Web/API/Serial/requestPort) for each transfer. Normal USB MIDI interfaces should use Web MIDI.

### Read the packet boundaries

In **MIDI → SysEx Bulk Dump Editor**, check **3.21 packet framing**. A row shows its saved tick. When the original read a later packet ahead of time, the row also shows the earlier tick. A reply can delay the actual write. **F0** starts a message. **F7** ends it. **Continue** means the first byte belongs to a message already in progress, so the editor won’t label it as a manufacturer ID.

Choose **Review warnings** to move between short packets, ignored waits and missing endings. If three packets are joined by waits, a short middle packet can leave a message open and cause the next wait to be ignored. The last extension marker in a stored record cannot tell you whether the original sent F7. The [framing check](../tools/oracle/321.md#three-packet-chains) uses the transmitter’s read order. The browser’s complete-message preview can differ.

The [three-packet test](../tools/oracle/321.md#three-packet-chains) matched 4,848 outgoing bytes and 288 waits across 216 sequences. It also found 144 ignored waits. A warning records what 3.21 did. The device manual or a separate backup may still be needed to tell what the sender intended.

### Keep the stored packet layout

Press **E** on a setup track. In a **SysEx** row, Data 1 and Data 2 are the first two payload bytes in decimal. The detail column shows the same pair in hex. A continuation can start in the middle of a message, so its first byte may be sound data. Changing either value leaves the saved tick and extension records in place. **Undo** restores the previous track.

For the complete payload choose **MIDI → SysEx Bulk Dump Editor → Edit**. On unusually packed messages, expand **Packet storage** to see any short blocks, unused nonzero bytes and marker bits. The original reads a separate byte count from each extension. A missing final marker by itself does not mean F7 was missing on the cable. Check the framing line and use **Compare transfer bytes** to inspect the stream.

Keep the same number of payload bytes to preserve the [original packing](../tools/oracle/321.md#packet-storage-and-byte-edits). A different length rebuilds the extensions. Review any checksum before saving. If an extension claims zero or seven bytes, the stored length cannot be trusted. Playback skips the affected track's SysEx and handshakes and keeps its notes. Use **Review warnings** to find the packet. Replace the payload only if you have another copy or a device reference. The repair field starts empty.

### Change a handshake

In **MIDI → SysEx Bulk Dump Editor**, choose **Edit wait** beside an existing handshake. The editor keeps its place in the sequence. Choose the command and stored value, then **Update Handshake**. **Undo handshake edit** restores both fields together. A change to the track invalidates an older edit. In **E** you can change either field separately. The 384 PPQN view in E shows the exact file tick, while the bulk editor uses the player's 192 PPQN timeline.

The [Atari reply check](../tools/oracle/321.md#handshake-edits-and-the-reply-count) explains why 128 can have three meanings. **Ignore bytes** skips 128, **Wait for EOX** waits for F7, and **Wait and continue** or **Wait and restart** proceeds without waiting. For a new byte wait, choose a count from 0 to 127. Use **Check device replies** to review the sequence without sending.

### Check a Roland data message

In **SysEx Bulk Dump Editor**, edit a packet and choose **Check Roland DT1**. The check recomputes the 3.21 boundaries using a temporary copy, including any change in draft length. Across a 126 wait it includes the preceding and following pieces. A 127 starts a new message. If 3.21 would leave the packet open, fix the boundary first.

This check covers three-byte addresses with 1–128 data bytes for the [MT-32](https://www.dosdays.co.uk/topics/images/dusko_mt32/Roland%20MT-32%20Midi%20Implementation.pdf#page=3), [U-20/U-220](#roland-u-20-and-u-220) and [GS](#roland-sound-canvas). It adds the address and data, excluding the four-byte manufacturer, device, model and command header. With the checksum added, the low seven bits should be zero. A match does not tell you if you have the right device, address or sound.

For a mismatch, verify the data before changing the checksum. On the final packet **Use … in draft** replaces only the checksum. Check again, then choose **Update Packet** or **Insert Packet** to store the edit. The check sends nothing. If you are editing an earlier piece, update that piece first and open the final packet for a fresh check.

For other formats, use **Manual checksum**. Enter the exact range specified by your instrument and choose **7-bit complement** or **XOR Checksum**. Both count all entered bytes except an optional leading F0 and final F7. Neither guesses a manufacturer header or removes an old checksum.

### Check replies offline

Open **MIDI → SysEx Bulk Dump Editor → Check device replies** on a track with a handshake or two-byte payload. This also works for drive and shared songs. The check never opens a port or changes a file.

1. Start with **All replies**. Compare the original byte count with Web MIDI or Serial MIDI. Each reply supplies exactly what the wait needs.
2. Switch to **First reply only** or **No replies**. The original may carry on after timeouts. A live web transfer stops at the failed wait. A serial adapter attempts to close any unfinished message with F7.
3. Select **Test reply bytes**. Enter one hex line per wait on ST In 1. Use a dash for no reply. For example, `F0 7D 0A 0B F7` is five bytes long and satisfies a four-byte wait. A five-byte wait still needs one byte. The F7 ends a SysEx message. By default, the check treats each line as an independent timely reply. It skips blank lines, keeps extra bytes on that line and treats missing replies as silence. It does not measure a physical delay.
4. Read **3.21 sequence**. A tick beside a step is the original processing position, before time spent waiting. “Saved at” shows where the event is stored. A later packet can be sent from the first packet’s position.

For P_USER 125, try an interrupted reply like `F0 7D 90 25 47`. The Note On interrupts SysEx and ends the Atari’s wait. Standard sends still require an explicit F7. [See the input counter and end-of-message tests](../tools/oracle/321.md#which-reply-bytes-count).

For two P_USER 125 waits on the same input, put `F0 7D F7` on the first line and `90 30 40` on the second. Select **Keep ST input status between replies**. The 3.21 result changes because the final F7 leaves F0 in the input buffer. The next status can release the second wait. A Song Position Pointer temporarily sets that status aside while its two data bytes arrive. The [two-wait and position tests](../tools/oracle/321.md#input-status-between-device-replies) also cover P_USER 120 discard counts.

If a wait is ignored or the end marker appears as data, check for an intervening event or missing packet in the source. Avoid sending a damaged setup. [See the chained transfer measurements](../tools/oracle/321.md#chained-and-interrupted-transfers).

### Compare outgoing bytes

Select **Compare transfer bytes** under **Check device replies**, or directly under **Bulk Dump Sequence** for a track with plain packets. To test a timeout, choose **No replies**. The browser row includes the closing F7 when a serial transfer would stop inside a packet. If the sequence is invalid the panel explains why the browser blocks it.

Choose **Compare capture…** to read raw SysEx (.syx or .bin) or a Hatari MIDI log (.txt with a time and one hex byte per line), up to 4 MiB. Use the output of this track alone. The check ignores realtime traffic such as MIDI Clock. In a log, it also skips channel traffic. It keeps unfinished messages and extra F7s. Select the first difference to see its position in the original transfer, counting from byte 1. A dash marks a missing byte. **Clear capture** or close the byte viewer to discard the local comparison. [See the track end tests](../tools/oracle/321.md#track-ends-and-outgoing-bytes).

### Review a reply on a dedicated serial adapter

**Review 3.21 replies · Serial MIDI** is a manual send for a local song. It appears on browsers with Web Serial when the track has a reply wait and complete outgoing messages. Skipped waits, short payloads, unexpected extra F7 bytes and end markers read as data remain offline. Use the offline check first. Save a backup of the instrument's memory and verify the model, channel, device ID and MIDI routing.

1. Click **Choose adapter and send with review**. Selecting a duplex MIDI adapter at 31,250 baud starts the transfer. Use a dedicated MIDI connection.
2. The editor pauses if a byte is missing, an incoming status ends the Atari wait early or an EOX value below 128 gives the device no time to answer. It shows the wait number and what happened.
3. **Stop transfer** cancels the rest and tries to close a split message with F7. **Continue once** follows the original through just that wait. Only continue if the instrument is ready. Completing a send does not verify receipt.

To reproduce 3.21's automatic continuation on a known device, check **Continue automatically for this send**. Read the warning, then choose **Choose adapter and send despite missing replies**. The sender reports the number of exceptions after the last write. A device can miss part of the setup or overwrite memory even if every write completes. **Cancel transfer** stops the remaining queue. A disconnect, a failed write or invalid packet still stops the transfer.

The choice clears after one send, when you collapse the section or when you change tracks. Ordinary playback, Web MIDI and standard serial sends never resume after a timeout. See the [simulated adapter results](../tools/oracle/321.md#reviewing-serial-replies).

### MIDI Mixer and locate

Notator’s 64-fader MIDI Mixer sends proprietary pitch-bend messages on **port A**. A regular synthesizer can interpret them as pitch changes. Route port A to the intended mixer before playing a local song with mixer automation. The GM map and built-in synth do not reinterpret those faders.

At a nonzero left locator, playback restores the remembered levels and mutes before MIDI Continue. In **Flags → Cycle timing → Notator 3.21**, a repeat carries the last level, mute, program and volume into the next pass. A manual locate chases again. With **TRUE Program** or **TRUE Volume** enabled, this includes earlier program changes or CC7. A patch bank sent by SysEx still needs its setup track.

### Setup time and the first notes

Select a track and choose **MIDI → SysEx Bulk Dump Editor**. The minimum DIN time covers complete framed messages, including joined P_USER 126 continuations. An 8,192-byte bank takes about 2.62 seconds. A reply, a gap between events or other traffic can increase the time. The display works offline and on shared songs without enabling transmission.

At the saved tempo, the editor estimates how far the built-in ST port could fall behind while playing this track alone from the start of the pattern. The estimate ignores other tracks, loops and tempo changes. A positive reply wait or an EOX wait leaves the delay unknown. For a single opening dump well over the limit, the editor also estimates the destination in MIDI song positions, counted in sixteenths from zero. Close calls carry a warning without a destination.

In [two 3.21 captures](../tools/oracle/321.md#setup-dumps-and-overload) the 8,192-byte bank at 120 BPM and 384 PPQN triggered a jump to position 19. At 192 PPQN the same bank played without that jump. Normal Start keeps the musical events in both cases. Leave time for setup before the first notes if playing through a serial interface.

For a local song, choose **Check opening tracks** or **Compare Atari jump** below the estimate. Inspection sends nothing. The check combines the unmuted setup tracks and shows how many note starts and releases a jump could skip. Expand the packet list to check each pattern, track, size and any packets the Atari could miss. Near a sixteenth boundary you can try either restart. The timer can advance while 3.21 is preparing the jump.

Use **Play Atari jump** with the built-in synth to hear the cut once without sending any setup. For a physical device, **Send setup & play Atari jump** transmits the setup to the displayed destination and starts playback. Check that the destination can receive the setup first. When the Atari could miss part of a setup, comparison is limited to the built-in synth. If the [3.21 timer could stop playback](../tools/oracle/321.md#multiple-packets-and-timer-stops), the player gives a warning and withholds the comparison. The next normal Start plays every note again.

If the music starts before the transfer, select the track that contains the dump. **Transfer at** shows where it starts. Notes up to and including that position play normally. At the [later jump](../tools/oracle/321.md#replaying-a-later-jump) the player releases held keys, even with MIDI Clock off. Several tracks can contribute packets at the same tick.

**Restored at restart** lists the remembered programs and CC7 volume values on their original channels. The saved TRUE Program and TRUE Volume switches apply independently. The player checks the settings again if you choose a different restart. Pan, pitch bend, pressure and pedal changes inside the skipped section stay skipped. A sustain change can leave a pedal down, so try the built-in synth first.

Use the internal Atari ST clock and saved tempo. Stop playback, turn off Cycle and Click and disarm recording. Use complete packets and channel messages on port A. [Nearby packets](../tools/oracle/321.md#nearby-transfers-on-a-busy-cable) can share a queue. Separate jumps need room for it to drain. In Pattern mode or an [Arrange row without a Stop marker](../tools/oracle/321.md#setup-jumps-without-a-stop-marker), the player reads ahead through the proposed restart. A real Stop still ends the comparison. Reply waits and earlier tempo changes prevent replay. For an external output choose DIN cable timing and enable SysEx. The built-in synth plays the notes without modeling cable delay.

When stopped, choose **Flags → MIDI output timing → DIN cable** to pace song playback at 31,250 bits per second. **Direct** is the default and leaves timing to the device driver. A–F routes on the same physical device share a cable. Separate devices can transmit simultaneously. A long SysEx packet delays later messages on that output, including clock pulses. Use Direct for devices that handle their own buffering or for USB MIDI without a serial link. Changing the setting does not send any device data or grant permissions.

The player applies this setting when starting internal playback. Thru, manual transfers, the synth, external sync and starts with recording armed keep direct timing. Stop or Panic cancels pending playback. The player waits for the final messages and replies when a song reaches its own end. See the [cable comparison](../tools/oracle/321.md#optional-din-output-timing).

On a raw serial link the first reply timeout includes the time to transmit all preceding bytes, even when a message is split across a wait. A 16,350-byte message on a MIDI cable takes about 5.23 seconds. Replies can arrive during transmission. Each additional expected byte gets a fresh 1.25-second window. MIDI clock and Active Sensing bytes do not count. A missing reply halts a standard transfer.

[Capture instructions](../tools/oracle/321.md) cover the emulated ST and the generated test song. Automated duplex tests use streams with scripted replies. The tests establish software behavior only. Retain a backup of any programmable hardware before sending a real memory dump.

## Following a MIDI Clock

Choose an input as **ST In**, then select **MIDI CLK** on the transport or enable external MIDI Clock from the menu. The selection is stored in the song at offset `0x325`. The transport recognizes external Start, Continue, Stop, Song Position Pointer and Clock from that input. Other input ports can still play and record independently. The player suppresses outgoing clock and transport in this mode to avoid feedback. A local Start temporarily uses the song tempo, as described in the [Notator SL manual](https://storage.atari-source.org/atari/mirrors/atari-midi/C-Lab_Notator-SL-v3-Manual.pdf#page=36).

**LOCKED** shows the incoming tempo. Each pulse advances 1/24 quarter note, including when crossing a cycle or an arrangement row. The estimate spaces events within that interval. It never changes the saved tempo. **WAITING** means the source has been silent for half a second. The player releases sounding notes and holds position for the next pulse. A received Stop holds the position for Continue. A Song Position Pointer locates in sixteenths. The full-screen editor auditions independently. See the [two-resolution MIDI Clock checks](../tools/oracle/321.md#midi-clock-input).
