import { alexa, pickSong, studio, type Guide } from "../types";

export const midiGuides: Guide[] = [
  {
    slug: "connect-midi",
    aliases: ["MIDI setup", "use MIDI", "connect a keyboard", "set up MIDI"],
    topic: "MIDI & hardware",
    art: "midi",
    title: "Connect a MIDI keyboard or sound module",
    description:
      "Play a keyboard through the built-in synth, or send a Notator song to an external instrument. Learn how inputs, ports and channels fit together.",
    keywords:
      "Web MIDI USB DIN cable setup interface keyboard thru panic ports Unitor controller external synth no audio",
    action: studio,
    parts: [
      {
        title: "Choose where the sound comes from",
        body: "A MIDI cable carries playing instructions. If you choose the built-in synth, listen through the computer. If you choose a sound module, listen to the module’s audio outputs.",
        diagram: "wire",
        steps: [
          "Connect a USB MIDI keyboard or interface. With five-pin cables, connect keyboard **OUT** to interface **IN**. Connect interface **OUT** to module **IN** for playback.",
          "Open **MIDI → MIDI Settings & 6-Port Routing**. Grant MIDI access if asked. Leave SysEx off for this test.",
          "If no devices appear, check the operating system first. The browser also needs permission and [Web MIDI support](https://developer.mozilla.org/en-US/docs/Web/API/Web_MIDI_API#browser_compatibility). You can still play songs with the built-in synth.",
        ],
      },
      {
        title: "Play a few keys",
        body: "Select the keyboard under **MIDI inputs** for **ST In**. The other two slots represent Unitor inputs. A physical input can occupy one slot at a time.",
        steps: [
          "Set **Output Device** to **GM Synth (Built-in)**. Select a pitched track on port A.",
          "Enable **MIDI THRU**. Play a key and watch for input activity. Release the key and listen for a clean stop.",
          "If you hear two notes, check for a second route through a keyboard’s local sound or another app. Disable Thru before changing cables.",
        ],
      },
      {
        title: "Give the module its own output",
        body: "Select the hardware output for the song’s port. Match the track channel to the receiving part on the module. Test one track, then add the others.",
        table: [
          ["Route", "Example destination"],
          ["A1", "Bass on the first module, channel 1"],
          ["B1", "Brass on another module, channel 1"],
          ["C10", "Drums on the built-in synth"],
        ],
        note: "When A and B point at the same module, A1 and B1 both change its first channel. Use separate destinations or change one channel.",
      },
      {
        title: "Recover from a stuck note",
        body: "Stop the transport. Turn off Thru and use **MIDI → All Notes Off (Panic)**. Disconnect any return path that feeds the input back to itself. Reconnect one route at a time. For a first take, follow [Record MIDI](/guides/record-midi).",
      },
    ],
    related: ["midi-thru", "record-midi", "midi-timing"],
  },
  {
    slug: "auto-map",
    aliases: ["Auto Map", "wrong instruments"],
    topic: "MIDI & hardware",
    art: "keys",
    title: "Fix a song that sounds like all piano",
    description:
      "Use Auto Map to find drums, bass and other instruments in a .SON file. Check the evidence, correct one channel and keep your own assignments.",
    keywords:
      "General MIDI drum synth GM Auto Map kick snare piano brass organ bass drums wrong instrument channels sounds channel 10 DEADNITE",
    action: alexa,
    parts: [
      {
        title: "Start with a familiar part",
        body: "An Atari arrangement may expect the synth rack to be set up before the first note. With no patch selected, several parts may start on piano. Listen to a bass line or solo the kick first.",
        steps: [
          "If a suggestion appears on open, choose **Review** to see the proposed instruments. Choose **Keep original** when using the saved hardware setup.",
          "You can always open **MIDI → MIDI Channel Map** and choose **Auto Map all**.",
          "Select the port letter, find the channel and compare its track names and stored program with the suggested sound.",
        ],
      },
      {
        title: "Read the channel map",
        body: "Each port A–F has 16 channels. The opening suggestion protects explicit programs, even program 0 (piano). Instrument names help when a song leaves the patch up to the musician. A drum machine’s program may select a pattern.",
        diagram: "routing",
        table: [
          ["Evidence in the song", "What to try"],
          ["Kick and snare on A9 with an HR-16 label", "A drum kit, routed to A10 for GM"],
          ["Bass on B1", "A bass patch on B1"],
          ["Strings and piano on A1", "Check for program changes before forcing one sound"],
          ["Melody on A10", "Move to a free A channel if drums need A10"],
        ],
      },
      {
        title: "Compare before and after",
        body: "Pick a different sound for a channel that still sounds wrong. The next **Auto Map all** respects that manual choice. Use the curved arrow to release a single assignment.",
        steps: [
          "Check warnings about full ports and shared hardware channels.",
          "Choose **Apply** and replay the same few bars. Unsolo the part and listen in context.",
          "Use **Reset all** to return to original programs, mixer defaults and the GM drum channels, then **Apply**.",
        ],
        note: "The map is a playback choice. Keep your source .SON. Choose [Export Song as MIDI](/guides/export-midi) for a MIDI file using the applied GM map.",
      },
      {
        title: "Choose a default for future songs",
        body: "Under **When opening songs**, choose **Ask if sounds differ**, **Auto Map** or **Keep original**. Use the first setting when switching between old General MIDI arrangements and tracks written for a particular rig. If you find a sound bank, [inspect its patches](/guides/sysex-and-banks) before guessing.",
      },
    ],
    related: ["sysex-and-banks", "hr16", "export-midi"],
  },
  {
    slug: "sysex-and-banks",
    topic: "MIDI & hardware",
    art: "disk",
    title: "Read a setup track and load a sound bank",
    description:
      "Tell a Program Change from a System Exclusive dump. Inspect stored patches and try a companion .SON, .MID or .SYX bank without sending it to a device.",
    keywords:
      "SysEx syx bulk dump setup patch Kawai Roland Korg Alesis banks programs PC 108 sound audition DEADNITE handshake P_USER EOX wait reply",
    action: pickSong,
    parts: [
      {
        title: "Check what was actually saved",
        body: "A Program Change selects a slot. A System Exclusive (SysEx) message may contain the settings for that slot. A track called “Setup” can hold either, both, or just a few controller messages.",
        steps: [
          "Open **MIDI → MIDI Channel Map** and expand **Device setup**.",
          "Read the port, channel and program alongside the evidence. **Name** uses a labeled track. **SysEx** indicates a recognized header. **Both** connects the two.",
          "Open the event list for the setup track to check the order of messages. Program values here run from 0 to 127. A device ID and a part’s receive channel are different settings.",
        ],
      },
      {
        title: "Work through a real example",
        body: "In the [DEADNITE test song](https://github.com/wreiske/notator-web/blob/main/docs/device-setup.md#what-deadnite-contains), pattern 16 names three devices. There are no SysEx events. The numbers tell us which slots were requested, with one strong clue about drums.",
        table: [
          ["Track", "Message", "What it tells us"],
          ["HR-16", "Ch 9 · PC 8", "Kick and snare support a drum kit"],
          ["U-20", "Ch 11 · PC 2", "The selected patch still needs its bank"],
          ["K1", "Ch 16 · PC 108", "Multi B-5 in normal mode, with unknown contents"],
        ],
      },
      {
        title: "Bring a separate backup",
        body: "Keep the arrangement open. Choose **Load a local sound bank** in MIDI Map. Pick a .SON backup, a Standard MIDI file, or a set of complete .syx files together, up to 2 MB.",
        steps: [
          "Open **Browse saved sounds** for the available device. Choose the source bank and destination port.",
          "Preview a part or drum key where available. Check for missing sounds, splits and channel conflicts.",
          "Stage the sounds you want and choose **Apply**. Replay the passage. Keep the backup alongside your song so you can load it again.",
        ],
        note: "The bank picker reads the file locally. It never transmits the bank. These audition settings do not rewrite the song or clone the original instrument.",
      },
      {
        title: "Separate two Korg M1 sounds",
        body: "A Double program can play two sounds from one key. If you hear a second attack or a chord, check the program before moving any notes.",
        steps: [
          "Open **Browse saved sounds** in the M1 bank and select **Programs**. Search by name, slot or the suggested GM instrument.",
          "Use **Hear** under OSC 1 and OSC 2 separately. Compare their levels, semitone offsets, fine tuning and start delay. A silent oscillator has no preview.",
          "Open **Envelope settings** to compare pitch, volume and filtering. A pitch sweep can come from the patch even when the track has no pitch bends.",
          "Open **Aftertouch and modulation**. Check which oscillator moves with pressure, CC1 (pitch modulation) or CC2 (filter modulation). A shared wave keeps cycling across overlapping notes. Key Sync starts it again on each key.",
          "Use **Preview** to hear both sounds together, then **Stage** and **Apply** to try the program with the controllers in your song.",
        ],
        note: "The numbers come from the saved program. The samples and timing are approximations. A preview releases the note automatically, even if the saved program uses Hold.",
      },
      {
        title: "Hear a Roland U-20 or U-220 patch",
        body: "Open **Browse sounds and part routing** under **Device setup**. Select a sound patch. The same MIDI channel can play two parts with different keys, velocities or pedal settings.",
        steps: [
          "Read **Receives** for each part. A part that ignores Volume or Pan keeps its saved setting when the song sends those controls. The mixer can still adjust the whole channel.",
          "Select a timbre to see the tone and its response to velocity and pressure. Positive attack and release offsets make those stages faster. A dash means the value is unavailable.",
          "Try a tone marked **Switch at 100**. Play the same note at velocities 99 and 100. A velocity mix blends the layers gradually instead.",
          "Preview the selection, stage the parts you want and choose **Apply**. Check the passage again with its original dynamics.",
        ],
        note: "The browser uses General MIDI sounds and estimates the envelope and tuning. If you only have a program number, look for the matching bank before assuming a patch.",
      },
      {
        title: "Listen to the saved HR-16 kit",
        body: "Under **Device setup**, open **Browse kits, patterns and drum songs**. Choose a pattern and play a pad. Check the voice, level, pan and Tune columns, then choose **Preview** to hear the rhythm.",
        steps: [
          "Try Open hat followed by Closed hat. The three hats share a voice. Crash can ring twice before a new hit cuts off the first.",
          "Compare two patterns that use the same drum. Tune changes its pitch while keeping the drum key. The browser estimates the pitch on a General MIDI sample.",
          "Use a fixed kit when the trigger keys match the track. If two pads share a key, audition each pad in the pattern before deciding.",
        ],
        note: "A drum machine backup contains settings. It can’t tell you which replacement samples were installed in the studio.",
      },
      {
        title: "Check whether a setup could delay the first notes",
        body: "Select the track and open **MIDI → SysEx Bulk Dump Editor**. The estimate above the packets counts the bytes that travel over the cable. You can inspect a shared song with MIDI disabled.",
        steps: [
          "Read the minimum DIN time. An 8,192-byte bank takes about 2.62 seconds, even before gaps or replies.",
          "Look for a 3.21 warning. At 120 BPM and 384 ticks per quarter note, that bank made the original sequencer jump to MIDI song position 19. The web player keeps the notes, so they can arrive late.",
          "On a local song, choose **Check opening tracks** or **Compare Atari jump**. The check combines the active tracks. Expand the list to see which packets could go missing. If the Atari might stop during setup, the comparison stays off.",
          "In Arrange, select the setup track in the pattern you want to check. The player looks at earlier transfers too. A restart that reaches a later row shows its row and pattern number. Notes held across skipped rows release at that restart.",
          "If your last pattern loops without a Stop marker, you can still check a late transfer. The player reads ahead to both possible restarts. Press Stop when you’ve heard enough of the loop.",
          "Look for **Transfer at**. Notes through that tick still play. Open the packet list to see how many channel and clock bytes pass between nearby transfers. You can compare another jump once the cable has cleared.",
          "Open **Restored at restart** if it appears. The Atari releases held keys, then uses the saved TRUE Program and TRUE Volume switches to recall patch numbers and levels. Skipped pan, pedal, pitch and pressure changes stay skipped.",
          "Read each restart and the number of notes it skips. Near a sixteenth boundary, try either position for that jump. With the built-in synth, choose **Play Atari jump** to hear one pass. Press Start afterward to hear all the notes.",
          "Leave enough time between the setup and the first notes. If the instrument needs to reply, allow extra time. Test a copy before changing the original.",
        ],
        note: "Inspection sends nothing. **Send setup & play Atari jump** transmits the setup to the named output. Check the device first. Use DIN cable timing, the Atari ST clock and the saved tempo. If the Atari could skip packets, use the built-in synth. Reply waits or tempo changes can prevent a reliable estimate.",
      },
      {
        title: "Read the waits between packets",
        body: "A handshake tells the sequencer when to continue. In **SysEx Bulk Dump Editor**, read **3.21 packet framing**. F0 starts a message and F7 ends it. A continuation belongs to the preceding message. When 3.21 reads ahead, you’ll see both the saved tick and the earlier tick.",
        steps: [
          "Use **Review warnings** to step through open packets or skipped waits. A two-byte payload can leave a message open. The next byte wait can be ignored even when it looks valid in the file.",
          "**127** closes the first packet. The next one can start as soon as the requested bytes reach ST In 1. Check the return cable if the transfer stops.",
          "**126** continues the same message. A zero count joins the parts. Pausing inside the message for a reply needs a compatible raw serial adapter.",
          "**125** listens for the end of a SysEx reply on any input. Use a value from 128 to 255 if the song will also play on a 3.21 Atari. Lower values time out immediately there.",
          "**120** discards incoming bytes on ST In 1. Those bytes can still satisfy a wait. Commands 120, 126 and 127 count data bytes and statuses through F0. F1 through FF do not count.",
        ],
        note: "The web player stops a transfer on timeout. Other tracks can keep playing. The editor preserves the saved tick of each packet.",
      },
      {
        title: "Change one byte in an old setup",
        body: "Select the track and press **E**. A **SysEx** row shows Data 1 and Data 2 in decimal and the same pair in hex. Each field accepts 0–127. On a continuation the first byte may be part of a sound, so check where the message starts.",
        steps: [
          "For a longer edit, open **MIDI → SysEx Bulk Dump Editor**. If **Packet storage** appears, expand it to see which bits and padding the Atari ignores.",
          "Choose **Edit**. Keep the same byte count to preserve the packing. A different length rebuilds the extension records. Check any checksum and choose **Update Packet**.",
          "If a stored count is outside 1–6, notes still play. The track’s SysEx and waits stay off. Review the warning before replacing any bytes.",
        ],
        note: "A missing storage marker alone does not mean the Atari forgot F7. Use **Compare transfer bytes** to check what went down the cable.",
      },
      {
        title: "Recover a damaged block length",
        body: "Open a local song and select the affected track. In **MIDI → SysEx Bulk Dump Editor**, a bad count of 0 or 7 brings up recovery tools. All checks run locally and leave your open song alone.",
        steps: [
          "Choose **Check block lengths** to look in Undo. If you have another copy, choose **Compare local backup…** and select a .SON or .BON. The resolution, track position and event records must agree apart from the damaged counts.",
          "With no matching Undo, the player checks GS, U-20/U-220, MT-32 and Kawai K1 messages. It follows a message across a wait and checks all its damaged lengths together. For a K1 bank, all 32 patch checksums must agree. Several lengths can still fit.",
          "Have a recording from before the damage? Choose **Match MIDI capture…** and open a .syx, .bin or Hatari MIDI log (.txt) up to 4 MiB. Include every SysEx message from that track in order. This works across devices, even without a checksum. A recording can’t confirm waits or unused bytes.",
          "When every block has one answer, download the separate copy. **Download possible .SON** means the result relies on checksums. If any block has several answers or no match, look for a backup or replace the packet from trusted records.",
        ],
        note: "Keep MIDI output off when inspecting a recovered file. A matching checksum can hide other changes to the data or device address.",
      },
      {
        title: "Change a wait between two packets",
        body: "In **MIDI → SysEx Bulk Dump Editor**, choose **Edit wait**. The tick stays fixed. Choose a command and enter the stored value. Use **Update Handshake** to save both fields or **Undo handshake edit** to restore them.",
        steps: [
          "**Wait and continue** pauses inside a message. **Wait and restart** closes it first. Both count only the low seven bits. A stored value of 129 waits for one reply byte.",
          "**Ignore bytes** uses the full 0–255 count. **Wait for EOX** waits for F7 on the Atari when the value is at least 128. Smaller values time out immediately there.",
          "Open **Check device replies** to see what the change does before sending. You can also press **E** on the track to edit each field separately.",
        ],
        note: "In a 384 PPQN song, E uses the original file ticks. The bulk editor also shows that position when you edit the wait.",
      },
      {
        title: "Check a Roland message before you save",
        body: "Open a packet and choose **Check Roland DT1**. The editor follows the pauses in the message and checks the address and data together. It works with GS, U-20, U-220 and MT-32 messages up to 128 data bytes.",
        steps: [
          "Check the address and data first. If the message spans several packets, save earlier changes and open the final packet.",
          "Choose **Use … in draft** to replace the checksum. Check it again, then choose **Update Packet** to save. Checking sends nothing.",
          "For other formats, open **Manual checksum** and enter only the range specified in your instrument manual. The editor skips F0 and F7 at the edges.",
        ],
        note: "A checksum can match even when the address or device is wrong. Keep an untouched copy of the song.",
      },
      {
        title: "Try a transfer without a device",
        body: "On a track with waits or short packets, open **Check device replies**. You can do this with a shared song, even on a phone. Nothing leaves the editor.",
        steps: [
          "Choose **All replies** to see how many bytes each player would send if the instrument answered on time.",
          "Try **First reply only** or **No replies**. Look for the wait where the web transfer would stop. An Atari could keep sending after the timeout.",
          "Choose **Test reply bytes** and paste one line of hex per wait. Use a dash for a missing reply. Try **F0 7D 0A 0B F7**. Four bytes count toward a byte wait. F7 ends the SysEx message.",
          "For two end-of-message waits from the same device, try **F0 7D F7** on the first line and **90 30 40** on the second. Select **Keep ST input status between replies**. The Atari remembers F0, so the Note On can end the second wait.",
          "Read the tick beside each packet. A packet saved at tick 302 can run from tick 6 when linked to the first packet. The time spent waiting for the instrument is extra.",
        ],
        note: "A channel message can interrupt a SysEx reply and release the Atari’s wait for its end. The standard web transfer waits for F7. Check any missing packet warnings before sending. A final wait can cause 3.21 to treat the track end as instrument data.",
      },
      {
        title: "Compare a MIDI capture",
        body: "Select **Compare transfer bytes** under **Check device replies**. For ordinary packets, look directly under **Bulk Dump Sequence**.",
        steps: [
          "Choose **Compare capture…** and open raw SysEx (.syx or .bin) or a Hatari MIDI log (.txt) up to 4 MiB. Use this track’s output alone. The file stays on your device.",
          "Select the first difference. The editor jumps to that byte and shows the original event and tick. A dash means the byte is missing.",
          "Look for an extra F7, an unfinished message or data from the end of the track. Check the song for a missing packet before connecting an instrument.",
        ],
        note: "The check skips MIDI Clock and other realtime bytes. It compares outgoing data. A match cannot confirm that the instrument received it.",
      },
      {
        title: "Review a reply before continuing",
        body: "On a local song with complete packets and waits, open **Review 3.21 replies · Serial MIDI**. This needs a dedicated duplex serial MIDI adapter. Back up the instrument and check its device ID first.",
        steps: [
          "Use **Check device replies** first. Incomplete packets and ambiguous waits stay in the offline check.",
          "When ready to transmit, select **Choose adapter and send with review**. This sends the first part of the sequence. A missing reply or an unexpected status pauses it. An end-of-message value below 128 pauses immediately.",
          "Choose **Stop transfer** if the instrument is busy or the reply looks wrong. **Continue once** follows the Atari through that one wait. The next exception pauses again.",
          "For a known setup that expects missing replies, **Continue automatically for this send** lets the sequence run through those waits. Check the warning and the new send button before choosing an adapter. This choice clears after one send.",
        ],
        note: "Continuing can overwrite instrument memory after a missed reply. The final count of exceptions cannot confirm that the instrument received the whole setup.",
      },
      {
        title: "Keep hardware transfers deliberate",
        body: "Leave SysEx transmission disabled while investigating an old song. A dump can overwrite user memory. Back up the instrument and confirm its model, device ID and contents before considering a transfer. The player restricts setup transmission to local songs. A drive or shared song can still be inspected.",
      },
    ],
    related: ["hr16", "kawai-k1", "roland-u20"],
  },
  {
    slug: "midi-timing",
    topic: "Sync & tempo",
    art: "midi",
    title: "Sync to MIDI Clock and pace a DIN output",
    description:
      "Follow an external clock, read the LOCKED and WAITING indicators, and choose between direct output and cable timing for a vintage MIDI rig.",
    keywords:
      "MIDI CLK sync song position pointer tempo master clock slave DIN latency jitter stuck notes playback chase click timing",
    action: studio,
    parts: [
      {
        title: "Pick one clock source",
        body: "Use the internal clock to follow the song’s tempo changes. To run the sequencer from a drum machine, set that machine to send MIDI Clock and transport messages.",
        steps: [
          "Connect its output to an interface input. In **MIDI Settings & 6-Port Routing**, choose that input as **ST In**.",
          "Select **MIDI CLK** on the transport. Start the drum machine.",
          "Check that the displayed tempo follows the source. The player suppresses outgoing clock and transport while following the external source.",
        ],
      },
      {
        title: "Check the incoming clock",
        body: "Open **MIDI → Studio check → MIDI clock** and choose an assigned input. This meter listens without changing the player’s clock source. Try a steady beat first.",
        steps: [
          "After 25 pulses the meter has 24 intervals and a full beat for its tempo reading. Start and Continue reset the count.",
          "The meter keeps up to 96 intervals. **Jitter** shows how far 95% of them fall from the median interval. A **long gap** exceeds one and a half times that median.",
          "If pulses share a timestamp, the interface or browser may be grouping them. Use **Reset meter** and compare another connection at the same tempo.",
        ],
        note: "A deliberate slowdown can also create a long gap. To diagnose audio delays, try the [playback and audio return checks](/guides/playback-timing).",
      },
      {
        title: "Read the transport",
        body: "Each incoming pulse advances a twenty-fourth of a quarter note. The tempo estimate spaces events between pulses and leaves the song’s saved tempo alone.",
        table: [
          ["State or message", "Expected result"],
          ["LOCKED", "Tempo follows arriving clock pulses"],
          ["WAITING", "After half a second without pulses, notes release and position holds"],
          ["Stop then Continue", "Playback resumes from the held position"],
          ["Song Position Pointer", "The sequencer locates to the requested position"],
        ],
      },
      {
        title: "Try an older DIN destination",
        body: "Return to internal playback and stop. Choose **Flags → MIDI output timing**. **Direct** hands timing to the driver. **DIN cable** spaces song messages at 31,250 bits per second. This can help a vintage destination that struggles with dense bursts.",
        diagram: "timing",
        note: "DIN pacing applies when starting internal playback. Thru, manual transfers, the built-in synth, external sync and starts with recording armed use direct timing.",
      },
      {
        title: "Stop a queued passage",
        body: "If Stop used to leave a few notes playing, try the same passage again. On outputs without a cancel command the player keeps the future notes and clock pulses locally. Only the last 10 ms go to the driver. Stop waits for any messages already there before releasing notes. Ports with a working cancel command keep their normal buffer.",
        note: "With all six routes set to MIDI outputs, normal internal playback uses the same clock as the MIDI driver. If a route uses the built-in synth, the player keeps following the audio clock.",
      },
      {
        title: "Check an output for late messages",
        body: "Choose **MIDI → Studio check → Playback** with a MIDI output selected. Under **MIDI output timing**, find the device name. Sending two parts to the same device gives you one set of readings.",
        steps: [
          "Choose **Reset counts** and play the passage. **Late sends** counts messages the player gave to the browser’s MIDI driver more than 1 ms after the requested time.",
          "On a port without a cancel command, **Queued locally** shows what the player can still withdraw. **Cancelled** can rise when you stop. **Longest stop wait** shows how far ahead the driver already had messages.",
          "If you see **Send errors**, check the connection and permissions. If sends are on time but the sound is late, check the instrument and audio path.",
        ],
        note: "Resetting counts leaves playback alone. Messages without a scheduled time stay out of the timing figures. The meter cannot hear the instrument or measure how long the driver took to deliver a message.",
      },
      {
        title: "Check for running status",
        body: "Some interfaces save cable time by sending a repeated channel status byte only once. If yours does, choose **Flags → DIN running status → Assume on** with DIN cable timing enabled. The player adjusts the spacing between messages. It still gives the browser every byte.",
        note: "Leave this off if you are unsure. The player cannot switch the interface itself. A loop cut, a mixer move or a clock pulse on another port can change the spacing. With **Atari ST** timing and the saved tempo, the player also allows for a new status byte after a rest. Try a dense passage followed by a pause.",
      },
      {
        title: "Use a recorded Atari counter",
        body: "The Atari can repeat a status byte after a quiet gap. The timing counter keeps running even while the song is stopped. A song file alone leaves its starting value unknown.",
        steps: [
          "If you captured a performance with the 3.21 comparison tools, open the exact .SON that was used. Choose Atari ST timing, DIN cable and **DIN running status → Assume on**.",
          "Stop playback and use internal sync. In **MIDI → Studio check → Playback**, expand **Atari running status** and choose **Check counter…**. Select **counter.json** from that run.",
          "Check the starting counter and missed timer services. For a song that starts at bar one, newer captures also show **Timer before Start**. **Position 0 first** means the Atari tells the receiving sequencer to go to the beginning before sending Start.",
          "If **Start rewind** appears, the player knows how far the Atari clock advanced during preparation. **File ticks held for the next scan** shows how many ticks had to wait while the Atari finished sending the opening group. Those notes still play.",
          "Choose **Use recorded counter**, then Start at the saved position. Choose **Use estimated counter** to return to ordinary playback.",
        ],
        note: "The player checks the file locally. Loading a counter does not start playback or send MIDI. Seeking and Continue use estimates. Editing the music, changing timing or opening another song clears the recording.",
      },
      {
        title: "Check the cable queue",
        body: "With **DIN cable** selected, play the passage and open **MIDI → Studio check → Playback**. **Longest cable wait** is the additional time behind earlier packets on the same output. It excludes the opening hold and browser delay. Separate output ports can help if one part holds up another.",
        note: "The player estimates bytes on the cable. **Status bytes saved** assumes the interface compresses repeated channel messages. The browser still sends complete messages. Use **Reset counts** before changing settings and comparing another pass.",
      },
      {
        title: "Find the bottleneck",
        body: "Two ports routed to one physical device share its cable. A long setup dump can hold up later clock messages. [Check the setup time](/guides/sysex-and-banks) before the first notes. Compare the same passage with separate outputs, then try Direct if the interface already handles pacing. Stop or use Panic to cancel a pending run.",
        note: "With **Flags → Internal clock** set to **Atari ST**, DIN cable mode also estimates the startup delay and the time 3.21 spent processing overdue ticks. It keeps complete messages even if the Atari would have skipped notes.",
      },
    ],
    related: ["connect-midi", "tap-sync", "midi-time-code"],
  },
  {
    slug: "export-midi",
    aliases: ["SON to MIDI", "export MIDI file"],
    topic: "MIDI & hardware",
    art: "disk",
    title: "Convert Atari ST .SON to a MIDI (.MID) file",
    description:
      "Convert C-Lab Notator SL and Creator .SON files to Standard MIDI (.MID) in your browser. Compare DAW, GM, multi-port, and 3.21 exports for Logic or Cubase.",
    keywords:
      "convert Atari ST C-Lab Emagic Creator Notator SON to MID Standard MIDI File SMF DAW Logic Pro Cubase Ableton Live Reaper Reason FL Studio GarageBand MIDI port 3.21 export multitrack converter online free",
    action: pickSong,
    parts: [
      {
        title: "Keep the original alongside the export",
        body: "Open a copy of the .SON in [the .SON to MIDI converter](/son-to-midi) or directly in [the player](/player?open=1). Everything runs locally in your browser. Listen through the intro and a pattern change, and note the first sounding bar, tempo and lead part. A MIDI file carries musical messages. Keep the .SON for its editable pattern structure and score settings.",
      },
      {
        title: "Choose one of four MIDI exports",
        body: "Open **File**. Pick the command that matches what the receiving program needs. For a modern synth, [check Auto Map](/guides/auto-map) before using the DAW or song exports.",
        table: [
          ["File command", "What you get"],
          [
            "Export MIDI for DAW (.MID)",
            "SMF Type 1 with one track per port and channel, track names, markers, tempo/key/time signatures, lead-in chase, note cleanup, and smart GM mapping",
          ],
          [
            "Export Song as MIDI (.MID)",
            "Tracks grouped by source slot with the applied GM channel map and mixer defaults",
          ],
          [
            "Export Original MIDI by Port",
            "An ordered pass through the arrangement or selected pattern, one data track per used port",
          ],
          [
            "Export Pattern 3.21 MIDI",
            "A single pattern using the original sequencer’s export rules",
          ],
        ],
        note: "You can also right-click any track row in Tracks and export a single track as MIDI.",
      },
      {
        title: "Use DAW export for Logic, Cubase, Ableton or Reaper",
        body: "Choose **File → Export MIDI for DAW (.MID)** when importing an Atari song into Logic Pro, Cubase, Ableton Live, Reaper, Reason, FL Studio or MuseScore. It writes a Standard MIDI File Type 1 arranged with one track per `(port, channel)` destination alongside track and instrument names.",
        steps: [
          "Section markers, tempo changes, time signatures, key signatures, and embedded text or lyric events travel cleanly to Track 0.",
          "Pre-bar-1 lead-in setup (bank, program, volume, pan, expression and pitch wheel) is chased to tick 0 so patches sound from beat one.",
          "Note sanitization fixes zero-length notes, resolves overlapping hits, drops orphan note-offs and resets sustain at the end so instruments do not hang.",
        ],
      },
      {
        title: "Retain the hardware performance",
        body: "The port export preserves original channels, program changes, complete SysEx, evaluated RMG messages, tempo map and the 192 or 384 tick division. It leaves out metronome, transport, proprietary mixer faders, interactive waits and audition mutes.",
        note: "A .MID with embedded SysEx may reprogram an instrument. Check the destination’s import and playback settings before routing it to hardware.",
      },
      {
        title: "Check the result in your DAW",
        body: "Start with software instruments. Import into a fresh project.",
        steps: [
          "Choose to follow the file’s tempo map when the DAW offers that option.",
          "Check the first note and a later bar against the original. Keep any space for a setup passage.",
          "If two parts change one another’s patches, check whether the DAW merged the ports. Route the imported tracks to separate instruments.",
          "Listen to the drum notes and check the kit. A local approximation of a vintage sound bank does not travel with the MIDI file.",
        ],
      },
    ],
    related: ["auto-map", "import-midi", "son-file-format"],
  },
];
