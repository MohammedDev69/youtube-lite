"use client";

import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CirclePlay } from "lucide-react";
import { SettingsDialog } from "@/components/settings-dialog";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { UploadPanel } from "@/components/upload-panel";
import { UrlConsole } from "@/components/url-console";
import { VideoLibrary } from "@/components/video-library";
import { getConfig, resolveVideo } from "@/lib/api";
import { getErrorCopy, type ErrorCopy } from "@/lib/media-errors";
import { loadRememberedLink, saveRememberedLink } from "@/lib/preferences";
import type { MediaSample } from "@/lib/samples";
import { usePreferences } from "@/lib/use-preferences";

interface HomeShellProps {
  allowedHosts: string[];
  samples: MediaSample[];
}

const subscribeToNothing = () => () => undefined;
const rememberedLinkSnapshot = () => loadRememberedLink();
const rememberedLinkServerSnapshot = () => "";

export function HomeShell({ allowedHosts, samples }: HomeShellProps) {
  const router = useRouter();
  const [preferences, setPreferences] = usePreferences();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const rememberedLink = useSyncExternalStore(
    subscribeToNothing,
    rememberedLinkSnapshot,
    rememberedLinkServerSnapshot,
  );

  const resolveMutation = useMutation({
    mutationFn: (url: string) => resolveVideo(url),
    onSuccess: (result) => {
      if (!result.ok) return;
      if (preferences.rememberLink) saveRememberedLink(result.data.source.canonicalUrl);
      router.push(`/watch/${result.data.video.id}`);
    },
  });

  const configQuery = useQuery({ queryKey: ["config"], queryFn: getConfig });
  const config = configQuery.data?.ok ? configQuery.data.data : null;

  const resolved = resolveMutation.data;
  const formError: ErrorCopy | null = resolved && !resolved.ok
    ? { title: getErrorCopy(resolved.code).title, message: resolved.message }
    : null;

  function handleResolve(url: string) {
    resolveMutation.mutate(url);
  }

  return (
    <div id="top" className="relative flex min-h-screen min-h-dvh flex-col overflow-x-clip">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[620px] bg-[radial-gradient(ellipse_58%_58%_at_50%_0%,rgba(139,108,246,0.13),transparent_72%)]"
      />

      <SiteHeader onOpenSettings={() => setSettingsOpen(true)} />

      <main className="relative z-10 mx-auto w-full max-w-[1120px] flex-1 px-4 pb-14 sm:px-6 lg:px-8">
        <section
          aria-labelledby="hero-title"
          className="grid gap-8 pb-7 pt-9 sm:pt-11 lg:grid-cols-[minmax(0,1.06fr)_minmax(0,0.94fr)] lg:items-end lg:gap-12 lg:pb-10 lg:pt-14"
        >
          <div>
            <p className="flex items-center gap-2.5 font-mono text-[10px] font-medium uppercase tracking-[0.22em] text-muted-foreground sm:text-[11px]">
              <span aria-hidden="true" className="h-px w-6 bg-primary" />
              Independent video platform
            </p>
            <h1
              id="hero-title"
              className="mt-5 text-[2.5rem] font-bold leading-[0.98] tracking-[-0.05em] text-foreground sm:text-6xl lg:text-[4.05rem] xl:text-[4.35rem]"
            >
              <span className="block">Your link.</span>
              <span className="block">On screen.</span>
              <span className="block text-muted-foreground">Nothing else.</span>
            </h1>
            <p className="mt-5 max-w-[31rem] text-[15px] leading-relaxed text-muted-foreground sm:mt-6 sm:text-base">
              Paste an authorized direct MP4, WebM, HLS, or DASH link, or upload a video you own for adaptive streaming
              with FFmpeg. YouTube links are recognized for their public metadata only &mdash; no embedded player and no
              stream extraction.
            </p>
          </div>

          <UrlConsole
            allowedHosts={config?.allowedHosts ?? allowedHosts}
            defaultUrl={preferences.rememberLink ? rememberedLink : ""}
            onSubmit={handleResolve}
            onSample={handleResolve}
            error={formError}
            isResolving={resolveMutation.isPending}
            samples={samples}
          />
        </section>

        <section aria-labelledby="sources-heading" className="pb-9">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2
              id="sources-heading"
              className="font-mono text-[10px] font-medium uppercase tracking-[0.2em] text-muted-foreground"
            >
              What plays here
            </h2>
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
              {allowedHosts.length} allowlisted {allowedHosts.length === 1 ? "host" : "hosts"}
            </span>
          </div>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {(config?.sourceIndicators ?? []).map((indicator) => (
              <li
                key={indicator.kind}
                className="rounded-xl border border-border bg-surface/50 px-3.5 py-3"
                title={indicator.note}
              >
                <p className="flex items-center gap-2 text-[13px] font-semibold tracking-[-0.01em] text-foreground">
                  <span
                    aria-hidden="true"
                    className={`size-1.5 shrink-0 rounded-full ${indicator.playable ? "bg-success" : "bg-white/25"}`}
                  />
                  {indicator.label}
                </p>
                <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-muted-foreground">
                  {indicator.playable ? "Independent playback" : "Metadata only"}
                </p>
              </li>
            ))}
            {!config && (
              <li className="rounded-xl border border-border bg-surface/40 px-3.5 py-3 text-[12px] text-muted-foreground">
                Waiting for the API to describe supported sources&hellip;
              </li>
            )}
          </ul>
        </section>

        <section aria-labelledby="library-heading" className="pb-9">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="library-heading" className="text-sm font-semibold tracking-[-0.01em] text-foreground">
              Recent uploads
            </h2>
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
              <CirclePlay className="size-3.5" aria-hidden="true" />
              Served by this platform
            </span>
          </div>
          <VideoLibrary />
        </section>

        {config ? (
          <UploadPanel maxUploadBytes={config.upload.maxBytes} acceptedTypes={config.acceptedUploadTypes} />
        ) : (
          <div className="h-[9rem] animate-pulse rounded-2xl border border-border bg-surface/40" aria-hidden="true" />
        )}
      </main>

      <SiteFooter />

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        preferences={preferences}
        onPreferencesChange={setPreferences}
        allowedHosts={allowedHosts}
      />
    </div>
  );
}