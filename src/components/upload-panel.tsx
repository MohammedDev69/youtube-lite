"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, FileVideo, LoaderCircle, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { uploadVideo } from "@/lib/api";
import { formatBytes } from "@/lib/media-format";
import { getErrorCopy, type ErrorCopy } from "@/lib/media-errors";

interface UploadPanelProps {
  maxUploadBytes: number;
  acceptedTypes: readonly string[];
}

export function UploadPanel({ maxUploadBytes, acceptedTypes }: UploadPanelProps) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [subtitle, setSubtitle] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [progress, setProgress] = useState(0);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<ErrorCopy | null>(null);

  const accept = acceptedTypes.join(",");

  async function handleUpload() {
    if (!file || isUploading) return;
    if (file.size > maxUploadBytes) {
      setError(getErrorCopy("UPLOAD_TOO_LARGE"));
      return;
    }

    setError(null);
    setIsUploading(true);
    setProgress(0);
    try {
      const result = await uploadVideo(
        { file, title, subtitleFile: subtitle },
        (ratio) => setProgress(Math.round(ratio * 100)),
      );
      if (!result.ok) {
        setError({ title: getErrorCopy(result.code).title, message: result.message });
        return;
      }
      router.push(`/watch/${result.data.id}`);
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <section
      aria-labelledby="upload-heading"
      className="rounded-2xl border border-border bg-surface/60 p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="upload-heading" className="text-sm font-semibold tracking-[-0.01em] text-foreground">
          Upload a video you own
        </h2>
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
          Max {formatBytes(maxUploadBytes)} · {accept.replaceAll(",", " ")}
        </span>
      </div>
      <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">
        The server transcodes it into adaptive HLS (up to 1080p, source permitting) and stores it for streaming. Upload
        only media you own or are authorized to distribute.
      </p>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label
          htmlFor="upload-file"
          className="flex min-h-[4.5rem] cursor-pointer items-center gap-3 rounded-xl border border-dashed border-border-strong bg-background/50 px-3.5 py-3 transition-colors hover:border-primary/45"
        >
          <FileVideo className="size-5 shrink-0 text-primary" aria-hidden="true" />
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-medium text-foreground">
              {file ? file.name : "Choose a video file"}
            </span>
            <span className="block truncate text-xs text-muted-foreground">
              {file ? formatBytes(file.size) : "MP4, MOV, M4V, WebM, or MKV"}
            </span>
          </span>
          <input
            ref={fileInputRef}
            id="upload-file"
            type="file"
            accept={accept}
            disabled={isUploading}
            className="sr-only"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setError(null);
            }}
          />
        </label>

        <div className="grid gap-2">
          <Input
            aria-label="Video title (optional)"
            placeholder="Title (optional — defaults to the file name)"
            value={title}
            maxLength={140}
            disabled={isUploading}
            onChange={(event) => setTitle(event.target.value)}
            className="h-10 text-[13px]"
          />
          <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-border bg-background/50 px-3 text-xs text-muted-foreground hover:border-border-strong">
            <span className="truncate">{subtitle ? subtitle.name : "Subtitles (optional .vtt)"}</span>
            <input
              type="file"
              accept=".vtt,text/vtt"
              disabled={isUploading}
              className="sr-only"
              onChange={(event) => {
                setSubtitle(event.target.files?.[0] ?? null);
                setError(null);
              }}
            />
          </label>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button
          type="button"
          onClick={() => void handleUpload()}
          disabled={!file || isUploading}
          className="h-10 px-4 text-[13px]"
        >
          {isUploading ? (
            <>
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              Uploading {progress}%
            </>
          ) : (
            <>
              <Upload className="size-4" aria-hidden="true" />
              Upload &amp; process
            </>
          )}
        </Button>
        {isUploading && (
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            aria-label="Upload progress"
            className="h-1.5 min-w-[8rem] flex-1 overflow-hidden rounded-full bg-white/10"
          >
            <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${progress}%` }} />
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="mt-3 flex items-start gap-2 text-[12.5px] leading-snug text-danger">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            <span className="font-semibold">{error.title}.</span> {error.message}
          </span>
        </p>
      )}
    </section>
  );
}