"use client";

import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { ChevronDown, Maximize2, Minimize2, Play, RotateCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FORMAT_LABEL, formatBytes, formatDuration, formatResolution } from "@/lib/media-format";
import type { ErrorCopy } from "@/lib/media-errors";
import type { MediaMetadata } from "@/lib/inspect";
import type { PlaybackMode, PlaybackPhase, QualityLevel, QualitySelection, TimeInfo } from "@/lib/playback-engine";
import { cn } from "@/lib/utils";
import { buildYouTubeEmbedUrl, type YouTubeTarget } from "@/lib/youtube";
import type { YouTubeMetadata } from "@/lib/youtube-metadata";

export const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

interface PlayerPanelProps {
  shellRef: RefObject<HTMLDivElement | null>;
  videoRef: RefObject<HTMLVideoElement | null>;
  media: MediaMetadata | null;
  youtube: (YouTubeTarget & { nonce: number }) | null;
  youtubeMeta: YouTubeMetadata | null;
  phase: PlaybackPhase;
  error: ErrorCopy | null;
  levels: readonly QualityLevel[];
  quality: QualitySelection;
  mode: PlaybackMode | null;
  timeInfo: TimeInfo;
  speed: number;
  onSpeedChange: (speed: number) => void;
  onQualityChange: (quality: QualitySelection) => void;
  onRetry: () => void;
}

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

function formatSpeedLabel(speed: number): string {
  return `${speed}×`;
}

function modeDescription(mode: PlaybackMode | null): string | null {
  if (mode === "hls.js") return "HLS via hls.js";
  if (mode === "native-hls") return "HLS via browser";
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
      return "Awaiting a link";
  }
}

interface ToolbarSelectProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  title?: string;
  children: ReactNode;
}

function ToolbarSelect({ id, label, value, onChange, disabled, title, children }: ToolbarSelectProps) {
  return (
    <label
      htmlFor={id}
      title={title}
      className={cn(
        "inline-flex h-11 items-center gap-2 rounded-xl border border-border bg-white/[0.025] px-3 transition-colors focus-within:border-primary/55 focus-within:ring-2 focus-within:ring-primary/20",
        disabled ? "opacity-55" : "cursor-pointer hover:border-border-strong",
      )}
    >
      <span className="font-mono text-[9px] font-medium uppercase tracking-[0.16em] text-muted-foreground">{label}</span>
      <span className="relative inline-flex items-center">
        <select
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          className={cn(
            "h-10 appearance-none bg-transparent pl-0 pr-5 text-xs font-semibold text-foreground outline-none",
            disabled ? "cursor-not-allowed" : "cursor-pointer",
          )}
        >
          {children}
        </select>
        <ChevronDown className="pointer-events-none absolute right-0 size-3.5 text-muted-foreground" aria-hidden="true" />
      </span>
    </label>
  );
}

