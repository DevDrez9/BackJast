import { OrdersModule } from '../orders/orders.module';
import { SaleOffersService } from './sale-offers.service';
import { Module, forwardRef } from '@nestjs/common';
import { ChatService } from './chat.service';
import { ChatGateway } from './chat.gateway';
import { ChatController } from './chat.controller';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NotificationsModule } from '../notifications/notifications.module';
import { DeliveryModule } from '../delivery/delivery.module';

@Module({
  imports: [
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
      }),
    }),
    NotificationsModule,
    DeliveryModule,
    forwardRef(() => OrdersModule),
  ],
  controllers: [ChatController],
  providers: [ChatGateway, ChatService, SaleOffersService],
  exports: [ChatService, ChatGateway],
})
export class ChatModule {}
