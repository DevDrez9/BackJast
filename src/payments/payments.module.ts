import { Global, Module } from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { PaymentsController } from './payments.controller';
import { PaymentIntentsService } from './payment-intents.service';
import { HttpModule } from '@nestjs/axios';

@Global()
@Module({
  // Sin timeout, una pasarela colgada deja colgados el checkout y los pagos a tiendas
  imports: [HttpModule.register({ timeout: Number(process.env.PAYMENT_GATEWAY_TIMEOUT_MS) || 15000 })],
  controllers: [PaymentsController],
  providers: [PaymentsService, PaymentIntentsService],
  exports: [PaymentsService, PaymentIntentsService],
})
export class PaymentsModule {}
