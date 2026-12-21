import type Hls from "hls.js";
import type * as Dash from "dashjs";
import type { MediaErrorCode } from "./media-errors";
import { MIME_BY_FORMAT, formatBitrate, type MediaFormat } from "./media-format";

export type LoadHls = () => Promise<typeof Hls | null>;
export type LoadDash = () => Promise<typeof Dash | null>;

export type PlaybackPhase = "idle" | "loading" | "ready" | "playing" | "paused" | "buffering" | "ended" | "error";
export type PlaybackMode = "progressive" | "native-hls" | "hls.js" | "dash.js";
export type QualitySelection = number | "auto";

export interface QualityLevel {
  /** Original hls.js level index. */
  index: number;
  label: string;
  width: number | null;
  height: number | null;
  bitrate: number | null;
}

export interface TimeInfo {
  width: number | null;
  height: number | null;
  duration: number | null;
  isLive: boolean;
}

export interface PlaybackFailure {
  code: MediaErrorCode;
  detail?: string;
}

export interface EngineSource {
  url: string;
  format: MediaFormat;
  mimeType?: string;
}

export interface PlaybackEngineCallbacks {
  onPhase?: (phase: PlaybackPhase) => void;
  onError?: (failure: PlaybackFailure) => void;
  onQualities?: (levels: QualityLevel[], selected: QualitySelection) => void;
  onMode?: (mode: PlaybackMode | null) => void;
  onTimeInfo?: (info: TimeInfo) => void;
}

export interface PlaybackEngineOptions {
  video: HTMLVideoElement;
  loadHls: LoadHls;
  /** DASH support is optional so HLS-only callers keep working. */
  loadDash?: LoadDash;
  callbacks?: PlaybackEngineCallbacks;
  /** Maximum wait for first playable data or for a stalled stream to recover. */
  timeoutMs?: number;
}

export interface PlaybackEngine {
  load(source: EngineSource, options?: { dataSaver?: boolean }): Promise<void>;
  /** Stops the current source and returns to idle while keeping the engine usable. */
  clear(): void;
  setQuality(selection: QualitySelection): void;
  setDataSaver(enabled: boolean): void;
  destroy(): void;
}

export interface RawQualityLevel {
  width?: number | null;
  height?: number | null;
  bitrate?: number | null;
}

export const DEFAULT_PLAYBACK_TIMEOUT_MS = 30_000;

const EMPTY_TIME_INFO: TimeInfo = { width: null, height: null, duration: null, isLive: false };

// hls.js's EventEmitter is untyped for dynamically named events, so the engine
// talks to this narrow structural interface and validates payloads at runtime.
type HlsEventHandler = (event: string, data: unknown) => void;

interface HlsLike {
  on(event: string, handler: HlsEventHandler): void;
  off(event: string, handler: HlsEventHandler): void;
  loadSource(url: string): void;
  attachMedia(media: HTMLVideoElement): void;
  destroy(): void;
  recoverMediaError(): void;
  levels: ReadonlyArray<{ width?: number; height?: number; bitrate?: number }>;
  currentLevel: number;
  nextLevel: number;
  capLevelToPlayerSize?: boolean;
}

// Same pattern as hls.js: dash.js typings are huge and its event payloads are
// untyped at the boundary, so the engine depends on this narrow shape.
type DashEventHandler = (event: unknown) => void;

interface DashPlayerLike {
  initialize(view: HTMLMediaElement, url: string, autoPlay: boolean): void;
  getRepresentationsByType(type: string): ReadonlyArray<{ width?: number; height?: number; bandwidth?: number }>;
  setRepresentationForTypeByIndex(type: string, index: number): void;
  updateSettings(settings: unknown): void;
  reset(): void;
  on(event: string, handler: DashEventHandler): void;
  off(event: string, handler: DashEventHandler): void;
}

function positiveNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Turns raw hls.js levels into honest, human-readable options. */
export function buildQualityLevels(rawLevels: readonly RawQualityLevel[]): QualityLevel[] {
  const normalized = rawLevels.map((level, index) => ({
    index,
    width: positiveNumberOrNull(level.width),
    height: positiveNumberOrNull(level.height),
    bitrate: positiveNumberOrNull(level.bitrate),
  }));

  const heightCounts = new Map<number, number>();
  for (const level of normalized) {
    if (level.height !== null) heightCounts.set(level.height, (heightCounts.get(level.height) ?? 0) + 1);
  }

  return normalized.map((level) => {
    let label: string;
    if (level.height !== null) {
      const duplicate = (heightCounts.get(level.height) ?? 0) > 1;
      const bitrate = duplicate && level.bitrate !== null ? ` · ${formatBitrate(level.bitrate)}` : "";
      label = `${level.height}p${bitrate}`;
    } else if (level.bitrate !== null) {
      // Resolution was not declared, so do not invent one.
      label = formatBitrate(level.bitrate) || `Level ${level.index + 1}`;
    } else {
      label = `Level ${level.index + 1}`;
    }
    return { ...level, label };
  });
}

function supportsNativeHls(video: HTMLVideoElement): boolean {
  try {
    return video.canPlayType("application/vnd.apple.mpegurl") !== "" || video.canPlayType("application/x-mpegURL") !== "";
  } catch {
    return false;
  }
}

function hlsJsIsSupported(HlsCtor: typeof Hls): boolean {
  try {
    return HlsCtor.isSupported();
  } catch {
    return false;
  }
}

class DefaultPlaybackEngine implements PlaybackEngine {
  private readonly video: HTMLVideoElement;
  private readonly loadHls: LoadHls;
  private readonly loadDash: LoadDash | null;
  private readonly callbacks: PlaybackEngineCallbacks;
  private readonly timeoutMs: number;
  private readonly videoListeners: Array<[string, EventListener]> = [];

