import { ApiError } from "@/lib/auth/api";
import type { CloudSession, DriveRole } from "./session";
import type { PlaybackEngine } from "@/lib/playback/engine";
import type { SongData } from "@/lib/son-parser/types";
import { TempoClock } from "@/lib/playback/tempo-clock";

export type Member = { id: string; name: string };
export type Cursor = Member & { x: number; y: number };
export interface Transport {
  action: "play" | "pause" | "stop" | "seek";
  tick: number;
  tempo: number;
  sentAt?: number;
}

export function followTransport(
  engine: PlaybackEngine,
  song: SongData,
  event: Transport,
) {
  if (
    !Number.isSafeInteger(event.tick) ||
    event.tick < 0 ||
    event.tick > 0x7fffffff ||
    // Never integrate an arbitrary number of loop windows on one remote
    // seek. Allow the whole 20-bit file range ahead of a running song.
    (event.tick > 0xffffe && event.tick - engine.getSongTick() > 0xffffe) ||
    !Number.isFinite(event.tempo) ||
    event.tempo < 25 ||
    event.tempo > 250 ||
    !["play", "pause", "stop", "seek"].includes(event.action) ||
    engine.getRecordArmed() ||
    engine.getPunchActive() ||
    engine.isRecordingActive()
  )
    return;
  let tick = event.tick;
  const playing =
    event.action === "play" ||
    (event.action === "seek" && engine.getState() === "playing");
  // Approximate transit time while bounding the effect of clock skew.
  const ms = event.sentAt ? Date.now() - event.sentAt : 0;
  if (playing && ms > 0 && ms < 750) {
    const base = song.tempo || 120;
    const clock = new TempoClock(song.tempoMap, base, song.ticksPerBeat);
    tick = Math.round(
      clock.tick(clock.seconds(tick) + ((ms / 1000) * event.tempo) / base),
    );
  }
  if (event.action === "stop") engine.stop(false);
  if (event.action === "pause") engine.pause();
  engine.setTempo(event.tempo);
  engine.seekSongTick(tick);
  if (event.action === "play") void engine.play();
}

interface RoomControls {
  roster: (members: Member[] | null) => void;
  cursor: (cursor: Cursor) => void;
  transport: (event: Transport) => void;
}

/** No song bytes or access credentials go into the socket URL. */
export function joinRoom(file: CloudSession, ui: RoomControls) {
  const url = window.electronAPI?.isElectron
    ? new URL("wss://notator.online")
    : new URL(window.location.origin);
  url.protocol = url.protocol === "http:" ? "ws:" : "wss:";
  url.pathname = "/api/files/" + encodeURIComponent(file.id) + "/live";
  let socket: WebSocket | undefined;
  let id: string | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let attempts = 0;
  const available = () => !closed && file.active;

  function reconnect() {
    if (!available()) return;
    id = undefined;
    ui.roster(null);
    // Some browsers only report code 1006 on an unauthorized upgrade.
    // Recheck membership through the authenticated HTTP path.
    void file.history().catch((error) => {
      if (
        available() &&
        error instanceof ApiError &&
        [401, 403, 404].includes(error.status)
      )
        file.revoke();
    });
    retry = setTimeout(connect, Math.min(30000, 1000 * 2 ** attempts++));
  }

  function connect() {
    if (!available()) return;
    try {
      socket = new WebSocket(url, ["notator", "bearer." + file.token]);
    } catch {
      reconnect();
      return;
    }
    socket.onmessage = (e) => {
      if (!available() || typeof e.data !== "string") return;
      let message;
      try {
        message = JSON.parse(e.data);
      } catch {
        return;
      }
      if (!message || typeof message !== "object") return;
      if (message.type === "welcome") {
        attempts = 0;
        id = message.id;
        file.notice(message.revision, message.role as DriveRole);
      } else if (message.type === "revision") {
        file.notice(message.revision);
      } else if (
        message.type === "presence" &&
        Array.isArray(message.members)
      ) {
        ui.roster(message.members.filter((member: Member) => member.id !== id));
      } else if (message.id && message.id !== id) {
        if (message.type === "transport") ui.transport(message);
        else if (
          message.type === "cursor" &&
          message.x >= 0 &&
          message.x <= 1 &&
          message.y >= 0 &&
          message.y <= 1
        )
          ui.cursor(message);
      }
    };
    socket.onclose = (e) => {
      if (!available()) return;
      if (e.code === 4401 || e.code === 4403) file.revoke();
      else reconnect();
    };
  }
  connect();

  return {
    send(
      event:
        | ({ type: "transport" } & Transport)
        | { type: "cursor"; x: number; y: number },
    ) {
      if (
        id &&
        available() &&
        socket?.readyState === WebSocket.OPEN &&
        socket.bufferedAmount < 65536
      ) {
        socket.send(JSON.stringify(event));
      }
    },
    close() {
      closed = true;
      clearTimeout(retry);
      socket?.close();
    },
  };
}