export function PlayerPanel({
  shellRef,
  videoRef,
  media,
  youtube,
  youtubeMeta,
  phase,
  error,
  levels,
  quality,
  mode,
  timeInfo,
  speed,
  onSpeedChange,
  onQualityChange,
  onRetry,
}: PlayerPanelProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const update = () => {
      const shell = shellRef.current;
      const active = document.fullscreenElement;
      setIsFullscreen(Boolean(shell && active && (active === shell || shell.contains(active))));
    };
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, [shellRef]);

  async function toggleFullscreen() {
    const shell = shellRef.current;
    const video = videoRef.current;
    if (!shell || !video) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      if (typeof shell.requestFullscreen === "function") {
        await shell.requestFullscreen();
        return;
      }
      // Older iOS Safari only allows fullscreening the video element itself.
      const webkitVideo = video as HTMLVideoElement & { webkitEnterFullscreen?: () => void };
      webkitVideo.webkitEnterFullscreen?.();
    } catch {
      // Fullscreen can be blocked by policy or gesture rules; native controls remain available.
    }
  }

  const sortedLevels = [...levels].sort(
    (a, b) => (b.height ?? 0) - (a.height ?? 0) || (b.bitrate ?? 0) - (a.bitrate ?? 0),
  );
  const isYouTube = youtube !== null;
  const showEmpty = !isYouTube && media === null && error === null;
  const showLoading = !isYouTube && media !== null && error === null && phase === "loading";
  const showBuffering = !isYouTube && media !== null && error === null && phase === "buffering";

  const formatValue = media ? FORMAT_LABEL[media.format] : "—";
  const formatSub = !media
    ? "No source"
    : media.format === "hls"
      ? "Adaptive playlist"
      : media.sizeBytes !== null
        ? formatBytes(media.sizeBytes)
        : "Direct file";

  const resolution = formatResolution(timeInfo.width, timeInfo.height);
  const resolutionSub = !media
    ? "No source"
    : resolution
      ? "Current frame"
      : phase === "loading" || phase === "buffering"
        ? "Measuring…"
        : "Unavailable";

  const durationValue = !media ? "—" : timeInfo.isLive ? "Live" : formatDuration(timeInfo.duration);
  const durationSub = !media
    ? "No source"
    : timeInfo.isLive
      ? "Live stream"
      : timeInfo.duration !== null
        ? "Total length"
        : phase === "loading" || phase === "buffering"
          ? "Measuring…"
          : "Unavailable";

  const status = STATUS_META[phase] ?? STATUS_META.idle;
  const qualitySelectDisabled = !media || sortedLevels.length === 0;

  const cells: Array<{ label: string; value: ReactNode; sub: string }> = isYouTube
    ? [
        { label: "Format", value: "YouTube", sub: "Official embed" },
        { label: "Resolution", value: "Auto", sub: "Chosen by YouTube" },
        { label: "Duration", value: "—", sub: "Shown in player" },
        {
          label: "Playback",
          value: (
            <span className="inline-flex items-center gap-2">
              <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
              Embedded
            </span>
          ),
          sub: "YouTube player",
        },
      ]
    : [
        { label: "Format", value: formatValue, sub: formatSub },
        { label: "Resolution", value: resolution ?? "—", sub: resolutionSub },
        { label: "Duration", value: durationValue, sub: durationSub },
        {
          label: "Playback",
          value: (
            <span className="inline-flex items-center gap-2">
              <span className={cn("size-1.5 shrink-0 rounded-full", status.dot)} aria-hidden="true" />
              {status.label}
            </span>
          ),
          sub: statusDetail(phase, mode),
        },
      ];

  return (
    <section
      ref={shellRef}
      aria-label="Video player"
      className="player-shell scroll-mt-4 overflow-hidden rounded-2xl border border-border-strong bg-[#08080b] shadow-[0_30px_80px_-40px_rgba(0,0,0,0.95)]"
    >
      <div className="player-stage relative aspect-video w-full overflow-hidden bg-black">
        <video
          ref={videoRef}
          className="absolute inset-0 h-full w-full bg-black object-contain"
          controls={!isYouTube && media !== null && error === null}
          playsInline
          preload="metadata"
          aria-label={media ? "Video playback" : "Video player"}
        />

        {youtube && (
          <iframe
            key={youtube.nonce}
            src={buildYouTubeEmbedUrl(youtube.videoId, youtube.startSeconds)}
            title="YouTube video player"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
            className="absolute inset-0 z-10 h-full w-full border-0 bg-black"
          />
        )}

        {showEmpty && (
          <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
            <div className="relative flex size-14 items-center justify-center rounded-full border border-primary/25 bg-primary/[0.08] sm:size-20">
              <span aria-hidden="true" className="absolute -inset-2 rounded-full border border-white/[0.04]" />
              <Play className="ml-0.5 size-5 fill-primary text-primary sm:ml-1 sm:size-7" aria-hidden="true" />
            </div>
            <p className="mt-3.5 text-sm font-semibold tracking-[-0.01em] text-foreground sm:mt-4 sm:text-base">
              Nothing playing yet
            </p>
            <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted-foreground sm:text-sm">
              Paste a YouTube or direct video link above and press Play.
            </p>
            <span className="absolute bottom-3 right-4 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground/45">
              16:9
            </span>
          </div>
        )}

        {showLoading && (
          <div
            role="status"
            aria-live="polite"
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[#08080b]/90 px-4 text-center"
          >
            <span
              aria-hidden="true"
              className="size-8 animate-spin rounded-full border-2 border-white/15 border-t-primary sm:size-9"
            />
            <p className="text-xs font-medium text-foreground sm:text-sm">Loading stream…</p>
          </div>
        )}

        {showBuffering && (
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
              onClick={onRetry}
              className="mt-1 h-9 rounded-lg border-white/15 bg-white/[0.04] px-4 text-xs text-foreground hover:bg-white/[0.08] sm:mt-1.5 sm:h-10 sm:text-sm"
            >
              <RotateCw className="size-3.5" aria-hidden="true" />
              Try again
            </Button>
          </div>
        )}
      </div>

      {isYouTube && youtubeMeta && (
        <div
          id="youtube-meta"
          className="flex min-w-0 items-center justify-between gap-3 border-t border-border bg-[#0d0d12] px-3 py-2.5 sm:px-4"
        >
          <p className="min-w-0 truncate text-xs font-medium text-foreground sm:text-[13px]" title={youtubeMeta.title}>
            {youtubeMeta.title}
          </p>
          {youtubeMeta.authorName && (
            <span className="max-w-[40%] shrink-0 truncate font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
              {youtubeMeta.authorName}
            </span>
          )}
        </div>
      )}

      <div className="player-chrome flex flex-wrap items-center gap-2 border-t border-border bg-[#0d0d12] px-3 py-3 sm:px-4">
        <div className="flex flex-wrap items-center gap-2">
          <ToolbarSelect
            id="playback-speed"
            label="Speed"
            value={String(speed)}
            onChange={(value) => onSpeedChange(Number(value))}
            disabled={!media}
            title="Playback speed"
          >
            {PLAYBACK_SPEEDS.map((option) => (
              <option key={option} value={String(option)}>
                {formatSpeedLabel(option)}
              </option>
            ))}
          </ToolbarSelect>

          <ToolbarSelect
            id="playback-quality"
            label="Quality"
            value={quality === "auto" ? "auto" : String(quality)}
            onChange={(value) => onQualityChange(value === "auto" ? "auto" : Number(value))}
            disabled={qualitySelectDisabled}
            title={sortedLevels.length === 0 ? "Quality is chosen automatically for this source." : "Choose a stream quality"}
          >
            <option value="auto">Auto</option>
            {sortedLevels.map((level) => (
              <option key={level.index} value={String(level.index)}>
                {level.label}
              </option>
            ))}
          </ToolbarSelect>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={toggleFullscreen}
          disabled={(!media && !isYouTube) || error !== null}
          aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
          className="ml-auto h-11 shrink-0 rounded-xl border border-border bg-white/[0.025] px-3 text-xs font-medium text-muted-foreground hover:border-border-strong hover:bg-white/[0.05] hover:text-foreground"
        >
          {isFullscreen ? (
            <Minimize2 className="size-3.5" aria-hidden="true" />
          ) : (
            <Maximize2 className="size-3.5" aria-hidden="true" />
          )}
          <span className="hidden sm:inline">{isFullscreen ? "Exit fullscreen" : "Fullscreen"}</span>
        </Button>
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
