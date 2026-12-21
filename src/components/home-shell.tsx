"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PlayerPanel } from "@/components/player-panel";
import { SettingsDialog } from "@/components/settings-dialog";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { UrlConsole } from "@/components/url-console";
import { requestMediaInspection } from "@/lib/client-api";
import type { MediaMetadata } from "@/lib/inspect";
import { getErrorCopy, type ErrorCopy } from "@/lib/media-errors";
import { classifyMediaInput, describeMediaInput } from "@/lib/media-input";
import {
  createPlaybackEngine,
  type PlaybackEngine,
  type PlaybackMode,
  type PlaybackPhase,
  type QualityLevel,
  type QualitySelection,
  type TimeInfo,
} from "@/lib/playback-engine";
import {
  loadPreferences,
  loadRememberedLink,
  savePreferences,
  saveRememberedLink,
  type Preferences,
} from "@/lib/preferences";
import type { MediaSample } from "@/lib/samples";
import { validateMediaUrl } from "@/lib/url-validation";
import type { YouTubeTarget } from "@/lib/youtube";
import { fetchYouTubeMetadata, type YouTubeMetadata } from "@/lib/youtube-metadata";

interface HomeShellProps {
  allowedHosts: string[];
  samples: MediaSample[];
}

const EMPTY_INFO: TimeInfo = { width: null, height: null, duration: null, isLive: false };

const CLIPBOARD_BLOCKED: ErrorCopy = {
  title: "Clipboard access is blocked",
  message: "Paste with your keyboard instead (Ctrl+V, or long-press the field and tap Paste).",
};

const CLIPBOARD_EMPTY: ErrorCopy = {
  title: "Nothing to paste",
  message: "Copy a direct video link first, then press Paste again.",
};

// localStorage is an external store. Reading it through useSyncExternalStore
// gives a hydration-safe server snapshot without a setState-in-effect pass.
const subscribeToNothing = () => () => undefined;
const rememberedLinkSnapshot = () => loadRememberedLink();
const rememberedLinkServerSnapshot = () => "";

