import type Hls from "hls.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaErrorCode } from "./media-errors";
import {
  buildQualityLevels,
  createPlaybackEngine,
  DEFAULT_PLAYBACK_TIMEOUT_MS,
  type LoadHls,
  type PlaybackEngine,
  type PlaybackMode,
  type PlaybackPhase,
  type QualitySelection,
  type TimeInfo,
} from "./playback-engine";

type Handler = (event: string, data: unknown) => void;

class FakeVideo {
  src = "";
  error: { code: number } | null = null;
  duration = NaN;
  videoWidth = 0;
  videoHeight = 0;
  paused = true;
  loadCalls = 0;
  playCalls = 0;
  pauseCalls = 0;
  playBehavior: "resolve" | "reject" = "resolve";
  canPlay: Record<string, string> = { "video/mp4": "maybe", "video/webm": "maybe", "application/vnd.apple.mpegurl": "" };
  private listeners = new Map<string, Set<EventListener>>();

  addEventListener(type: string, listener: EventListener): void {
    const set = this.listeners.get(type) ?? new Set<EventListener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(new Event(type));
    }
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }

  totalListeners(): number {
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }

  canPlayType(type: string): string {
    return this.canPlay[type] ?? "";
  }

  play(): Promise<void> {
    this.playCalls += 1;
    if (this.playBehavior === "reject") {
      return Promise.reject(Object.assign(new Error("play blocked"), { name: "NotAllowedError" }));
    }
    this.paused = false;
    return Promise.resolve();
  }

  pause(): void {
    this.pauseCalls += 1;
    if (this.paused) return;
    this.paused = true;
    this.dispatch("pause");
  }

  load(): void {
    this.loadCalls += 1;
  }

  removeAttribute(name: string): void {
    if (name === "src") this.src = "";
  }
}

class FakeHls {
  static instances: FakeHls[] = [];
  static supported = true;
  static Events = { MANIFEST_PARSED: "hlsManifestParsed", ERROR: "hlsError" };
  static ErrorTypes = {
    NETWORK_ERROR: "networkError",
    MEDIA_ERROR: "mediaError",
    KEY_SYSTEM_ERROR: "keySystemError",
    MUX_ERROR: "muxError",
    OTHER_ERROR: "otherError",
  };

  static reset(): void {
    FakeHls.instances = [];
    FakeHls.supported = true;
  }

  static isSupported(): boolean {
    return FakeHls.supported;
  }

  config: Record<string, unknown>;
  handlers = new Map<string, Set<Handler>>();
  levels: Array<{ width?: number; height?: number; bitrate?: number }> = [];
  currentLevel = -1;
  nextLevel = -1;
  capLevelToPlayerSize?: boolean;
  loadSourceCalls: string[] = [];
  attachMediaCalls = 0;
  destroyCalls = 0;
  recoverCalls = 0;
  onCalls = 0;
  offCalls = 0;

  constructor(config: Record<string, unknown>) {
    this.config = config;
    this.capLevelToPlayerSize = Boolean(config.capLevelToPlayerSize);
    FakeHls.instances.push(this);
  }

  on(event: string, handler: Handler): void {
    this.onCalls += 1;
    const set = this.handlers.get(event) ?? new Set<Handler>();
    set.add(handler);
    this.handlers.set(event, set);
  }

  off(event: string, handler: Handler): void {
    this.offCalls += 1;
    this.handlers.get(event)?.delete(handler);
  }

  loadSource(url: string): void {
    this.loadSourceCalls.push(url);
  }

  attachMedia(): void {
    this.attachMediaCalls += 1;
  }

  destroy(): void {
    this.destroyCalls += 1;
    this.handlers.clear();
  }

  recoverMediaError(): void {
    this.recoverCalls += 1;
  }

  emit(event: string, data: unknown): void {
    for (const handler of [...(this.handlers.get(event) ?? [])]) handler(event, data);
  }
}

