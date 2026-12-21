"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CircleAlert, ClipboardPaste, Link2, LoaderCircle, Play } from "lucide-react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FORMAT_LABEL } from "@/lib/media-format";
import type { ErrorCopy } from "@/lib/media-errors";
import { classifyMediaInput, describeMediaInput } from "@/lib/media-input";
import type { MediaSample } from "@/lib/samples";

const urlFormSchema = z.object({
  url: z.string().trim().min(1, "Paste a video link first.").max(2048, "That link is too long."),
});

type UrlFormValues = z.infer<typeof urlFormSchema>;

interface UrlConsoleProps {
  allowedHosts: readonly string[];
  defaultUrl: string;
  onSubmit: (url: string) => void;
  onSample: (url: string) => void;
  error: ErrorCopy | null;
  isResolving: boolean;
  samples: readonly MediaSample[];
}

export function UrlConsole({
  allowedHosts,
  defaultUrl,
  onSubmit,
  onSample,
  error,
  isResolving,
  samples,
}: UrlConsoleProps) {
  const {
    register,
    handleSubmit,
    setValue,
    setError,
    clearErrors,
    control,
    formState: { errors },
  } = useForm<UrlFormValues>({
    resolver: zodResolver(urlFormSchema),
    defaultValues: { url: defaultUrl },
  });

  const inputUrl = useWatch({ control, name: "url" }) ?? "";
  const detectedLabel = describeMediaInput(classifyMediaInput(inputUrl, allowedHosts));

  async function handlePaste() {
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.readText) {
        setError("url", {
          message: "Clipboard access is blocked. Paste with your keyboard instead (Ctrl+V, or long-press and tap Paste).",
        });
        return;
      }
      const text = (await navigator.clipboard.readText()).trim();
      if (text === "") {
        setError("url", { message: "Copy a video link first, then press Paste again." });
        return;
      }
      clearErrors("url");
      setValue("url", text, { shouldValidate: true });
    } catch {
      setError("url", {
        message: "Clipboard access is blocked. Paste with your keyboard instead (Ctrl+V, or long-press and tap Paste).",
      });
    }
  }

  const fieldError = errors.url?.message;

  return (
    <div className="w-full max-w-xl rounded-2xl border border-border-strong bg-surface p-4 shadow-[0_28px_70px_-36px_rgba(0,0,0,0.95)] sm:p-5 lg:max-w-none">
      <form noValidate onSubmit={handleSubmit((values) => onSubmit(values.url))}>
        <div className="flex items-center justify-between gap-3">
          <label
            htmlFor="media-url"
            className="font-mono text-[10px] font-medium uppercase tracking-[0.2em] text-muted-foreground"
          >
            Source URL
          </label>
          <span
            id="detected-source-type"
            className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground"
          >
            {detectedLabel ?? "HTTPS only"}
          </span>
        </div>

        <div
          className={`mt-3 flex min-h-[3.25rem] items-center gap-1 rounded-xl border bg-background/70 pl-3.5 pr-1.5 transition-colors focus-within:ring-2 focus-within:ring-primary/20 ${
            fieldError || error
              ? "border-danger/55 focus-within:border-danger/70"
              : "border-border focus-within:border-primary/55"
          }`}
        >
          <Link2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <Input
            id="media-url"
            type="url"
            placeholder="https://…/video.mp4 or /master.m3u8"
            aria-invalid={fieldError || error ? true : undefined}
            aria-describedby={fieldError ? "url-field-error" : error ? "url-error" : "url-hint"}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="url"
            enterKeyHint="go"
            disabled={isResolving}
            className="h-12 flex-1 text-[15px] sm:text-sm"
            {...register("url")}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void handlePaste()}
            disabled={isResolving}
            aria-label="Paste link from clipboard"
            className="h-10 shrink-0 rounded-lg px-2.5 text-muted-foreground hover:bg-white/[0.05] hover:text-foreground"
          >
            <ClipboardPaste className="size-4" aria-hidden="true" />
            <span>Paste</span>
          </Button>
        </div>

        <Button type="submit" size="lg" disabled={isResolving} className="mt-3 h-12 w-full text-[15px]">
          {isResolving ? (
            <>
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              Checking link&hellip;
            </>
          ) : (
            <>
              <Play className="size-4 fill-current" aria-hidden="true" />
              Open video
            </>
          )}
        </Button>

        <div className="mt-3 min-h-9" aria-live="polite">
          {fieldError ? (
            <p id="url-field-error" role="alert" className="flex items-start gap-2 text-[12.5px] leading-snug text-danger">
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{fieldError}</span>
            </p>
          ) : error ? (
            <p id="url-error" role="alert" className="flex items-start gap-2 text-[12.5px] leading-snug text-danger">
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                <span className="font-semibold">{error.title}.</span> {error.message}
              </span>
            </p>
          ) : (
            <p id="url-hint" className="text-xs leading-snug text-muted-foreground">
              Direct MP4, WebM, HLS, or DASH links stream from their host. YouTube links are recognized for public
              metadata only &mdash; they never play here.
            </p>
          )}
        </div>
      </form>

      {samples.length > 0 && (
        <div className="mt-1 flex flex-wrap items-center gap-2 border-t border-border pt-4">
          <span className="mr-0.5 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">Try</span>
          {samples.map((sample) => (
            <button
              key={sample.id}
              type="button"
              title={sample.note}
              onClick={() => onSample(sample.url)}
              disabled={isResolving}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-white/[0.025] px-3 text-xs font-medium text-muted-foreground outline-none transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              <span className="font-mono text-[9px] font-semibold uppercase tracking-[0.12em] text-primary">
                {FORMAT_LABEL[sample.format]}
              </span>
              <span>{sample.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}