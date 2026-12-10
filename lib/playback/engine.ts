/**
 * Playback Engine — schedules MIDI events from parsed SongData
 *
 * Uses a lookahead scheduler (setTimeout-based) to dispatch events
 * at the correct time. Outputs to either Web MIDI or the synth fallback.
 *
 * Supports arrangement-based pattern sequencing: when a pattern finishes,
 * automatically advances to the next entry in the arrangement. The same
 * pattern can appear multiple times in the arrangement (e.g. drum loops).
 */

import type {
  Pattern,
  PlaySource,
  SongData,
  TrackEvent,
  ArrangementEntry,
  TempoChange,
} from "@/lib/son-parser/types";
import { SynthFallback } from "@/lib/midi/synth-fallback";
import {
  type MidiOutput,
  noteOn as midiNoteOn,
  noteOff as midiNoteOff,
  pitchWheel as midiPitchWheel,
  panic as midiPanic,
  controlChange as midiControlChange,
  programChange as midiProgramChange,
  aftertouch as midiAftertouch,
  channelPressure as midiChannelPressure,
  sendSysEx as midiSendSysEx,
} from "@/lib/midi/web-midi";

export type PlaybackState = "stopped" | "playing" | "paused";

interface PlaybackCallbacks {
  onStateChange?: (state: PlaybackState) => void;
  onPositionChange?: (tick: number) => void;
  onTrackEvent?: (trackIndex: number, event: TrackEvent) => void;
  /** Called when the engine advances to a new arrangement entry */
  onPatternChange?: (patternIndex: number) => void;
  /** Called with the arrangement entry index during arrangement-mode playback */
  onArrangementChange?: (
    arrangementIndex: number,
    patternIndex: number,
  ) => void;
}

interface ScheduledTrack {
  /** Events to play, ticks relative to the start of the entry */
  events: TrackEvent[];
  nextEventIndex: number;
  channel: number;
  /** Index in the pattern shown in the UI (activity lights), or -1 */
  uiIndex: number;
  /** Track slot in the file; mute and solo belong to the track */
  slot: number;
  /** Identifies the track across arrangement rows: chain, pattern, track */
  key: string;
  /** Pattern tick at the start of the entry (to recognise a continuation) */
  offset: number;
  /** Notes currently sounding from this track: note number -> count */
  active: Map<number, number>;
}

export class PlaybackEngine {
  private state: PlaybackState = "stopped";
  private song: SongData | null = null;
  private source: PlaySource | null = null;
  private tempo: number = 120;

  // Output
  private synth: SynthFallback = new SynthFallback();
  private midiOutput: MidiOutput | null = null;

  // Scheduling
  private startTime: number = 0;
  private pausePosition: number = 0;
  private scheduledTracks: ScheduledTrack[] = [];
  private schedulerTimer: ReturnType<typeof setTimeout> | null = null;

  // Arrangement sequencing
  private currentArrangementIndex: number = -1; // -1 = no arrangement
  private currentPatternIndex: number = 0;
  private currentEntryTotalTicks: number = 0; // duration of the current entry
  private loopEnabled: boolean = false;
  private useArrangement: boolean = false;

  // Tempo map
  /** Tempo over the whole song, at song ticks */
  private songTempoMap: TempoChange[] = [];
  /** Tempo for what is loaded now, at the ticks the scheduler counts in */
  private tempoMap: TempoChange[] = [];

  // Loop region (for piano roll / scrubber)
  private loopRegionStart: number = -1;
  private loopRegionEnd: number = -1;

  // Mute/Solo
  private mutedTracks: Set<number> = new Set();
  private soloedTracks: Set<number> = new Set();

  // Callbacks
  private callbacks: PlaybackCallbacks = {};

  // Scheduling constants
  private readonly SCHEDULE_AHEAD_SECS = 0.1;
  private readonly LOOKAHEAD_MS = 25;

  /** Get the synth for note preview */
  getSynth(): SynthFallback {
    return this.synth;
  }

  /** Ensure the synth is initialized */
  async initSynth(): Promise<void> {
    await this.synth.init();
  }

  /** Set the MIDI output device */
  setMidiOutput(output: MidiOutput | null): void {
    this.midiOutput = output;
  }

  /** Set callback functions */
  setCallbacks(callbacks: PlaybackCallbacks): void {
    this.callbacks = callbacks;
  }

