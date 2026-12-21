import { describe, expect, it } from "vitest";
import { parseProbeOutput } from "./ffprobe.service";
import { even, selectRenditions } from "./presets";

describe("selectRenditions", () => {
  it("produces standard renditions up to the source height", () => {
    expect(selectRenditions(1920, 1080).map((entry) => entry.name)).toEqual(["360p", "480p", "720p", "1080p"]);
    expect(selectRenditions(1280, 720).map((entry) => entry.name)).toEqual(["360p", "480p", "720p"]);
    expect(selectRenditions(854, 480).map((entry) => entry.name)).toEqual(["360p", "480p"]);
  });

  it("keeps the source aspect ratio with even dimensions", () => {
    const [entry] = selectRenditions(1920, 1080);
    expect(entry).toMatchObject({ width: 640, height: 360 });
    expect(selectRenditions(1919, 1080)[3]).toMatchObject({ width: 1920, height: 1080 });
    expect(selectRenditions(1921, 1080)[3]).toMatchObject({ width: 1922, height: 1080 });
    expect(selectRenditions(1919, 1079).map((entry) => entry.name)).toEqual(["360p", "480p", "720p"]);
  });

  it("scales down instead of inventing renditions larger than the source", () => {
    const planned = selectRenditions(320, 240);
    expect(planned).toHaveLength(1);
    expect(planned[0]).toMatchObject({ name: "240p", width: 320, height: 240 });
    expect(planned[0].videoKbps).toBeLessThan(800);
    expect(planned[0].bandwidth).toBe((planned[0].videoKbps + planned[0].audioKbps) * 1000);
  });

  it("rejects invalid dimensions", () => {
    expect(() => selectRenditions(0, 0)).toThrow();
    expect(() => selectRenditions(Number.NaN, 720)).toThrow();
  });

  it("rounds to even numbers", () => {
    expect(even(361)).toBe(362);
    expect(even(2)).toBe(2);
  });
});

describe("parseProbeOutput", () => {
  const sample = {
    format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "12.5", size: "1048576", bit_rate: "671088" },
    streams: [
      { codec_type: "video", codec_name: "h264", width: 1280, height: 720, avg_frame_rate: "30000/1001", bit_rate: "600000" },
      { codec_type: "audio", codec_name: "aac", channels: 2, sample_rate: "48000", bit_rate: "128000" },
    ],
  };

  it("extracts the primary video and audio streams", () => {
    const probe = parseProbeOutput(sample);
    expect(probe.durationSeconds).toBe(12.5);
    expect(probe.video).toMatchObject({ codec: "h264", width: 1280, height: 720 });
    expect(probe.video?.fps).toBeCloseTo(29.97, 1);
    expect(probe.audio).toMatchObject({ codec: "aac", channels: 2, sampleRate: 48000 });
  });

  it("ignores cover art and tolerates a missing audio stream", () => {
    const probe = parseProbeOutput({
      format: { format_name: "matroska,webm", duration: "4", size: "10" },
      streams: [
        { codec_type: "video", codec_name: "mjpeg", width: 600, height: 600, disposition: { attached_pic: 1 } },
        { codec_type: "video", codec_name: "vp9", width: 640, height: 360 },
      ],
    });
    expect(probe.video?.codec).toBe("vp9");
    expect(probe.audio).toBeNull();
  });

  it("reports an empty file without crashing", () => {
    const probe = parseProbeOutput({ format: {}, streams: [] });
    expect(probe.video).toBeNull();
    expect(probe.durationSeconds).toBe(0);
  });

  it("rejects payloads that are not ffprobe JSON", () => {
    expect(() => parseProbeOutput(null)).toThrow();
  });
});