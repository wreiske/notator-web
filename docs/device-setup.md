# Reading vintage MIDI setups

`analyzeDeviceSetup(song)` in [device-setup.ts](../lib/midi/device-setup.ts) inspects each stored track once, including lead-ins and patterns outside the current selection. It returns summaries and suggestions. It never sends MIDI or returns a byte dump. The player decides whether to apply any suggestion.

Channels and program values in the API are zero-based. Evidence displays channels 1–16 and the original MIDI Program Change (PC) byte 0–127. A device ID addresses a unit. Each part can have a different receive channel.

- **Name** means a recognizable device label on a track containing a Program Change. The message supplies the channel and number. The label supplies the hardware hint.
- **SysEx** means a recognized message header. Unsupported formats can establish a manufacturer only. **Both** combines SysEx with a matching labeled PC.
- **High** indicates a decoded rhythm assignment or bank-zero GS part. **Medium** covers instrument-family approximations, GS defaults, labeled HR-16 selections and muted or filtered setup backups. **Low** describes patch information without a reliable GM assignment. Conflicting assignments retain their evidence and lose their static suggestion.

## What DEADNITE contains

The checked-in [DEADNITE fixture](../crates/son-parser/tests/fixtures/DEADNITE.SON) has zero SysEx events. Pattern 16 sends PC 8 on channel 9 (HR-16), PC 2 on channel 11 (U-20) and PC 108 on channel 16 (K1). Pattern 12 repeats PC 108. A K1 in normal mode interprets 108 as Multi B-5. The contents of that programmable slot and the U-20's selected sounds require more information. The HR-16 label supports drums, corroborated by the kick and snare tracks on channel 9.

## Implemented formats and references

[device-dumps.ts](../lib/midi/device-dumps.ts) checks complete MIDI framing and seven-bit payloads. The [MIDI Association manufacturer registry](https://midi.org/wp-content/uploads/2024/05/SysEx-IDs-May-8-2024.html) identifies one-byte and extended vendor IDs.

- **Alesis HR-16** — The [service manual, section 11](https://www.synfo.nl/servicemanuals/Alesis/ALESIS_HR-16_HR-16B_SERVICE_MANUAL.pdf#page=29) specifies the `00 00 0E 01 00` memory dump. Unpack seven-bit words most-significant-bit first through offset `DB`. Read the channel at `C8`, trigger enable at `C9` and kick, snare and closed hat at `CC–CE`. Omni and disabled triggers give no unique assignment. [MIDI utilities in the user manual](https://www.smemmusic.ch/sites/default/files/2025-10/alesis-hr16_hr16b_mmt8_manual.pdf#page=26) explain how a PC selects a pattern or stopped song. An HR-16 drum suggestion leaves individual note numbers unchanged.
- **Kawai K1 / K1m** — The [MIDI implementation, sections 3–9](https://phmodular.com/wp-content/uploads/downloads/K1%20Wave.PDF#page=11) defines the headers, PC aliases and one-patch checksum. Single and Multi dumps include ten-character names. The [owner's manual](https://kawaius.com/wp-content/uploads/2019/04/Kawai-K1-Synthesizer-Manual.pdf#page=33) describes Multi sections. Section routing follows the eight-values-per-parameter wire order observed by [Edisyn](https://github.com/eclab/edisyn/blob/master/edisyn/synth/kawaik1/KawaiK1Multi.java#L328-L366). Stored section assignments are informational. Program selection, internal versus external storage and edited Singles affect the actual sound.
- **Roland U-20 family** — [U-20 manual, preset tones and MIDI implementation tables 4–5](https://device.report/m/e5625a74328f601d13279060262b8fc3273786ba6b9c18d85c6e45c89828cb97.pdf#page=187). Model `2B` temporary Sound Patch data at `00 06 00` uses low nibble first. Match its six receive channels against temporary Timbres at `00 10 00` through `00 15 00`. Only internal PCM tone families get approximate melodic GM voices. External cards and ordinary PCs lack that information. Compatible units can share this protocol.
- **Roland GS / Sound Canvas** — The [SC-55 implementation](https://cdn.roland.com/assets/media/pdf/SC-55_OM.pdf#page=77) defines model `42`, Data Set 1, the seven-bit address-plus-data checksum and individual settings at `40 1n 00`, `02` and `15`. The [SC-55ST bulk map](https://cdn.roland.com/assets/media/pdf/SC-55ST_OM.pdf#page=39) and [SC-55 bulk analysis](https://sites.google.com/site/yyagisite/material/sc55bulk) describe the later `48 01 10` layout. Each complete part has 224 nibbles, high first. Decode bank, program, receive channel and rhythm mode. Bank-zero melodic patches follow GM numbering. Other variations and `49` drum maps remain informational.

Inspection is bounded to 1,024 SysEx messages, 64 KiB per message and 2 MiB total. Roland fragments are joined within one track and unit. Partial, conflicting or unsupported data never supplies missing bulk fields. Legacy layouts, handshakes split over multiple Notator events and complete synthesis or effects settings are outside this reader.

Run `node --test tests/device-setup.test.cjs`. The Rust regression in `crates/son-parser/tests/rmg_sysex.rs` covers both lead bytes, final-record marker removal and zero checksums.