  /** Load a song for playback */
  loadSong(song: SongData, source: PlaySource): void {
    this.stop();
    // Slots belong to the previous song.
    this.mutedTracks.clear();
    this.soloedTracks.clear();
    this.song = song;
    this.source = source;
    this.tempo = song.tempo || 120;

    // Store tempo map (use header-only fallback if empty)
    this.songTempoMap =
      song.tempoMap && song.tempoMap.length > 0
        ? [...song.tempoMap]
        : [{ tick: 0, bpm: this.tempo }];
    this.tempoMap = this.songTempoMap;

    // Determine if we should use arrangement-based playback
    this.useArrangement = song.arrangement.length > 0;

    if (this.useArrangement) {
      // Start from the first arrangement entry
      this.currentArrangementIndex = 0;
      this.loadArrangementEntry(0);
    } else {
      // Fallback: play the active pattern directly
      this.currentArrangementIndex = -1;
      this.currentPatternIndex = song.activePatternIndex || 0;
      this.currentEntryTotalTicks = song.totalTicks;
      this.resetTrackState();
    }

    // Preload all instruments referenced in the song's tracks
    this.preloadSongInstruments();
  }

  /** Set playback tempo */
  setTempo(bpm: number): void {
    if (bpm < 20 || bpm > 300) return;
    this.tempo = bpm;
  }

  /** Set loop mode */
  setLoop(enabled: boolean): void {
    this.loopEnabled = enabled;
  }

  /** Get loop mode */
  getLoop(): boolean {
    return this.loopEnabled;
  }

  /** Set loop region for scrubber (ticks). Pass -1 to clear. */
  setLoopRegion(startTick: number, endTick: number): void {
    this.loopRegionStart = startTick;
    this.loopRegionEnd = endTick;
  }

  /** Get loop region */
  getLoopRegion(): { start: number; end: number } {
    return { start: this.loopRegionStart, end: this.loopRegionEnd };
  }

  /** Seek to a specific tick position */
  seekTo(tick: number): void {
    if (!this.song) return;
    const clampedTick = Math.max(
      0,
      Math.min(tick, this.currentEntryTotalTicks),
    );

    if (this.state === "playing") {
      // Rebase the start time so getCurrentTick() returns the new position
      this.startTime =
        performance.now() / 1000 - this.ticksToSeconds(clampedTick);
      // Reset track scheduling to re-scan from the new position
      this.resetTrackStateFromTick(clampedTick);
      this.silenceAll();
    } else {
      this.pausePosition = clampedTick;
      this.callbacks.onPositionChange?.(clampedTick);
    }
  }

  /** Toggle mute for the track in file slot `slot` */
  toggleMute(slot: number): void {
    if (this.mutedTracks.has(slot)) {
      this.mutedTracks.delete(slot);
    } else {
      this.mutedTracks.add(slot);
    }
  }

  /** Toggle solo for the track in file slot `slot` */
  toggleSolo(slot: number): void {
    if (this.soloedTracks.has(slot)) {
      this.soloedTracks.delete(slot);
    } else {
      this.soloedTracks.add(slot);
    }
  }

  /** Check if the track in file slot `slot` should produce sound */
  private isTrackAudible(slot: number): boolean {
    if (this.mutedTracks.has(slot)) return false;
    if (this.soloedTracks.size > 0 && !this.soloedTracks.has(slot))
      return false;
    return true;
  }

  /** Start or resume playback */
  async play(): Promise<void> {
    if (!this.song) return;

    await this.synth.init();

    if (this.state === "paused") {
      // Resume from paused position
      this.startTime =
        performance.now() / 1000 - this.ticksToSeconds(this.pausePosition);
    } else if (this.pausePosition > 0) {
      // Starting from a seek'd position (user clicked somewhere while stopped)
      this.startTime =
        performance.now() / 1000 - this.ticksToSeconds(this.pausePosition);
      this.resetTrackStateFromTick(this.pausePosition);
    } else {
      // Starting from tick 0 of the CURRENT entry/pattern.
      // If the user jumped to a specific arrangement entry (e.g. "verse"),
      // we play from the start of THAT entry, not from entry 0.
      this.resetTrackState();
      this.startTime = performance.now() / 1000;
    }

    this.state = "playing";
    this.callbacks.onStateChange?.("playing");
    this.scheduleLoop();
  }

