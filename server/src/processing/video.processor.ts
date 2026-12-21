import { Processor, WorkerHost } from "@nestjs/bullmq";
import type { Job } from "bullmq";
import { Logger } from "@nestjs/common";
import { PROCESSING_JOB, PROCESSING_QUEUE, type ProcessingJobData } from "./queue";
import { VideoProcessingService } from "./processing.service";

function workerConcurrency(): number {
  const parsed = Number(process.env.WORKER_CONCURRENCY);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 8 ? parsed : 1;
}

@Processor(PROCESSING_QUEUE, { concurrency: workerConcurrency() })
export class VideoProcessor extends WorkerHost {
  private readonly logger = new Logger("VideoProcessor");

  constructor(private readonly processing: VideoProcessingService) {
    super();
  }

  async process(job: Job<ProcessingJobData>): Promise<void> {
    if (job.name !== PROCESSING_JOB || !job.data?.videoId) return;
    this.logger.log(`Processing upload ${job.data.videoId}`);
    await this.processing.process(job.data.videoId, (progress) => job.updateProgress(progress));
  }
}