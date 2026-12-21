import type { MediaFormat } from "./media-format";
import { validateMediaUrl } from "./url-validation";

export interface MediaSample {
  id: string;
  label: string;
  format: MediaFormat;
  note: string;
  url: string;
}

/**
 * Public test streams (CC0 / operator-provided test assets). Samples are only
 * shown when their host is enabled by MEDIA_ALLOWED_HOSTS.
 */
export const MEDIA_SAMPLES: readonly MediaSample[] = [
  {
    id: "flower-mp4",
    label: "Flower",
    format: "mp4",
    note: "CC0 sample · 1.1 MB",
    url: "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
  },
  {
    id: "flower-webm",
    label: "Flower",
    format: "webm",
    note: "CC0 sample · 540 KB",
    url: "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm",
  },
  {
    id: "mux-hls",
    label: "Mux test",
    format: "hls",
    note: "Public test stream · 5 renditions",
    url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8",
  },
  {
    id: "akamai-dash",
    label: "Akamai test",
    format: "dash",
    note: "Public MPEG-DASH manifest · adaptive",
    url: "https://dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd",
  },
];

export function getAvailableSamples(allowedHosts: readonly string[]): MediaSample[] {
  return MEDIA_SAMPLES.filter((sample) => validateMediaUrl(sample.url, allowedHosts).ok);
}