  /** Pause playback */
  pause(): void {
    if (this.state !== "playing") return;

    this.pausePosition = this.getCurrentTick();
    this.state = "paused";
    this.callbacks.onStateChange?.("paused");
    this.stopScheduler();
    this.silenceAll();
  }

  /** Stop playback and reset position to beginning of current entry */
  stop(): void {
    this.state = "stopped";
    this.pausePosition = 0;
    this.callbacks.onStateChange?.("stopped");
    this.callbacks.onPositionChange?.(0);
    this.stopScheduler();
    this.silenceAll();

    // Reset track cursors to the beginning of the CURRENT entry/pattern.
    // Do NOT reset to arrangement entry 0 — the user may have selected
    // a specific entry (e.g. "verse") and expects Stop to park at its start.
    this.resetTrackState();
  }

  /** Jump to a specific arrangement entry (for UI clicks) */
  jumpToArrangementEntry(arrangementIndex: number): void {
    if (!this.song || !this.useArrangement) return;
    if (
      arrangementIndex < 0 ||
      arrangementIndex >= this.song.arrangement.length
    )
      return;

    const wasPlaying = this.state === "playing";
    this.stopScheduler();
    this.silenceAll();

    this.loadArrangementEntry(arrangementIndex);
    this.startTime = performance.now() / 1000;
    this.pausePosition = 0;

    if (wasPlaying) {
      this.state = "playing";
      this.scheduleLoop();
    } else {
      this.state = "stopped";
      this.callbacks.onStateChange?.("stopped");
      this.callbacks.onPositionChange?.(0);
    }
  }

  /**
   * Switch to a specific pattern (for non-arrangement mode).
   * Loads the pattern's tracks without resetting the entire engine.
   */
  setCurrentPattern(patternIndex: number): void {
    if (!this.song) return;
    if (patternIndex < 0 || patternIndex >= this.song.patterns.length) return;

    const wasPlaying = this.state === "playing";
    this.stopScheduler();
    this.silenceAll();

    const pattern = this.song.patterns.find((p) => p.index === patternIndex);
    if (!pattern) return;
    this.currentPatternIndex = patternIndex;
    this.currentEntryTotalTicks = pattern.totalTicks;

    // Load the pattern's tracks into the scheduler
    this.scheduledTracks = this.patternTracks(pattern);

    this.pausePosition = 0;
    this.callbacks.onPatternChange?.(patternIndex);
    this.callbacks.onPositionChange?.(0);

    if (wasPlaying) {
      this.startTime = performance.now() / 1000;
      this.state = "playing";
      this.scheduleLoop();
    } else {
      this.state = "stopped";
      this.callbacks.onStateChange?.("stopped");
    }
  }

  /** Get current playback state */
  getState(): PlaybackState {
    return this.state;
  }

  /** Get current playback position in ticks */
  getCurrentTick(): number {
    if (this.state === "stopped") return this.pausePosition;
    if (this.state === "paused") return this.pausePosition;

    const elapsed = performance.now() / 1000 - this.startTime;
    return this.secondsToTicks(elapsed);
  }

  /** Convert ticks to seconds using the tempo map for accurate timing */
  private ticksToSeconds(ticks: number): number {
    const tpb = this.song?.ticksPerBeat ?? 192;

    // If no tempo map or single tempo, use simple calculation
    if (this.tempoMap.length <= 1) {
      const bpm = this.tempoMap[0]?.bpm || this.tempo;
      const ticksPerSecond = (bpm * tpb) / 60;
      return ticks / ticksPerSecond;
    }

    // Piecewise integration across tempo changes
    let totalSeconds = 0;
    let remainingTicks = ticks;
    let currentBpm = this.tempoMap[0].bpm;
    let currentTick = this.tempoMap[0].tick;

    for (let i = 1; i < this.tempoMap.length && remainingTicks > 0; i++) {
      const nextChangeTick = this.tempoMap[i].tick;
      const segmentTicks = Math.min(
        remainingTicks,
        nextChangeTick - currentTick,
      );
      if (segmentTicks > 0) {
        const ticksPerSecond = (currentBpm * tpb) / 60;
        totalSeconds += segmentTicks / ticksPerSecond;
        remainingTicks -= segmentTicks;
      }
      currentBpm = this.tempoMap[i].bpm;
      currentTick = nextChangeTick;
    }

    // Remaining ticks at the last tempo
    if (remainingTicks > 0) {
      const ticksPerSecond = (currentBpm * tpb) / 60;
      totalSeconds += remainingTicks / ticksPerSecond;
    }

    return totalSeconds;
  }

