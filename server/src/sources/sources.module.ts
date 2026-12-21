import { Module } from "@nestjs/common";
import { YoutubeModule } from "../youtube/youtube.module";
import { MediaInspector } from "./media-inspector";
import { SourceResolverService } from "./source-resolver.service";

@Module({
  imports: [YoutubeModule],
  providers: [MediaInspector, SourceResolverService],
  exports: [MediaInspector, SourceResolverService],
})
export class SourcesModule {}