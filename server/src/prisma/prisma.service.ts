import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger("PrismaService");

  onModuleInit(): void {
    // A missing database must not stop or delay booting; /api/health reports it
    // and Prisma reconnects lazily on the first query that needs it.
    void this.$connect().catch((error: unknown) => {
      this.logger.error(
        `Database is unreachable: ${error instanceof Error ? error.message.split("\n")[0] : "unknown error"}`,
      );
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  async ping(): Promise<boolean> {
    await this.$queryRaw`SELECT 1`;
    return true;
  }
}