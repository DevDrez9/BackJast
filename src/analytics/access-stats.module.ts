import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '../prisma/prisma.module';
import { AccessStatsService } from './access-stats.service';

@Module({
  imports: [ConfigModule, PrismaModule],
  providers: [AccessStatsService],
  exports: [AccessStatsService],
})
export class AccessStatsModule {}
