import { studio, alexa, type Guide } from "../types";

export const syncGuides: Guide[] = [
  {
    slug: "midi-time-code",
    topic: "Sync & tempo",
    art: "midi",
    title: "Follow MIDI Time Code with a .REF file",
    description:
      "Line up a song with a video or recorder. Match the frame rate, map Notator ticks to SMPTE positions and check that the player chases the right frame.",
    keywords:
      "MTC SMPTE offset frames locate chase external video timecode sync reference .REF Unitor quarter full frame ST In timing",
    action: studio,
    parts: [
      {
        title: "Check the signal at the source",
        body: "If the other machine sends hours, minutes, seconds and frames over MIDI, choose MIDI Time Code. For a pulse at a musical tempo, use [MIDI Clock](/guides/midi-timing). For a timecode signal on an audio channel, use [Tape sync](/guides/tape-sync).",
      },
      {
        title: "Give the song a reference",
        body: "A Sync Reference relates the position in your song to a point on the recorder. For example, bar one might begin one hour into the master timeline. Stop the player and open **MIDI → MIDI Time Code**.",
        steps: [
          "If Slot 5 already holds a reference, choose **Save .REF** before replacing it.",
          "Choose **Load .REF** for the original file. Look through **Reference points** to check the starting position and the tempo changes.",
          "For a steady piece without a file, set Start Tick, End Tick, Tempo, Start timecode and Frame Rate. Choose **Create Fixed Ref**. Check the source for the exact frame rate and drop-frame setting.",
        ],
        note: "Use **Tick → SMPTE** on a known downbeat. Then check another point near the end. An error that grows over time suggests a rate or tempo mismatch.",
      },
      {
        title: "Find a cue before bar one",
        body: "In **Tick ↔ SMPTE lookup**, enter a timecode or a subframe count and choose **SMPTE → Tick**. A time before your first reference point uses the opening tempo. A negative tick means the cue comes before bar one. Choose a time earlier than the last reference point, which closes the final interval.",
        steps: [
          "For a precise position, leave **Snap timecode like 3.21** off. A high resolution song can show half ticks.",
          "To reproduce the Atari frame lookup, turn it on. Subframes 00 through 59 use the current frame. Subframes 60 through 79 advance to the next one.",
          "To go the other way, enter a tick and choose **Tick → SMPTE**. This direction needs an existing point at or before that tick.",
        ],
        note: "Looking up a cue leaves playback, the saved reference and incoming timecode unchanged.",
      },
      {
        title: "Let the recorder run the transport",
        body: "In **MIDI Settings & 6-Port Routing**, select the source as **ST In**. Return to Sync Ref, enable **Follow timecode (ST In or Tape)** and start the recorder.",
        table: [
          ["Message", "What to expect"],
          ["Full frame", "Locates silently. Requires SysEx access."],
          ["Forward quarter frames", "Start and advance the player"],
          ["Reverse sequence", "Moves the position without playing notes"],
        ],
      },
      {
        title: "Rehearse a cue",
        body: "Stop the source, move it a few seconds before your cue and play through. The first attack should land on the same frame every time. The player’s own **Start** runs locally. Stop local playback to return to the external source. Turn off following to resume normal internal playback.",
      },
    ],
    related: ["tape-sync", "fittime", "midi-timing"],
  },
  {
    slug: "tape-sync",
    topic: "Sync & tempo",
    art: "listen",
    title: "Sync to tape with an LTC stripe",
    description:
      "Export a timecode WAV for a dedicated recorder track, then follow the returning audio signal and check for drift, a missing channel or a lost lock.",
    keywords:
      "audio input SMPTE linear timecode time code LTC striped tape audio interface track wav microphone recorder tape sync",
    action: studio,
    parts: [
      {
        title: "Prepare the reference",
        body: "Linear timecode (LTC) carries position as an audio signal. The player uses a [Sync Reference](/guides/midi-time-code) to translate that position into song ticks. Match the reference to your recording before you start. Its timecode points must increase as the song progresses.",
        note: "Keep the timecode channel out of your speakers, headphones and music mix. Route it separately all the way to the recorder and back.",
      },
      {
        title: "Make a stripe for a new session",
        body: "If the tape already has a timecode track, skip to the input setup. For a new recording, open **MIDI → Tape sync & LTC**.",
        steps: [
          "Choose the sample rate of the recording session. Allow time before the music starts for the recorder to get up to speed.",
          "Set **Pre & post-roll**. Check the displayed start position and duration. Choose **Save WAV**.",
          "Place the 16-bit mono WAV at that start position on its own track. Leave the track at its original speed.",
        ],
      },
      {
        title: "Follow the returning track",
        body: "Stop playback and check **Follow timecode for this song**. Choose the audio interface and the channel carrying the return. Select **Enable input**, grant capture permission and start the recorder. The meter should respond. Forward frames play the song. Reverse locates silently.",
        table: [
          ["Symptom", "Check first"],
          ["No level", "Input permission, device and left or right channel"],
          ["Level without lock", "Reference rate, drop-frame setting and clean consecutive frames"],
          ["Music cuts off", "Broken or interrupted signal. Lost timecode releases notes."],
        ],
      },
      {
        title: "Release the device",
        body: "Closing the panel keeps the return active. Choose **Stop input** to release the audio device. Timecode following then listens on ST In until you turn it off. The browser processes the incoming audio locally. Check the actual delay on your interface before a take.",
      },
    ],
    related: ["midi-time-code", "human-touch", "midi-timing"],
  },
  {
    slug: "tap-sync",
    topic: "Sync & tempo",
    art: "keys",
    title: "Lead a song from the keyboard with Tap Sync",
    description:
      "Set a count-in, follow a performer with the Tempo Interpreter and decide when to record a changing tempo in the song.",
    keywords:
      "play in time tempo interpreter pre taps MIDI keyboard tempo rec tapping live follow conductor click maximum BPM response",
    action: studio,
    parts: [
      {
        title: "Decide who sets the tempo",
        body: "To find a starting tempo, open **MIDI → Tap Sync** and tap **TAP** in time with the band. To keep leading the song through a performance, send regular notes from a [MIDI input](/guides/connect-midi) and set up the Tempo Interpreter.",
      },
      {
        title: "Set up a count-in",
        body: "Try one tap per quarter note in a four-beat bar. Stop playback before changing the settings.",
        steps: [
          "Check **Use Tap Sync for this song** and **MIDI input**. Set **Tap step** to a quarter note and **Pre-Taps** to 4.",
          "Set **MIDI In through** to the highest channel you want the interpreter to accept. Keep other playing outside that range.",
          "Choose **Save settings**. Play four evenly spaced taps. Give the fifth tap on the first beat of the piece and keep tapping.",
        ],
        note: "Use the keyboard for the count-in. Pressing Start on the transport runs the song locally. Tap Sync keeps MIDI monitoring active, so choose a suitable sound for the tapping key.",
      },
      {
        title: "Make tempo changes easier to follow",
        body: "Try one slow-down across a bar. Keep the same tapping division. Change one setting and repeat the passage.",
        table: [
          ["Control", "What to adjust"],
          ["Window (ticks)", "How far from the expected beat a tap can land"],
          ["Max Step (BPM)", "How much the tempo can change at once"],
          ["Tap click and Adjustment click", "Audible cues for the tap and correction"],
        ],
      },
      {
        title: "Keep the part you want",
        body: "Taps outside a take adjust the live tempo. To keep tempo changes, use **Record Tempo** and record a short pass on a separate track. Stop and inspect the tempo events in the [event list](/guides/event-list-matrix). Tempo recording leaves the separate Slot 5 reference in place.",
      },
    ],
    related: ["human-touch", "record-midi", "midi-timing"],
  },
  {
    slug: "human-touch",
    topic: "Sync & tempo",
    art: "midi",
    title: "Turn drum hits into notes with Human Touch",
    description:
      "Choose an audio trigger, reject double hits and record a MIDI part. Learn how the optional gate bridge maps three outputs to MIDI.",
    keywords:
      "C-Lab trigger audio drum gate Human Touch threshold retrigger input microphone note clock ST pulse P_USER strobe",
    action: studio,
    parts: [
      {
        title: "Choose what a hit should do",
        body: "Open **MIDI → Human Touch** with the player stopped. To make a MIDI part, enable **Record hits as notes**. To steer the tempo, use **Follow hits with Tap Sync** and check the step and count-in under [Tap Tempo](/guides/tap-sync). You can record notes without changing the clock.",
      },
      {
        title: "Set up one drum",
        body: "Use a single, well-separated sound for the first pass. Select a destination track and make sure the chosen MIDI key plays the drum you expect.",
        steps: [
          "Set Channel, Key and Velocity. Choose **Save settings**.",
          "Select the audio input and side carrying the hits. Choose **Enable input** and allow capture. Use headphones so the click stays out of the input.",
          "Play isolated hits, then a quick pair. Watch for extra triggers or missed hits. Adjust **Threshold** against the incoming level.",
        ],
        note: "If the ring of the drum adds a second hit, increase the retrigger interval. Back it off if two intentional strokes start to count as one. Stop input before saving changed song settings.",
      },
      {
        title: "Record a short take",
        body: "Record a bar and check the note starts against your other tracks. Each accepted hit gets the chosen velocity and lasts eight file ticks. The resulting track contains MIDI notes. Audio stays on this device. Choose **Stop input** when you finish, even if you closed the panel earlier.",
      },
      {
        title: "Use the optional output bridge",
        body: "To drive an external MIDI destination from stored gate commands, select a hardware port and a dedicated channel. Reserve three adjacent notes beginning at **First note** and choose **Connect**.",
        table: [
          ["Output", "MIDI route"],
          ["Gates 1–3", "The three notes, in order"],
          ["Strobes", "Controller 16 on that channel"],
        ],
        note: "The bridge sends MIDI. Check what the receiving device accepts before connecting. A device with a gate input may need a separate converter.",
      },
    ],
    related: ["tap-sync", "record-midi", "event-list-matrix"],
  },
  {
    slug: "fittime",
    topic: "Sync & tempo",
    art: "score",
    title: "Fit a musical cue to video with Fittime",
    description:
      "Work out the tempo for a fixed scene length, or find where a cue ends at a tempo you already like. Try a ten-second example.",
    keywords:
      "film video fit time SMPTE tempo BPM calculation duration calculator locators end tick start tick film cue sync",
    action: alexa,
    parts: [
      {
        title: "Mark the start and cut",
        body: "Suppose the music must fill a ten-second shot. Set the left locator to the start of the phrase and the right locator to the cut. Open **Options → Fittime Calculator**. Check that Start Tick and End Tick describe the intended passage. Set the frame rate of the project.",
      },
      {
        title: "Try a four-bar example",
        body: "In 4/4, four complete bars span 16 quarter notes. At 96 beats per minute those notes occupy exactly ten seconds. Measure to the beginning of bar five to include the whole fourth bar.",
        steps: [
          "Use a copy of the song. Enter 0 as **Start Tick**. Choose the end tick for the song’s resolution from the table.",
          "Enter 10 in **Duration (seconds)**. Choose **Calculate Tempo from Duration**.",
          "Check **Tempo (BPM)** against 96. If it reads twice or half that amount, check the tick range and resolution.",
        ],
        table: [
          ["Ticks per quarter", "End Tick for 4 bars from zero"],
          ["192", "3,072"],
          ["384", "6,144"],
        ],
      },
      {
        title: "Keep the tempo instead",
        body: "For a cue with a fixed feel, enter the desired duration and tempo. Choose **Calculate End Tick from Tempo**. Compare that position with the next downbeat. Try trimming a pickup or holding a final chord if the cut falls between beats.",
      },
      {
        title: "Apply and listen through the cut",
        body: "Choose **Set Song Tempo** to change the song’s base tempo or **Insert Tempo Event** to write a change. Check for later tempo events and restore the previous tempo after the cue if necessary. Play from before the entrance through the next scene.",
        note: "Fittime has its own frame-rate setting. If you are also following a [Sync Reference](/guides/midi-time-code), check its rate and tempo map separately.",
      },
    ],
    related: ["midi-time-code", "tape-sync", "arrange-patterns"],
  },
];
