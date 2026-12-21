import type { MediaFormat } from "../../../src/lib/media-format";
import type { PlaybackCapability, SourceProvider, VideoSourceType } from "../../../src/lib/contracts";

export interface ResolvedSource {
  inputUrl: string;
  canonicalUrl: string;
  kind: VideoSourceType;
  provider: SourceProvider;
  providerLabel: string | null;
  format: MediaFormat | null;
  mimeType: string | null;
  sizeBytes: number | null;
  acceptsRanges: boolean | null;
  playback: PlaybackCapability;
  /** External playback URL for direct/hosted sources; null for uploads and YouTube. */
  playbackUrl: string | null;
  title: string | null;
  authorName: string | null;
  thumbnailUrl: string | null;
  videoId: string | null;
}

export const YOUTUBE_PLAYBACK_MESSAGE =
  "YouTube watch links are recognized for their public metadata only. Independent playback needs an authorized direct MP4, WebM, HLS, or DASH source, or a copy of the video you are allowed to distribute.";