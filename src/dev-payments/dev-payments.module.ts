import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module';
import { DevPaymentsController } from './dev-payments.controller';
import { DevPaymentsService } from './dev-payments.service';

/** Pasarela simulada para desarrollo (PAYMENT_PROVIDER=fake). Sin efecto con la pasarela real. */
@Module({
  imports: [OrdersModule],
  controllers: [DevPaymentsController],
  providers: [DevPaymentsService],
})
export class DevPaymentsModule {}
