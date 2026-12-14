import { alexa, studio, type Guide } from "../types";

export const importGuide: Guide = {
  slug: "import-midi",
  aliases: [
    "MIDI to SON",
    "MID to SON",
    "MIDI file to SON",
    "play MIDI file",
    "open .MID",
    "open MIDI file",
  ],
  topic: "Files & recovery",
  art: "disk",
  title: "Import a MIDI file into a Notator song",
  description:
    "Bring a .MID file into a new pattern, check where each part landed and understand why a multi-channel arrangement can appear as one track.",
  keywords:
    "Standard MIDI file SMF type 0 type 1 format 2 PPQ division .mid DAW import tempo time signature convert MIDI to SON",
  action: studio,
  parts: [
    {
      title: "Open a destination song first",
      body: "Use **File → New Song (3.21)** for a clean import. If you want to combine two arrangements, save a copy of the destination song before you start. Import can change its tempo and meter even if the existing tracks are full.",
      steps: [
        "Select the pattern where the imported parts should begin.",
        "Choose **File → Import Standard MIDI (.MID)**. Pick a .mid or .midi file.",
        "Read the format and track count in the import notice. The importer looks for free slots from the start of this pattern onward. Check the following patterns for overflow.",
      ],
    },
    {
      title: "Find the missing parts",
      body: "MIDI channels and tracks are different. A Format 0 file can have an entire performance on a single track. Open the [event list](/guides/event-list-matrix) and read the channels before assuming anything was lost.",
      table: [
        ["File layout", "Import behavior"],
        ["Format 0", "The channels stay together"],
        ["Format 1", "Each track with imported events uses a free slot"],
        ["Empty conductor track", "Takes no slot if it produces no events"],
        ["Format 2 or SMPTE division", "Re-export as Format 0 or 1 with ticks per quarter note"],
      ],
    },
    {
      title: "Check time and key",
      body: "The first tempo becomes the song tempo. Later tempo changes become track events. Only the first time signature is imported and the key signature is skipped. Set up any later meter changes and check the key before reading the score.",
      note: "The importer scales timing to 192 or 384 ticks per quarter note. Compare tightly spaced grace notes with the source file.",
    },
    {
      title: "Keep an editable version",
      body: "Listen to the opening through the built-in synth before connecting external equipment. Inspect the programs and any [device setup messages](/guides/sysex-and-banks). Save a separate **.SON** and keep the original MIDI file for comparison.",
    },
  ],
  related: ["export-midi", "arrange-patterns", "event-list-matrix"],
};

export const thruGuide: Guide = {
  slug: "midi-thru",
  topic: "MIDI & hardware",
  art: "midi",
  title: "Fix doubled notes and missing MIDI controls",
  description:
    "Set MIDI Thru for a local keyboard, check input filters and restore programs and volume when starting halfway through a song.",
  keywords:
    "MIDI thru auto off input filter CC feedback loop echo panic notes doubled local control chase true program volume flags locate",
  action: studio,
  parts: [
    {
      title: "Listen for two paths",
      body: "If pressing a single key gives a doubled attack, your keyboard may be sounding locally and again from the sequencer. Stop playback. Turn off Thru and play the same key. If doubling stops, choose one monitoring path before recording.",
      note: "For a note that keeps ringing, stop the return path first, then choose **MIDI → All Notes Off (Panic)**. Connect one device at a time.",
    },
    {
      title: "Choose a Thru mode",
      body: "Open **MIDI → MIDI Options, Thru & Chase**. On **Thru**, check the mode for this song. Confirm the selected track’s output port and channel. Choose **Apply Input & Thru** when ready.",
      table: [
        ["Mode", "What gets through"],
        ["Off", "You can still record, with no MIDI Thru"],
        ["Auto-Off", "Skips the chosen output channel while forwarding the others and SysEx"],
        ["All On", "Forwards all channels and SysEx, subject to filters"],
      ],
    },
    {
      title: "Track down a missing pedal or bend",
      body: "The boxes under each input port block those events from both recording and Thru. A checked **CC** blocks the sustain pedal along with other controllers.",
      steps: [
        "Find the port used by the keyboard. Check the **Notes**, **CC** and **Bend** boxes for unwanted blocks.",
        "Clear the block for the messages you want to receive and apply the changes.",
        "Record one note and a pedal movement. Check for the note and controller 64 in the event list.",
      ],
    },
    {
      title: "Start in the middle of a song",
      body: "If playback sounds different after jumping to a chorus, check the **Flags** tab. **TRUE Program** chases earlier Program Changes and **TRUE Volume** chases controller 7. Choose **Apply Song Flags**. Compare a start at the chorus with a run from the beginning. A sound bank sent by SysEx may still require its setup track.",
      note: "With **Flags → Cycle timing → Notator 3.21**, the next pass keeps the mix from the end of the last pass. To reset the mix on each pass, put the changes inside the loop. A song with original MIDI Mixer automation needs its intended mixer on port A. A synth there may interpret the faders as pitch bends.",
    },
  ],
  related: ["connect-midi", "record-midi", "sysex-and-banks"],
};

