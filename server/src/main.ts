import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import helmet from "helmet";
import { AppModule } from "./app.module";
import type { AppConfig } from "./config/env";
import { ENV } from "./config/env";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: false });
  const config = app.get<AppConfig>(ENV);
  const logger = new Logger("Bootstrap");

  app.getHttpAdapter().getInstance().disable("x-powered-by");
  app.set("trust proxy", config.TRUST_PROXY);
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: "cross-origin" },
      referrerPolicy: { policy: "no-referrer" },
      hsts: config.NODE_ENV === "production",
    }),
  );

  app.enableCors({
    origin: config.WEB_ORIGIN,
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Range", "If-Range"],
    exposedHeaders: ["Content-Range", "Accept-Ranges", "Content-Length", "X-RateLimit-Limit", "X-RateLimit-Remaining", "Retry-After"],
    maxAge: 600,
  });

  app.setGlobalPrefix("api");
  app.enableShutdownHooks();

  if (config.SWAGGER_ENABLED) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle("YouTube Lite API")
        .setDescription(
          "Independent video source resolution, authorized uploads, FFmpeg HLS/DASH processing, and streaming. YouTube links return metadata only.",
        )
        .setVersion("1.0.0")
        .addTag("videos")
        .addTag("health")
        .addTag("config")
        .build(),
    );
    SwaggerModule.setup("api/docs", app, document);
  }

  const server = await app.listen(config.PORT);
  server.requestTimeout = 30 * 60 * 1000;
  server.headersTimeout = 60_000;
  server.keepAliveTimeout = 65_000;

  logger.log(`YouTube Lite API listening on http://localhost:${config.PORT}/api`);
  logger.log(`Source allowlist: ${config.allowedHosts.join(", ") || "(empty)"}`);
  logger.log(`Storage driver: ${config.STORAGE_DRIVER}; DASH output: ${config.ENABLE_DASH ? "on" : "off"}`);
}

void bootstrap();