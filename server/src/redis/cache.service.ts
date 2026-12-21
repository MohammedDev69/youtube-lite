import { Inject, Injectable, OnModuleDestroy } from "@nestjs/common";
import Redis from "ioredis";
import type { AppConfig } from "../config/env";
import { ENV } from "../config/env";

interface MemoryEntry {
  value: string;
  expiresAt: number;
}

export interface WindowResult {
  count: number;
  ttlSeconds: number;
}

/**
 * Small Redis-backed cache for resolve results and rate-limit counters.
 * If Redis is unreachable the API keeps working with a per-process fallback;
 * health reports Redis as down. BullMQ job processing still requires Redis.
 */
@Injectable()
export class CacheService implements OnModuleDestroy {
  private readonly client: Redis;
  private readonly memory = new Map<string, MemoryEntry>();
  private redisReady = false;

  constructor(@Inject(ENV) config: AppConfig) {
    this.client = new Redis(config.REDIS_URL, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 2_000,
      retryStrategy: (attempt) => Math.min(attempt * 1_000, 10_000),
    });
    this.client.on("ready", () => {
      this.redisReady = true;
    });
    this.client.on("error", () => {
      this.redisReady = false;
    });
    this.client.connect().catch(() => {
      this.redisReady = false;
    });
  }

  async get(key: string): Promise<string | null> {
    if (this.redisReady) {
      try {
        return await this.client.get(key);
      } catch {
        this.redisReady = false;
      }
    }
    const entry = this.memory.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.memory.delete(key);
      return null;
    }
    return entry.value;
  }

  async setex(key: string, ttlSeconds: number, value: string): Promise<void> {
    if (ttlSeconds <= 0) return;
    if (this.redisReady) {
      try {
        await this.client.setex(key, ttlSeconds, value);
        return;
      } catch {
        this.redisReady = false;
      }
    }
    this.pruneMemory();
    this.memory.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1_000 });
  }

  async incrementWindow(key: string, windowSeconds: number): Promise<WindowResult> {
    if (this.redisReady) {
      try {
        const count = await this.client.incr(key);
        if (count === 1) await this.client.expire(key, windowSeconds);
        let ttl = await this.client.ttl(key);
        if (ttl < 0) {
          await this.client.expire(key, windowSeconds);
          ttl = windowSeconds;
        }
        return { count, ttlSeconds: Math.max(1, ttl) };
      } catch {
        this.redisReady = false;
      }
    }

    this.pruneMemory();
    const now = Date.now();
    const existing = this.memory.get(key);
    if (!existing || existing.expiresAt <= now) {
      this.memory.set(key, { value: "1", expiresAt: now + windowSeconds * 1_000 });
      return { count: 1, ttlSeconds: windowSeconds };
    }
    const count = Number(existing.value) + 1;
    existing.value = String(count);
    return { count, ttlSeconds: Math.max(1, Math.ceil((existing.expiresAt - now) / 1_000)) };
  }

  async ping(): Promise<boolean> {
    if (!this.redisReady) return false;
    try {
      return (await this.client.ping()) === "PONG";
    } catch {
      this.redisReady = false;
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }

  private pruneMemory(): void {
    if (this.memory.size < 5_000) return;
    const now = Date.now();
    for (const [key, entry] of this.memory) {
      if (entry.expiresAt <= now) this.memory.delete(key);
    }
    while (this.memory.size > 10_000) {
      const oldest = this.memory.keys().next().value;
      if (oldest === undefined) break;
      this.memory.delete(oldest);
    }
  }
}