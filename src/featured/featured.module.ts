import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { FeaturedService } from './featured.service';
import { FeaturedCreditsService } from './featured-credits.service';
import { FeaturedAdminController, FeaturedController } from './featured.controller';

@Module({
  imports: [NotificationsModule],
  controllers: [FeaturedController, FeaturedAdminController],
  providers: [FeaturedService, FeaturedCreditsService],
  exports: [FeaturedService, FeaturedCreditsService],
})
export class FeaturedModule {}
