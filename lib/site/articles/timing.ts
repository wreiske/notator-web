import { alexa, type Guide } from "../types";

export const timingGuides: Guide[] = [
  {
    slug: "quantize-groove",
    aliases: ["quantize", "swing"],
    topic: "Editing & timing",
    art: "listen",
    title: "Quantize a track without losing its groove",
    description:
      "Try a timing correction, preview which notes move and transfer the feel of one track to another with a user groove or adaptive set.",
    keywords:
      "swing shuffle quantise quantize capture musical II groove design dynamic velocity user timing shift grid humanize presets compare backup undo recover performance offsets",
    action: alexa,
    parts: [
      {
        title: "Choose the smallest useful change",
        body: "Solo the part against a steady reference. For example, listen to a snare against the kick. If the snare is late only once, move that hit in the [piano roll](/guides/edit-piano-roll). For a repeated timing problem, select the track and open **Quantize → Preview quantize & capture**.",
        steps: [
          "Leave **Apply to** on **Selected track**. Pick a grid that can represent the shortest intended rhythm.",
          "Choose **Capture Quantize** to limit how far the correction reaches. Start with a small range and modest strength.",
          "Look through the rhythm windows and the changes list. Watch for pickups and offbeat hats that should stay loose.",
        ],
      },
      {
        title: "Know what else moves",
        body: "The timing command changes stored events, so a corrected source plays differently on every repeat. Pick a mode after checking the other MIDI events in this track.",
        table: [
          ["Tool", "Useful when…"],
          ["Musical Quantize II", "Faders should keep their played positions"],
          ["Quantize All", "Controllers and program changes should snap too"],
          ["Presets", "You want to try a built-in rhythmic shape"],
          ["Adaptive", "Different passages need different subdivisions"],
        ],
      },
      {
        title: "Recover timing from a saved song",
        body: "Set **Grid** to **Off** to review the stored offsets. An old song can keep part of a performance without recording which mode wrote it. A note can return to a different tick depending on how you read its release.",
        steps: [
          "Start with **Linked notes** for a part that used a groove or Musical Quantize. Try **Note On & Off** if the release sounds wrong. **All events** also reads controller timing.",
          "On a track with a numbered grid, check **Exact replays**. Choose a matching mode to preview Off. Switching back to the saved grid in that mode reproduces all the saved events, including controller changes. Several modes can work.",
          "Listen to Before and After, then inspect the changed events. The memory panel covers the selected track. An available Undo track gives you a second set of attacks to compare.",
          "Choose **Download preview as .SON** with **Selected track** to try the result without changing the open song. To hear the saved alternative directly, use [Compare Undo track](/guides/edit-piano-roll).",
        ],
        note: "A match with Undo compares tick, pitch, channel and velocity. Either take can be newer. Even the mode originally used can fail the grid replay when rounding lost a few ticks.",
      },
      {
        title: "Find possible earlier attack ticks",
        body: "At 192 PPQN, a 1/48 grid can move a note from tick 7 to tick 0. Independent modes remember the move in steps of eight ticks. Off returns the note at tick 8, but quantizing tick 8 would send it to tick 16. Check the grid and the stored offset together to see which earlier ticks fit.",
        steps: [
          "On a track saved with a numbered Quantize grid, choose **Grid → Off** and **Note On**, **Note On & Off** or **All events**. Open **Possible attack ticks before Quantize**.",
          "Compare **Saved**, **Off** and **Possible**. The list assumes a single grid pass with no earlier timing offsets. **None** means that assumption doesn’t explain this attack. A previous edit or a different mode might.",
          "Filter by **Off outside range** to find notes that need closer attention. Search by note, channel or tick. **All ticks CSV** includes every attack, even when the list is filtered.",
        ],
        note: "These are individual attack times. Releases and chord order can rule out combinations. The results don't reconstruct a performance or change the song. For a complete earlier take, compare a backup.",
      },
      {
        title: "Take the timing from a backup",
        body: "If Off doesn’t bring the performance back, look for a second take. A backup can give you the exact positions of both notes and releases even after an edit cleared their offsets.",
        steps: [
          "Select the track and use **Edit → Compare backup**. Choose or drop a local .SON at the same resolution. The player checks the same pattern and track number. For a linked part, select its source.",
          "If the song already contains a second version in its Undo slot, use **Edit → Compare Undo track**. Listen to the two rhythms and use **Next difference** to find changed attacks.",
          "Open **Timing command check** when it appears. Read each arrow from the starting take to the result. If Backup → Current shows Quantize 1/16, that command reproduces the current event sequence from the backup. More than one mode or direction can match. In 34 of our test edits, a command could also recreate the backup from the edited track.",
          "Choose **Download timing copy** to take the other version’s positions, order, offsets and grid settings. The track keeps its name, routing and loop. The current Undo slot stays available in the copy.",
          "If the accents changed, look for **Download timing and dynamics**. This restores the other version’s note velocities as well. Try it after **Dynamic** to bring back the drummer’s accents. Listen to both takes before choosing.",
        ],
        note: "Both downloads require matching pitches, channels, release data and other MIDI content. The timing-only copy also requires matching velocities. A template number still refers to the current song’s template. Review the copy before saving it to your library.",
      },
      {
        title: "Check a track when the earlier take is missing",
        body: "Select the receiving track. In **Quantize → Groove Design / User Grooves**, choose the suspected User slot, then **Dynamics → Possible velocities before Dynamic**. This asks what the player could have hit if someone applied Dynamic once at the current note positions.",
        steps: [
          "Check the source pattern, track, range and Dynamic amount. Use a separate track as the template. You can try settings without saving them.",
          "Read **Now** as the saved velocity. If **Before** shows 59–60, either attack could produce this accent. **None** means those settings can’t explain it. Filter the list or search for a note, tick or channel.",
          "Download all the ranges as a CSV. If every attack has one possible input and some would change, **Download possible input .SON** creates a separate song. Replaying the command must reproduce every event before you can download it.",
        ],
        note: "A unique input depends on the settings you chose. It can’t prove which performance came first. **Apply** runs Dynamic again on the current song.",
      },
      {
        title: "Borrow the drummer’s feel",
        body: "Find a track with a strong, consistent pulse. Open **Quantize → Groove Design / User Grooves**.",
        steps: [
          "Pick an empty User slot. Choose **Use active track as template** and **Save template**.",
          "Select the receiving track and reopen the slot. Choose **Timing** to transfer placement or **Dynamics** for the accents.",
          "Check the source pattern and track. Preview and apply to the selected track. Listen to the two parts together.",
        ],
        note: "If a score annotation looks like a loop to the Atari, choose **Download clean .SON copy**. Open that file before applying the groove in 3.21. [See what the copy contains](/guides/user-grooves).",
      },
      {
        title: "Check timing when recording in a loop",
        body: "With [Cycle and Replace from input](/guides/record-midi), the first new note can erase a pickup you meant to keep. Suppose you played the pickup just before the cut. If the grid moves it later, the cut may catch it. If the grid moves it earlier, you might hear it before you play.",
        note: "For a precise cut, record with Quantize and Groove off. Stop the take, check the notes in the piano roll and then preview the correction.",
      },
      {
        title: "Expand only after listening",
        body: "Apply to a pattern or the same port and channel across a song when several parts need the same treatment. Read the group summary first. Muted tracks can be included. The preview shows the selected track. Undo restores the group together.",
        note: "Keep a copy before a large timing change. Stored offsets have a limited range. The in-session Undo gives you the cleanest way back.",
      },
    ],
    related: ["user-grooves", "record-midi", "transform"],
  },
  {
    slug: "hyper-edit",
    topic: "Editing & timing",
    art: "keys",
    title: "Program a drum part in Hyper Edit",
    description:
      "Set up a lane for a kick or controller, place events on a grid and use adjacent hi-hat lanes for open and closed hits.",
    keywords: "hyper edit drum grid J hats kick snare velocity CC lane hi-hat hyper set",
    action: ["Open Drum Map", "/player?demo=drummap"],
    parts: [
      {
        title: "Open the pattern as lanes",
        body: "Select a track and press **J** or choose **Edit → Hyper Edit**. Each instrument lane describes which MIDI events to show and how to create new ones. Select a set, then choose a lane. An older song may need a 3.21 setup. Save a copy before upgrading.",
      },
      {
        title: "Build a useful lane",
        body: "Start with one sound that you know you can hear. If your song uses a custom kit, find the actual trigger number in the event list.",
        table: [
          ["Field", "For a first drum lane"],
          ["Type and Ch", "Choose notes and the drum channel"],
          ["Note number", "The key that triggers your kick"],
          ["Instrument name", "Kick"],
          ["Grid and Gate", "The spacing of new hits and their length"],
          ["Delay", "Start at zero and listen before offsetting"],
        ],
      },
      {
        title: "Draw the rhythm",
        body: "Choose **Fit bar** to work on one bar. Choose **Draw** and place a hit on each main beat. Vary the heights for accents. Use **Erase** on the last hit and listen to the space it leaves.",
        note: "A broad lane can match several notes. Set a specific note number before drawing. Review bulk lane changes before choosing **Apply changes**.",
      },
      {
        title: "Make hi-hats alternate",
        body: "Put open and closed hats in adjacent lanes with **Hi-hat** enabled. Drawing a new hit clears competing hits in neighboring hi-hat lanes for that cell. Listen to the transition, then check the exact triggers and velocities in the [event list](/guides/event-list-matrix).",
      },
    ],
    related: ["edit-piano-roll", "hr16", "quantize-groove"],
  },
  {
    slug: "transform",
    topic: "Editing & timing",
    art: "score",
    title: "Transform MIDI notes over a selected range",
    description:
      "Transpose a phrase, change velocity or create a copy using Transform. Check the matched events, protect other tracks and reuse a stored set.",
    keywords:
      "Alt T TransCOPY Transform Fast Transform delete keep process filter note conditions transpose octave random",
    action: alexa,
    parts: [
      {
        title: "Start with an audible change",
        body: "Pick a melody on a copy of your song. Press **Alt + T** or open **Edit → Transform**. Start with **Octave up**. Check that the target is the intended source track. Opening a linked track takes you to its source.",
        steps: [
          "Limit the range to a short phrase. Confirm the port and channel.",
          "Check the event conditions and switch to **Processing & result**. For an octave up, pitch should increase by 12.",
          "Use **Preview range**. Inspect the affected tracks and a few pitches near the high end of your phrase.",
        ],
      },
      {
        title: "Choose the operation",
        body: "The same filter can serve several purposes. Start with the simplest one and test it on a small range.",
        table: [
          ["Operation", "Result"],
          ["Transform", "Change the matching events in place"],
          ["Delete", "Remove matching material"],
          ["TransCOPY", "Create processed copies while retaining the source"],
        ],
        note: "For a note-length condition use an Inside range. The original’s Outside length test lets every value through. The editor preserves that behavior.",
      },
      {
        title: "Check the whole selection",
        body: "Make sure a drum track on another port has stayed outside the match. Multi-track previews skip aliases, damaged slots and by default muted tracks. Changing the filter invalidates the preview. For random settings, use **New variation** until you find a result you like. The reviewed variation is the one you apply.",
      },
      {
        title: "Save a reusable setting",
        body: "**Apply** edits the music and leaves the stored set alone. On a 3.21 song, choose a destination set and **Apply + store** to save the recipe too. Check the set name before replacing it. Return to playback and undo the group if the line no longer sits in the arrangement.",
      },
    ],
    related: ["event-list-matrix", "quantize-groove", "arrange-patterns"],
  },
  {
    slug: "live-faders",
    topic: "Editing & timing",
    art: "midi",
    title: "Record a fade with Live faders",
    description:
      "Write MIDI controller movements to a track, link channels, capture a snapshot and follow the recorded fade during playback.",
    keywords:
      "RMG realtime midi generator volume automation CC7 channel pan controller faders snapshot M",
    action: alexa,
    parts: [
      {
        title: "Choose where the movement goes",
        body: "Open **MIDI → RMG · Live faders** or press **M** from the main screen. Select an empty track if you want a separate automation pass. An existing track keeps its own port and receives an overdub.",
        steps: [
          "Choose the port feeding the instrument you want to fade.",
          "Choose the volume control and the channel that carries that part.",
          "Enable preview and move the fader a little. Check that you hear the intended part change, then return it to the starting level.",
        ],
      },
      {
        title: "Record one pass",
        body: "Start playback before the phrase. Press **Space** inside Live faders to record. Move the fader smoothly down through the last bar. Choose **Save take** or press **Enter** to finish. Use **Undo** to swap the last take.",
        note: "The position shown is the source position in the track. A loop can bring the same automation back on every repeat. With playback stopped you can also record values at the cursor.",
      },
      {
        title: "Check the result",
        body: "Use **Follow** to see recorded values during playback without sending twice. Rewind before the fade. Check the first bar after it too. If that part should return at full volume, record a restoring value. In the event list you can inspect the controller values and exact positions.",
      },
      {
        title: "Handle a group of channels",
        body: "Link the channels that should move together. **Store linked** saves just those channels in a snapshot. **Store all** captures the whole group. Use **Delete movements** with care. It removes the selected control on the selected channel while keeping new movements from the current take.",
      },
    ],
    related: ["record-midi", "event-list-matrix", "midi-timing"],
  },
];
