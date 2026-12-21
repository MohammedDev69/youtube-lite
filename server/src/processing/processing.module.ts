import { Module } from "@nestjs/common";
import { BullModule } from "@nestjs/bullmq";
import { FfmpegService } from "./ffmpeg.service";
import { FfprobeService } from "./ffprobe.service";
import { VideoProcessingService } from "./processing.service";
import { PROCESSING_QUEUE } from "./queue";
import { VideoProcessor } from "./video.processor";

@Module({
  imports: [BullModule.registerQueue({ name: PROCESSING_QUEUE })],
  providers: [FfprobeService, FfmpegService, VideoProcessingService, VideoProcessor],
  exports: [VideoProcessingService, FfprobeService, FfmpegService],
})
export class ProcessingModule {}