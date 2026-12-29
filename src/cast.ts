import type { TV } from "./native";

export type Receiver = TV & { alternatives?: TV[] };
export type CastStatus = {
  state: string;
  transportStatus?: string;
  positionMs: number;
  durationMs: number;
  mediaUrl?: string;
};

const working = new Map<string, string>();
const addressKey = (tv: TV) => tv.address.trim() || "id:" + tv.id;
const windows = (tv: TV) => /windows media player/i.test(tv.model);
const funTV = (tv: TV) => /fun\s*tv\s*mediarenderer/i.test(tv.model);

export function rememberReceiver(tv: TV) {
  working.set(addressKey(tv), tv.id);
}

// Discovery returns AVTransport services. A single TV can advertise several
// independent service IDs, in a different order on every search.
export function groupReceivers(devices: TV[]): Receiver[] {
  const groups = new Map<string, TV[]>();
  for (const tv of devices) {
    const key = addressKey(tv);
    const services = groups.get(key) ?? [];
    if (!services.some((service) => service.id === tv.id)) services.push(tv);
    groups.set(key, services);
  }
  return Array.from(groups, ([key, services]) => {
    const preferred =
      services.find((tv) => tv.id === working.get(key)) ??
      (services.some(funTV) ? services.find(windows) : undefined) ??
      services[0];
    return {
      ...preferred,
      alternatives: services.filter((tv) => tv !== preferred),
    };
  });
}

export function nextReceiver(tv: Receiver): Receiver | undefined {
  const [next, ...alternatives] = tv.alternatives ?? [];
  if (next) return { ...next, alternatives };
}

export const startupLimit = 90000;
type CastResult =
  | "waiting"
  | "playing"
  | "paused"
  | "buffering"
  | "ended"
  | "failed"
  | "stopped"
  | "changed"
  | "timeout";

export class CastMonitor {
  confirmed = false;
  foreign = false;
  private base: string;
  private startedAt: number;
  private allowPreroll: boolean;
  private previous = -1;
  private lastMovement = 0;
  private stoppedAt?: number;

  constructor(tv: TV, base: string, now: number) {
    this.base = base;
    this.startedAt = now;
    this.allowPreroll = windows(tv);
  }

  sample(
    status: CastStatus,
    bytes: number,
    now: number,
    lastPosition: number,
    duration: number,
  ): CastResult {
    const { state, positionMs } = status;
    // All local HLS playlists and segments share one per-publication URL prefix.
    this.foreign = !!status.mediaUrl && !status.mediaUrl.startsWith(this.base);
    if (this.foreign) {
      if (this.confirmed) return "changed";
      this.allowPreroll = true;
      this.previous = -1;
      this.stoppedAt = undefined;
      return now - this.startedAt >= startupLimit ? "timeout" : "waiting";
    }
    if (status.transportStatus === "ERROR_OCCURRED") return "failed";
    if (state === "STOPPED" || state === "NO_MEDIA_PRESENT") {
      if (this.confirmed) {
        const length = duration || status.durationMs;
        const nearEnd =
          length > 0 &&
          Math.max(lastPosition, positionMs) >=
            length - Math.min(2400, length * 0.2);
        return nearEnd ? "ended" : "stopped";
      }
      this.previous = -1;
      this.stoppedAt ??= now;
      // Some receivers report STOPPED for the entire pre-roll.
      if (!this.allowPreroll && now - this.stoppedAt >= 5000) return "failed";
    } else {
      this.stoppedAt = undefined;
    }
    if (state === "PLAYING" && bytes > 0 && positionMs >= 0) {
      // A successful Play, an initial seek, or downloading the playlist alone
      // is insufficient. Wait for the receiver's playback clock to advance.
      if (this.previous >= 0 && positionMs > this.previous) {
        this.confirmed = true;
        this.lastMovement = now;
      }
      this.previous = positionMs;
    } else {
      this.previous = -1;
    }
    if (!this.confirmed) {
      const limit = this.allowPreroll ? startupLimit : 30000;
      return now - this.startedAt >= limit ? "timeout" : "waiting";
    }
    if (state === "PAUSED_PLAYBACK" || state === "PAUSED") {
      this.lastMovement = now;
      return "paused";
    }
    if (now - this.lastMovement >= 30000) return "timeout";
    return state === "PLAYING" && now - this.lastMovement < 6000
      ? "playing"
      : "buffering";
  }
}
