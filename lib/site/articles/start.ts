import { alexa, pickSong, studio, type Guide } from "../types";

export const firstSteps: Guide[] = [
  {
    slug: "getting-started",
    topic: "First steps",
    art: "listen",
    title: "Play your first Notator song",
    description:
      "Start with a demo or open an Atari .SON file, find the first sounding pattern and isolate a part. The built-in synth works without a MIDI interface.",
    keywords:
      "beginner start listen transport local browser .SON open first steps tutorial manual jump play",
    action: alexa,
    parts: [
      {
        title: "Choose a song",
        body: "Open [the player](/player) and tap **Choose file** or drop a .SON file onto it. To follow this lesson without a file, open [Alexa’s Song](/player?demo=alexa). It has a 93 BPM arrangement with a drum part, a bass line and a short setup before the music starts.",
        steps: [
          "Use headphones or speakers connected to this device. Keep your hardware outputs disconnected for the first listen if you’re unsure what the song sends.",
          "If you see the instrument prompt, pick **Review** to see each suggestion or **Keep original** to listen first.",
          "Leave **Arrange** on for Alexa’s Song. In Pattern mode you hear a single pattern, which may only contain setup messages.",
        ],
        note: "Working locally requires no account. The player reads your song on this device and may download browser instrument samples.",
      },
      {
        title: "Start, pause and rewind",
        body: "Press **Start** or the zero key and give the setup bar a moment. The first notes of Alexa’s Song begin about 2.6 seconds in. Watch the bar number and track activity as you listen.",
        diagram: "first",
        table: [
          ["Control", "Keyboard", "What happens"],
          ["Start", "0", "Begin at the left locator or bar one."],
          ["Continue", "Period", "Pause or continue from the current position."],
          ["Stop", "Enter", "Stop in place. Press again to rewind."],
          ["Move one bar", "[ or ]", "Step back or forward."],
        ],
      },
      {
        title: "Find the part you remember",
        body: "Select an active part in **Tracks**. The score follows it through pattern changes when it is present. If the staff is hidden, tap **Score** above the tracks and **← Tracks** to return. Tap **S** in the track row or press **O** on the keyboard to solo the part. Repeat to bring the band back.",
        steps: [
          "Try a bass or drum part. Click its mute control to hear the rest of the arrangement.",
          "Choose **Piano roll** above the track list or double-click the track. Choose **Repeats** to see a short loop fill the pattern.",
          "Choose **Cancel** to return without keeping any note changes. If you used Mute or Solo, switch it off when you’re done.",
        ],
        note: "If several named instruments sound like a piano, try [Auto Map](/guides/auto-map). If nothing plays, follow the [sound checks](/guides/no-sound).",
      },
      {
        title: "Keep a working copy",
        body: "After a change, choose **File → Save .SON File** for a download. On a phone, open **Menu** and search for **Save**. Give the copy a new name so you can compare the two. To work from another computer, sign in and choose **Save to My Files** for a private cloud copy.",
        note: "Need a .BON backup or a .ST floppy image? Use the [full file picker](/player?open=1). It also lists songs from your signed-in library.",
      },
    ],
    related: ["upload-son-files", "auto-map", "edit-piano-roll"],
  },
  {
    slug: "son-file-format",
    aliases: ["SON file", "SON extension"],
    topic: "First steps",
    art: "disk",
    title: "What is a Notator .SON file?",
    description:
      "A Notator .SON file stores instructions for a performance. Learn which sounds, notes and score details you can recover from an Atari ST song.",
    keywords: "C-Lab Creator Emagic Atari format SON BON .mid file extension song mp3 wav audio",
    action: pickSong,
    parts: [
      {
        title: "Identify the song format",
        body: "C-Lab Notator SL and Creator on the Atari ST store music as patterns, tracks and MIDI events. The .SON extension is also used by unrelated software. The player checks the file contents when you open it.",
        table: [
          ["File", "Contents", "Best entry point"],
          [".SON", "A Notator or Creator song", "Open player"],
          [".BON", "A backup song", "Full file picker"],
          [".ST", "A raw disk image that can contain several songs", "Full file picker"],
          [".MID", "A Standard MIDI File", "File → Import Standard MIDI in a song"],
          [".SYX", "Device-specific MIDI data", "MIDI Map → Load a local sound bank"],
        ],
      },
      {
        title: "Understand the arrangement",
        body: "A track can be a two-beat kick loop or a long solo. A pattern groups tracks. An Arrange entry tells the player which patterns run together, for how long and with which parts muted. The same short part can appear many times in a performance.",
        note: "A few notes in **Source** can become a full rhythm in **Repeats**. Editing any of those repeats changes the shared source.",
      },
      {
        title: "Work out which sounds belong",
        body: "The file carries pitches, note lengths, dynamics and controls. It can contain program numbers, written names and device-specific setup data. The synthesizer or sampler that produced the audio usually lived outside the Atari.",
        steps: [
          "Look at the first pattern and read **Options → Notepad** for studio notes. On phones, tap **Notes** beside the song name when a song includes a note.",
          "Open **MIDI Map → Device setup**. Check whether the file names gear, selects a program or actually includes patch data.",
          "Try a local bank if you kept one. Otherwise use [Auto Map](/guides/auto-map) for a General MIDI interpretation.",
        ],
      },
      {
        title: "Keep the right master",
        body: "Keep the original .SON even if you [convert a .SON file to Standard MIDI (.MID)](/son-to-midi). The Notator file can carry score layout, loops, comments and working settings that other sequencers won’t reconstruct from MIDI. To share the sound itself, make an audio recording of the performance through your chosen instrument.",
      },
    ],
    related: ["atari-disk-images", "export-midi", "sysex-and-banks"],
  },
  {
    slug: "no-sound",
    topic: "First steps",
    art: "listen",
    title: "Fix silent or uneven playback",
    description:
      "Use a known demo to isolate silence, stutters, wrong instruments or doubled notes. Check the browser synth, song mode, MIDI connection and clock.",
    keywords:
      "troubleshooting crackle stutter timing audio muted no sound no audio silent synth piano echo clock stuck note MIDI permission lag buffering distorted",
    action: alexa,
    parts: [
      {
        title: "Check the listening path",
        body: "Open [Alexa’s Song](/player?demo=alexa) and press **Start** yourself. Wait for bar two. If you hear that song, your browser can play. If you see activity but hear silence, check the output first.",
        steps: [
          "Check the tab’s mute setting, your device’s sound output and the headphones or speakers in use.",
          "In **MIDI → MIDI Settings & 6-Port Routing**, select the built-in synth for Output Device. Check that port A has no separate hardware override.",
          "Stop and press Start again after the instrument samples load. If you previously chose a hardware output, check its power, receive channel and audio connection.",
        ],
      },
      {
        title: "If only one song is silent",
        body: "Some songs start with a pattern named Setup. Others store the music in a single pattern and have no useful arrangement. Try an active pattern on its own.",
        table: [
          ["Symptom", "Check"],
          [
            "Time advances, no track lights",
            "Toggle Arrange mode. Select a pattern containing notes.",
          ],
          [
            "One part is missing",
            "Turn off Solo, check track and Arrange mutes, then check the port.",
          ],
          [
            "Transport waits",
            "If you enabled external sync, start its source or return to internal timing.",
          ],
          ["Piano on several parts", "Review the instrument names in MIDI Map."],
          ["A note keeps sounding", "Stop and choose MIDI → All Notes Off (Panic)."],
        ],
      },
      {
        title: "Reduce stutters",
        body: "Stop the transport. For listening with the built-in synth, open **Flags → Synth buffer** and choose **Automatic**. It schedules more audio ahead during normal listening. Live recording and external MIDI use a shorter window.",
        steps: [
          "Keep the tab visible for a repeatable test. A suspended tab can interrupt browser audio.",
          "Compare the same bar on a second pass, after the sounds have loaded. If an edit seems late, choose **Live** for a shorter buffer.",
          "For a physical five-pin connection, compare **Flags → MIDI output timing → DIN cable** with Direct. Long setup dumps also consume transmission time.",
        ],
      },
      {
        title: "Remove a duplicated note",
        body: "A keyboard with local sound enabled can play once from its own keys and again through MIDI Thru. Turn off **MIDI Thru** and test one key. Keep one monitoring path. If the problem started with a new routing assignment, undo that assignment and test the same passage again.",
        note: "For a reproducible problem, record the browser, demo name, bar, timing mode and output. Leave private songs, links and device backups out of public bug reports.",
      },
    ],
    related: ["connect-midi", "auto-map", "midi-timing"],
  },
  {
    slug: "keyboard-shortcuts",
    topic: "First steps",
    art: "keys",
    title: "Notator keyboard shortcuts",
    description:
      "Find the keys for playback, piano roll, Matrix, recording, groove and saved locators. The same key can do different jobs in different editors.",
    keywords:
      "cheat sheet hotkeys Mac Windows keyboard controls ? shift enter shortcuts solo mute undo help number pad",
    action: studio,
    parts: [
      {
        title: "Main player",
        body: "Use the **?** button to view the in-app list. Click outside a text field first. With Record armed the note keyboard takes priority over some letter shortcuts.",
        table: [
          ["Key", "Action"],
          ["0", "Start"],
          ["Period", "Continue or pause"],
          ["Enter", "Stop. Press twice to rewind."],
          ["Space", "Play or pause. During recording it can punch in or out."],
          ["[ and ]", "Step one bar back or forward"],
          ["↑ and ↓", "Select a track"],
          ["O and C", "Toggle Solo or Cycle respectively"],
          ["A", "Switch between Arrange and Pattern in the player, event list or Matrix"],
          ["1–99", "Inspect a pattern, or play it with Arrange off"],
          ["Shift + Backspace", "Name or initialize the selected track"],
          ["Shift + N", "Name the current pattern"],
          ["Ctrl / ⌘ + S", "Download a .SON copy"],
          ["Ctrl / ⌘ + Z", "Toggle Undo or Redo for a track edit"],
        ],
      },
      {
        title: "Editors",
        body: "Choose a track before opening an editor. **K** from the main screen opens Graphic Arrange. Inside the event list it opens Matrix.",
        table: [
          ["Where", "Key", "Action"],
          ["Main", "E", "Event list"],
          ["Main", "J", "Hyper Edit"],
          ["Main", "M", "Live faders"],
          ["Piano roll", "L / M / S", "Loop, mute, solo"],
          ["Event list", "G / K", "Timing beams, Matrix"],
          ["Event list", "Q / Shift + Q", "Snap and advance, recover stored offset"],
          ["Event list", "Shift + I", "Toggle Insert mode"],
          ["Event list", "Shift + Esc", "Write a comment"],
          ["Event list", "O / M", "Solo, mute"],
          ["Event list", "L", "Toggle Catch"],
        ],
      },
      {
        title: "Timing and recording",
        body: "Some commands write events immediately. Start with a duplicate until you know what the selected track and current editor will do.",
        table: [
          ["Key", "Action"],
          ["Q / G", "Recall Quantize or Groove on the main screen"],
          ["Alt + G / Alt + A", "User Groove or Adaptive Groove"],
          ["V / F", "Apply template dynamics or fix timing"],
          ["Alt + T", "Transform"],
          ["* / slash", "Arm Record or toggle Punch"],
          ["Shift + A–K", "Play note keys into the enabled buffer"],
          ["Shift + Enter", "Keep the latest buffer take before Stop or a loop"],
        ],
      },
      {
        title: "Save a location for rehearsal",
        body: "Hold **Shift** and press **F3–F10** to store a pair of locators. The function key alone recalls both and jumps left. **Alt + F1–F10** recalls an Arrange mute group. Add Shift to store one.",
        note: "If the operating system uses the function keys, use **Song memories** below the locators. On a phone or tablet, use the on-screen transport and editor buttons.",
      },
    ],
    related: ["arrange-patterns", "event-list-matrix", "keyboard-macros"],
  },
];
