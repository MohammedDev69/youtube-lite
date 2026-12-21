import { Controller, Get, Inject } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AppConfig } from "../config/env";
import { ENV } from "../config/env";
import type { ConfigResponse } from "../../../src/lib/contracts";
import { ALLOWED_UPLOAD_EXTENSIONS } from "../videos/upload.validation";

@ApiTags("config")
@Controller("config")
export class ConfigController {
  constructor(@Inject(ENV) private readonly config: AppConfig) {}

  @Get()
  @ApiOperation({ summary: "Public client configuration and supported source types" })
  get(): ConfigResponse {
    return {
      allowedHosts: this.config.allowedHosts,
      maxUploadBytes: this.config.MAX_UPLOAD_BYTES,
      maxSubtitleBytes: this.config.MAX_SUBTITLE_BYTES,
      acceptedUploadTypes: Object.keys(ALLOWED_UPLOAD_EXTENSIONS),
      youtubeMetadataEnabled: true,
      dashEnabled: this.config.ENABLE_DASH,
      storageDriver: this.config.STORAGE_DRIVER,
      sourceIndicators: [
        {
          kind: "mp4",
          label: "Direct MP4",
          playable: true,
          note: "Progressive HTTP from an allowlisted host, seeking via byte ranges when supported.",
        },
        {
          kind: "webm",
          label: "Direct WebM",
          playable: true,
          note: "Native WebM playback where the browser supports its codecs.",
        },
        {
          kind: "hls",
          label: "HLS",
          playable: true,
          note: "Native HLS on Safari, hls.js elsewhere, with real variant-based quality options.",
        },
        {
          kind: "dash",
          label: "MPEG-DASH",
          playable: true,
          note: "dash.js where Media Source Extensions are available; no invented quality levels.",
        },
        {
          kind: "authorized_hosted",
          label: "Mux / Cloudflare Stream",
          playable: true,
          note: "Documented hosted playback URLs are derived and inspected before they are used.",
        },
        {
          kind: "youtube",
          label: "YouTube (metadata only)",
          playable: false,
          note: "Public title and channel via official APIs. No iframe, no extraction, no playback.",
        },
      ],
      upload: {
        enabled: true,
        maxBytes: this.config.MAX_UPLOAD_BYTES,
        note: "Authorized uploads are transcoded into adaptive HLS (360p–1080p, source permitting).",
      },
    };
  }
}