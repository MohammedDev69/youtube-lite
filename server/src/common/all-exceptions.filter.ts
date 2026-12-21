import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { MulterError } from "multer";
import { getErrorCopy, type MediaErrorCode } from "../../../src/lib/media-errors";
import { AppError } from "./app-error";

function isMulterError(error: unknown): error is MulterError {
  return error instanceof MulterError || (typeof error === "object" && error !== null && (error as { name?: string }).name === "MulterError");
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger("ExceptionFilter");

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & { id?: string }>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: MediaErrorCode = "INTERNAL_ERROR";
    let message = getErrorCopy("INTERNAL_ERROR").message;

    if (exception instanceof AppError) {
      status = exception.status;
      code = exception.code;
      message = exception.message;
    } else if (isMulterError(exception)) {
      if (exception.code === "LIMIT_FILE_SIZE") {
        status = 413;
        code = "UPLOAD_TOO_LARGE";
      } else {
        status = 400;
        code = "INVALID_REQUEST";
      }
      message = getErrorCopy(code).message;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      if (status === 404) code = "NOT_FOUND";
      else if (status === 413) code = "UPLOAD_TOO_LARGE";
      else if (status === 415) code = "UNSUPPORTED_MEDIA_TYPE";
      else if (status === 429) code = "RATE_LIMITED";
      else if (status >= 500) code = "INTERNAL_ERROR";
      else code = "INVALID_REQUEST";
      message = getErrorCopy(code).message;
    }

    if (status >= 500) {
      const detail = exception instanceof Error ? exception.stack ?? exception.message : String(exception);
      this.logger.error(
        `${request.method} ${request.originalUrl ?? request.url} failed (${request.id ?? "no-request-id"}): ${detail}`,
      );
    }

    response.status(status).json({ ok: false, error: { code, message } });
  }
}