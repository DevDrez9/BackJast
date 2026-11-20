import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { DeliveryService } from './delivery.service';
import { DeliveryAdminService } from './delivery-admin.service';
import { DeliveryPricingService } from './delivery-pricing.service';
import { DeliveryController } from './delivery.controller';
import { DeliveryAdminController } from './delivery-admin.controller';
import { CustodyService } from './custody/custody.service';
import { RoutingService } from './routing/routing.service';
import { RunsService } from './runs/runs.service';
import { RoutePlannerService } from './runs/route-planner.service';
import { RunCleanupService } from './runs/run-cleanup.service';
import { CarrierPickupService } from './carrier-pickup.service';
import { CarrierPickupController } from './carrier-pickup.controller';
import { WarehousesService } from './warehouses/warehouses.service';
import { HandoffService } from './handoff/handoff.service';
import { ArrivalNotifier } from './tracking/arrival-notifier.service';
import { TrackingService } from './tracking/tracking.service';
import { TrackingGateway } from './tracking/tracking.gateway';
import { DeliveryZonesService } from './delivery-zones/delivery-zones.service';
import { AdminDeliveryZonesController, DeliveryZonesController } from './delivery-zones/delivery-zones.controller';
import {
  AdminLogisticsController,
  HandoffController,
  MapsConfigController,
  RiderRunsController,
  WarehouseOperatorController,
} from './logistics.controller';

/**
 * Logística: turnos de reparto por ciudad y zona (el admin asigna repartidores;
 * las rutas y los prioritarios se asignan solos), depósito, rutas estándar
 * generadas por el back (Mapbox o local), custodia con QR cifrado, rastreo en
 * tiempo real y avisos de llegada.
 */
import { RiderEarningsService } from './rider-earnings.service';
import { ShiftsService } from './shifts/shifts.service';
import { PriorityDispatchService } from './shifts/priority-dispatch.service';
import { AdminShiftsController } from './shifts/shifts.controller';

@Module({
  imports: [NotificationsModule],
  controllers: [
    // RiderRunsController antes que DeliveryController: 'delivery/runs/*' y 'delivery/location'
    RiderRunsController,
    DeliveryController,
    DeliveryAdminController,
    HandoffController,
    MapsConfigController,
    WarehouseOperatorController,
    AdminLogisticsController,
    DeliveryZonesController,
    AdminDeliveryZonesController,
    AdminShiftsController,
    CarrierPickupController,
  ],
  providers: [
    DeliveryService,
    RiderEarningsService,
    DeliveryAdminService,
    DeliveryPricingService,
    CustodyService,
    RoutingService,
    ArrivalNotifier,
    RunsService,
    RoutePlannerService,
    RunCleanupService,
    CarrierPickupService,
    WarehousesService,
    HandoffService,
    TrackingService,
    TrackingGateway,
    DeliveryZonesService,
    ShiftsService,
    PriorityDispatchService,
  ],
  exports: [ShiftsService, PriorityDispatchService, DeliveryZonesService, DeliveryService, DeliveryPricingService, RunsService, RoutingService, WarehousesService],
})
export class DeliveryModule {}
