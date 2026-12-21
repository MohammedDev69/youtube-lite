import { Global, Module } from "@nestjs/common";
import type { AppConfig } from "./env";
import { ENV, loadConfig } from "./env";

@Global()
@Module({
  providers: [{ provide: ENV, useFactory: (): AppConfig => loadConfig() }],
  exports: [ENV],
})
export class AppConfigModule {}