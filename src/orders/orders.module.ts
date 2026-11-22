import { EscrowModule } from '../escrow/escrow.module';
import { Module, forwardRef } from '@nestjs/common';
import { OrdersService } from './orders.service';
import { OrdersController } from './orders.controller';
import { CheckoutService } from './checkout.service';
import { CheckoutSettlementService } from './checkout-settlement.service';
import { LatePaymentService } from './late-payment.service';
import { AdminPaymentIntentsController, PaymentIntentsController } from './late-payment.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { PaymentsModule } from '../payments/payments.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ChatModule } from '../chat/chat.module';
import { SupportModule } from '../support/support.module';
import { OffersModule } from '../offers/offers.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { FeaturedModule } from '../featured/featured.module';
import { PlansModule } from '../plans/plans.module';
import { LivesModule } from '../lives/lives.module';

@Module({
  imports: [
    PrismaModule,
    PaymentsModule,
    NotificationsModule,
    forwardRef(() => ChatModule),
    forwardRef(() => SupportModule),
    OffersModule,
    DeliveryModule,
    FeaturedModule,
    PlansModule,
    LivesModule,
    EscrowModule,
  ],
  controllers: [OrdersController, PaymentIntentsController, AdminPaymentIntentsController],
  providers: [OrdersService, CheckoutService, CheckoutSettlementService, LatePaymentService],
  exports: [OrdersService, CheckoutService, LatePaymentService],
})
export class OrdersModule {}
