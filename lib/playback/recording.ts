import { trackInputTarget } from "@/lib/notator/track-selection";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import type { SongData, ThruOutput } from "@/lib/son-parser/types";
import type { RecordingBackend } from "./engine";

interface Host {
  doc(): SonDocument | null;
  song(): SongData | null;
  selected(): number;
  quantizeMode?(): number;
  thinEvents?(): boolean;
  noPushNear1?(): boolean;
  screenRecord?(): boolean;
  output(packet: ThruOutput): void;
  refresh(pattern: number): void;
  notice(text: string): void;
  error(text: string): void;
}

/** Keep the same Slot 1 session across MIDI hot plugs, row changes,
 * selection changes, and renders. Do not commit into another document. */
export function recordingBackend(host: Host): RecordingBackend {
  let owner: SonDocument | null = null;
  let clip: ((position: number) => void) | undefined;
  let onCycleCut: (() => void) | undefined;
  let clipped = 0;
  const current = () => (owner && owner === host.doc() ? owner : null);
  const send = (packets?: ThruOutput[]) => packets?.forEach(host.output);
  return {
    layerState: () => current()?.recordLayerState() ?? -1,
    deleteLayer: (index) => send(current()?.recordDeleteLayer(index)),
    targetSlot(pattern) {
      const target = trackInputTarget(host.song(), pattern, host.selected());
      const source = target?.source;
      return source && !source.recovered && !source.params?.ghostOf
        ? source.slot
        : undefined;
    },
    observePosition: tick => current()?.recordObservePosition(tick),
    preview: (from, through) => current()?.recordPreview(from, through) ?? null,
    start(mode, pattern, window) {
      const doc = host.doc();
      const target = trackInputTarget(host.song(), pattern, host.selected());
      if (!doc || !target) {
        host.error("Select a track in the current pattern before recording.");
        return false;
      }
      const { source, track } = target;
      if (source?.recovered || source?.params?.ghostOf) {
        host.error("Select an editable source track before recording.");
        return false;
      }
      // The screen recorder writes P_USER 1 to the selected track.
      // Slot 5 holds .REF SMPTE anchors and must remain untouched.
      const take = !source ? "fresh" : mode === "tempo" ? "overdub" : mode;
      const slot = source?.slot ?? 16 + target.pattern * 16 + track;
      doc.recordStart(take, target.pattern, track, false, window.transpose, host.quantizeMode?.());
      if (host.noPushNear1) doc.recordSetNoPushNear1(host.noPushNear1());
      if (mode !== "tempo" && host.thinEvents?.()) doc.recordThinEvents(true);
      doc.recordInPattern(
        window.cycle,
        window.left,
        window.release,
        window.transpose,
      );
      doc.recordCycleReplace(mode !== "tempo" && (window.replace ?? mode === "punch"));
      owner = doc;
      onCycleCut = window.onCycleCut;
      clipped = 0;
      clip = undefined;
      if (
        take === "punch" &&
        source &&
        window.audible(slot) &&
        !source.params.muted
      ) {
        // Punch can be opened mid-note. The scheduler may already have
        // queued its release. Rust needs the stored key/channel at the
        // audible cut, before delay, transposition and output routing.
        clip = (position) => {
          const roll = doc.pianoRoll(target.pattern, track);
          const boundary =
            Math.round(position * roll.fileTickScale) - source.params.delay;
          const loop = roll.loopFileTicks;
          for (const note of roll.notes) {
            if (note.startFileTick >= boundary) continue;
            const elapsed = boundary - note.startFileTick;
            const repeat =
              loop > 0 ? Math.floor((elapsed - 1) / loop) * loop : 0;
            if (
              note.endFileTick != null &&
              note.endFileTick + repeat < boundary
            )
              continue;
            doc.recordNotePlayback(true, note.key, note.channel);
          }
        };
      }
      return { slot };
    },
    trigger: tick=>current()?.recordTrigger(tick) ?? false,
    tempo: (tick, bpm) => (host.screenRecord?.() === false ? false : current()?.recordTempo(tick, bpm) ?? false),
    recallGroup: (tick, key, index, revision) => {
      const doc = current();
      if (!doc) throw Error("The recording has closed.");
      if (host.screenRecord?.() === false) return 0;
      return doc.recordGroupRecall(tick, key, index, revision);
    },
    mute: (tick, slot, muted) => (host.screenRecord?.() === false ? false : current()?.recordMute(tick, slot, muted) ?? false),
    ingestMidi(viewTick, bytes, port = 0) {
      const result = current()?.recordIngestMidi(port, viewTick, bytes);
      clipped += result?.cycleReleases ?? 0;
      if (result?.cycleCut) onCycleCut?.();
      return result?.thru;
    },
    punchIn(viewTick) {
      if (!current()) return;
      clip?.(viewTick);
      clip = undefined;
      send(current()?.recordPunchIn(viewTick));
    },
    punchOut(viewTick) {
      send(current()?.recordPunchOut(viewTick));
    },
    cycleWrap() {
      send(current()?.recordCycleWrap().noteOffs);
    },
    commit(pattern) {
      const doc = current();
      owner = null;
      onCycleCut = undefined;
      clip = undefined;
      if (!doc) return 0;
      const result = doc.recordCommit();
      const count = result.eventsWritten;
      if (result.groupsSaved === false)
        host.error("The arrangement changed during the take. Kept the newer mutes and the recorded events.");
      if (count || result.undoSaved || result.groupsSaved !== undefined) {
        host.refresh(pattern);
        const cycle = clipped > 0
          ? ` Cycle Replace clipped ${clipped} held note${clipped === 1 ? "" : "s"}.`
          : "";
        const trimmed = result.thinnedEvents
          ? ` 3.21 thinning removed ${result.thinnedEvents} rapid change${result.thinnedEvents === 1 ? "" : "s"}.`
          : "";
        host.notice(
          count
            ? `Recorded ${count} MIDI event${count === 1 ? "" : "s"}.${trimmed}${cycle} Undo restores the previous take.`
            : result.groupsSaved ? "Saved the mute group in Arrange."
            : result.groupsSaved === false ? "The current arrangement was kept."
            : "Cleared events in the punch range. Undo restores them.",
        );
      }
      return count;
    },
    cancel() {
      current()?.recordCancel();
      owner = null;
      onCycleCut = undefined;
      clip = undefined;
    },
  };
}
