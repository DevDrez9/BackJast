import { Module } from '@nestjs/common';
import { CartController } from './cart.controller';
import { CartService } from './cart.service';
import { PrismaModule } from '../prisma/prisma.module';
import { PaymentsModule } from '../payments/payments.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { OffersModule } from '../offers/offers.module';
import { ChatModule } from '../chat/chat.module';
import { OrdersModule } from '../orders/orders.module';

@Module({
  imports: [PrismaModule, PaymentsModule, NotificationsModule, OffersModule, ChatModule, OrdersModule],
  controllers: [CartController],
  providers: [CartService],
  exports: [CartService]
})
export class CartModule {}
