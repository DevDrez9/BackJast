import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { HealthController } from './health.controller';
import { HttpModule } from '@nestjs/axios';
import { RedisHealthIndicator } from './redis.health';
import { MeiliHealthIndicator } from './meili.health';

@Module({
  imports: [TerminusModule, HttpModule],
  controllers: [HealthController],
  providers: [RedisHealthIndicator, MeiliHealthIndicator],
})
export class HealthModule {}
