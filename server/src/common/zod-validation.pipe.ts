import { PipeTransform } from "@nestjs/common";
import type { ZodType } from "zod";
import { AppError } from "./app-error";

/** Validates request payloads with the shared Zod contracts. */
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) throw new AppError("INVALID_REQUEST", "Check the request fields and try again.");
    return result.data;
  }
}