  /** Convert seconds to ticks using the tempo map for accurate timing */
  private secondsToTicks(seconds: number): number {
    const tpb = this.song?.ticksPerBeat ?? 192;

    // If no tempo map or single tempo, use simple calculation
    if (this.tempoMap.length <= 1) {
      const bpm = this.tempoMap[0]?.bpm || this.tempo;
      const ticksPerSecond = (bpm * tpb) / 60;
      return Math.floor(seconds * ticksPerSecond);
    }

    // Piecewise integration across tempo changes
    let remainingSeconds = seconds;
    let totalTicks = 0;
    let currentBpm = this.tempoMap[0].bpm;
    let currentTick = this.tempoMap[0].tick;

    for (let i = 1; i < this.tempoMap.length && remainingSeconds > 0; i++) {
      const nextChangeTick = this.tempoMap[i].tick;
      const segmentTicks = nextChangeTick - currentTick;
      const ticksPerSecond = (currentBpm * tpb) / 60;
      const segmentSeconds = segmentTicks / ticksPerSecond;

      if (remainingSeconds <= segmentSeconds) {
        totalTicks += Math.floor(remainingSeconds * ticksPerSecond);
        remainingSeconds = 0;
        break;
      }

      totalTicks += segmentTicks;
      remainingSeconds -= segmentSeconds;
      currentBpm = this.tempoMap[i].bpm;
      currentTick = nextChangeTick;
    }

    // Remaining seconds at the last tempo
    if (remainingSeconds > 0) {
      const ticksPerSecond = (currentBpm * tpb) / 60;
      totalTicks += Math.floor(remainingSeconds * ticksPerSecond);
    }

    return totalTicks;
  }

  /** Main scheduler loop */
  private scheduleLoop = (): void => {
    if (this.state !== "playing" || !this.song) return;

    const currentTick = this.getCurrentTick();
    const lookaheadTicks = this.secondsToTicks(this.SCHEDULE_AHEAD_SECS);
    const scheduleUntilTick = currentTick + lookaheadTicks;

    this.callbacks.onPositionChange?.(currentTick);

    // Check loop region first (piano roll loop)
    if (
      this.loopEnabled &&
      this.loopRegionStart >= 0 &&
      this.loopRegionEnd > this.loopRegionStart &&
      currentTick >= this.loopRegionEnd
    ) {
      this.silenceAll();
      const loopTick = this.loopRegionStart;
      this.startTime = performance.now() / 1000 - this.ticksToSeconds(loopTick);
      this.resetTrackStateFromTick(loopTick);
      this.schedulerTimer = setTimeout(this.scheduleLoop, this.LOOKAHEAD_MS);
      return;
    }

    // Check if current entry/pattern is finished
    if (currentTick >= this.currentEntryTotalTicks) {
      if (this.advanceToNextEntry()) {
        // Successfully moved to next entry — continue playing
        return;
      }
      // No more entries — stop
      this.stop();
      return;
    }

    // Get the audio context time reference for pre-scheduling
    const audioCtx = this.synth.getAudioContext();
    const audioNow = audioCtx?.currentTime ?? 0;
    const engineNow = performance.now() / 1000;

    for (let i = 0; i < this.scheduledTracks.length; i++) {
      const track = this.scheduledTracks[i];

      while (track.nextEventIndex < track.events.length) {
        const event = track.events[track.nextEventIndex];
        const tick = event.tick;
        if (tick > scheduleUntilTick) break;

        // Nothing sounds past the entry's end, except the note-offs that
        // end notes exactly there.
        if (
          tick > this.currentEntryTotalTicks ||
          (tick === this.currentEntryTotalTicks && event.type !== "note_off")
        )
          break;

        if (this.isTrackAudible(track.slot)) {
          // Calculate precise when time: how far in the future is this event?
          const eventSecs = this.ticksToSeconds(tick);
          const elapsedSecs = engineNow - this.startTime;
          const deltaFromNow = eventSecs - elapsedSecs;
          const whenSecs = audioNow + Math.max(0, deltaFromNow);

          if (event.type === "note_on") {
            track.active.set(event.note, (track.active.get(event.note) ?? 0) + 1);
          } else if (event.type === "note_off") {
            const n = track.active.get(event.note) ?? 0;
            if (n <= 1) track.active.delete(event.note);
            else track.active.set(event.note, n - 1);
          }
          this.dispatchEvent(track.channel, event, whenSecs);
          if (track.uiIndex >= 0) {
            this.callbacks.onTrackEvent?.(track.uiIndex, event);
          }
        }

        track.nextEventIndex++;
      }
    }

    this.schedulerTimer = setTimeout(this.scheduleLoop, this.LOOKAHEAD_MS);
  };

