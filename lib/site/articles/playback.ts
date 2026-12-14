import { alexa, type Guide } from "../types";

export const playbackGuide: Guide = {
  slug: "playback-timing",
  topic: "First steps",
  art: "listen",
  title: "Troubleshoot stutters, loops and song endings",
  description:
    "Compare a busy passage with a known demo, change the browser synth buffer and check why a song repeats, pauses or stops early.",
  keywords:
    "stutter glitch delay audio skips choppy performance playback loops stop tempo timing lag buffer MIDI clock",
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
      note: "**Atari limit** stops at the timer limit in Notator 3.21. At 120 BPM that is about 45 minutes at 192 ticks per quarter or 22½ minutes at 384. The original screen could request Stop slightly earlier. The choice stays in the player and leaves the file alone.",
    },
    {
      title: "Narrow down a hardware issue",
      body: "If the built-in synth is steady, check the clock indicator. **WAITING** means the external pulse has paused. For an overloaded output try [DIN cable timing](/guides/midi-timing) or split destinations across interfaces. When reporting an issue, include your device, output, settings, and a repeatable bar number. Keep private songs out of public reports.",
    },
  ],
  related: ["no-sound", "midi-timing", "arrange-patterns"],
};