const HLS_CTOR = FakeHls as unknown as typeof Hls;
const MANIFEST = FakeHls.Events.MANIFEST_PARSED;
const HLS_ERROR = FakeHls.Events.ERROR;
const HLS_SOURCE = { url: "https://media.example.com/master.m3u8", format: "hls" as const, mimeType: "application/vnd.apple.mpegurl" };
const MP4_SOURCE = { url: "https://media.example.com/a.mp4", format: "mp4" as const, mimeType: "video/mp4" };
const WEBM_SOURCE = { url: "https://media.example.com/a.webm", format: "webm" as const, mimeType: "video/webm" };

interface Harness {
  video: FakeVideo;
  engine: PlaybackEngine;
  loadHls: ReturnType<typeof vi.fn>;
  onPhase: ReturnType<typeof vi.fn>;
  onError: ReturnType<typeof vi.fn>;
  onQualities: ReturnType<typeof vi.fn>;
  onMode: ReturnType<typeof vi.fn>;
  onTimeInfo: ReturnType<typeof vi.fn>;
}

function setup(options: { timeoutMs?: number; loadHls?: () => Promise<typeof Hls | null>; canPlay?: Record<string, string> } = {}): Harness {
  const video = new FakeVideo();
  if (options.canPlay) video.canPlay = { ...options.canPlay };
  const loadHls = vi.fn(options.loadHls ?? (async () => HLS_CTOR));
  const onPhase = vi.fn<(phase: PlaybackPhase) => void>();
  const onError = vi.fn<(failure: { code: MediaErrorCode; detail?: string }) => void>();
  const onQualities = vi.fn<(levels: unknown[], selected: QualitySelection) => void>();
  const onMode = vi.fn<(mode: PlaybackMode | null) => void>();
  const onTimeInfo = vi.fn<(info: TimeInfo) => void>();

  const engine = createPlaybackEngine({
    video: video as unknown as HTMLVideoElement,
    loadHls: loadHls as unknown as LoadHls,
    callbacks: { onPhase, onError, onQualities, onMode, onTimeInfo },
    timeoutMs: options.timeoutMs,
  });

  return { video, engine, loadHls, onPhase, onError, onQualities, onMode, onTimeInfo };
}

function lastPhase(onPhase: Harness["onPhase"]): PlaybackPhase | undefined {
  return onPhase.mock.calls.at(-1)?.[0];
}

function errorCode(onError: Harness["onError"]): MediaErrorCode | undefined {
  return onError.mock.calls.at(-1)?.[0]?.code;
}