  /**
   * Load an arrangement entry's pattern data for playback.
   * Sets up tracks and calculates the entry's duration in ticks.
   */
  private loadArrangementEntry(
    arrangementIndex: number,
    carryFrom?: number,
  ): void {
    if (!this.song) return;

    const arrangement = this.song.arrangement;
    if (arrangementIndex < 0 || arrangementIndex >= arrangement.length) return;

    const entry: ArrangementEntry = arrangement[arrangementIndex];
    const pattern = this.song.patterns.find(
      (p) => p.index === entry.patternIndex,
    );

    if (!pattern) {
      console.warn(
        `[Engine] Arrangement entry ${arrangementIndex} references missing pattern ${entry.patternIndex}`,
      );
      // Still update state so the UI responds to the click
      this.currentArrangementIndex = arrangementIndex;
      this.currentPatternIndex = entry.patternIndex;
      this.currentEntryTotalTicks =
        entry.length * (this.song.ticksPerMeasure || 768);
      this.scheduledTracks = [];
      this.callbacks.onPatternChange?.(entry.patternIndex);
      this.callbacks.onArrangementChange?.(
        arrangementIndex,
        entry.patternIndex,
      );
      return;
    }

    this.currentArrangementIndex = arrangementIndex;
    this.currentPatternIndex = entry.patternIndex;

    // Use tick-accurate duration from the arrangement table.
    // This fixes playback gaps by using the exact tick span recorded
    // in the original Notator arrangement rather than bar-based math.
    const entryDurationTicks =
      entry.lengthTicks && entry.lengthTicks > 0
        ? entry.lengthTicks
        : entry.length * (this.song.ticksPerMeasure || 768);

    // The row lasts until the next row starts, whatever the patterns hold.
    this.currentEntryTotalTicks = entryDurationTicks;

    // Load the tracks of every chain. A chain whose pattern carries on from
    // the previous row keeps its sounding notes; the rest are released.
    const previous = this.scheduledTracks;
    const continues =
      carryFrom !== undefined &&
      entry.chains?.some((c) => c.offsetTicks > 0) === true;
    this.scheduledTracks = this.entryTracks(entry);
    for (const old of previous) {
      const next = continues
        ? this.scheduledTracks.find(
            (t) =>
              t.key === old.key && t.offset === old.offset + (carryFrom ?? 0),
          )
        : undefined;
      if (next) next.active = old.active;
      else this.releaseTrack(old);
    }

    // Notify UI
    this.callbacks.onPatternChange?.(entry.patternIndex);
    this.callbacks.onArrangementChange?.(arrangementIndex, entry.patternIndex);
  }

  /**
   * Advance to the next arrangement entry (or next pattern in fallback mode).
   * Returns true if a next entry was found and loaded.
   */
  private advanceToNextEntry(): boolean {
    if (!this.song) return false;

    if (this.useArrangement) {
      // ── Arrangement mode ──────────────────────────────────────────
      let nextIndex = this.currentArrangementIndex + 1;

      if (nextIndex >= this.song.arrangement.length) {
        if (this.loopEnabled) {
          nextIndex = 0; // Loop back to first arrangement entry
        } else {
          return false;
        }
      }

      // Load the next entry. When it directly follows the current one,
      // chains that carry on keep sounding; everything else is released.
      const follows = nextIndex === this.currentArrangementIndex + 1;
      if (!follows) this.silenceAll();
      this.loadArrangementEntry(
        nextIndex,
        follows ? this.currentEntryTotalTicks : undefined,
      );

      // Reset timing for the new entry
      this.startTime = performance.now() / 1000;
      this.pausePosition = 0;

      this.callbacks.onPositionChange?.(0);

      // Continue the scheduler loop
      this.schedulerTimer = setTimeout(this.scheduleLoop, this.LOOKAHEAD_MS);
      return true;
    } else {
      // ── Fallback: linear pattern walk ─────────────────────────────
      let nextIndex = this.currentPatternIndex + 1;

      if (nextIndex >= this.song.patterns.length) {
        if (this.loopEnabled) {
          nextIndex = 0;
        } else {
          return false;
        }
      }

      const nextPattern = this.song.patterns[nextIndex];
      if (!nextPattern || nextPattern.tracks.length === 0) {
        return false;
      }

      // Silence current notes before switching
      this.silenceAll();

      // Update current pattern
      this.currentPatternIndex = nextIndex;
      this.currentEntryTotalTicks = nextPattern.totalTicks;

      // Load the pattern's tracks
      this.scheduledTracks = this.patternTracks(nextPattern);

      // Reset timing
      this.startTime = performance.now() / 1000;
      this.pausePosition = 0;

      // Notify UI
      this.callbacks.onPatternChange?.(nextIndex);
      this.callbacks.onPositionChange?.(0);

      // Continue the scheduler loop
      this.schedulerTimer = setTimeout(this.scheduleLoop, this.LOOKAHEAD_MS);
      return true;
    }
  }

