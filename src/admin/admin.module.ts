import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { PaymentsModule } from '../payments/payments.module';

import { SupportModule } from '../support/support.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProductsModule } from '../products/products.module';
import { EscrowModule } from '../escrow/escrow.module';
import { AdminOrdersController } from './admin-orders.controller';
import { AdminOrdersService } from './admin-orders.service';
import { AccessStatsModule } from '../analytics/access-stats.module';
import { AdminStatsController } from './admin-stats.controller';

@Module({
  imports: [PaymentsModule, SupportModule, NotificationsModule, ProductsModule, EscrowModule, AccessStatsModule],
  controllers: [AdminController, AdminOrdersController, AdminStatsController],
  providers: [AdminService, AdminOrdersService]
})
export class AdminModule {}
