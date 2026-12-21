-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "VideoKind" AS ENUM ('UPLOAD', 'RESOLVED');

-- CreateEnum
CREATE TYPE "VideoStatus" AS ENUM ('UPLOADED', 'QUEUED', 'PROCESSING', 'READY', 'FAILED', 'UNPLAYABLE');

-- CreateTable
CREATE TABLE "Video" (
    "id" TEXT NOT NULL,
    "kind" "VideoKind" NOT NULL,
    "status" "VideoStatus" NOT NULL DEFAULT 'QUEUED',
    "title" TEXT,
    "sourceType" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'unknown',
    "originalUrl" TEXT,
    "playbackUrl" TEXT,
    "mimeType" TEXT,
    "sizeBytes" BIGINT,
    "durationSeconds" DOUBLE PRECISION,
    "width" INTEGER,
    "height" INTEGER,
    "videoCodec" TEXT,
    "audioCodec" TEXT,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "storagePrefix" TEXT,
    "sourceObjectKey" TEXT,
    "posterKey" TEXT,
    "hlsKey" TEXT,
    "dashKey" TEXT,
    "renditions" JSONB,
    "subtitles" JSONB,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Video_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Video_kind_createdAt_idx" ON "Video"("kind", "createdAt");

-- CreateIndex
CREATE INDEX "Video_status_idx" ON "Video"("status");