beforeEach(() => {
  FakeHls.reset();
  vi.stubGlobal("navigator", { onLine: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("buildQualityLevels", () => {
  it("labels levels from real height data, disambiguates duplicates with bitrate, and never invents resolutions", () => {
    const levels = buildQualityLevels([
      { width: 1920, height: 1080, bitrate: 6_221_600 },
      { width: 0, height: 0, bitrate: 128_000 },
      { width: 1280, height: 720, bitrate: 2_000_000 },
      { width: 1920, height: 1080, bitrate: 3_000_000 },
      {},
    ]);

    expect(levels.map((level) => [level.index, level.label])).toEqual([
      [0, "1080p · 6.2 Mbps"],
      [1, "128 kbps"],
      [2, "720p"],
      [3, "1080p · 3.0 Mbps"],
      [4, "Level 5"],
    ]);
    expect(levels[0]).toMatchObject({ width: 1920, height: 1080, bitrate: 6_221_600 });
    expect(levels[1]).toMatchObject({ width: null, height: null, bitrate: 128_000 });
  });
});

describe("progressive playback", () => {
  it("loads an MP4 through the native video element and follows media events", async () => {
    const h = setup();
    await h.engine.load(MP4_SOURCE);

    expect(h.loadHls).not.toHaveBeenCalled();
    expect(h.video.src).toBe(MP4_SOURCE.url);
    expect(h.video.loadCalls).toBe(1);
    expect(h.video.playCalls).toBe(1);
    expect(lastPhase(h.onPhase)).toBe("loading");
    expect(h.onMode).toHaveBeenLastCalledWith("progressive");

    h.video.duration = 12.5;
    h.video.videoWidth = 1280;
    h.video.videoHeight = 720;
    h.video.dispatch("loadedmetadata");
    expect(lastPhase(h.onPhase)).toBe("ready");
    expect(h.onTimeInfo).toHaveBeenLastCalledWith({ width: 1280, height: 720, duration: 12.5, isLive: false });

    h.video.dispatch("canplay");
    h.video.dispatch("playing");
    expect(lastPhase(h.onPhase)).toBe("playing");

    h.video.dispatch("waiting");
    expect(lastPhase(h.onPhase)).toBe("buffering");
    h.video.dispatch("playing");
    expect(lastPhase(h.onPhase)).toBe("playing");

    h.video.dispatch("pause");
    expect(lastPhase(h.onPhase)).toBe("paused");
    h.video.dispatch("ended");
    expect(lastPhase(h.onPhase)).toBe("ended");
    expect(h.onError).not.toHaveBeenCalled();
  });

  it("reports live or audio-only metadata honestly", async () => {
    const h = setup();
    await h.engine.load(MP4_SOURCE);
    h.video.duration = Infinity;
    h.video.videoWidth = 0;
    h.video.videoHeight = 0;
    h.video.dispatch("loadedmetadata");
    expect(h.onTimeInfo).toHaveBeenLastCalledWith({ width: null, height: null, duration: null, isLive: true });
  });

  it("rejects a format the browser reports it cannot play without touching the video", async () => {
    const h = setup({ canPlay: { "video/mp4": "maybe" } });
    await h.engine.load(WEBM_SOURCE);

    expect(errorCode(h.onError)).toBe("CODEC_UNSUPPORTED");
    expect(lastPhase(h.onPhase)).toBe("error");
    expect(h.video.src).toBe("");
    expect(h.video.loadCalls).toBe(0);
    expect(h.video.playCalls).toBe(0);
  });

  it("does not treat blocked autoplay as an error and becomes ready for a manual tap", async () => {
    const h = setup();
    h.video.playBehavior = "reject";
    await h.engine.load(MP4_SOURCE);
    await Promise.resolve();

    expect(h.video.playCalls).toBe(1);
    expect(h.onError).not.toHaveBeenCalled();
    expect(lastPhase(h.onPhase)).toBe("loading");

    h.video.dispatch("canplay");
    expect(lastPhase(h.onPhase)).toBe("ready");
  });

  it.each([
    [3, "CODEC_UNSUPPORTED"],
    [2, "NETWORK_ERROR"],
    [4, "PLAYBACK_BLOCKED"],
  ] as const)("maps native video error code %i to %s", async (code, expected) => {
    const h = setup();
    await h.engine.load(MP4_SOURCE);
    h.video.error = { code };
    h.video.dispatch("error");

    expect(errorCode(h.onError)).toBe(expected);
    expect(lastPhase(h.onPhase)).toBe("error");
    expect(h.video.src).toBe("");
  });

  it("rechecks codec support for an opaque MEDIA_ERR_SRC_NOT_SUPPORTED error", async () => {
    const h = setup();
    await h.engine.load(MP4_SOURCE);
    h.video.canPlay = {};
    h.video.error = { code: 4 };
    h.video.dispatch("error");
    expect(errorCode(h.onError)).toBe("CODEC_UNSUPPORTED");
  });

  it("ignores aborted media loads", async () => {
    const h = setup();
    await h.engine.load(MP4_SOURCE);
    h.video.error = { code: 1 };
    h.video.dispatch("error");
    expect(h.onError).not.toHaveBeenCalled();
    expect(lastPhase(h.onPhase)).toBe("loading");
  });
});

describe("HLS fallback behavior", () => {
  it("uses native HLS when the browser supports it and never loads hls.js", async () => {
    const h = setup({ canPlay: { "video/mp4": "maybe", "application/vnd.apple.mpegurl": "maybe" } });
    await h.engine.load(HLS_SOURCE);

    expect(h.loadHls).not.toHaveBeenCalled();
    expect(h.video.src).toBe(HLS_SOURCE.url);
    expect(h.video.loadCalls).toBe(1);
    expect(h.video.playCalls).toBe(1);
    expect(h.onMode).toHaveBeenLastCalledWith("native-hls");
    expect(FakeHls.instances).toHaveLength(0);
    expect(h.onError).not.toHaveBeenCalled();
  });

  it("uses hls.js when native HLS is unavailable and MSE is supported", async () => {
    const h = setup();
    await h.engine.load(HLS_SOURCE);

    expect(h.loadHls).toHaveBeenCalledTimes(1);
    const hls = FakeHls.instances[0];
    expect(h.onMode).toHaveBeenLastCalledWith("hls.js");
    expect(hls.config).toMatchObject({
      enableWorker: true,
      lowLatencyMode: false,
      startLevel: -1,
      capLevelToPlayerSize: true,
      backBufferLength: 30,
      maxBufferLength: 30,
      maxMaxBufferLength: 60,
    });
    expect(hls.loadSourceCalls).toEqual([HLS_SOURCE.url]);
    expect(hls.attachMediaCalls).toBe(1);
    expect(hls.onCalls).toBe(2);
    expect(h.onError).not.toHaveBeenCalled();
  });

  it("publishes available quality levels, starts playback, and switches quality through hls.js", async () => {
    const h = setup();
    await h.engine.load(HLS_SOURCE);
    const hls = FakeHls.instances[0];

    hls.emit(MANIFEST, {
      levels: [
        { width: 1920, height: 1080, bitrate: 6_221_600 },
        { width: 0, height: 0, bitrate: 128_000 },
        { width: 1280, height: 720, bitrate: 2_149_280 },
      ],
    });

    expect(h.onQualities).toHaveBeenLastCalledWith(
      [
        { index: 0, label: "1080p", width: 1920, height: 1080, bitrate: 6_221_600 },
        { index: 1, label: "128 kbps", width: null, height: null, bitrate: 128_000 },
        { index: 2, label: "720p", width: 1280, height: 720, bitrate: 2_149_280 },
      ],
      "auto",
    );
    expect(h.video.playCalls).toBe(1);

    h.engine.setQuality(2);
    expect(hls.nextLevel).toBe(2);
    expect(h.onQualities).toHaveBeenLastCalledWith(expect.any(Array), 2);

    h.engine.setQuality(99);
    expect(hls.nextLevel).toBe(2);
    expect(h.onQualities).toHaveBeenLastCalledWith(expect.any(Array), 2);

    h.engine.setQuality("auto");
    expect(hls.currentLevel).toBe(-1);
    expect(h.onQualities).toHaveBeenLastCalledWith(expect.any(Array), "auto");

    h.engine.setQuality(1);
    expect(hls.nextLevel).toBe(1);

    h.video.dispatch("loadedmetadata");
    h.video.dispatch("canplay");
    h.video.dispatch("playing");
    expect(lastPhase(h.onPhase)).toBe("playing");
    expect(h.onError).not.toHaveBeenCalled();
  });

  it("ignores quality changes when no hls.js instance is active", async () => {
    const h = setup();
    await h.engine.load(MP4_SOURCE);
    h.onQualities.mockClear();
    h.engine.setQuality(1);
    h.engine.setQuality("auto");
    expect(h.onQualities).not.toHaveBeenCalled();
  });

  it("applies the data-saver preference to active and future hls.js instances", async () => {
    const h = setup();
    await h.engine.load(HLS_SOURCE);
    const first = FakeHls.instances[0];
    expect(first.capLevelToPlayerSize).toBe(true);

    h.engine.setDataSaver(false);
    expect(first.capLevelToPlayerSize).toBe(false);

    await h.engine.load(HLS_SOURCE, { dataSaver: false });
    expect(FakeHls.instances[1].config.capLevelToPlayerSize).toBe(false);

    await h.engine.load(HLS_SOURCE, { dataSaver: true });
    expect(FakeHls.instances[2].config.capLevelToPlayerSize).toBe(true);
  });

  it("reports HLS_UNSUPPORTED when neither native HLS nor Media Source Extensions exist", async () => {
    FakeHls.supported = false;
    const h = setup();
    await h.engine.load(HLS_SOURCE);

    expect(errorCode(h.onError)).toBe("HLS_UNSUPPORTED");
    expect(lastPhase(h.onPhase)).toBe("error");
    expect(h.video.src).toBe("");
    expect(h.video.playCalls).toBe(0);
    expect(FakeHls.instances).toHaveLength(0);
  });

  it("reports HLS_UNSUPPORTED when the hls.js loader yields nothing", async () => {
    const h = setup({ loadHls: async () => null });
    await h.engine.load(HLS_SOURCE);
    expect(errorCode(h.onError)).toBe("HLS_UNSUPPORTED");
  });

  it("reports HLS_PLAYBACK_FAILED when the hls.js chunk itself cannot load", async () => {
    const h = setup({
      loadHls: async () => {
        throw new Error("ChunkLoadError");
      },
    });
    await h.engine.load(HLS_SOURCE);
    expect(errorCode(h.onError)).toBe("HLS_PLAYBACK_FAILED");
    expect(h.video.src).toBe("");
  });

  it("rejects in-flight streams cleanly when superseded by a new load", async () => {
    let resolveImport!: (value: typeof Hls | null) => void;
    const deferred = new Promise<typeof Hls | null>((resolve) => {
      resolveImport = resolve;
    });
    const h = setup({ loadHls: () => deferred });

    const pendingHls = h.engine.load(HLS_SOURCE);
    await h.engine.load(MP4_SOURCE);
    resolveImport(HLS_CTOR);
    await pendingHls;

    expect(FakeHls.instances).toHaveLength(0);
    expect(h.video.src).toBe(MP4_SOURCE.url);
    expect(h.onError).not.toHaveBeenCalled();
  });

  it("never constructs hls.js for an import that resolves after destroy", async () => {
    let resolveImport!: (value: typeof Hls | null) => void;
    const deferred = new Promise<typeof Hls | null>((resolve) => {
      resolveImport = resolve;
    });
    const h = setup({ loadHls: () => deferred });

    const pending = h.engine.load(HLS_SOURCE);
    h.engine.destroy();
    resolveImport(HLS_CTOR);
    await pending;

    expect(FakeHls.instances).toHaveLength(0);
    expect(h.onError).not.toHaveBeenCalled();
  });
});

describe("HLS error handling", () => {
  async function hlsHarness() {
    const h = setup();
    await h.engine.load(HLS_SOURCE);
    return { h, hls: FakeHls.instances[0] };
  }

  it.each([
    ["expired manifest", { fatal: true, type: "networkError", details: "manifestLoadError", response: { code: 403 } }, "LINK_EXPIRED"],
    ["missing manifest", { fatal: true, type: "networkError", details: "manifestLoadError", response: { code: 404 } }, "MEDIA_NOT_FOUND"],
    ["server error", { fatal: true, type: "networkError", details: "fragLoadError", response: { code: 503 } }, "MEDIA_UNAVAILABLE"],
    ["blocked or unreachable", { fatal: true, type: "networkError", details: "manifestLoadError", response: { code: 0 } }, "CORS_RESTRICTED"],
    ["incompatible codecs", { fatal: true, type: "networkError", details: "manifestIncompatibleCodecsError" }, "CODEC_UNSUPPORTED"],
    ["malformed manifest", { fatal: true, type: "networkError", details: "manifestParsingError" }, "HLS_PLAYBACK_FAILED"],
    ["DRM key system", { fatal: true, type: "keySystemError", details: "keySystemNoKeys" }, "DRM_UNSUPPORTED"],
    ["unrecoverable other error", { fatal: true, type: "otherError", details: "internalException" }, "HLS_PLAYBACK_FAILED"],
  ] as const)("maps fatal hls.js error: %s", async (_label, data, expected) => {
    const { h, hls } = await hlsHarness();
    hls.emit(HLS_ERROR, data);

    expect(errorCode(h.onError)).toBe(expected);
    expect(lastPhase(h.onPhase)).toBe("error");
    expect(hls.offCalls).toBeGreaterThanOrEqual(2);
    expect(hls.destroyCalls).toBe(1);
    expect(h.video.src).toBe("");
  });

  it("distinguishes an offline device from a CORS block when the status is 0", async () => {
    const { h, hls } = await hlsHarness();
    vi.stubGlobal("navigator", { onLine: false });
    hls.emit(HLS_ERROR, { fatal: true, type: "networkError", details: "manifestLoadError", response: { code: 0 } });
    expect(errorCode(h.onError)).toBe("NETWORK_ERROR");
  });

  it("ignores non-fatal hls.js errors", async () => {
    const { h, hls } = await hlsHarness();
    hls.emit(HLS_ERROR, { fatal: false, type: "networkError", details: "fragLoadError", response: { code: 503 } });
    expect(h.onError).not.toHaveBeenCalled();
    expect(hls.destroyCalls).toBe(0);
    expect(lastPhase(h.onPhase)).toBe("loading");
  });

  it("recovers a fatal media error once and fails if it happens again", async () => {
    const { h, hls } = await hlsHarness();
    const mediaError = { fatal: true, type: "mediaError", details: "bufferAppendError" };

    hls.emit(HLS_ERROR, mediaError);
    expect(hls.recoverCalls).toBe(1);
    expect(h.onError).not.toHaveBeenCalled();
    expect(lastPhase(h.onPhase)).toBe("buffering");
    expect(hls.destroyCalls).toBe(0);

    h.video.dispatch("playing");
    expect(lastPhase(h.onPhase)).toBe("playing");

    hls.emit(HLS_ERROR, mediaError);
    expect(errorCode(h.onError)).toBe("HLS_PLAYBACK_FAILED");
    expect(hls.destroyCalls).toBe(1);
  });

  it("routes a media element error during hls.js playback through the same one-time recovery", async () => {
    const { h, hls } = await hlsHarness();
    h.video.error = { code: 3 };
    h.video.dispatch("error");
    await Promise.resolve();

    expect(hls.recoverCalls).toBe(1);
    expect(h.onError).not.toHaveBeenCalled();
    expect(lastPhase(h.onPhase)).toBe("buffering");
  });

  it("maps native HLS media errors to HLS_PLAYBACK_FAILED or CODEC_UNSUPPORTED", async () => {
    const h = setup({ canPlay: { "application/vnd.apple.mpegurl": "maybe" } });
    await h.engine.load(HLS_SOURCE);
    h.video.error = { code: 4 };
    h.video.dispatch("error");
    expect(errorCode(h.onError)).toBe("HLS_PLAYBACK_FAILED");

    const h2 = setup({ canPlay: { "application/vnd.apple.mpegurl": "maybe" } });
    await h2.engine.load(HLS_SOURCE);
    h2.video.error = { code: 3 };
    h2.video.dispatch("error");
    expect(errorCode(h2.onError)).toBe("CODEC_UNSUPPORTED");
  });
});

describe("timeouts and cleanup", () => {
  it("never leaves a progressive load spinning forever", async () => {
    vi.useFakeTimers();
    const h = setup();
    await h.engine.load(MP4_SOURCE);
    expect(lastPhase(h.onPhase)).toBe("loading");

    vi.advanceTimersByTime(DEFAULT_PLAYBACK_TIMEOUT_MS);

    expect(errorCode(h.onError)).toBe("PLAYBACK_TIMEOUT");
    expect(lastPhase(h.onPhase)).toBe("error");
    expect(h.video.src).toBe("");
  });

  it("still times out when metadata arrives but no playable data follows", async () => {
    vi.useFakeTimers();
    const h = setup();
    await h.engine.load(MP4_SOURCE);
    h.video.dispatch("loadedmetadata");
    expect(lastPhase(h.onPhase)).toBe("ready");

    vi.advanceTimersByTime(DEFAULT_PLAYBACK_TIMEOUT_MS);
    expect(errorCode(h.onError)).toBe("PLAYBACK_TIMEOUT");
  });

  it("times out a stalled rebuffer, clears the timer on resume, and destroys hls.js on timeout", async () => {
    vi.useFakeTimers();
    const h = setup();
    await h.engine.load(HLS_SOURCE);
    const hls = FakeHls.instances[0];
    h.video.dispatch("canplay");
    h.video.dispatch("playing");

    vi.advanceTimersByTime(DEFAULT_PLAYBACK_TIMEOUT_MS + 5_000);
    expect(h.onError).not.toHaveBeenCalled();

    h.video.dispatch("waiting");
    expect(lastPhase(h.onPhase)).toBe("buffering");
    vi.advanceTimersByTime(DEFAULT_PLAYBACK_TIMEOUT_MS - 1);
    expect(h.onError).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(errorCode(h.onError)).toBe("PLAYBACK_TIMEOUT");
    expect(hls.destroyCalls).toBe(1);
  });

  it("times out an HLS load that never produces a manifest", async () => {
    vi.useFakeTimers();
    const h = setup();
    await h.engine.load(HLS_SOURCE);
    const hls = FakeHls.instances[0];

    vi.advanceTimersByTime(DEFAULT_PLAYBACK_TIMEOUT_MS);

    expect(errorCode(h.onError)).toBe("PLAYBACK_TIMEOUT");
    expect(hls.destroyCalls).toBe(1);
  });

  it("times out a stalled rebuffer because playback is still active", async () => {
    vi.useFakeTimers();
    const h = setup();
    await h.engine.load(MP4_SOURCE);
    h.video.dispatch("canplay");
    h.video.dispatch("playing");
    h.video.dispatch("waiting");
    expect(lastPhase(h.onPhase)).toBe("buffering");

    vi.advanceTimersByTime(DEFAULT_PLAYBACK_TIMEOUT_MS);
    expect(errorCode(h.onError)).toBe("PLAYBACK_TIMEOUT");
  });

  it("ignores a waiting event fired while the user has paused (for example while seeking)", async () => {
    vi.useFakeTimers();
    const h = setup();
    await h.engine.load(MP4_SOURCE);
    h.video.dispatch("canplay");
    h.video.dispatch("playing");
    h.video.pause();
    expect(lastPhase(h.onPhase)).toBe("paused");

    h.video.dispatch("waiting");
    expect(lastPhase(h.onPhase)).toBe("paused");
    vi.advanceTimersByTime(DEFAULT_PLAYBACK_TIMEOUT_MS + 5_000);
    expect(h.onError).not.toHaveBeenCalled();
    expect(lastPhase(h.onPhase)).toBe("paused");
  });

  it("unbinds hls.js listeners, destroys the instance, and detaches the old media when switching sources", async () => {
    const h = setup();
    await h.engine.load(HLS_SOURCE);
    const oldHls = FakeHls.instances[0];
    oldHls.emit(MANIFEST, { levels: [{ height: 720, bitrate: 2_000_000 }] });
    h.video.dispatch("canplay");
    h.video.dispatch("playing");
    expect(lastPhase(h.onPhase)).toBe("playing");

    await h.engine.load(MP4_SOURCE);

    expect(oldHls.offCalls).toBeGreaterThanOrEqual(2);
    expect(oldHls.destroyCalls).toBe(1);
    expect(oldHls.handlers.size).toBe(0);
    expect(h.video.pauseCalls).toBeGreaterThanOrEqual(1);
    expect(h.video.src).toBe(MP4_SOURCE.url);
    expect(h.onMode.mock.calls.map((call) => call[0])).toEqual(["hls.js", null, "progressive"]);
    expect(h.onQualities).toHaveBeenLastCalledWith([], "auto");
    expect(lastPhase(h.onPhase)).toBe("loading");

    // A stale event from the old instance must not affect the new video.
    oldHls.emit(HLS_ERROR, { fatal: true, type: "networkError" });
    expect(h.onError).not.toHaveBeenCalled();
  });

  it("removes every video listener and cleans up on destroy", async () => {
    const h = setup();
    await h.engine.load(HLS_SOURCE);
    const hls = FakeHls.instances[0];
    expect(h.video.totalListeners()).toBeGreaterThan(0);

    h.engine.destroy();

    expect(hls.offCalls).toBeGreaterThanOrEqual(2);
    expect(hls.destroyCalls).toBe(1);
    expect(h.video.totalListeners()).toBe(0);
    expect(h.video.src).toBe("");

    hls.emit(HLS_ERROR, { fatal: true, type: "networkError" });
    h.video.dispatch("error");
    expect(h.onError).not.toHaveBeenCalled();

    await h.engine.load(MP4_SOURCE);
    expect(h.video.src).toBe("");
    expect(h.video.playCalls).toBe(0);
  });

  it("clear() stops the active source, returns to idle, and keeps the engine usable", async () => {
    const h = setup();
    await h.engine.load(HLS_SOURCE);
    const hls = FakeHls.instances[0];
    hls.emit(MANIFEST, { levels: [{ height: 720, bitrate: 2_000_000 }] });
    h.video.dispatch("canplay");
    h.video.dispatch("playing");
    const listenersBefore = h.video.totalListeners();

    h.engine.clear();

    expect(hls.offCalls).toBeGreaterThanOrEqual(2);
    expect(hls.destroyCalls).toBe(1);
    expect(hls.handlers.size).toBe(0);
    expect(h.video.pauseCalls).toBeGreaterThanOrEqual(1);
    expect(h.video.src).toBe("");
    expect(lastPhase(h.onPhase)).toBe("idle");
    expect(h.onMode).toHaveBeenLastCalledWith(null);
    expect(h.onQualities).toHaveBeenLastCalledWith([], "auto");
    expect(h.onTimeInfo).toHaveBeenLastCalledWith({ width: null, height: null, duration: null, isLive: false });
    expect(h.video.totalListeners()).toBe(listenersBefore);

    // Stale events from the cleared source must not surface as errors.
    hls.emit(HLS_ERROR, { fatal: true, type: "networkError" });
    h.video.dispatch("error");
    expect(h.onError).not.toHaveBeenCalled();

    await h.engine.load(MP4_SOURCE);
    expect(h.video.src).toBe(MP4_SOURCE.url);
    expect(lastPhase(h.onPhase)).toBe("loading");
  });

  it("clear() ignores an in-flight hls.js import that resolves later", async () => {
    let resolveImport!: (value: typeof Hls | null) => void;
    const deferred = new Promise<typeof Hls | null>((resolve) => {
      resolveImport = resolve;
    });
    const h = setup({ loadHls: () => deferred });

    const pending = h.engine.load(HLS_SOURCE);
    h.engine.clear();
    resolveImport(HLS_CTOR);
    await pending;

    expect(FakeHls.instances).toHaveLength(0);
    expect(lastPhase(h.onPhase)).toBe("idle");
    expect(h.onError).not.toHaveBeenCalled();
  });
});
