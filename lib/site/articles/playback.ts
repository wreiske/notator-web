import { alexa, type Guide } from "../types";

export const playbackGuide: Guide = {
  slug: "playback-timing",
  topic: "First steps",
  art: "listen",
  title: "Troubleshoot stutters, loops and song endings",
  description:
    "Compare a busy passage with a known demo, change the browser synth buffer and check why a song repeats, pauses or stops early.",
  keywords:
    "stutter glitch delay audio skips choppy performance playback loops stop tempo timing lag buffer MIDI clock studio check round trip latency microphone metronome click Atari ST YM2149",
  action: alexa,
  parts: [
    {
      title: "Repeat the same short test",
      body: "Write down the pattern and bar where you hear a skip. Play through twice with the player visible. Compare with [Alexa’s Song](/player?demo=alexa) using **GM Synth (Built-in)**. If the transport is moving but you hear nothing, start with the [no sound checklist](/guides/no-sound).",
    },
    {
      title: "Separate sound from timing",
      body: "Under **Flags → Synth buffer**, choose **Automatic** for uninterrupted listening. It schedules further ahead when the browser is busy or the tab is hidden. Choose **Live** for faster response to tempo gestures. Return to the same passage for each test.",
      note: "Recording, external MIDI and clock-following use shorter scheduling windows. A browser can still suspend audio. Keep the player in front for a performance.",
    },
    {
      title: "Hear the Atari metronome",
      body: "Turn on **CLICK** and choose **Flags → Click sound** to switch from **Accented** to **Atari ST**. The Atari sound has a short, steady pitch on every beat. It follows the meter, including triplet divisions. This sound choice stays with the player for the session.",
      steps: [
        "To hear the Atari click alongside an external metronome, enable **MIDI CLICK** in the song settings and route its port to your instrument.",
        "For an external click alone, return to **Accented** with that output connected. With no MIDI click output the player sounds an accented beat locally.",
        "If both clicks sound slightly apart, check the instrument and audio delays. Try **MIDI → Studio check** before changing the notes.",
      ],
    },
    {
      title: "Find out if the player fell behind",
      body: "Play the passage, then open **MIDI → Studio check → Playback**. The counters follow the current song. You can leave them running while the dialog is closed.",
      table: [
        ["Reading", "What it means"],
        ["Gaps over queue", "A timer took longer than the audio the player aimed to schedule ahead. A gap during a rest can be harmless."],
        ["Late or skipped", "A note was already more than 1 ms late. After 50 ms the player skips the attack to avoid a burst of old notes."],
        ["Recoveries", "The player had to jump to the current position. Notes crossed by that jump are outside the skipped count."],
        ["MIDI output timing", "Look for late sends or errors on each selected output. A send can be late even if the player prepared the note on time. The meter stops at the browser’s call to the MIDI driver."],
        ["DIN cable estimate", "With DIN timing on, check how long a message had to wait for earlier traffic on the same output. The player counts paced messages and estimates cable bytes across all outputs."],
        ["Atari playback limit", "See when a screen update could request Stop and when the timer checks the position. Both readings use the current song’s bars and beats."],
      ],
      note: "Use **Reset counts**, close the dialog and repeat the passage with another buffer setting. A clean reading still leaves the interface, speakers and headphones to check.",
    },
    {
      title: "Measure the audio round trip",
      body: "With playback, recording and sync stopped, open **MIDI → Studio check → Audio return**. The test uses the system’s default audio devices.",
      steps: [
        "Turn down the speakers, place a microphone nearby and switch off input monitoring. An interface loopback input also works.",
        "Choose **Play 4 chirps & listen** and allow microphone access. Keep this tab open. Audio stays in the test and is discarded.",
        "Look for three or four detections within 10 ms of each other. Compare the median after changing one device or setting at a time.",
      ],
      note: "This includes the return path and the input. Avoid using the whole figure as a playback offset. With headphones, a separate microphone may hear nothing.",
    },
    {
      title: "Check the repeat controls",
      body: "A short loop can be stored in a track, a Cycle region or the whole-song settings. Listen to where the transport goes when the phrase repeats.",
      table: [
        ["Symptom", "Check"],
        [
          "One drum phrase repeats while the bar count advances",
          "The track’s Repeats and Source views",
        ],
        ["Everything jumps back together", "Cycle, both locators and Flags → Cycle timing"],
        ["The whole song starts again", "Flags → Loop Pattern/Song"],
        [
          "The last pattern keeps playing",
          "Flags → Playback end. Try Play once with whole-song looping off.",
        ],
        ["All parts stop at one bar", "Look for a pattern 0 stop on any Arrange chain"],
      ],
    },
    {
      title: "Choose where an open song ends",
      body: "If the song has no saved Stop, turn off whole-song looping and select **Flags → Playback end**. **Follow track loops** keeps repeating parts running. **Play once** uses the last pattern’s estimated length. **Manual stop** keeps the clock going, even in silence.",
      note: "At 120 BPM, **Atari limit** stops after about 45 minutes at 192 ticks per quarter or 22½ minutes at 384. If a Stop marker comes later, **Playback end** lets you switch between **Saved Stop** and **Atari limit**. A busy Atari can stop a little earlier or later. Changing this setting leaves the file alone.",
    },
    {
      title: "Compare an Atari ending",
      body: "A busy Atari can finish scanning events before or after the timer reaches its limit. For a closer comparison, open the exact .SON used for a constant-tempo emulator run. In **MIDI → Studio check → Playback**, expand **Atari playback limit** and follow the capture instructions.",
      steps: [
        "Stop the player. Use internal sync, Atari ST timing and the original tempo, Cycle and locator settings. Leave whole-song looping off.",
        "Choose **Check recording** and select **ending.json**. The player checks the song and the timer input on this device.",
        "Compare **Recorded clock** with **Last event scan**. Choose **Use recorded end** to stop at that scan. Changing the music or choosing **Use fixed limit** clears this choice.",
      ],
      note: "Listen for notes that cross the ending. The player releases held keys before All Notes Off. A note that starts on the last scan can end on that same tick.",
    },
    {
      title: "Narrow down a hardware issue",
      body: "If the built-in synth is steady, check the clock indicator. **WAITING** means the external pulse has paused. For an overloaded output try [DIN cable timing](/guides/midi-timing) or split destinations across interfaces. When reporting an issue, include your device, output, settings, and a repeatable bar number. Keep private songs out of public reports.",
    },
  ],
  related: ["no-sound", "midi-timing", "arrange-patterns"],
};
