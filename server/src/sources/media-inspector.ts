import { Injectable } from "@nestjs/common";
import { inspectMediaUrl, type InspectResult } from "../../../src/lib/inspect";

/** Thin injectable seam around the shared, network-touching URL inspector. */
@Injectable()
export class MediaInspector {
  inspect(url: string, allowedHosts: readonly string[]): Promise<InspectResult> {
    return inspectMediaUrl(url, { allowedHosts });
  }
}