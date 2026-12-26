import { Module } from '@nestjs/common';
import { AnalyticsModule } from '../analytics/analytics.module';
import { FeaturedModule } from '../featured/featured.module';
import { HomeService } from './home.service';
import { HomeController } from './home.controller';
import { AdminHomeBannerController, HomeBannerController } from './home-banner.controller';
import { HomeBannerService } from './home-banner.service';

@Module({
  imports: [AnalyticsModule, FeaturedModule],
  controllers: [HomeController, HomeBannerController, AdminHomeBannerController],
  providers: [HomeService, HomeBannerService],
})
export class HomeModule {}
