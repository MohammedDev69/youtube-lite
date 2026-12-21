"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Clock, LoaderCircle, ShieldAlert, TriangleAlert } from "lucide-react";
import { SettingsDialog } from "@/components/settings-dialog";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { getVideo } from "@/lib/api";
import type { VideoDto } from "@/lib/contracts";
import { formatBitrate, formatBytes, formatDuration, formatResolution } from "@/lib/media-format";
import { usePreferences } from "@/lib/use-preferences";

const PlayerPanel = dynamic(() => import("@/components/player-panel").then((module) => module.PlayerPanel), {
  ssr: false,
  loading: () => <PlayerSkeleton />,
});

function PlayerSkeleton() {
  return (
    <div className="overflow-hidden rounded-2xl border border-border-strong bg-[#08080b]">
      <div className="aspect-video w-full animate-pulse bg-[#0c0c11]" />
      <div className="h-[4.25rem] border-t border-border bg-[#0d0d12]" />
      <div className="h-[4.5rem] border-t border-border bg-[#0a0a0e]" />
    </div>
  );
}

const PROVIDER_LABEL: Record<VideoDto["provider"], string> = {
  direct: "Direct link",
  mux: "Mux",
  cloudflare_stream: "Cloudflare Stream",
  s3: "S3-compatible storage",
  r2: "Cloudflare R2",
  youtube: "YouTube (metadata)",
  upload: "Platform upload",
  unknown: "Unknown",
};

const STATUS_LABEL: Record<VideoDto["status"], string> = {
  UPLOADED: "Uploaded",
  QUEUED: "Queued",
  PROCESSING: "Processing",
  READY: "Ready",
  FAILED: "Failed",
  UNPLAYABLE: "Metadata only",
};

function isPendingStatus(status: VideoDto["status"]): boolean {
  return status === "QUEUED" || status === "PROCESSING" || status === "UPLOADED";
}

function ProcessingState({ video }: { video: VideoDto }) {
  return (
    <section
      aria-labelledby="processing-heading"
      className="rounded-2xl border border-border-strong bg-[#0a0a0e] p-5 sm:p-7"
    >
      <div className="mx-auto max-w-xl text-center">
        <LoaderCircle className="mx-auto size-7 animate-spin text-primary" aria-hidden="true" />
        <h2 id="processing-heading" className="mt-4 text-lg font-semibold tracking-[-0.02em] text-foreground">
          Preparing this video
        </h2>
        <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
          FFmpeg is transcoding adaptive HLS renditions. This page refreshes automatically; you can leave and come back
          with the same link.
        </p>
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={video.progress}
          aria-label="Processing progress"
          className="mt-5 h-2 overflow-hidden rounded-full bg-white/10"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-500"
            style={{ width: `${Math.max(2, video.progress)}%` }}
          />
        </div>
        <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
          {STATUS_LABEL[video.status]} · {video.progress}%
        </p>
      </div>
    </section>
  );
}

function UnavailableState({ video }: { video: VideoDto }) {
  const isYouTube = video.sourceType === "youtube" || video.status === "UNPLAYABLE";
  const message = !video.playback.playable ? video.playback.message : video.error?.message;

  return (
    <section aria-labelledby="unavailable-heading" className="overflow-hidden rounded-2xl border border-border-strong bg-[#0a0a0e]">
      {video.thumbnailUrl && (
        <div className="relative aspect-video max-h-[20rem] w-full overflow-hidden bg-black">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={video.thumbnailUrl} alt="" className="h-full w-full object-cover opacity-55" />
        </div>
      )}
      <div className="p-5 sm:p-6">
        <p className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
          {isYouTube ? (
            <ShieldAlert className="size-3.5 text-primary" aria-hidden="true" />
          ) : (
            <TriangleAlert className="size-3.5 text-danger" aria-hidden="true" />
          )}
          {isYouTube ? "Metadata only" : STATUS_LABEL[video.status]}
        </p>
        <h2 id="unavailable-heading" className="mt-2 text-lg font-semibold tracking-[-0.02em] text-foreground">
          {video.title ?? "Untitled video"}
        </h2>
        {video.authorName && (
          <p className="mt-1 text-[13px] text-muted-foreground">{video.authorName}</p>
        )}
        <p className="mt-3 max-w-2xl text-[13px] leading-relaxed text-muted-foreground">
          {message ??
            "This entry has no independent, authorized media source. Add a direct stream or upload a copy you are authorized to distribute."}
        </p>
        <p className="mt-3 max-w-2xl text-[12px] leading-relaxed text-muted-foreground/80">
          {isYouTube
            ? "Public title, channel, and thumbnail come from an official YouTube API. YouTube Lite does not embed the player, extract stream URLs, or bypass access controls."
            : "Playback requires a source this platform is allowed to serve."}
        </p>
        <Link
          href="/"
          className="mt-4 inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-white/[0.03] px-4 text-[13px] font-medium text-foreground transition-colors hover:border-border-strong hover:bg-white/[0.06]"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Add another source
        </Link>
      </div>
    </section>
  );
}

