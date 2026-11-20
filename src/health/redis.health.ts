import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { default as Redis } from 'ioredis';

@Injectable()
export class RedisHealthIndicator implements OnModuleDestroy {
  private client: Redis;

  constructor() {
    this.client = new Redis({
      host: process.env.REDIS_HOST || 'localhost',
      port: Number(process.env.REDIS_PORT) || 6379,
      password: process.env.REDIS_PASSWORD,
      lazyConnect: true,
      connectTimeout: 2000,
      maxRetriesPerRequest: 1,
    });
    this.client.on('error', (err) => console.error('Redis Health Client Error:', err.message));
  }

  async pingCheck(key: string): Promise<any> {
    try {
      await this.client.ping();
      return { [key]: { status: 'up' } };
    } catch (error: any) {
      throw new Error(`Redis check failed: ${error.message}`);
    }
  }

  async onModuleDestroy() {
    this.client.disconnect();
  }
}
