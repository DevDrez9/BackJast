import { Module } from '@nestjs/common';
import { AnalyticsModule } from '../analytics/analytics.module';
import { FeaturedModule } from '../featured/featured.module';
import { HomeService } from './home.service';
import { HomeController } from './home.controller';

@Module({
  imports: [AnalyticsModule, FeaturedModule],
  controllers: [HomeController],
  providers: [HomeService],
})
export class HomeModule {}
