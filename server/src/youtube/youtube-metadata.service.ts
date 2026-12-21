import { Inject, Injectable, Logger } from "@nestjs/common";
import { fetchYouTubeMetadata } from "../../../src/lib/youtube-metadata";
import type { AppConfig } from "../config/env";
import { ENV } from "../config/env";

export interface YouTubeVideoMetadata {
  title: string;
  authorName: string;
  thumbnailUrl: string | null;
  provider: "youtube-data-api" | "oembed";
}

const DATA_API_ENDPOINT = "https://www.googleapis.com/youtube/v3/videos";
const REQUEST_TIMEOUT_MS = 6_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function trimmedString(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

@Injectable()
export class YoutubeMetadataService {
  private readonly logger = new Logger("YoutubeMetadataService");

  constructor(@Inject(ENV) private readonly config: AppConfig) {}

  get configured(): boolean {
    return Boolean(this.config.YOUTUBE_API_KEY);
  }

  /**
   * Reads public metadata through the official Data API when a key is
   * configured, otherwise through YouTube's official oEmbed endpoint. It never
   * resolves or returns stream URLs. Failures return null; they never block
   * source resolution.
   */
  async fetch(videoId: string): Promise<YouTubeVideoMetadata | null> {
    if (this.config.YOUTUBE_API_KEY) {
      const fromApi = await this.fetchFromDataApi(videoId);
      if (fromApi) return fromApi;
    }
    const fromOembed = await fetchYouTubeMetadata(videoId);
    if (!fromOembed) return null;
    return {
      title: fromOembed.title,
      authorName: fromOembed.authorName,
      thumbnailUrl: fromOembed.thumbnailUrl,
      provider: "oembed",
    };
  }

  private async fetchFromDataApi(videoId: string): Promise<YouTubeVideoMetadata | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const params = new URLSearchParams({
        part: "snippet",
        id: videoId,
        key: this.config.YOUTUBE_API_KEY as string,
      });
      const response = await fetch(`${DATA_API_ENDPOINT}?${params.toString()}`, {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      if (!response.ok) return null;

      const payload: unknown = await response.json();
      if (!isRecord(payload) || !Array.isArray(payload.items) || payload.items.length === 0) return null;
      const item = payload.items[0];
      if (!isRecord(item) || !isRecord(item.snippet)) return null;

      const title = trimmedString(item.snippet.title, 200);
      if (title === "") return null;
      const authorName = trimmedString(item.snippet.channelTitle, 100);
      const thumbnails = isRecord(item.snippet.thumbnails) ? item.snippet.thumbnails : {};
      const high = isRecord(thumbnails.high) ? trimmedString(thumbnails.high.url, 2048) : "";
      const thumbnailUrl = high.startsWith("https://") ? high : null;

      return { title, authorName, thumbnailUrl, provider: "youtube-data-api" };
    } catch (error) {
      this.logger.warn(
        `YouTube Data API metadata failed for ${videoId}: ${error instanceof Error ? error.name : "unknown error"}`,
      );
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}