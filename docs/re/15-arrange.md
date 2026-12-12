# Graphic Arrange and the four pattern chains

Open **Graphic Arrange** with **K**. Press K again for a chronological list. The same controls work in both views. Select an entry with the pointer or up/down arrows, then press **F2** to name it. **Enter** commits a field and **Escape** cancels a draft. Times are shown as bar, beat, sixteenth and one-based tick. Bar 0 precedes bar 1. The ticks fields accept half steps at 384 PPQ.

- Drag a block to move it. Drag its lower edge to change length and shift later starts on that chain. Dragging uses the selected snap grid. Changing the upbeat preserves the pattern's downbeat. A positive value begins early, a negative value cuts into the pattern.
- Shift-drag reuses a pattern and its mute masks. The new entry starts with zero transpose, no upbeat and the default name. **Duplicate** copies every setting and makes room for the copy.
- Double-click or right-click a gap to create an entry at that point. The plus sign next to a chain inserts at the playhead. **Add entry** makes room after the selection, or before a selected stop.
- **+ Stop** inserts pattern 0 at the playhead. The first stop ends the entire song. A red line marks that boundary. To extend the arrangement, move the stop.
- Paint mutes by dragging over the track numbers. **Copy settings** applies mutes, transpose or upbeat to chosen entries, to a chain or to all other uses of a pattern. **Undo** or **Ctrl/⌘ Z** exchanges the latest edit and its previous state.
- Click the bar ruler to seek. Shift-click sets the left locator and Shift-right-click sets the right locator. Right-drag while stopped to audition crossed notes on the local synth. These short previews honor solo and mute. They skip setup dumps and controllers and defer locate chasing until playback. Dragging in the timeline disengages **Catch**.
- The compact panel can select a continuing chain for parameter edits. Its commands to duplicate, remove or swap a row work on the launches at that position together, leaving existing patterns that started earlier alone.

## Evidence and limits

The [Music Technology review](https://www.muzines.co.uk/articles/c-lab-creator-notator-3-1/928) and [ST Magazin review](https://stcarchiv.de/st-magazin/1991/10/notator) describe the period graphical arrangement workflow. The checks here use Notator SL 3.21 in Hatari, including the K key path at C:161ac. See [reproduction instructions](../../tools/oracle/321.md#graphic-arrange) for the measured gestures.

The P_PATT start and upbeat words use a 0x1E00 origin. Editing signs are opposite for the two fields. The stored first position is the real launch time. The sum of the visible start and upbeat locates the downbeat. C:215a4 reconstructs the two high bits in the mute word. In 16-track mode the high-bank bytes can be unrelated data. A setting transfer leaves these bytes with the destination. Fresh Graphic Arrange copies reproduce the bytes from the original operation.

A playback row combines the chains and can include patterns launched much earlier. Its leading pattern alone cannot identify the record being edited. Each transaction works against one physical list, validates the revision and file resolution, then performs a stable sort once. Equal-position events on different chains retain their order. Existing historical duplicates survive untouched. A new collision on the same chain returns an error. Stale revisions, no-ops and invalid edits leave the prior Undo intact. The last successful edit uses the native track exchange between slots 3 and 2. A later edit to another track can take that slot.

The browser adds explicit duplicate, list grouping, bulk parameter copying and local-only audition controls. The gesture captures check the saved arrangement and both locators. They do not establish pixel identity, identical mouse acceleration or identical preview sound.
