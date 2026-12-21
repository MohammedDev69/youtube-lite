"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Clock, Film, LoaderCircle, TriangleAlert } from "lucide-react";
import { listVideos } from "@/lib/api";
import type { VideoDto } from "@/lib/contracts";
import { formatBytes, formatDuration } from "@/lib/media-format";

const SOURCE_LABEL: Record<VideoDto["sourceType"], string> = {
  mp4: "MP4",
  webm: "WebM",
  hls: "HLS",
  dash: "DASH",
  authorized_hosted: "Hosted",
  youtube: "YouTube",
};

function statusLabel(video: VideoDto): string {
  if (video.status === "READY") return SOURCE_LABEL[video.sourceType];
  if (video.status === "FAILED") return "Failed";
  if (video.status === "UNPLAYABLE") return "Metadata only";
  if (video.status === "PROCESSING") return `Processing ${video.progress}%`;
  return "Queued";
}

export function VideoLibrary() {
  const query = useQuery({ queryKey: ["videos", "recent"], queryFn: () => listVideos(12) });

  if (query.isPending) {
    return (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-hidden="true">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="h-[4.75rem] animate-pulse rounded-xl border border-border bg-surface/40" />
        ))}
      </div>
    );
  }

  if (query.isError || !query.data?.ok) {
    return (
      <p className="rounded-xl border border-border bg-surface/40 px-4 py-3 text-[12.5px] text-muted-foreground">
        The library is unavailable right now. The API may still be starting up.
      </p>
    );
  }

  const videos = query.data.data;
  if (videos.length === 0) {
    return (
      <p className="rounded-xl border border-border bg-surface/40 px-4 py-3 text-[12.5px] text-muted-foreground">
        Nothing uploaded yet. Processed uploads appear here for everyone who has the link.
      </p>
    );
  }

  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {videos.map((video) => (
        <li key={video.id}>
          <Link
            href={`/watch/${video.id}`}
            className="group flex h-full items-center gap-3 rounded-xl border border-border bg-surface/50 p-2.5 outline-none transition-colors hover:border-border-strong hover:bg-surface-raised focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="relative flex h-14 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-[#08080b]">
              {video.posterUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={video.posterUrl}
                  alt=""
                  loading="lazy"
                  className="h-full w-full object-cover opacity-90 transition-opacity group-hover:opacity-100"
                />
              ) : video.status === "PROCESSING" || video.status === "QUEUED" ? (
                <LoaderCircle className="size-4 animate-spin text-primary" aria-hidden="true" />
              ) : video.status === "FAILED" ? (
                <TriangleAlert className="size-4 text-danger" aria-hidden="true" />
              ) : (
                <Film className="size-4 text-muted-foreground" aria-hidden="true" />
              )}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-semibold tracking-[-0.01em] text-foreground">
                {video.title ?? "Untitled video"}
              </span>
              <span className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                <span>{statusLabel(video)}</span>
                {video.durationSeconds !== null && (
                  <span className="inline-flex items-center gap-0.5">
                    <Clock className="size-3" aria-hidden="true" />
                    {formatDuration(video.durationSeconds)}
                  </span>
                )}
                {video.sizeBytes !== null && <span>{formatBytes(video.sizeBytes)}</span>}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}