  /** Dispatch a single event to the output at a precise scheduled time */
  private dispatchEvent(
    channel: number,
    event: TrackEvent,
    whenSecs?: number,
  ): void {
    if (this.midiOutput) {
      // For Web MIDI: convert audioContext time to DOMHighResTimestamp
      const timestamp =
        whenSecs !== undefined
          ? performance.now() +
            (whenSecs - (this.synth.getAudioContext()?.currentTime ?? 0)) * 1000
          : undefined;

      switch (event.type) {
        case "note_on":
          midiNoteOn(
            this.midiOutput,
            channel,
            event.note,
            event.velocity,
            timestamp,
          );
          break;
        case "note_off":
          midiNoteOff(this.midiOutput, channel, event.note, timestamp);
          break;
        case "pitch_wheel":
          midiPitchWheel(this.midiOutput, channel, event.value, timestamp);
          break;
        case "program_change":
          midiProgramChange(this.midiOutput, channel, event.program, timestamp);
          break;
        case "control_change":
          midiControlChange(
            this.midiOutput,
            channel,
            event.controller,
            event.value,
            timestamp,
          );
          break;
        case "aftertouch":
          midiAftertouch(
            this.midiOutput,
            channel,
            event.note,
            event.pressure,
            timestamp,
          );
          break;
        case "channel_pressure":
          midiChannelPressure(
            this.midiOutput,
            channel,
            event.pressure,
            timestamp,
          );
          break;
        case "sysex":
          midiSendSysEx(this.midiOutput, event.data, timestamp);
          break;
      }
    } else {
      switch (event.type) {
        case "note_on":
          this.synth.noteOn(channel, event.note, event.velocity, whenSecs);
          break;
        case "note_off":
          this.synth.noteOff(channel, event.note, whenSecs);
          break;
        case "program_change":
          this.synth.programChange(channel, event.program);
          break;
      }
    }
  }

  /** Silence all active notes */
  private silenceAll(): void {
    this.synth.panic();
    if (this.midiOutput) {
      midiPanic(this.midiOutput);
    }
  }

