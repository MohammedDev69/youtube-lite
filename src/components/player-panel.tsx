"use client";

import { useEffect, useRef, useState } from "react";
import {
  MediaCaptionsButton,
  MediaControlBar,
  MediaController,
  MediaFullscreenButton,
  MediaMuteButton,
  MediaPipButton,
  MediaPlaybackRateButton,
  MediaPlayButton,
  MediaTimeDisplay,
  MediaTimeRange,
  MediaVolumeRange,
} from "media-chrome/react";
import { ChevronDown, RotateCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { VideoDto } from "@/lib/contracts";
import { FORMAT_LABEL, formatBytes, formatDuration, formatResolution } from "@/lib/media-format";
import { getErrorCopy, type ErrorCopy } from "@/lib/media-errors";
import {
  createPlaybackEngine,
  type PlaybackEngine,
  type PlaybackMode,
  type PlaybackPhase,
  type QualityLevel,
  type QualitySelection,
  type TimeInfo,
} from "@/lib/playback-engine";
import { cn } from "@/lib/utils";

const EMPTY_INFO: TimeInfo = { width: null, height: null, duration: null, isLive: false };

const STATUS_META: Record<PlaybackPhase, { label: string; dot: string }> = {
  idle: { label: "Idle", dot: "bg-white/25" },
  loading: { label: "Loading", dot: "bg-primary" },
  ready: { label: "Ready", dot: "bg-primary" },
  playing: { label: "Playing", dot: "bg-success" },
  paused: { label: "Paused", dot: "bg-white/40" },
  buffering: { label: "Buffering", dot: "bg-primary" },
  ended: { label: "Ended", dot: "bg-white/40" },
  error: { label: "Error", dot: "bg-danger" },
};

function modeDescription(mode: PlaybackMode | null): string | null {
  if (mode === "hls.js") return "HLS via hls.js";
  if (mode === "native-hls") return "HLS via browser";
  if (mode === "dash.js") return "DASH via dash.js";
  if (mode === "progressive") return "Progressive HTTP";
  return null;
}

function statusDetail(phase: PlaybackPhase, mode: PlaybackMode | null): string {
  switch (phase) {
    case "loading":
      return "Connecting to source";
    case "ready":
      return "Press play to start";
    case "playing":
      return modeDescription(mode) ?? "Streaming";
    case "paused":
      return "Playback on hold";
    case "buffering":
      return "Waiting for more data";
    case "ended":
      return "Playback complete";
    case "error":
      return "Playback stopped";
    default:
      return modeDescription(mode) ?? "Ready";
  }
}

export function PlayerPanel({ video, dataSaver }: { video: VideoDto; dataSaver: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const engineRef = useRef<PlaybackEngine | null>(null);
  const [phase, setPhase] = useState<PlaybackPhase>("loading");
  const [error, setError] = useState<ErrorCopy | null>(null);
  const [levels, setLevels] = useState<QualityLevel[]>([]);
  const [quality, setQuality] = useState<QualitySelection>("auto");
  const [mode, setMode] = useState<PlaybackMode | null>(null);
  const [timeInfo, setTimeInfo] = useState<TimeInfo>(EMPTY_INFO);

  // One engine for the life of this panel; loading a new source reuses the <video>.
  useEffect(() => {
    const element = videoRef.current;
    if (!element) return;

    const engine = createPlaybackEngine({
      video: element,
      loadHls: async () => (await import("hls.js")).default,
      loadDash: async () => await import("dashjs"),
      callbacks: {
        onPhase: (nextPhase) => {
          setPhase(nextPhase);
          if (nextPhase === "loading") setError(null);
        },
        onError: (failure) => setError(getErrorCopy(failure.code)),
        onQualities: (nextLevels, selected) => {
          setLevels(nextLevels);
          setQuality(selected);
        },
        onMode: (nextMode) => setMode(nextMode),
        onTimeInfo: (info) => setTimeInfo(info),
      },
    });
    engineRef.current = engine;

    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  const playback = video.playback;
  const playbackUrl = playback.playable ? playback.url : null;
  const playbackFormat = playback.playable ? playback.format : null;
  const playbackMime = playback.playable ? playback.mimeType : null;

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (!playbackUrl || !playbackFormat) {
      engine.clear();
      return;
    }
    void engine.load({ url: playbackUrl, format: playbackFormat, mimeType: playbackMime ?? undefined }, { dataSaver });
  }, [playbackUrl, playbackFormat, playbackMime, dataSaver]);

  function handleRetry() {
    const engine = engineRef.current;
    if (!engine || !playbackUrl || !playbackFormat) return;
    setError(null);
    void engine.load({ url: playbackUrl, format: playbackFormat, mimeType: playbackMime ?? undefined }, { dataSaver });
  }

  const sortedLevels = [...levels].sort(
    (a, b) => (b.height ?? 0) - (a.height ?? 0) || (b.bitrate ?? 0) - (a.bitrate ?? 0),
  );
  const status = STATUS_META[phase] ?? STATUS_META.idle;
  const isBusy = phase === "loading";

  const formatValue = playbackFormat ? FORMAT_LABEL[playbackFormat] : "—";
  const formatSub = playbackFormat === "hls" || playbackFormat === "dash" ? "Adaptive manifest" : "Direct file";
  const resolution = formatResolution(timeInfo.width, timeInfo.height);
  const resolutionSub = resolution
    ? "Current frame"
    : phase === "loading" || phase === "buffering"
      ? "Measuring…"
      : "Unavailable";
  const durationSource = timeInfo.duration ?? video.durationSeconds;
  const durationValue = timeInfo.isLive ? "Live" : formatDuration(durationSource);
  const durationSub = timeInfo.isLive ? "Live stream" : durationSource !== null ? "Total length" : "Unavailable";

  const cells: Array<{ label: string; value: string; sub: string }> = [
    { label: "Format", value: formatValue, sub: formatSub },
    { label: "Resolution", value: resolution ?? "—", sub: resolutionSub },
    { label: "Duration", value: durationValue, sub: durationSub },
    { label: "Playback", value: status.label, sub: statusDetail(phase, mode) },
  ];

  return (
    <section
      aria-label="Video player"
      className="player-shell overflow-hidden rounded-2xl border border-border-strong bg-[#08080b] shadow-[0_30px_80px_-40px_rgba(0,0,0,0.95)]"
    >
      <div className="player-stage relative aspect-video w-full overflow-hidden bg-black">
        <MediaController className="absolute inset-0 h-full w-full">
          <video
            ref={videoRef}
            slot="media"
            className="h-full w-full object-contain"
            playsInline
            preload="metadata"
            poster={video.posterUrl ?? undefined}
            aria-label={video.title ?? "Video playback"}
          >
            {video.subtitles.map((track) => (
              <track
                key={`${track.srcLang}-${track.src}`}
                kind="subtitles"
                src={track.src}
                srcLang={track.srcLang}
                label={track.label}
              />
            ))}
          </video>

          <MediaControlBar>
            <MediaPlayButton />
            <MediaTimeRange />
            <MediaTimeDisplay />
            <MediaMuteButton />
            <MediaVolumeRange className="hidden w-20 sm:block" />
            <MediaPlaybackRateButton rates={[0.5, 0.75, 1, 1.25, 1.5, 2]} />
            {video.subtitles.length > 0 && <MediaCaptionsButton />}
            <MediaPipButton />
            <MediaFullscreenButton />
          </MediaControlBar>
        </MediaController>

        {isBusy && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[#08080b]/85 px-4 text-center"
          >
            <span
              aria-hidden="true"
              className="size-8 animate-spin rounded-full border-2 border-white/15 border-t-primary sm:size-9"
            />
            <p className="text-xs font-medium text-foreground sm:text-sm">Loading stream…</p>
          </div>
        )}

        {phase === "buffering" && !error && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute left-1/2 top-3 z-10 inline-flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/10 bg-black/80 px-3 py-1.5 text-xs font-medium text-white"
          >
            <span aria-hidden="true" className="size-3 animate-spin rounded-full border border-white/25 border-t-primary" />
            Buffering…
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-1.5 bg-[#09080d]/95 px-4 text-center sm:gap-3 sm:px-8"
          >
            <span className="hidden size-11 items-center justify-center rounded-full bg-danger/10 text-danger sm:flex">
              <TriangleAlert className="size-5" aria-hidden="true" />
            </span>
            <p className="text-sm font-semibold tracking-[-0.01em] text-foreground sm:text-lg">{error.title}</p>
            <p className="max-w-lg text-xs leading-relaxed text-muted-foreground sm:text-sm">{error.message}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleRetry}
              className="mt-1 h-9 rounded-lg border-white/15 bg-white/[0.04] px-4 text-xs text-foreground hover:bg-white/[0.08] sm:mt-1.5 sm:h-10 sm:text-sm"
            >
              <RotateCw className="size-3.5" aria-hidden="true" />
              Try again
            </Button>
          </div>
        )}
      </div>

      <div className="player-chrome flex flex-wrap items-center gap-2 border-t border-border bg-[#0d0d12] px-3 py-3 sm:px-4">
        <label
          htmlFor="playback-quality"
          title={
            sortedLevels.length === 0
              ? "Quality is chosen automatically for this source."
              : "Choose a stream quality"
          }
          className={cn(
            "inline-flex h-11 items-center gap-2 rounded-xl border border-border bg-white/[0.025] px-3 transition-colors focus-within:border-primary/55 focus-within:ring-2 focus-within:ring-primary/20",
            sortedLevels.length === 0 ? "opacity-55" : "cursor-pointer hover:border-border-strong",
          )}
        >
          <span className="font-mono text-[9px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
            Quality
          </span>
          <span className="relative inline-flex items-center">
            <select
              id="playback-quality"
              value={quality === "auto" ? "auto" : String(quality)}
              onChange={(event) =>
                engineRef.current?.setQuality(event.target.value === "auto" ? "auto" : Number(event.target.value))
              }
              disabled={sortedLevels.length === 0}
              className={cn(
                "h-10 appearance-none bg-transparent pl-0 pr-5 text-xs font-semibold text-foreground outline-none",
                sortedLevels.length === 0 ? "cursor-not-allowed" : "cursor-pointer",
              )}
            >
              <option value="auto">Auto</option>
              {sortedLevels.map((level) => (
                <option key={level.index} value={String(level.index)}>
                  {level.label}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-0 size-3.5 text-muted-foreground" aria-hidden="true" />
          </span>
        </label>

        <p className="ml-auto truncate font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
          {playback.playable ? `${playback.protocol} · ${formatBytes(playback.sizeBytes)}` : "No source"}
        </p>
      </div>

      <dl className="player-slate grid grid-cols-2 border-t border-border bg-[#0a0a0e] sm:grid-cols-4">
        {cells.map((cell, index) => (
          <div
            key={cell.label}
            className={cn(
              "min-w-0 px-4 py-3.5 sm:px-5 sm:py-4",
              index % 2 === 1 && "border-l border-border",
              index >= 2 && "border-t border-border sm:border-t-0",
              index > 0 && "sm:border-l sm:border-border",
            )}
          >
            <dt className="font-mono text-[9.5px] font-medium uppercase tracking-[0.18em] text-muted-foreground sm:text-[10px]">
              {cell.label}
            </dt>
            <dd className="mt-1.5 truncate text-[16px] font-semibold tracking-[-0.02em] text-foreground tabular-nums sm:mt-2 sm:text-[17px]">
              {cell.value}
            </dd>
            <dd className="mt-0.5 truncate text-[11px] text-muted-foreground sm:text-[11.5px]">{cell.sub}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}