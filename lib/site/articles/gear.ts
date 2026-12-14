import { pickSong, type Guide } from "../types";

export const gearGuides: Guide[] = [
  {
    slug: "hr16",
    topic: "MIDI & hardware",
    art: "midi",
    title: "Recover Alesis HR-16 drum patterns",
    description:
      "Explore HR-16 and HR-16B memory in a Notator backup. Hear individual pads, compare kits and save a drum machine pattern or song as MIDI.",
    keywords: "Alesis HR16 HR-16B kit drum machine rhythm percussion pattern RAM pads trigger",
    action: pickSong,
    parts: [
      {
        title: "Look for drum machine memory",
        body: "An HR-16 track can simply ask the drum machine to play pattern 8. To hear that pattern on its own you need a copy of the machine’s memory. Try a setup song or a separate SysEx backup from the same session.",
        steps: [
          "Open **MIDI → MIDI Channel Map**. Use **Device setup** for embedded data or **Load a local sound bank** for a companion backup.",
          "Choose **Browse kits, patterns and drum songs**. Look through the patterns for one with recorded hits.",
          "If you only see trigger assignments, the backup may lack the full pattern directory. You can still compare the assignments with the song’s drum notes.",
        ],
      },
      {
        title: "Listen to the kit and the sequence",
        body: "Choose a pattern. **Hear pads** plays the trigger assignments. **Preview** plays the sequence using the drum machine’s own timing. For a stored song, choose a numbered step to inspect its pattern.",
        note: "The preview is an independent pass through the sequence. It uses GM sounds with saved levels and pan. The original PCM samples are absent from drum machine RAM.",
      },
      {
        title: "Try a kit against the arrangement",
        body: "Compare the matched keys with the kick, snare and hat track names. Stage one pattern as a fixed local kit on the port and channel carrying the notes, then choose **Apply**. Shared trigger keys and unclear assignments may retain their original GM sound. A changing pattern or a different front-panel mode can change which kit is appropriate.",
      },
      {
        title: "Take the hits into a sequencer",
        body: "Choose **Save MIDI** for a populated pattern or drum song. This writes a separate format 0 file at 96 ticks per quarter note. Trigger keys are preserved. Omni exports use channel 10. Import the file into a fresh arrangement to edit the hits and set your own note lengths.",
      },
    ],
    related: ["sysex-and-banks", "auto-map", "export-midi"],
  },
  {
    slug: "kawai-k1",
    topic: "MIDI & hardware",
    art: "keys",
    title: "Find Kawai K1 and K1m patches",
    description:
      "Follow a K1 Multi to its Singles, check the key ranges and hear a browser approximation of a patch from your original sound bank.",
    keywords: "Kawai K1 K-1 K1m K1M single multi card wave factory kit velocity splits",
    action: pickSong,
    parts: [
      {
        title: "Start with the matching bank",
        body: "A K1 Single holds an individual sound. A Multi combines up to eight sections, each pointing to a Single. An old track may call up a Multi by number without including any of those sounds.",
        steps: [
          "Check **MIDI Map → Device setup** for a K1 section. For another backup, choose **Load a local sound bank** and select the .SON, .MID or .SYX.",
          "Open **Browse patches and section routing**. Search by patch name or slot.",
          "Check internal and card locations separately. A Multi from one bank may refer to Singles stored in another.",
        ],
      },
      {
        title: "Trace a missing layer",
        body: "Follow each active section to its Single. Compare the incoming channel with the part and check the lowest and highest allowed key. Play a low note, a high note and two different velocities before deciding that a sound is missing.",
        table: [
          ["If you hear…", "Inspect…"],
          ["Only the bass", "Keyboard split and the section’s channel"],
          ["A different voice on a hard strike", "Velocity range of each section"],
          ["One short drum flourish", "The Single’s delayed percussion sources"],
        ],
      },
      {
        title: "Listen to individual sources",
        body: "Turn on **Layer K1 sources** to hear the separate attacks, delays and tuning inside a patch. Tap a source to listen to it alone. Tap the channel button to hear the combination. For a clear example, try factory Single A-8, **1 Key Beat**. Hold a single note long enough to hear all four hits.",
        note: "Saw 1–19 and Square 1–5 have distinct harmonic shapes. Select two sources in turn to compare them. If they sound almost identical, check the Fine column. A small pitch difference makes the combined sound pulse.",
      },
      {
        title: "Hear how two sources work together",
        body: "Try factory Single C-3, **AnalogBras**. In **Layer K1 sources**, look for **AM S1 → S2**. Play S1 and S2 alone, then play the channel. S1 changes the volume of S2 as the note sounds. Listen for a brighter edge at the attack. Slow modulation can sound like tremolo.",
        note: "The arrows show active pairs. If a partner is muted or outside the key range, the remaining source plays on its own.",
      },
      {
        title: "Try a Multi on the song",
        body: "Preview the patch, then check the channels in use. Retarget a single-channel patch if needed. Stage the desired parts and choose **Apply**. Listen to the same passage with and without the selection. Use **Reset all** and **Apply** to return to original assignments.",
      },
      {
        title: "Interpret what you hear",
        body: "The default preview uses the patch name and wave family. Layered playback uses generated waves, noise and General MIDI samples. Timing, velocity curves and amplitude modulation are estimates. Omnibus loops and original PCM still need the instrument. MIDI output and export keep the song’s original data.",
      },
    ],
    related: ["sysex-and-banks", "korg-m1", "roland-u20"],
  },
  {
    slug: "roland-u20",
    topic: "MIDI & hardware",
    art: "keys",
    title: "Rebuild a Roland U-20 or U-220 setup",
    description:
      "Load a Roland backup, follow a sound patch to its timbres and rhythm setup, and identify the parts that depend on a PCM card.",
    keywords: "Roland U20 U-20 U220 U-220 PCM timbre SN-U110 sound module patches drum map DT1",
    action: pickSong,
    parts: [
      {
        title: "Gather the related files",
        body: "A U-20 sound patch can point to several timbres and a rhythm setup. Keep the files for the same unit and session together. A lone Program Change cannot reconstruct those sounds.",
        steps: [
          "In **MIDI Map**, open **Device setup** for an embedded dump, or choose **Load a local sound bank**.",
          "Pick one .SON or .MID, or select related .syx files from one backup at the same time.",
          "Open **Browse sounds and part routing**. Search by patch slot, name or PCM card.",
        ],
      },
      {
        title: "Follow the selection",
        body: "Distinguish a temporary patch from a write to a stored slot. The instrument can fill a bank without selecting it. Compare the setup track’s later program and the sound control channel with the stored patch.",
        note: "For example, program byte 2 points to I-13 or I-A13 for review. The actual selection depends on the instrument’s control channel and the backup you loaded.",
      },
      {
        title: "Listen one part at a time",
        body: "Preview a part and check its timbre, receive channel and range. A rhythm part can use a different PCM source note for each trigger. A missing card can explain why a few percussion hits sound different.",
        steps: [
          "Stage the complete parts on the correct port. Review any partial part individually.",
          "Choose **Apply** and solo a track that feeds one of those channels.",
          "Compare soft and loud strikes around a split. Listen for the point where the next timbre enters.",
        ],
      },
      {
        title: "Keep the bank with the song",
        body: "A local audition holds the chosen patch fixed. General MIDI approximates the sound family. Preserve the original dump, card details and .SON together if you plan to return to a physical U-20 or U-220.",
      },
    ],
    related: ["sysex-and-banks", "sound-canvas", "connect-midi"],
  },
  {
    slug: "korg-m1",
    topic: "MIDI & hardware",
    art: "keys",
    title: "Audition Korg M1 programs and combinations",
    description:
      "Inspect a Korg M1 bank, check the selected combination and trace split, layered and velocity-switched sounds to their source programs.",
    keywords:
      "Korg M1 combi combination multi bank Korg workstation oscillator drum PCM card timbre",
    action: pickSong,
    parts: [
      {
        title: "Identify the saved material",
        body: "A Program is a sound. A Combination brings several programs together. A full M1 dump can also contain global data and sequencer data. This browser focuses on the sounds and keeps the internal sequencer data in the source file.",
        steps: [
          "Open **MIDI Map → Device setup**. Load a local companion bank if the song contains only a selection.",
          "Expand **Browse saved sounds**. Look for the program, combination or drum kit you remember.",
          "Check the memory location. An internal and a card program may share a number.",
        ],
      },
      {
        title: "Check how the parts respond",
        body: "A bank with a hundred combinations still needs a selection. An enabled setup track that puts the M1 in Combination mode and selects a single MULTI on its global channel gives Auto Map stronger evidence.",
        table: [
          ["Combination", "Try this"],
          ["Layer", "Listen for both parts on the same note"],
          ["Keyboard split", "Play at opposite ends of the keyboard"],
          ["Velocity switch", "Play the same note softly, then firmly"],
          ["Multi", "Check the individual receive channels"],
        ],
      },
      {
        title: "Stage a fixed audition",
        body: "Select a sound in the browser, preview it and stage it on the destination port. Check the channel for a single-channel sound. A Multi retains its own channels. Choose **Apply**. For a drum kit, click a row to hear an assignment.",
      },
      {
        title: "Check the limits",
        body: "Auto Map estimates a family from the main oscillator. A fixed preview can approximate both oscillators at equal weight. Key limits and tuning help recover the arrangement, while the original filters, effects and samples will sound different. A missing PCM card can leave a silent drum region.",
      },
    ],
    related: ["kawai-k1", "sysex-and-banks", "auto-map"],
  },
  {
    slug: "sound-canvas",
    topic: "MIDI & hardware",
    art: "midi",
    title: "Inspect a Roland Sound Canvas setup",
    description:
      "Find GS parts and drum maps in an SC-55 setup. Check variation banks, receive channels, drum keys and saved effect sends before playback.",
    keywords:
      "Roland GS SC-55 SC55 SC-55ST Sound Canvas variation MT-32 percussion reverb chorus effects parts DT1",
    action: pickSong,
    parts: [
      {
        title: "Locate the correct unit",
        body: "In **MIDI Map → Device setup → Sound Canvas**, select the unit on the relevant setup track and port. For a separate backup, use **Load a local sound bank** and select a Standard MIDI file or complete DT1 files together.",
        note: "The panel shows unit numbers starting at one. Bank and Program Change bytes use raw MIDI values. The device ID identifies the module. Check each part for its receive channel.",
      },
      {
        title: "Check a part before changing it",
        body: "Look for a variation bank and the following program change. The local GS player follows these in order. A note can be outside the key limits or a part can have note reception disabled. Those two problems can sound identical.",
        steps: [
          "Choose a part and use its separate preview.",
          "Compare the receive channel, level and pan with the track you want to hear.",
          "If multiple parts share the same channel, choose the one to audition. Otherwise stage the unambiguous channels and choose **Apply**.",
        ],
      },
      {
        title: "Find a missing percussion key",
        body: "Open the drum map. Search by key number or sound and audition a single hit. A standalone map needs a receive channel. Check the level and whether a note-off should stop the sound. A saved play key adjusts tuning while the input key still selects the drum.",
      },
      {
        title: "Listen for movement and space",
        body: "When a GS profile is active, the browser approximates chorus and reverb on the same logical port. Try a passage with controller 93 or 91. Listen for changes between phrases. The browser uses substitute sounds and effects, so keep the original messages for a hardware performance.",
      },
    ],
    related: ["roland-u20", "sysex-and-banks", "midi-timing"],
  },
];