export const workflowGuides: Guide[] = [
  {
    slug: "keyboard-macros",
    topic: "Editing & timing",
    art: "keys",
    title: "Make a keyboard macro for a repeated edit",
    description:
      "Record a shortcut to select and solo the next track. Check an old song’s macros and learn which commands can run in the browser.",
    keywords:
      "Alt Space Shift shortcuts keyboard macros record hotkeys main page event list live faders buffer solo triggers right Shift",
    action: alexa,
    parts: [
      {
        title: "Inspect the song’s shortcuts",
        body: "Choose **Options → Keyboard macros**. A song can carry its own set of commands. Choose a stored shortcut and read its steps. Check where it starts, especially if a key has a different meaning in the event list. Older songs may need an upgrade to 3.21. Keep the original file.",
      },
      {
        title: "Move down and solo",
        body: "Try this on a demo with two occupied tracks next to each other. Select the upper one on the main page. Pick an unused trigger.",
        steps: [
          "Press **Alt + Space**. Hold the **right Shift** key and press a letter, then release both keys.",
          "Press the **down arrow**, then **O**. Press **Alt + Space** again to finish recording.",
          "Check that the preview selects the next track and solos it. Check for any replacement warning. Choose **Save & enable** and close the dialog.",
          "Try the trigger once on the main page. Check the selected track and listen to the solo before moving on.",
        ],
        note: "If your computer takes Alt + Space, use **New macro** in the dialog and try **Next track + Solo**.",
      },
      {
        title: "Choose the starting screen",
        body: "The player checks commands against the starting screen you reviewed. Set **Start on** for the place you’ll use the trigger.",
        table: [
          ["Start on", "Example"],
          ["Main page", "Down, O selects the next track and uses Solo"],
          ["Event list", "E, M leaves Events and opens Live faders"],
        ],
      },
      {
        title: "Reopen with control",
        body: "**Save** stores the shortcut in the song. Enabling it lasts for the current session. Review and enable it again after reopening. During Buffer recording, note keys take priority. You can inspect unsupported steps such as pointer records. The player executes only supported commands and never uses a macro to access your files or devices.",
      },
    ],
    related: ["keyboard-shortcuts", "live-faders", "event-list-matrix"],
  },
  {
    slug: "copy-parts",
    topic: "Editing & timing",
    art: "score",
    title: "Copy a bar, track or whole pattern",
    description:
      "Repeat a drum phrase into another track, keep the original intact and make a chorus variation that you can edit independently.",
    keywords:
      "segment multi segment copy track swap merge pattern ticks region loops repeat arrangement destination 32-track",
    action: alexa,
    parts: [
      {
        title: "Choose what to duplicate",
        body: "To change every repeat together, keep a loop and edit its [source notes](/guides/edit-piano-roll). To vary the last bar independently, make a copy. Save the song under a new name before copying over any existing music.",
        table: [
          ["Copy menu command", "Choose it for"],
          ["Segment Copy", "A specific time range, repeated if needed"],
          ["Track Copy / Swap / Merge", "A whole part and its destination"],
          ["Pattern Copy", "A new section with a different ending"],
        ],
      },
      {
        title: "Make two copies of a drum bar",
        body: "In a 4/4 song at 192 ticks per quarter, one bar spans 768 ticks. Pick a track with actual notes in the first bar. Open **Copy → Segment Copy**.",
        steps: [
          "Check the source pattern and track. Select an empty destination track. Leave **All 16 tracks** off.",
          "Set **Src Start Tick** to 0 and **Src End Tick** to 768. A note exactly at 768 belongs to the next bar.",
          "Set **Dst Start Tick** to 0 and **Repeats** to 2. Leave **Replace destination region** off. Check the numbers, then choose **Execute**.",
        ],
        note: "In a 384-tick-per-quarter song use 1,536 ticks for that same bar. If the phrase starts with a pickup, include its actual start.",
      },
      {
        title: "Make the second bar different",
        body: "Solo the destination and check both bar lines in the event editor. Change one hit in the second bar. Listen to both bars, including any sustained notes across the join, and make sure you can hear the second bar before the pattern repeats.",
      },
      {
        title: "Build a second chorus",
        body: "For a whole section, choose **Pattern Copy** and select a spare destination. Enable **Abort if destination occupied**. Check whether your song uses 32-track pattern pairs. After copying, direct the second chorus row in [Arrange](/guides/arrange-patterns) to the new pattern before editing it.",
      },
    ],
    related: ["arrange-patterns", "edit-piano-roll", "hyper-edit"],
  },
  {
    slug: "user-grooves",
    topic: "Editing & timing",
    art: "listen",
    title: "Borrow a groove from another track",
    description:
      "Use a drum part as a timing or dynamics template for a bass line. Save a user groove and learn when to try Adaptive timing.",
    keywords:
      "Groove design user template dynamics accents strength swing timing adaptive minimum hits set 16 slots quantize transfer",
    action: alexa,
    parts: [
      {
        title: "Find a good reference bar",
        body: "Play the bass and drums together. Listen for the particular detail you want, perhaps a kick that lands just behind the beat or a strong accent every second beat. Pick a source track where those attacks stand out. A looped source repeats its pattern.",
      },
      {
        title: "Save the source in a user slot",
        body: "Select the source and open **Quantize → Groove Design / User Grooves**. The song has 16 user slots. The template points to a track, so keep that performance available.",
        steps: [
          "Choose an unassigned slot under **User grooves**. Choose **Use active track as template**.",
          "Check Source pattern and Source track. Choose **Save template** and close.",
          "Select the receiving track, reopen User grooves and pick the saved slot. Leave **Apply to** on **Selected track**.",
        ],
      },
      {
        title: "Take a written part back to the Atari",
        body: "A score comment can look like a loop marker to 3.21. At bar one it can even stop the command. If the template warning appears, choose **Download clean .SON copy** and open that file on the Atari. The selected User slot now points to a new muted track with the same notes, accents and any valid loop. Your source track keeps its score. The open song stays unchanged.",
        note: "The copy uses the selected slot’s current settings. Save any other slot edits first. If there is no empty pattern, choose a different source track.",
      },
      {
        title: "Try timing and dynamics separately",
        body: "Start with a small range and moderate strength. Use the rhythm windows to find the notes that change. Choose **Save & apply**, listen to the part with its reference and use Undo before testing a different approach.",
        table: [
          ["Choice", "Effect"],
          ["Timing", "Moves attacks toward corresponding source hits"],
          ["Dynamics", "Transfers accents. A Dynamic setting of 15 copies the full velocity."],
        ],
        note: "If a fill contains many extra hits, shorten the matching range or choose a sparser source. Watch for a warning about events wrapping across the file boundary.",
      },
      {
        title: "Let the rhythm choose a grid",
        body: "For a line that alternates between straight and triplet figures, try **Adaptive**. Compare trial grids, minimum hit counts and weights. Inspect **Choices by slot** before saving a set. Higher weights favor a slot. A higher minimum discourages a grid that fits only a stray attack. Check how the output grid differs from the trial grid.",
      },
    ],
    related: ["quantize-groove", "hyper-edit", "record-midi"],
  },
];
