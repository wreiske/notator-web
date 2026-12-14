import { alexa, studio, type Guide } from "../types";

export const editingGuides: Guide[] = [
  {
    slug: "arrange-patterns",
    topic: "Editing & timing",
    art: "keys",
    title: "Build a song from patterns and chains",
    description:
      "Use Graphic Arrange to repeat a pattern, change the second entry’s mutes and set an ending. Learn which edits affect every occurrence.",
    keywords:
      "pattern song chain A B C D graphic arrange verse chorus loop pattern mode arrange entry copy mute upbeat",
    action: alexa,
    parts: [
      {
        title: "Find the building blocks",
        body: "A pattern holds the tracks. An Arrange entry tells the player when to use a pattern and which tracks to hear. Several entries can refer to the same pattern. Look at two entries that share a number before editing a note.",
        steps: [
          "Open **Edit → Graphic Arrange** or press **K** on the main screen. Press K again to switch to the chronological list.",
          "Click an entry to read its chain, pattern and start. Press **F2** to name the entry, then **Enter** to commit.",
          "Click a bar to locate. Use **Catch** to follow playback.",
        ],
      },
      {
        title: "Create a second verse",
        body: "Select an entry and choose **Duplicate**. This makes room after it and copies all its settings. To use the same pattern elsewhere, Shift-drag the block. That keeps the pattern and mute settings but resets the transpose, upbeat and name.",
        steps: [
          "Set a snap grid, then drag the block to adjust its start. Drag the lower edge for a different length.",
          "Mute the melody in just the first entry. Let the second play it.",
          "Start before the boundary and check the change. Use **Undo** if the following entries moved farther than intended.",
        ],
      },
      {
        title: "Decide what should repeat",
        body: "If you change the bass notes in the source, every occurrence will play the new bass. For a different ending, copy the pattern to a free number using **Copy → Pattern Copy**. Point the ending entry to that number before changing its notes.",
        table: [
          ["For this variation", "Change this"],
          ["Drop the drums for a verse", "Entry mutes"],
          ["Lift the final chorus", "Entry transpose"],
          ["Write a new fill", "A separate pattern copy"],
        ],
      },
      {
        title: "Set the end of the song",
        body: "Check the parallel chains before placing a stop. Pattern 0 ends the whole arrangement, including music on the other chains. Play from just before the ending and listen for the final release. Save a .SON copy so the structure stays editable.",
      },
    ],
    related: ["edit-piano-roll", "copy-parts", "export-midi"],
  },
  {
    slug: "edit-piano-roll",
    topic: "Editing & timing",
    art: "keys",
    title: "Edit a looping track in the piano roll",
    description:
      "See all repeats of a short kick pattern, find the four notes behind them and change velocity or timing in the full-screen piano roll.",
    keywords:
      "double click drill down full screen piano roll four 4 notes kick loop repeats source save velocity note inspector mute solo transpose",
    action: alexa,
    parts: [
      {
        title: "Open the track",
        body: "Select a populated track and choose **Piano roll** above the track list, or double-click the track. Try a kick track that sounds longer than the notes it contains. Tap **Solo** and **Play** or press **S** and **Space**. Turn Solo off, then try **Mute** or press **M** to hear the band without it.",
        note: "Solo and mute apply to the track. The transport’s Loop button repeats a listening region. A saved track loop controls how the song repeats the notes.",
      },
      {
        title: "Compare Repeats and Source",
        body: "For a looping track, choose **Repeats** to see the notes across the playing time. Use **Auto fit** to bring the pattern into view. Switch to **Source** to inspect what the file stores.",
        diagram: "loop",
        note: "For a four-hit bar played four times, you hear sixteen hits. Moving the second hit in any repeat changes the second hit in all four bars.",
      },
      {
        title: "Shape the part",
        body: "Use the hand tool to pan across the music without moving notes. Switch to the pointer and select a note to inspect its pitch, channel, velocity and timing in the song’s file ticks. On a narrow screen, tap **Inspector** to see those values. Start with a small adjustment.",
        steps: [
          "Move a note left or right with the arrow keys. Up and down change pitch by a semitone. Hold Shift with up or down for an octave.",
          "Drag a selected note’s velocity bar to soften it. Use **Q** to snap a selection to the grid when needed.",
          "For a short listening loop, Alt-click the ruler for the start and Shift-click for the end. Press **L** to toggle it.",
        ],
      },
      {
        title: "Check the Undo track in an old song",
        body: "Choose **Edit → Compare Undo track** before making changes. If the command is available, Notator kept another track in the song. It can even contain a part you deleted. Check the pattern and track number at the top. Either version may be the newer one.",
        steps: [
          "Compare the number of attacks and events. Offsets count events with timing corrections in memory.",
          "Press **Current** or **Undo slot** to hear the accents as clicks. Choose **Next difference** to skip to another four-beat window with a different tick, key, channel or velocity.",
          "Choose **Download Undo copy** to save a separate song with the other take in place. The open song stays unchanged.",
          "Expand **Timing command check** to see which single commands reproduce the other take, including releases and stored offsets. Even a perfect match cannot date the two versions.",
          "To keep the current track name and routing, choose **Download timing copy** when the events match. **Edit → Compare backup** checks the selected track against a local .SON. See [recovering timing](/guides/quantize-groove).",
          "If the other take also has different note velocities, **Download timing and dynamics** can recover both. The count is a minimum because repeated notes can be hard to tell apart. Your open song stays unchanged.",
        ],
        note: "The file has one shared Undo slot. A new edit can replace it. [Cloud revisions](/guides/revision-history) keep separate versions of the whole song.",
      },
      {
        title: "Save the right version",
        body: "Use the roll’s **Save** button to commit its draft. For a local file, save the .SON separately. For a drive song, wait for the cloud confirmation. To change just the final bar, [make an independent pattern](/guides/arrange-patterns) for that bar and edit the new copy.",
      },
    ],
    related: ["arrange-patterns", "quantize-groove", "event-list-matrix"],
  },
  {
    slug: "event-list-matrix",
    topic: "Editing & timing",
    art: "score",
    title: "Edit MIDI events in the list and Matrix",
    description:
      "Inspect exact ticks, add a program comment, cue a note and switch to the Matrix grid. Know when a timing edit shifts the rest of the track.",
    keywords:
      "E K event list event editor Matrix command tick cue catch comment snap MIDI In Pickup Clock insert mode right mouse button repeat hold lift",
    action: alexa,
    parts: [
      {
        title: "Locate an event by ear",
        body: "Select a populated track and press **E**. Each record has a source position. **Display** can show positions relative to the song as well. If two chains use this pattern, choose the occurrence you want to follow.",
        steps: [
          "Select a row and use **Cue** or the backslash key to play from it.",
          "Press **L** to toggle Catch. Turn it off while studying one event.",
          "Press **G** to show the timing graphic. Use **O** for Solo and **M** for Mute in this editor.",
          "Press **A** or select **Arrange** in the playback controls. On smaller screens, open **Tools** first. Turn Arrange off to hear the pattern you are editing. Turn it on to hear the part in the song.",
        ],
      },
      {
        title: "Correct one timing error",
        body: "Check the Snap value. **Q** snaps the selected event and advances to the next one. **Shift + Q** recovers the timing offset stored in the file. Use **Undo** after an experiment when you need the exact old position, since the saved offset can have limited range.",
        note: "Check Insert mode before typing a new tick. With **Shift + I** enabled the rest of the source moves too, including hidden events and releases.",
      },
      {
        title: "Name a patch",
        body: "Find a Program Change, select the comment button or press **Shift + Esc**, and type the voice name you remember. A clear name like “Slap Bass” can help the [channel map](/guides/auto-map) interpret the patch. Use **Display** or Shift + C outside Matrix to return to the MIDI fields.",
      },
      {
        title: "Work by shape in Matrix",
        body: "Press **K** inside the event list. In Matrix you can see the notes against pitch and time. With the default mouse setting, choose **Velocity** and drag up for a stronger attack or down for a softer one. Check the edited record in the list afterward.",
        note: "Choose **Right-button repeat** to alternate between placing and lifting while the mouse stays still. For single taps, **Draw** and **Erase** also work on touchscreens.",
        table: [
          ["In Matrix", "Action"],
          ["Drag the divider above the grid", "Trade list space for 16 more or fewer rows at a time. Double-click to reset."],
          ["Focus the divider on a larger screen", "Use the up and down arrows. Home gives the tallest grid, End keeps the keyboard, and Enter restores the usual split."],
          ["Z / Shift + Z", "Zoom out / in"],
          ["C / Shift + C", "Scroll forward / back"],
          ["Insert / Shift + Insert", "Insert a controller / note"],
          ["Delete, then Space", "Mark events, then remove them"],
        ],
      },
      {
        title: "Try the Atari mouse",
        body: "Choose **Atari mouse** below the grid. Right-click a note to lift it, then right-click empty cells to reuse its length, channel and velocity. You can also click the note with the left button to sample it without removing it. For a continuous stroke, hold the right button and pause over each destination. Passing over another note can lift that one instead. Watch the bar number, as lifting a note can move the page.",
        note: "Release to keep the preview as one edit. **Esc** discards it and returns to the original view. Ctrl or Command with the right button acts twice at the pointer. If the grid places a note more than two rows below the pointer, the second press can add another note at the same spot. Otherwise it lifts the new note.",
        table: [
          ["In Atari mouse", "Action"],
          ["Hold the right button on a busy page", "Watch the preview before releasing. Note lengths, controller rows and the scrollbar can all change the repeat interval. Use a quick click for a single change."],
          ["Ctrl + right-click near a page change", "The first action can land on one page and the second on another. The next repeat uses the new page. Check the bar and pitch before letting go."],
          ["Lift the last note after a chord", "The cursor returns to the last visible note in the chord. The next stamp starts from that cursor."],
          ["Lift a note followed by controllers", "The cursor can follow a controller onto a later page. Check the bar number before the next stamp. Esc cancels the stroke."],
          ["Click the lowest pitch or zoom value", "Left raises, right lowers. Hold to repeat. You can also focus the value and press an arrow key."],
          ["Drag the body with the left button", "Move across for pitch or vertically for time. The first four pixels set the direction."],
          ["Hold the right button during a left drag", "Move in both directions. Release both buttons to commit one edit."],
          ["Pull the tip of a note", "Change its length. The next right-click uses the new length."],
          ["Velocity, then hold left or right", "The first click can select the note or field. Hold left to raise velocity or right to lower it. Move across several notes in one edit."],
          ["Hold both in Velocity", "Continue in steps of ten. Ctrl + click sets velocity to 1. Touch and pen still drag up or down."],
          ["Page Up / Page Down or keypad parentheses", "Move back / forward by one bar"],
          ["Hold Shift while moving", "Move by 16 rows"],
          ["Shift + A", "Raise the pitch range by an octave"],
          ["ISO key next to left Shift", "Zoom out, or hold Shift to zoom in"],
        ],
      },
      {
        title: "When a click lands away from the pointer",
        body: "Zoom changes the distance between ticks on screen. The saved **Format** determines the initial snap spacing. If they disagree, zoom in to see the nearest grid position and check the tick in the event list before stamping another note.",
        note: "We checked eight taps and drags across all ten zoom levels, twelve saved Format settings, eight Shift, Ctrl and Alt combinations and both file resolutions. All 15,360 saved event lists matched the Atari. Holding the button can introduce extra repeats.",
      },
    ],
    related: ["edit-piano-roll", "step-input", "transform"],
  },
  {
    slug: "record-midi",
    topic: "Editing & timing",
    art: "midi",
    title: "Record a MIDI take in Notator",
    description:
      "Record with a MIDI controller or the computer keyboard. Set a count-in, overdub in Cycle and keep an idea played before you armed Record.",
    keywords:
      "keyboard record overdub cycle replace from input buffer recording punch autodrop layers count in shift enter computer qwerty fresh thinning controllers pressure pitch bend program changes",
    action: studio,
    parts: [
      {
        title: "Set up an empty track",
        body: "Choose **File → New Song (3.21)** or work on a copy. Select an empty track in the active pattern. Check its output and channel. You can [connect a controller](/guides/connect-midi) or play the computer keys when Record is armed.",
        steps: [
          "Choose **OVERDUB** for a first pass. Select the count-in and set the left locator where you want to start.",
          "Check the track’s Quantize and Groove settings. Turn them off for an uncorrected take.",
          "Use **Record** or the asterisk key to arm the track. Click outside any text fields.",
        ],
      },
      {
        title: "Play and check a take",
        body: "Choose **Start** or press **0**. Play a short phrase after the count-in. The computer keys A W S E D F T G Y H U J K work as a small keyboard. Release the last note and press **Enter** to stop.",
        steps: [
          "Disarm Record before using editor shortcuts.",
          "Rewind and play the same bars. If you hear nothing, check the selected pattern, mutes and destination.",
          "Open the [piano roll](/guides/edit-piano-roll) to inspect lengths and velocities. Save a copy before experimenting with replacement.",
        ],
      },
      {
        title: "Keep every change or use 3.21 MIDI thinning",
        body: "If a pitch bend or pressure sweep fills the event list, arm **Record** or **Punch** and turn on **3.21 MIDI thinning** before you start. You hear the full performance as you play. At Stop, the recorder works backward through the new take, keeping the last change in each short interval. The confirmation tells you how many changes it removed.",
        note: "Leave thinning off to keep a detailed automation curve or several quick sound changes. The setting also affects program changes. Notes, SysEx and earlier overdub layers are preserved. Undo restores the track as it was before recording.",
      },
      {
        title: "Build a part in layers",
        body: "Set left and right locators around a short phrase. Enable **Cycle** and use **Add a layer**. Try kick on the first pass, snare on the next. Use the recording Undo control to step back a layer while recording. Stop to commit the take.",
        note: "Track timing can change the new material when the position display rolls back. Stop applies timing before merging. Choose Musical Quantize II when you want controller moves to keep their played times.",
      },
      {
        title: "Keep the opening and replay the ending",
        body: "With **Cycle** on, choose **Replace from input** before recording. Play a phrase and let it loop. Wait through the part you like, then play the new ending. The first note you play or release cuts the old take from that point. Stay silent for a full pass to hear it again. Stop to keep the take. The recording notice tells you how many held notes the cut closed, including repeated presses of one key.",
        note: "Moving a controller, bending pitch or sending polyphonic key pressure can also start the cut. Program changes and channel pressure alone won’t cut the phrase. Play them after your first note to keep them with the new ending. Replacement keeps the recorded channels, so there’s no layer picker.",
      },
      {
        title: "Keep a pickup near the cut",
        body: "Let the loop play once before you try the new ending. A [Quantize or Groove setting](/guides/quantize-groove) can move the last note of the opening past the cut. Listen for its release, then start playing. To keep the exact timing of the pickup, record with timing correction off and apply it after Stop.",
      },
      {
        title: "Replace a section with Punch",
        body: "Use a copy of a populated track. **Punch** replaces the original inside the recording range, even if you play nothing. You can use **Undo** after Stop to get the previous take back.",
        steps: [
          "Set your locators. Turn on **Cycle** to repeat the phrase and arm **Punch**.",
          "Choose **On each Punch pass**. **Replace from input** lets you redo the ending. **Add a layer** keeps the previous pass of your new take. The Record selector keeps its own setting.",
          "Start playback and use **Drop** to punch in and out. For a fixed range, turn on **Autodrop** before you start. Check that the recording indicator is on before playing the first note.",
        ],
        note: "In **MIDI Options → Flags → MIDI Key Remote**, choose **MIDI arrival** to use the pedal’s timestamp. To try the Atari’s polling behavior, choose **Display polls** and apply the flags. After two browser frames the last key runs first, then the pedal. Press Drop a little early so the first note makes it into the take. Stop always acts immediately.",
      },
      {
        title: "Catch an unplanned idea",
        body: "Enable **Buffer recording** before playing around during playback. Play a controller or use Shift with the note keys. Pick an empty destination and choose **Keep take** or **Shift + Enter** before Stop or the next loop. Select **3.21 MIDI thinning** to reduce rapid control changes when you keep the take. Stopping or disabling the buffer clears it.",
      },
      {
        title: "Recover a device dump during playback",
        body: "Open a local song, then choose **MIDI → MIDI Settings & 6-Port Routing**. Select your input and allow **System Exclusive msgs**. Check the output and Thru settings first. Under **Buffer recording**, choose **Include SysEx** before sending the dump. When the packet count looks right, choose an empty track and **Keep with SysEx**. Uncheck **Include SysEx** to keep just the music.",
        note: "Saved [SysEx messages](/guides/sysex-and-banks) can change hardware settings on playback. Capture starts off for every new song. The buffer holds 16,384 records including packet data. If it fills, entire events can be lost. Use Record for a large bank.",
      },
    ],
    related: ["connect-midi", "step-input", "quantize-groove"],
  },
  {
    slug: "step-input",
    topic: "Editing & timing",
    art: "keys",
    title: "Enter notes and chords one step at a time",
    description:
      "Use Step Input to write a bass line, chord or rest without playing in tempo. Learn the difference between note length, gate and advance.",
    keywords:
      "step input shift K entry notation MIDI step time chord rests keyboard note gate advance",
    action: studio,
    parts: [
      {
        title: "Choose your editing surface",
        body: "Stop playback and finish recording. Select a track in the player, score, event list or piano roll. Open **Step Input** or use **Shift + K**. Put the cursor where the first note belongs.",
        note: "The piano roll holds changes in a draft until **Save**. The player, score and event list write to the selected track. Work on a copy when learning.",
      },
      {
        title: "Set the step and gate",
        body: "The step controls how far the cursor advances. Gate controls how long the note sounds. Look at the values beside the controls in file ticks.",
        table: [
          ["At 192 ticks per quarter", "Gate", "Advance"],
          ["Quarter, full length", "192", "192"],
          ["Eighth, full length", "96", "96"],
          ["Eighth, half length", "48", "96"],
        ],
      },
      {
        title: "Enter a two-beat exercise",
        body: "Choose eighth notes. Try a connected MIDI keyboard or the A–K note keys.",
        steps: [
          "Play and release a low note. Notice the new cursor position.",
          "Use **Rest** to leave one silent step. Tab also works with focus on the editor canvas.",
          "Play two notes together, then let go of both keys. Confirm they share one start time.",
          "Finish with a single eighth note. Press **Esc** to exit Step Input.",
        ],
      },
      {
        title: "Review the result",
        body: "A four-step phrase in eighth notes fills two quarter-note beats. Use Undo to back out the last chord as a unit. If you used the piano roll, save the draft. Play the phrase slowly and check the gate before entering more notes.",
      },
    ],
    related: ["new-song", "event-list-matrix", "edit-score"],
  },
];
