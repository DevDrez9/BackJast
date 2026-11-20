import { Module } from '@nestjs/common';
import { PlansService } from './plans.service';
import { SubscriptionsService } from './subscriptions.service';
import { AdminPlansController, MySubscriptionController, PlansPublicController } from './plans.controller';

@Module({
  controllers: [PlansPublicController, MySubscriptionController, AdminPlansController],
  providers: [PlansService, SubscriptionsService],
  exports: [PlansService, SubscriptionsService],
})
export class PlansModule {}