  /** Stop the scheduler timer */
  private stopScheduler(): void {
    if (this.schedulerTimer) {
      clearTimeout(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  /** Reset track scheduling state — uses the current pattern's tracks */
  private resetTrackState(): void {
    if (!this.song) {
      this.scheduledTracks = [];
      return;
    }

    // Use current pattern tracks if available, otherwise fall back to song.tracks
    const pattern = this.song.patterns.find(
      (p) => p.index === this.currentPatternIndex,
    );
    const entry = this.useArrangement
      ? this.song.arrangement[this.currentArrangementIndex]
      : undefined;
    if (entry && entry.patternIndex === this.currentPatternIndex) {
      this.scheduledTracks = this.entryTracks(entry);
    } else if (pattern) {
      this.scheduledTracks = this.patternTracks(pattern);
    } else {
      this.scheduledTracks = [];
    }
  }

  /** Tracks of a single pattern, played from its start with loops unrolled */
  private patternTracks(pattern: Pattern): ScheduledTrack[] {
    const played = this.source?.patternTracks(pattern.index) ?? [];
    this.tempoMap = this.source?.patternTempoMap(pattern.index) ?? [
      { tick: 0, bpm: this.tempo },
    ];
    return played.map((t) => ({
      events: t.events,
      nextEventIndex: 0,
      channel: t.channel,
      uiIndex: t.indexInPattern,
      slot: t.slot,
      key: `p:${t.pattern}:${t.slot}`,
      offset: 0,
      active: new Map(),
    }));
  }

  /**
   * Tracks of every chain sounding in an arrangement row. Only the tracks of
   * the pattern the UI shows are tied to rows of the track list.
   */
  private entryTracks(entry: ArrangementEntry): ScheduledTrack[] {
    if (!this.song || !this.source) return [];
    const index = this.song.arrangement.indexOf(entry);
    if (index < 0) return [];
    const rows = this.source.rowTracks(index);
    this.tempoMap = this.rowTempoMap(entry.tickPosition);
    const shown = rows.find((r) => r.pattern === entry.patternIndex)?.chain;
    return rows.map((r) => ({
      events: r.events,
      nextEventIndex: 0,
      channel: r.channel,
      uiIndex: r.chain === shown ? r.indexInPattern : -1,
      slot: r.slot,
      key: `${r.chain}:${r.pattern}:${r.slot}`,
      offset: r.offsetTicks,
      active: new Map(),
    }));
  }

  /**
   * The song's tempo map as seen from a row: the tempo in force at the row's
   * start, then the changes after it, at ticks counted from the row's start.
   */
  private rowTempoMap(rowTick: number): TempoChange[] {
    const map = this.songTempoMap;
    let current = map[0]?.bpm ?? this.tempo;
    const out: TempoChange[] = [];
    for (const change of map) {
      if (change.tick <= rowTick) current = change.bpm;
      else out.push({ tick: change.tick - rowTick, bpm: change.bpm });
    }
    return [{ tick: 0, bpm: current }, ...out];
  }

  /** Send note-offs for whatever a track still has sounding */
  private releaseTrack(track: ScheduledTrack): void {
    for (const [note, count] of track.active) {
      for (let i = 0; i < count; i++) {
        this.dispatchEvent(track.channel, { type: "note_off", tick: 0, note });
      }
    }
    track.active.clear();
  }

  /** Reset track scheduling state starting from a specific tick */
  private resetTrackStateFromTick(tick: number): void {
    for (const track of this.scheduledTracks) {
      track.active.clear();
      // Binary search for the first event at or after the given tick
      let lo = 0;
      let hi = track.events.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (track.events[mid].tick < tick) lo = mid + 1;
        else hi = mid;
      }
      track.nextEventIndex = lo;
    }
  }

  /**
   * Apply channel configuration changes from the Channel Map Editor.
   * Sends program changes, updates drum channel routing, and sets volume/pan.
   */
  applyChannelConfig(
    config: { programs: number[]; volumes: number[]; pans: number[] },
    drumChannels: Set<number>,
  ): void {
    // Update drum channel routing in the synth
    this.synth.setDrumChannels(drumChannels);

    // Apply program changes for each non-drum channel
    for (let ch = 0; ch < 16; ch++) {
      if (!drumChannels.has(ch)) {
        const program = config.programs[ch] ?? 0;
        this.synth.programChange(ch, program);
      }
    }

    // Preload any new instruments
    const programs = config.programs
      .filter((_, i) => !drumChannels.has(i))
      .filter((p) => p !== undefined);
    if (programs.length > 0) {
      this.synth.preloadForSong(programs);
    }

    console.log(
      `[Engine] Applied channel config: drums=[${[...drumChannels]}], programs=[${config.programs}]`,
    );
  }

  /** Clean up all resources */
  destroy(): void {
    this.stop();
    this.synth.destroy();
  }

  /** Scan all patterns for program_change events and preload those instruments */
  private preloadSongInstruments(): void {
    if (!this.song) return;

    const programs = new Set<number>();
    // Always include piano (program 0) as default
    programs.add(0);

    for (const pattern of this.song.patterns) {
      for (const track of pattern.tracks) {
        for (const event of [...(track.leadIn ?? []), ...track.events]) {
          if (event.type === "program_change") {
            programs.add(event.program & 0x7f);
          }
        }
      }
    }

    // Also check top-level tracks
    for (const track of this.song.tracks) {
      for (const event of [...(track.leadIn ?? []), ...track.events]) {
        if (event.type === "program_change") {
          programs.add(event.program & 0x7f);
        }
      }
    }

    if (programs.size > 0) {
      console.log(`[Engine] Preloading ${programs.size} instruments:`, [
        ...programs,
      ]);
      this.synth.preloadForSong([...programs]);
    }
  }
}