function Details({ video }: { video: VideoDto }) {
  const resolution = formatResolution(video.width, video.height);
  const rows: Array<[string, string]> = [
    ["Source", PROVIDER_LABEL[video.provider]],
    ["Format", video.sourceType.toUpperCase().replace("AUTHORIZED_HOSTED", "HOSTED")],
    ["Duration", video.durationSeconds !== null ? formatDuration(video.durationSeconds) : "—"],
    ["Resolution", resolution ?? "—"],
    ["Size", video.sizeBytes !== null ? formatBytes(video.sizeBytes) : "—"],
    ["Codecs", [video.videoCodec, video.audioCodec].filter(Boolean).join(" / ") || "—"],
    ["Added", new Date(video.createdAt).toLocaleString()],
  ];

  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
      <section aria-labelledby="details-heading" className="rounded-2xl border border-border bg-surface/50 p-4 sm:p-5">
        <h2 id="details-heading" className="font-mono text-[10px] font-medium uppercase tracking-[0.2em] text-muted-foreground">
          Metadata
        </h2>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
          {rows.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-[10.5px] uppercase tracking-[0.12em] text-muted-foreground">{label}</dt>
              <dd className="mt-0.5 truncate text-[13px] font-medium text-foreground" title={value}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="renditions-heading" className="rounded-2xl border border-border bg-surface/50 p-4 sm:p-5">
        <h2
          id="renditions-heading"
          className="font-mono text-[10px] font-medium uppercase tracking-[0.2em] text-muted-foreground"
        >
          Renditions
        </h2>
        {video.renditions.length > 0 ? (
          <ul className="mt-3 space-y-1.5">
            {video.renditions.map((rendition) => (
              <li
                key={rendition.name}
                className="flex items-center justify-between gap-3 text-[12.5px] text-muted-foreground"
              >
                <span className="font-medium text-foreground">{rendition.name}</span>
                <span className="font-mono text-[10.5px] tabular-nums">
                  {rendition.width}×{rendition.height} · {formatBitrate(rendition.bandwidth)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-[12.5px] leading-relaxed text-muted-foreground">
            No renditions were generated for this entry. Its quality comes from the source.
          </p>
        )}
        {video.subtitles.length > 0 && (
          <p className="mt-3 inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
            <Clock className="size-3.5" aria-hidden="true" />
            {video.subtitles.length} subtitle {video.subtitles.length === 1 ? "track" : "tracks"}
          </p>
        )}
      </section>
    </div>
  );
}

export function WatchShell({ id }: { id: string }) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [preferences, setPreferences] = usePreferences();

  const query = useQuery({
    queryKey: ["video", id],
    queryFn: () => getVideo(id),
    refetchInterval: (current) => {
      const result = current.state.data;
      if (!result?.ok) return false;
      return isPendingStatus(result.data.status) ? 2_500 : false;
    },
  });

  const result = query.data;

  let body;
  if (query.isPending) {
    body = <PlayerSkeleton />;
  } else if (!result || !result.ok) {
    body = (
      <section role="alert" className="rounded-2xl border border-border-strong bg-[#0a0a0e] p-6 text-center">
        <TriangleAlert className="mx-auto size-6 text-danger" aria-hidden="true" />
        <h1 className="mt-3 text-lg font-semibold tracking-[-0.02em] text-foreground">
          {result && !result.ok ? result.message : "This video could not be loaded"}
        </h1>
        <Link
          href="/"
          className="mt-4 inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-white/[0.03] px-4 text-[13px] font-medium text-foreground transition-colors hover:border-border-strong hover:bg-white/[0.06]"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to the library
        </Link>
      </section>
    );
  } else {
    const video = result.data;
    if (video.playback.playable) body = <PlayerPanel video={video} dataSaver={preferences.dataSaver} />;
    else if (isPendingStatus(video.status)) body = <ProcessingState video={video} />;
    else body = <UnavailableState video={video} />;
  }

  const video = result?.ok ? result.data : null;

  return (
    <div className="relative flex min-h-screen min-h-dvh flex-col overflow-x-clip">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[480px] bg-[radial-gradient(ellipse_58%_58%_at_50%_0%,rgba(139,108,246,0.1),transparent_72%)]"
      />
      <SiteHeader onOpenSettings={() => setSettingsOpen(true)} />

      <main className="relative z-10 mx-auto w-full max-w-[1120px] flex-1 px-4 pb-14 pt-6 sm:px-6 sm:pt-8 lg:px-8">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              Library
            </Link>
            <h1 className="mt-2 truncate text-xl font-bold tracking-[-0.03em] text-foreground sm:text-2xl">
              {video?.title ?? "Video"}
            </h1>
            {video?.authorName && <p className="mt-0.5 text-[13px] text-muted-foreground">{video.authorName}</p>}
          </div>
          {video && (
            <span className="rounded-full border border-border bg-white/[0.03] px-3 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
              {STATUS_LABEL[video.status]}
            </span>
          )}
        </div>

        {body}
        {video && <Details video={video} />}
      </main>

      <SiteFooter />

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        preferences={preferences}
        onPreferencesChange={setPreferences}
      />
    </div>
  );
}