export function HomeShell({ allowedHosts, samples }: HomeShellProps) {
  const [draftUrl, setDraftUrl] = useState<string | null>(null);
  const [formError, setFormError] = useState<ErrorCopy | null>(null);
  const [isInspecting, setIsInspecting] = useState(false);

  const [media, setMedia] = useState<MediaMetadata | null>(null);
  const [youtube, setYoutube] = useState<(YouTubeTarget & { url: string; nonce: number }) | null>(null);
  const [youtubeMeta, setYoutubeMeta] = useState<YouTubeMetadata | null>(null);
  const [phase, setPhase] = useState<PlaybackPhase>("idle");
  const [playbackError, setPlaybackError] = useState<ErrorCopy | null>(null);
  const [levels, setLevels] = useState<QualityLevel[]>([]);
  const [quality, setQuality] = useState<QualitySelection>("auto");
  const [mode, setMode] = useState<PlaybackMode | null>(null);
  const [timeInfo, setTimeInfo] = useState<TimeInfo>(EMPTY_INFO);
  const [speed, setSpeed] = useState(1);

  const [prefs, setPrefs] = useState<Preferences>(() => loadPreferences());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const rememberedLink = useSyncExternalStore(
    subscribeToNothing,
    rememberedLinkSnapshot,
    rememberedLinkServerSnapshot,
  );
  const inputUrl = draftUrl ?? (prefs.rememberLink ? rememberedLink : "");

  const videoRef = useRef<HTMLVideoElement>(null);
  const playerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const engineRef = useRef<PlaybackEngine | null>(null);
  const inspectingRef = useRef(false);
  const prefsRef = useRef<Preferences>(prefs);
  const youtubeMetaAbortRef = useRef<AbortController | null>(null);

  // One engine for the life of the page; switching videos reuses the same <video>.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const engine = createPlaybackEngine({
      video,
      loadHls: async () => (await import("hls.js")).default,
      callbacks: {
        onPhase: (nextPhase) => setPhase(nextPhase),
        onError: (failure) => setPlaybackError(getErrorCopy(failure.code)),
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

  useEffect(() => {
    const video = videoRef.current;
    if (video) video.playbackRate = speed;
  }, [speed, media]);

  useEffect(() => () => youtubeMetaAbortRef.current?.abort(), []);

  function scrollPlayerIntoView() {
    const player = playerRef.current;
    if (!player) return;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    const rect = player.getBoundingClientRect();
    const fullyVisible = rect.top >= 0 && rect.bottom <= viewportHeight;
    if (fullyVisible) return;
    const reduceMotion =
      typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.requestAnimationFrame(() => {
      player.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    });
  }

  async function submitUrl(rawUrl: string) {
    if (inspectingRef.current) return;

    const classification = classifyMediaInput(rawUrl, allowedHosts);

    // YouTube links play through the official embedded player: no server fetch, no allowlist check.
    if (classification.kind === "youtube") {
      const engine = engineRef.current;
      if (!engine) {
        setFormError(getErrorCopy("INTERNAL_ERROR"));
        return;
      }
      engine.clear();
      setDraftUrl(classification.canonicalUrl);
      setFormError(null);
      setPlaybackError(null);
      setMedia(null);
      setTimeInfo(EMPTY_INFO);
      setLevels([]);
      setQuality("auto");
      setYoutube((previous) => ({
        ...classification.target,
        url: classification.canonicalUrl,
        nonce: (previous?.nonce ?? 0) + 1,
      }));
      if (prefsRef.current.rememberLink) saveRememberedLink(classification.canonicalUrl);
      scrollPlayerIntoView();

      // Official oEmbed title/channel (browser -> youtube.com). Failure never blocks playback.
      youtubeMetaAbortRef.current?.abort();
      const controller = new AbortController();
      youtubeMetaAbortRef.current = controller;
      setYoutubeMeta(null);
      void fetchYouTubeMetadata(classification.target.videoId, controller.signal).then((meta) => {
        if (!controller.signal.aborted) setYoutubeMeta(meta);
      });
      return;
    }

    if (classification.kind !== "direct") {
      setFormError(getErrorCopy(classification.kind === "empty" ? "EMPTY_URL" : classification.code));
      return;
    }

    inspectingRef.current = true;
    setIsInspecting(true);
    setFormError(null);

    try {
      const outcome = await requestMediaInspection(classification.canonicalUrl);
      if (!outcome.ok) {
        setFormError(getErrorCopy(outcome.code));
        return;
      }

      // The server already validated the post-redirect URL; check it again before playback.
      const playbackCheck = validateMediaUrl(outcome.metadata.url, allowedHosts);
      if (!playbackCheck.ok) {
        setFormError(getErrorCopy(playbackCheck.code));
        return;
      }

      const engine = engineRef.current;
      if (!engine) {
        setFormError(getErrorCopy("INTERNAL_ERROR"));
        return;
      }

      const metadata = outcome.metadata;
      youtubeMetaAbortRef.current?.abort();
      setDraftUrl(classification.canonicalUrl);
      setYoutube(null);
      setYoutubeMeta(null);
      setPlaybackError(null);
      setTimeInfo(EMPTY_INFO);
      setLevels([]);
      setQuality("auto");
      setMedia(metadata);

      void engine.load(
        { url: metadata.url, format: metadata.format, mimeType: metadata.mimeType },
        { dataSaver: prefsRef.current.dataSaver },
      );

      if (prefsRef.current.rememberLink) saveRememberedLink(metadata.requestedUrl);
      scrollPlayerIntoView();
    } finally {
      inspectingRef.current = false;
      setIsInspecting(false);
    }
  }

  function handleInputChange(value: string) {
    setDraftUrl(value);
    if (formError) setFormError(null);
  }

  function handleSubmit() {
    void submitUrl(inputUrl);
  }

  function handleSample(url: string) {
    setDraftUrl(url);
    setFormError(null);
    void submitUrl(url);
  }

  async function handlePaste() {
    if (inspectingRef.current) return;
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.readText) {
        setFormError(CLIPBOARD_BLOCKED);
        inputRef.current?.focus();
        return;
      }
      const text = await navigator.clipboard.readText();
      const trimmed = text.trim();
      if (trimmed === "") {
        setFormError(CLIPBOARD_EMPTY);
        return;
      }
      setDraftUrl(trimmed);
      setFormError(null);
      inputRef.current?.focus();
    } catch {
      setFormError(CLIPBOARD_BLOCKED);
      inputRef.current?.focus();
    }
  }

  function handleQualityChange(nextQuality: QualitySelection) {
    engineRef.current?.setQuality(nextQuality);
  }

  function handleSpeedChange(nextSpeed: number) {
    setSpeed(nextSpeed);
    const video = videoRef.current;
    if (video) video.playbackRate = nextSpeed;
  }

  function handleRetry() {
    const engine = engineRef.current;
    if (!engine || !media) return;
    setPlaybackError(null);
    void engine.load(
      { url: media.url, format: media.format, mimeType: media.mimeType },
      { dataSaver: prefsRef.current.dataSaver },
    );
  }

  function handlePreferencesChange(next: Preferences) {
    const previous = prefsRef.current;
    prefsRef.current = next;
    setPrefs(next);
    savePreferences(next);
    engineRef.current?.setDataSaver(next.dataSaver);

    if (!next.rememberLink) {
      saveRememberedLink("");
    } else if (!previous.rememberLink) {
      const classification = classifyMediaInput(inputUrl, allowedHosts);
      const candidate =
        media?.requestedUrl ??
        youtube?.url ??
        (classification.kind === "youtube" || classification.kind === "direct" ? classification.canonicalUrl : "");
      if (candidate) saveRememberedLink(candidate);
    }
  }

  const detectedLabel = describeMediaInput(classifyMediaInput(inputUrl, allowedHosts));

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
              Independent web video player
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
              Paste a YouTube link, or a direct MP4, WebM, or HLS link. YouTube plays in its official embedded player;
              direct files stream straight from the source to your browser &mdash; no account, no upload, no middleman.
            </p>
          </div>

          <UrlConsole
            inputUrl={inputUrl}
            inputRef={inputRef}
            onInputChange={handleInputChange}
            onSubmit={handleSubmit}
            onPaste={() => void handlePaste()}
            onSample={handleSample}
            error={formError}
            isInspecting={isInspecting}
            samples={samples}
            detectedLabel={detectedLabel}
          />
        </section>

        <PlayerPanel
          shellRef={playerRef}
          videoRef={videoRef}
          media={media}
          youtube={youtube}
          youtubeMeta={youtubeMeta}
          phase={phase}
          error={playbackError}
          levels={levels}
          quality={quality}
          mode={mode}
          timeInfo={timeInfo}
          speed={speed}
          onSpeedChange={handleSpeedChange}
          onQualityChange={handleQualityChange}
          onRetry={handleRetry}
        />
      </main>

      <SiteFooter />

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        preferences={prefs}
        onPreferencesChange={handlePreferencesChange}
        allowedHosts={allowedHosts}
      />
    </div>
  );
}