  private hls: HlsLike | null = null;
  private hlsHandlers: Array<{ event: string; handler: HlsEventHandler }> = [];
  private dash: DashPlayerLike | null = null;
  private dashHandlers: Array<{ event: string; handler: DashEventHandler }> = [];
  private source: EngineSource | null = null;
  private phase: PlaybackPhase = "idle";
  private mode: PlaybackMode | null = null;
  private levels: QualityLevel[] = [];
  private quality: QualitySelection = "auto";
  private dataSaver = true;
  private mediaRecovered = false;
  private mediaAttached = false;
  private loadToken = 0;
  private destroyed = false;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private stallTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: PlaybackEngineOptions) {
    this.video = options.video;
    this.loadHls = options.loadHls;
    this.loadDash = options.loadDash ?? null;
    this.callbacks = options.callbacks ?? {};
    this.timeoutMs = options.timeoutMs ?? DEFAULT_PLAYBACK_TIMEOUT_MS;
    this.bindVideoEvents();
  }

  async load(source: EngineSource, options: { dataSaver?: boolean } = {}): Promise<void> {
    if (this.destroyed) return;

    this.loadToken += 1;
    const token = this.loadToken;
    this.releaseSource(this.mediaAttached || this.hls !== null);

    this.source = source;
    this.levels = [];
    this.quality = "auto";
    this.mediaRecovered = false;
    if (options.dataSaver !== undefined) this.dataSaver = options.dataSaver;

    this.setPhase("loading");
    this.callbacks.onQualities?.([], "auto");
    this.callbacks.onTimeInfo?.(EMPTY_TIME_INFO);
    // Covers slow dynamic imports as well as manifest and metadata loading.
    this.armStartTimer();

    if (source.format === "dash") {
      void this.startDash(source, token);
      return;
    }
    if (source.format !== "hls") {
      this.startProgressive(source);
      return;
    }
    if (supportsNativeHls(this.video)) {
      this.startNativeHls(source);
      return;
    }

    let HlsCtor: typeof Hls | null = null;
    let importFailed = false;
    try {
      HlsCtor = await this.loadHls();
    } catch {
      importFailed = true;
    }
    // A newer load() or destroy() superseded this one while the chunk loaded.
    if (token !== this.loadToken || this.destroyed) return;

    if (importFailed) {
      this.fail("HLS_PLAYBACK_FAILED", "hls-import-failed");
      return;
    }
    if (!HlsCtor || !hlsJsIsSupported(HlsCtor)) {
      this.fail("HLS_UNSUPPORTED");
      return;
    }
    this.startHlsJs(source, HlsCtor);
  }

  clear(): void {
    if (this.destroyed) return;
    this.loadToken += 1;
    const hadSource = this.mediaAttached || this.hls !== null;
    this.source = null;
    this.levels = [];
    this.quality = "auto";
    this.mediaRecovered = false;
    this.releaseSource(hadSource);
    this.callbacks.onQualities?.([], "auto");
    this.callbacks.onTimeInfo?.(EMPTY_TIME_INFO);
    this.setPhase("idle");
  }

  setQuality(selection: QualitySelection): void {
    if (this.dash && this.source?.format === "dash") {
      this.setDashQuality(selection);
      return;
    }
    if (!this.hls || !this.source || this.source.format !== "hls") return;
    if (selection === "auto") {
      this.hls.currentLevel = -1; // hls.js: -1 re-enables automatic level selection
      this.quality = "auto";
    } else {
      if (!Number.isInteger(selection) || !this.levels.some((level) => level.index === selection)) return;
      this.hls.nextLevel = selection; // switches without interrupting playback
      this.quality = selection;
    }
    this.callbacks.onQualities?.(this.levels, this.quality);
  }

  setDataSaver(enabled: boolean): void {
    this.dataSaver = enabled;
    if (!this.hls) return;
    try {
      this.hls.capLevelToPlayerSize = enabled;
    } catch {
      // The preference still applies the next time a stream is loaded.
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.loadToken += 1;
    const hadSource = this.mediaAttached || this.hls !== null;
    this.source = null;
    this.releaseSource(hadSource, false);
    for (const [type, listener] of this.videoListeners) {
      this.video.removeEventListener(type, listener);
    }
    this.videoListeners.length = 0;
  }

  // ---- source setup -------------------------------------------------------

  private canPlayProgressive(source: EngineSource): boolean {
    try {
      return this.video.canPlayType(source.mimeType ?? MIME_BY_FORMAT[source.format]) !== "";
    } catch {
      return false;
    }
  }

  private startProgressive(source: EngineSource): void {
    if (!this.canPlayProgressive(source)) {
      this.fail("CODEC_UNSUPPORTED", "can-play-type-empty");
      return;
    }
    this.setMode("progressive");
    if (!this.assignSource(source.url)) return;
    this.attemptPlay();
  }

  private startNativeHls(source: EngineSource): void {
    this.setMode("native-hls");
    if (!this.assignSource(source.url)) return;
    this.attemptPlay();
  }

  private assignSource(url: string): boolean {
    try {
      this.video.src = url;
      this.mediaAttached = true;
      this.video.load();
      return true;
    } catch {
      this.fail("PLAYBACK_BLOCKED", "src-assignment-failed");
      return false;
    }
  }

  private startHlsJs(source: EngineSource, HlsCtor: typeof Hls): void {
    const config: NonNullable<ConstructorParameters<typeof Hls>[0]> = {
      enableWorker: true,
      lowLatencyMode: false,
      startLevel: -1,
      capLevelToPlayerSize: this.dataSaver,
      backBufferLength: 30,
      maxBufferLength: 30,
      maxMaxBufferLength: 60,
      manifestLoadingTimeOut: 15_000,
      manifestLoadingMaxRetry: 1,
      levelLoadingTimeOut: 15_000,
      levelLoadingMaxRetry: 2,
      fragLoadingTimeOut: 30_000,
      fragLoadingMaxRetry: 2,
    };

    let hls: HlsLike;
    try {
      hls = new HlsCtor(config) as unknown as HlsLike;
    } catch {
      this.fail("HLS_PLAYBACK_FAILED", "hls-constructor-failed");
      return;
    }

    this.hls = hls;
    this.bindHlsEvents(hls, HlsCtor);
    this.setMode("hls.js");

    try {
      hls.loadSource(source.url);
      hls.attachMedia(this.video);
    } catch {
      this.fail("HLS_PLAYBACK_FAILED", "hls-setup-failed");
    }
  }

  private async startDash(source: EngineSource, token: number): Promise<void> {
    const loadDash = this.loadDash;
    if (!loadDash) {
      this.fail("DASH_UNSUPPORTED", "no-dash-loader");
      return;
    }

    let factory: typeof Dash | null = null;
    let importFailed = false;
    try {
      factory = await loadDash();
    } catch {
      importFailed = true;
    }
    if (token !== this.loadToken || this.destroyed) return;
    if (importFailed) {
      this.fail("DASH_PLAYBACK_FAILED", "dash-import-failed");
      return;
    }
    if (!factory || typeof factory.MediaPlayer !== "function" || factory.supportsMediaSource?.() === false) {
      this.fail("DASH_UNSUPPORTED");
      return;
    }

    let player: DashPlayerLike;
    try {
      player = factory.MediaPlayer().create() as unknown as DashPlayerLike;
    } catch {
      this.fail("DASH_PLAYBACK_FAILED", "dash-constructor-failed");
      return;
    }

    this.dash = player;
    this.bindDashEvents(player);
    this.setMode("dash.js");

    try {
      player.initialize(this.video, source.url, false);
      this.mediaAttached = true;
    } catch {
      this.fail("DASH_PLAYBACK_FAILED", "dash-setup-failed");
    }
  }

  private bindDashEvents(player: DashPlayerLike): void {
    const onInitialized: DashEventHandler = () => this.handleDashInitialized();
    const onError: DashEventHandler = (event) => this.handleDashError(event);
    player.on("streamInitialized", onInitialized);
    player.on("error", onError);
    this.dashHandlers.push({ event: "streamInitialized", handler: onInitialized }, { event: "error", handler: onError });
  }

  private handleDashInitialized(): void {
    if (!this.source || this.source.format !== "dash" || !this.dash) return;
    const representations =
      typeof this.dash.getRepresentationsByType === "function"
        ? this.dash.getRepresentationsByType("video")
        : [];
    const raw: RawQualityLevel[] = Array.isArray(representations)
      ? representations.map((representation) => ({
          width: typeof representation?.width === "number" ? representation.width : null,
          height: typeof representation?.height === "number" ? representation.height : null,
          bitrate: typeof representation?.bandwidth === "number" ? representation.bandwidth : null,
        }))
      : [];
    this.levels = buildQualityLevels(raw);
    this.callbacks.onQualities?.(this.levels, this.quality);
    this.attemptPlay();
  }

  private handleDashError(payload: unknown): void {
    if (!this.source) return;
    const detail = isRecord(payload) && isRecord(payload.error) && typeof payload.error.code === "number"
      ? `dash-error-${payload.error.code}`
      : "dash-error";
    this.fail("DASH_PLAYBACK_FAILED", detail);
  }

  private setDashQuality(selection: QualitySelection): void {
    const player = this.dash;
    if (!player) return;
    try {
      if (selection === "auto") {
        player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: true } } } });
        this.quality = "auto";
      } else {
        if (!Number.isInteger(selection) || !this.levels.some((level) => level.index === selection)) return;
        player.setRepresentationForTypeByIndex("video", selection);
        player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: false } } } });
        this.quality = selection;
      }
      this.callbacks.onQualities?.(this.levels, this.quality);
    } catch {
      // A quality change that dash.js rejects leaves the current rendition playing.
    }
  }

  private bindHlsEvents(hls: HlsLike, HlsCtor: typeof Hls): void {
    const events = HlsCtor.Events;
    const manifestEvent = events?.MANIFEST_PARSED ?? "hlsManifestParsed";
    const errorEvent = events?.ERROR ?? "hlsError";

    const onManifest: HlsEventHandler = (_event, data) => this.handleManifestParsed(data);
    const onError: HlsEventHandler = (_event, data) => this.handleHlsError(data, HlsCtor);

    hls.on(manifestEvent, onManifest);
    hls.on(errorEvent, onError);
    this.hlsHandlers.push({ event: manifestEvent, handler: onManifest }, { event: errorEvent, handler: onError });
  }

  private releaseSource(detachMedia: boolean, notify = true): void {
    this.clearTimers();

    if (this.hls) {
      const hls = this.hls;
      this.hls = null;
      for (const { event, handler } of this.hlsHandlers) {
        try {
          hls.off(event, handler);
        } catch {
          // Instance may already be torn down; destroy() below is idempotent.
        }
      }
      this.hlsHandlers = [];
      try {
        hls.destroy();
      } catch {
        // Nothing else can be cleaned up for a broken instance.
      }
    }

    if (this.dash) {
      const dash = this.dash;
      this.dash = null;
      for (const { event, handler } of this.dashHandlers) {
        try {
          dash.off(event, handler);
        } catch {
          // A partially initialized instance may not expose off().
        }
      }
      this.dashHandlers = [];
      try {
        dash.reset();
      } catch {
        // reset() is best effort during teardown.
      }
    }

    if (notify) this.setMode(null);
    else this.mode = null;

    if (detachMedia) {
      try {
        this.video.pause();
        this.video.removeAttribute("src");
        this.video.load();
      } catch {
        // The media element may already be gone during teardown.
      }
      this.mediaAttached = false;
    }
  }

  private attemptPlay(): void {
    try {
      const result = this.video.play();
      // Blocked autoplay is not an error: the user still has native controls.
      if (result && typeof result.catch === "function") result.catch(() => undefined);
    } catch {
      // Older engines may throw synchronously when play() is not allowed.
    }
  }

  // ---- state helpers ------------------------------------------------------

  private setPhase(next: PlaybackPhase): void {
    if (this.phase === next) return;
    this.phase = next;
    this.callbacks.onPhase?.(next);
  }

  private setMode(next: PlaybackMode | null): void {
    if (this.mode === next) return;
    this.mode = next;
    this.callbacks.onMode?.(next);
  }

  private emitTimeInfo(): void {
    const duration = this.video.duration;
    const isLive = duration === Infinity;
    this.callbacks.onTimeInfo?.({
      width: positiveNumberOrNull(this.video.videoWidth) === null ? null : Math.round(this.video.videoWidth),
      height: positiveNumberOrNull(this.video.videoHeight) === null ? null : Math.round(this.video.videoHeight),
      duration: Number.isFinite(duration) && duration > 0 ? duration : null,
      isLive,
    });
  }

  private fail(code: MediaErrorCode, detail?: string): void {
    const hadSource = this.mediaAttached || this.hls !== null;
    this.loadToken += 1;
    this.source = null;
    this.releaseSource(hadSource);
    this.levels = [];
    this.quality = "auto";
    this.mediaRecovered = false;
    this.callbacks.onQualities?.([], "auto");
    this.setPhase("error");
    this.callbacks.onError?.({ code, detail });
  }

  // ---- timers -------------------------------------------------------------

  private clearStartTimer(): void {
    if (this.startTimer !== null) {
      clearTimeout(this.startTimer);
      this.startTimer = null;
    }
  }

  private clearStallTimer(): void {
    if (this.stallTimer !== null) {
      clearTimeout(this.stallTimer);
      this.stallTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearStartTimer();
    this.clearStallTimer();
  }

  private armStartTimer(): void {
    this.clearStartTimer();
    this.startTimer = setTimeout(() => {
      this.startTimer = null;
      if (this.source && (this.phase === "loading" || this.phase === "ready")) {
        this.fail("PLAYBACK_TIMEOUT", "start-timeout");
      }
    }, this.timeoutMs);
  }

  private armStallTimer(): void {
    this.clearStallTimer();
    this.stallTimer = setTimeout(() => {
      this.stallTimer = null;
      if (this.source && this.phase === "buffering") {
        this.fail("PLAYBACK_TIMEOUT", "stall-timeout");
      }
    }, this.timeoutMs);
  }

  // ---- video element events ----------------------------------------------

  private bindVideoEvents(): void {
    const on = (type: string, handler: EventListener): void => {
      this.video.addEventListener(type, handler);
      this.videoListeners.push([type, handler]);
    };

    on("loadedmetadata", () => {
      if (!this.source) return;
      this.emitTimeInfo();
      if (this.phase === "loading") this.setPhase("ready");
    });

    const onPlayable = (): void => {
      if (!this.source) return;
      this.clearTimers();
      this.emitTimeInfo();
      if (this.phase === "loading" || this.phase === "buffering") this.setPhase("ready");
    };
    on("loadeddata", onPlayable);
    on("canplay", onPlayable);

    on("playing", () => {
      if (!this.source) return;
      this.clearTimers();
      this.emitTimeInfo();
      this.setPhase("playing");
    });

    on("pause", () => {
      if (!this.source) return;
      if (this.phase === "playing" || this.phase === "buffering") {
        this.clearTimers();
        this.setPhase("paused");
      }
    });

    on("waiting", () => {
      if (!this.source) return;
      // Seeking while paused can fire `waiting`; don't turn that into a buffering timeout.
      if (this.video.paused && (this.phase === "paused" || this.phase === "ready")) return;
      this.clearStartTimer();
      this.setPhase("buffering");
      this.armStallTimer();
    });

    on("ended", () => {
      if (!this.source) return;
      this.clearTimers();
      this.setPhase("ended");
    });

    on("error", () => this.handleVideoError());

    on("resize", () => {
      if (this.source) this.emitTimeInfo();
    });
    on("durationchange", () => {
      if (this.source) this.emitTimeInfo();
    });
  }

  private handleVideoError(): void {
    if (!this.source) return;

    const code = typeof this.video.error?.code === "number" ? this.video.error.code : 0;
    if (code === 1) return; // MEDIA_ERR_ABORTED: a cancelled load, not a failure

    if (this.mode === "hls.js") {
      // Let hls.js recover MediaSource errors once before surfacing the failure.
      this.recoverOrFailMedia();
      return;
    }

    if (this.mode === "dash.js") {
      this.fail(code === 3 ? "CODEC_UNSUPPORTED" : "DASH_PLAYBACK_FAILED", `media-error-${code}`);
      return;
    }

    if (this.mode === "native-hls") {
      this.fail(code === 3 ? "CODEC_UNSUPPORTED" : "HLS_PLAYBACK_FAILED", `media-error-${code}`);
      return;
    }

    if (code === 2) {
      this.fail("NETWORK_ERROR", "media-error-2");
    } else if (code === 3) {
      this.fail("CODEC_UNSUPPORTED", "media-error-3");
    } else if (this.source && !this.canPlayProgressive(this.source)) {
      this.fail("CODEC_UNSUPPORTED", "can-play-type-empty");
    } else {
      this.fail("PLAYBACK_BLOCKED", `media-error-${code}`);
    }
  }

  // ---- hls.js events ------------------------------------------------------

  private handleManifestParsed(data: unknown): void {
    if (!this.source || !isRecord(data) || !Array.isArray(data.levels)) return;
    const raw: RawQualityLevel[] = data.levels.map((level) => {
      const record = isRecord(level) ? level : {};
      return {
        width: typeof record.width === "number" ? record.width : null,
        height: typeof record.height === "number" ? record.height : null,
        bitrate: typeof record.bitrate === "number" ? record.bitrate : null,
      };
    });
    this.levels = buildQualityLevels(raw);
    this.callbacks.onQualities?.(this.levels, this.quality);
    this.attemptPlay();
  }

  private recoverOrFailMedia(): void {
    if (!this.hls || this.mediaRecovered) {
      this.fail("HLS_PLAYBACK_FAILED", "media-recovery-exhausted");
      return;
    }
    this.mediaRecovered = true;
    this.clearTimers();
    try {
      this.hls.recoverMediaError();
    } catch {
      this.fail("HLS_PLAYBACK_FAILED", "media-recovery-threw");
      return;
    }
    this.setPhase("buffering");
    this.armStallTimer();
  }

  private handleHlsError(data: unknown, HlsCtor: typeof Hls): void {
    if (!isRecord(data) || data.fatal !== true) return;

    const type = typeof data.type === "string" ? data.type : "";
    const details = typeof data.details === "string" ? data.details : "";

    if (type === "keySystemError" || details.startsWith("keySystem")) {
      this.fail("DRM_UNSUPPORTED", details);
      return;
    }
    if (details === "manifestIncompatibleCodecsError") {
      this.fail("CODEC_UNSUPPORTED", details);
      return;
    }

    const errorTypes = HlsCtor.ErrorTypes;
    const mediaError = errorTypes?.MEDIA_ERROR ?? "mediaError";
    const networkError = errorTypes?.NETWORK_ERROR ?? "networkError";

    if (type === mediaError) {
      this.recoverOrFailMedia();
      return;
    }

    if (type === networkError) {
      if (details === "manifestParsingError") {
        this.fail("HLS_PLAYBACK_FAILED", details);
        return;
      }
      const response = isRecord(data.response) ? data.response : null;
      const status = response && typeof response.code === "number" ? response.code : null;

      if (status === 401 || status === 403 || status === 410) {
        this.fail("LINK_EXPIRED", details);
        return;
      }
      if (status === 404) {
        this.fail("MEDIA_NOT_FOUND", details);
        return;
      }
      if (status !== null && status >= 400) {
        this.fail("MEDIA_UNAVAILABLE", details);
        return;
      }
      if (status === null || status === 0) {
        // XHR reports status 0 both when a CORS preflight/read is blocked and
        // when the network is unreachable. navigator.onLine breaks the tie.
        const offline = typeof navigator !== "undefined" && navigator.onLine === false;
        this.fail(offline ? "NETWORK_ERROR" : "CORS_RESTRICTED", details);
        return;
      }
      this.fail("HLS_PLAYBACK_FAILED", details);
      return;
    }

    this.fail("HLS_PLAYBACK_FAILED", details);
  }
}

export function createPlaybackEngine(options: PlaybackEngineOptions): PlaybackEngine {
  return new DefaultPlaybackEngine(options);
}
