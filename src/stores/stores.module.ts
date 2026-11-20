import { Module } from '@nestjs/common';
import { StoresController } from './stores.controller';
import { StoresService } from './stores.service';
import { StaffController } from './staff/staff.controller';
import { StaffService } from './staff/staff.service';
import { EarningsService } from './earnings.service';

import { PaymentsModule } from '../payments/payments.module';

@Module({
  imports: [PaymentsModule],
  // StaffController primero: 'stores/staff' no debe caer en 'stores/:sellerId'
  controllers: [StaffController, StoresController],
  providers: [StoresService, StaffService, EarningsService],
  exports: [StaffService],
})
export class StoresModule {}
