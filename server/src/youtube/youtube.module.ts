import { Module } from "@nestjs/common";
import { YoutubeMetadataService } from "./youtube-metadata.service";

@Module({
  providers: [YoutubeMetadataService],
  exports: [YoutubeMetadataService],
})
export class YoutubeModule {}