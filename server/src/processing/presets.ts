export interface RenditionPreset {
  height: number;
  videoKbps: number;
  audioKbps: number;
}

export const DEFAULT_RENDITION_PRESETS: readonly RenditionPreset[] = [
  { height: 360, videoKbps: 800, audioKbps: 96 },
  { height: 480, videoKbps: 1_400, audioKbps: 128 },
  { height: 720, videoKbps: 2_800, audioKbps: 128 },
  { height: 1080, videoKbps: 5_000, audioKbps: 192 },
];

export interface PlannedRendition {
  name: string;
  width: number;
  height: number;
  videoKbps: number;
  audioKbps: number;
  bandwidth: number;
}

export function even(value: number): number {
  const rounded = Math.max(2, Math.round(value));
  return rounded % 2 === 0 ? rounded : rounded + 1;
}

export function selectRenditions(
  sourceWidth: number,
  sourceHeight: number,
  presets: readonly RenditionPreset[] = DEFAULT_RENDITION_PRESETS,
): PlannedRendition[] {
  if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) || sourceWidth < 2 || sourceHeight < 2) {
    throw new Error("Source dimensions are invalid");
  }

  const ordered = [...presets].sort((a, b) => a.height - b.height);
  const eligible = ordered.filter((preset) => preset.height <= sourceHeight);
  const chosen: RenditionPreset[] =
    eligible.length > 0
      ? eligible
      : [
          {
            height: even(sourceHeight),
            // Source is smaller than the lowest preset: scale the bitrate down, never up.
            videoKbps: Math.max(300, Math.round((ordered[0].videoKbps * sourceHeight) / ordered[0].height / 50) * 50),
            audioKbps: ordered[0].audioKbps,
          },
        ];

  const seen = new Set<number>();
  const renditions: PlannedRendition[] = [];
  for (const preset of chosen) {
    const height = even(preset.height);
    if (seen.has(height)) continue;
    seen.add(height);
    const width = even((sourceWidth * height) / sourceHeight);
    renditions.push({
      name: `${height}p`,
      width,
      height,
      videoKbps: preset.videoKbps,
      audioKbps: preset.audioKbps,
      bandwidth: (preset.videoKbps + preset.audioKbps) * 1000,
    });
  }
  return renditions;
}