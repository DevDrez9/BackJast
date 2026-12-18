import { findUserByEmail } from '../../users/find-user-by-email.util';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { CustodyEventType, DeliveryStatus, DeliveryType, HandoffMethod, PaymentStatus, Prisma, Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { RealtimeHub } from '../../common/realtime/realtime-hub.service';
import { emitShipmentUpdated } from '../../common/realtime/realtime-events';
import { CustodyService } from '../custody/custody.service';
import { RunsService } from '../runs/runs.service';
import { assertTransition } from '../shipment-state';
import { canonicalCity, zoneKey } from '../zones';
import { parseHHmm } from './route-window.util';
import { ZONE_VIEW_SELECT, ZoneView, contrastText } from '../delivery-zones/zone.util';
import { AddWarehouseStaffDto, CreateWarehouseDto, DispatchFromWarehouseDto, UpdateWarehouseDto } from './dto/warehouses.dto';
import { displayNameFromEmail, normalizeDisplayName } from '../../users/display-name.util';

/**
 * Código de estante: un estante por envío (consolida los paquetes del mismo
 * comprador). Lleva el código de la zona de entrega para ordenar el depósito
 * por zona/color: LPZ-SOP-1A2B3C.
 */
export function shelfCodeFor(warehouseCode: string, shipmentId: string, zoneCode?: string | null) {
  const id = shipmentId.replace(/-/g, '').slice(0, 6).toUpperCase();
  return zoneCode ? `${warehouseCode}-${zoneCode}-${id}` : `${warehouseCode}-${id}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function withText<T extends { color: string } | null | undefined>(zone: T) {
  return zone ? { ...zone, textColor: contrastText(zone.color) } : null;
}

/**
 * Depósito: alta y configuración (admin), personal (operadores), recepción de
 * paquetes (recojos y llegadas interciudad), inventario, faltantes y despacho
 * al transporte interciudad.
 */
@Injectable()
export class WarehousesService {
  private readonly logger = new Logger(WarehousesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly custody: CustodyService,
    private readonly runs: RunsService,
    @Optional() private readonly realtime?: RealtimeHub,
  ) {}

  private async notify(userId: string | null | undefined, title: string, message: string, link = '/orders') {
    if (!userId) return;
    try {
      await this.notifications.createNotification(userId, title, message, 'DELIVERY', link);
    } catch (err) {
      this.logger.error(`No se pudo notificar a ${userId}: ${title}`, err as any);
    }
  }

  /**
   * Recojo en la mañana y reparto en la tarde: inicio < corte ≤ inicio del
   * reparto < fin del reparto.
   */
  private assertWindow(dto: { routeWindowStart?: string; routeCutoff?: string; deliveryWindowStart?: string; deliveryWindowEnd?: string; workDays?: number[] }) {
    try {
      const [ws, wc, ds, de] = [dto.routeWindowStart, dto.routeCutoff, dto.deliveryWindowStart, dto.deliveryWindowEnd].map((v) => (v ? parseHHmm(v) : null));
      if (ws != null && wc != null && ws >= wc) throw new BadRequestException('La hora de inicio debe ser anterior al corte');
      if (ds != null && de != null && ds >= de) throw new BadRequestException('El inicio del reparto debe ser anterior a su fin');
      if (wc != null && ds != null && ds < wc) throw new BadRequestException('El reparto de la tarde debe empezar después del corte del recojo');
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException('Hora inválida (usa HH:mm)');
    }
    if (dto.workDays && dto.workDays.some((d) => d < 1 || d > 7)) throw new BadRequestException('Los días hábiles van de 1 (lunes) a 7 (domingo)');
  }

  // ---------------------------------------------------------------------- admin

  list() {
    return this.prisma.warehouse.findMany({
      orderBy: [{ department: 'asc' }, { name: 'asc' }],
      include: { staff: { where: { isActive: true }, select: { id: true, user: { select: { id: true, email: true, displayName: true } } } } },
    });
  }

  async get(id: string) {
    const w = await this.prisma.warehouse.findUnique({
      where: { id },
      include: { staff: { select: { id: true, isActive: true, user: { select: { id: true, email: true, displayName: true, phone: true } } } } },
    });
    if (!w) throw new NotFoundException('Depósito no encontrado');
    return w;
  }

  async create(dto: CreateWarehouseDto) {
    this.assertWindow(dto);
    const city = canonicalCity(dto.city);
    try {
      return await this.prisma.warehouse.create({
        data: {
          code: dto.code.toUpperCase(),
          name: dto.name,
          department: dto.department,
          city,
          zone: zoneKey(dto.department, city),
          address: dto.address,
          lat: dto.lat,
          lng: dto.lng,
          phone: dto.phone ?? null,
          routeWindowStart: dto.routeWindowStart ?? '08:00',
          routeCutoff: dto.routeCutoff ?? '13:00',
          deliveryWindowStart: dto.deliveryWindowStart ?? '14:00',
          deliveryWindowEnd: dto.deliveryWindowEnd ?? '19:00',
          workDays: dto.workDays ?? [1, 2, 3, 4, 5, 6],
          maxStopsPerRun: dto.maxStopsPerRun ?? 10,
          maxPackagesPerRun: dto.maxPackagesPerRun ?? 30,
        },
      });
    } catch (err: any) {
      if (err?.code === 'P2002') throw new ConflictException('Ya existe un depósito con ese código');
      throw err;
    }
  }

  async update(id: string, dto: UpdateWarehouseDto) {
    const w = await this.get(id);
    this.assertWindow({
      routeWindowStart: dto.routeWindowStart ?? w.routeWindowStart,
      routeCutoff: dto.routeCutoff ?? w.routeCutoff,
      deliveryWindowStart: dto.deliveryWindowStart ?? w.deliveryWindowStart,
      deliveryWindowEnd: dto.deliveryWindowEnd ?? w.deliveryWindowEnd,
      workDays: dto.workDays,
    });
    const department = dto.department ?? w.department;
    const city = dto.city ? canonicalCity(dto.city) : w.city;
    return this.prisma.warehouse.update({
      where: { id },
      data: {
        name: dto.name,
        department,
        city,
        zone: zoneKey(department, city),
        address: dto.address,
        lat: dto.lat,
        lng: dto.lng,
        phone: dto.phone,
        isActive: dto.isActive,
        routeWindowStart: dto.routeWindowStart,
        routeCutoff: dto.routeCutoff,
        deliveryWindowStart: dto.deliveryWindowStart,
        deliveryWindowEnd: dto.deliveryWindowEnd,
        workDays: dto.workDays,
        maxStopsPerRun: dto.maxStopsPerRun,
        maxPackagesPerRun: dto.maxPackagesPerRun,
      },
    });
  }

  /** Agrega un operador: un usuario existente (userId) o uno nuevo (email, phone, password). */
  async addStaff(warehouseId: string, dto: AddWarehouseStaffDto) {
    await this.get(warehouseId);
    let userId = dto.userId;
    if (!userId) {
      if (!dto.email || !dto.phone || !dto.password) throw new BadRequestException('Indica userId o los datos del usuario nuevo (email, phone, password)');
      const email = dto.email.trim().toLowerCase();
      if (await findUserByEmail(this.prisma, email)) throw new ConflictException('El correo ya est\u00e1 registrado');
      try {
        const user = await this.prisma.user.create({
          data: {
            email,
            phone: dto.phone,
            displayName: normalizeDisplayName(dto.displayName) ?? displayNameFromEmail(dto.email),
            passwordHash: await bcrypt.hash(dto.password, await bcrypt.genSalt()),
            roles: [Role.WAREHOUSE_OPERATOR],
          },
        });
        userId = user.id;
      } catch (err: any) {
        if (err?.code === 'P2002') throw new ConflictException('El correo o celular ya están registrados');
        throw err;
      }
    } else {
      const user = await this.prisma.user.findUnique({ where: { id: userId } });
      if (!user || user.deletedAt) throw new NotFoundException('Usuario no encontrado');
      if (!user.roles.includes(Role.WAREHOUSE_OPERATOR)) {
        await this.prisma.user.update({ where: { id: userId }, data: { roles: { push: Role.WAREHOUSE_OPERATOR } } });
      }
    }
    await this.prisma.warehouseStaff.upsert({
      where: { userId },
      update: { warehouseId, isActive: true },
      create: { warehouseId, userId },
    });
    return this.get(warehouseId);
  }

  async removeStaff(warehouseId: string, staffId: string) {
    const staff = await this.prisma.warehouseStaff.findUnique({ where: { id: staffId } });
    if (!staff || staff.warehouseId !== warehouseId) throw new NotFoundException('Operador no encontrado');
    await this.prisma.warehouseStaff.update({ where: { id: staffId }, data: { isActive: false } });
    return this.get(warehouseId);
  }

  // ------------------------------------------------------------------ operador

  /** Depósito del operador (o el indicado si es admin). */
  async operatorWarehouse(userId: string, roles: string[] = [], warehouseId?: string) {
    if (roles.includes(Role.ADMIN) && warehouseId) {
      const w = await this.prisma.warehouse.findUnique({ where: { id: warehouseId } });
      if (!w) throw new NotFoundException('Depósito no encontrado');
      return w;
    }
    const staff = await this.prisma.warehouseStaff.findUnique({ where: { userId }, include: { warehouse: true } });
    if (!staff || !staff.isActive || !staff.warehouse.isActive) throw new ForbiddenException('No eres operador de un depósito activo');
    if (warehouseId && staff.warehouseId !== warehouseId) throw new ForbiddenException('No eres operador de este depósito');
    return staff.warehouse;
  }

  /** ¿El usuario es operador activo? (lo usa el escaneo para decidir la acción) */
  async isOperator(userId: string) {
    const staff = await this.prisma.warehouseStaff.findUnique({ where: { userId }, include: { warehouse: { select: { isActive: true } } } });
    return !!staff && staff.isActive && staff.warehouse.isActive;
  }

  /**
   * Recepción de un paquete en el depósito del operador:
   * - Origen: recogido en una ruta (PICKED_UP) o traído por la tienda
   *   (READY_FOR_PICKUP) → AT_WAREHOUSE. Con todos los paquetes del envío
   *   recibidos, el envío queda AT_WAREHOUSE (consolidado).
   * - Destino (interciudad): llegó del transporte (WITH_CARRIER) → AT_DEST_CITY.
   */
  async receive(userId: string, roles: string[], orderId: string, method: HandoffMethod, coords: { lat?: number | null; lng?: number | null } = {}, warehouseId?: string) {
    const w = await this.operatorWarehouse(userId, roles, warehouseId);
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId },
      include: {
        shipment: { include: { buyer: { select: { userId: true } }, dropoffZone: { select: ZONE_VIEW_SELECT } } },
        product: { select: { title: true, sellerId: true } },
        pickupStop: { select: { runId: true } },
      },
    });
    if (!order || order.deletedAt) throw new NotFoundException('Orden no encontrada');
    const shipment = order.shipment;
    if (!shipment) throw new BadRequestException('La orden no tiene envío por la app');
    if (shipment.deliveryType !== DeliveryType.STANDARD || (!shipment.originWarehouseId && !shipment.destWarehouseId)) {
      throw new BadRequestException('Este paquete no pasa por el depósito');
    }
    if (order.paymentStatus !== PaymentStatus.HELD_IN_ESCROW) throw new BadRequestException('La orden no está pagada o está en disputa');

    const atOrigin = shipment.originWarehouseId === w.id && (order.deliveryStatus === DeliveryStatus.PICKED_UP || order.deliveryStatus === DeliveryStatus.READY_FOR_PICKUP);
    const atDest = shipment.isIntercity && shipment.destWarehouseId === w.id && order.deliveryStatus === DeliveryStatus.WITH_CARRIER;
    if (!atOrigin && !atDest) {
      if (order.warehouseId === w.id && (order.deliveryStatus === DeliveryStatus.AT_WAREHOUSE || order.deliveryStatus === DeliveryStatus.AT_DEST_CITY)) {
        throw new BadRequestException(`Este paquete ya está en el depósito (estante ${order.shelfCode})`);
      }
      throw new BadRequestException('Este paquete no corresponde a este depósito o no está en camino aquí');
    }

    const now = new Date();
    const target = atOrigin ? DeliveryStatus.AT_WAREHOUSE : DeliveryStatus.AT_DEST_CITY;
    const shelfCode = shelfCodeFor(w.code, shipment.id, shipment.dropoffZone?.code);
    const consolidated = await this.prisma.$transaction(async (tx) => {
      const res = await tx.orderTicket.updateMany({
        where: { id: orderId, deliveryStatus: order.deliveryStatus, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
        data: { deliveryStatus: target, warehouseId: w.id, shelfCode, receivedAtWarehouseAt: now },
      });
      if (!res.count) throw new BadRequestException('El estado del paquete cambió concurrentemente');
      await this.custody.record(
        {
          type: atOrigin ? CustodyEventType.WAREHOUSE_RECEIVED : CustodyEventType.DEST_WAREHOUSE_RECEIVED,
          shipmentId: shipment.id,
          orderId,
          actorUserId: userId,
          warehouseId: w.id,
          runId: order.pickupStop?.runId ?? null,
          method,
          lat: coords.lat,
          lng: coords.lng,
        },
        tx,
      );
      const pending = await tx.orderTicket.count({
        where: { shipmentId: shipment.id, paymentStatus: PaymentStatus.HELD_IN_ESCROW, deliveryStatus: { not: target } },
      });
      if (pending > 0) return false;
      const from: DeliveryStatus[] = atOrigin ? [DeliveryStatus.READY_FOR_PICKUP, DeliveryStatus.AWAITING_STORE] : [DeliveryStatus.WITH_CARRIER];
      if (!from.includes(shipment.status)) return false;
      assertTransition(shipment.status, target, 'WAREHOUSE', shipment.isIntercity);
      const moved = await tx.shipment.updateMany({
        where: { id: shipment.id, status: shipment.status },
        data: atOrigin ? { status: target } : { status: target, arrivedAt: now },
      });
      return moved.count > 0;
    });

    // La tienda trajo el paquete antes de que pasara la ruta de recojo: sale de esa parada
    if (order.pickupStopId && order.deliveryStatus === DeliveryStatus.READY_FOR_PICKUP) {
      await this.prisma.orderTicket.updateMany({ where: { id: orderId, pickupStopId: order.pickupStopId }, data: { pickupStopId: null } });
      const left = await this.prisma.orderTicket.count({
        where: { pickupStopId: order.pickupStopId, deliveryStatus: DeliveryStatus.READY_FOR_PICKUP, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
      });
      if (!left) {
        await this.prisma.runStop.updateMany({
          where: { id: order.pickupStopId, status: { in: ['PENDING', 'ARRIVED'] } },
          data: { status: 'SKIPPED', failReason: 'La tienda llevó el pedido al depósito', completedAt: now },
        });
      }
    }
    // Una ruta de recojo se cierra cuando todo lo recogido llegó al depósito
    if (order.pickupStop?.runId) await this.runs.maybeComplete(order.pickupStop.runId);

    if (consolidated) {
      await this.notify(
        shipment.buyer.userId,
        atOrigin ? 'Tu pedido está en el depósito' : 'Tu pedido llegó a tu ciudad',
        atOrigin
          ? shipment.isIntercity
            ? 'Lo recibimos completo y pronto viajará a tu ciudad.'
            : 'Lo recibimos completo. Saldrá en la próxima ruta de entrega.'
          : 'Lo recibimos en el depósito de tu ciudad. Saldrá en la próxima ruta de entrega.',
      );
    }
    await emitShipmentUpdated(this.prisma, this.realtime, shipment.id);
    return {
      orderId,
      shipmentId: shipment.id,
      shelfCode,
      // Color de la zona de entrega: el operador guarda el paquete en el estante de ese color
      zone: shipment.dropoffZone ? { ...shipment.dropoffZone, textColor: contrastText(shipment.dropoffZone.color) } : null,
      deliveryStatus: target,
      shipmentConsolidated: consolidated,
      message: consolidated ? `Envío completo en el estante ${shelfCode}` : `Paquete recibido. Guárdalo en el estante ${shelfCode}`,
    };
  }

  /** Interciudad: el envío consolidado sale del depósito de origen con el transporte. */
  async dispatchToCarrier(userId: string, roles: string[], shipmentId: string, dto: DispatchFromWarehouseDto) {
    const shipment = await this.prisma.shipment.findUnique({ where: { id: shipmentId }, include: { buyer: { select: { userId: true } } } });
    if (!shipment) throw new NotFoundException('Envío no encontrado');
    const w = await this.operatorWarehouse(userId, roles, shipment.originWarehouseId ?? undefined);
    if (shipment.originWarehouseId !== w.id) throw new ForbiddenException('El envío no sale de este depósito');
    if (!shipment.isIntercity) throw new BadRequestException('Solo los envíos interciudad se despachan por transporte');
    assertTransition(shipment.status, DeliveryStatus.WITH_CARRIER, 'WAREHOUSE', true);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.shipment.updateMany({
        where: { id: shipmentId, status: DeliveryStatus.AT_WAREHOUSE },
        data: {
          status: DeliveryStatus.WITH_CARRIER,
          carrierName: dto.carrierName,
          carrierTrackingCode: dto.carrierTrackingCode ?? null,
          carrierReceiptUrl: dto.carrierReceiptUrl ?? null,
          dispatchedAt: now,
        },
      });
      if (!res.count) throw new BadRequestException('El estado del envío cambió concurrentemente');
      const orders = await tx.orderTicket.findMany({ where: { shipmentId, paymentStatus: PaymentStatus.HELD_IN_ESCROW }, select: { id: true } });
      await tx.orderTicket.updateMany({ where: { id: { in: orders.map((o) => o.id) } }, data: { deliveryStatus: DeliveryStatus.WITH_CARRIER } });
      for (const o of orders) {
        await this.custody.record({ type: CustodyEventType.DISPATCHED_TO_CARRIER, shipmentId, orderId: o.id, actorUserId: userId, warehouseId: w.id, method: HandoffMethod.MANUAL, note: dto.carrierName }, tx);
      }
    });
    await this.notify(shipment.buyer.userId, 'Tu pedido viaja a tu ciudad', `Despachado con ${dto.carrierName}${dto.carrierTrackingCode ? ` (guía ${dto.carrierTrackingCode})` : ''}.`);
    await emitShipmentUpdated(this.prisma, this.realtime, shipmentId);
    return { shipmentId, status: DeliveryStatus.WITH_CARRIER, message: 'Envío despachado al transporte' };
  }

  /**
   * Inventario: paquetes en el depósito agrupados por envío (estante), con lo
   * que espera ruta y lo que espera transporte interciudad.
   */
  async inventory(userId: string, roles: string[], warehouseId?: string) {
    const w = await this.operatorWarehouse(userId, roles, warehouseId);
    const orders = await this.prisma.orderTicket.findMany({
      where: { warehouseId: w.id, deliveryStatus: { in: [DeliveryStatus.AT_WAREHOUSE, DeliveryStatus.AT_DEST_CITY] }, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
      orderBy: { receivedAtWarehouseAt: 'asc' },
      select: {
        id: true,
        quantity: true,
        size: true,
        shelfCode: true,
        receivedAtWarehouseAt: true,
        deliveryStatus: true,
        product: { select: { title: true, seller: { select: { storeName: true } } } },
        shipment: {
          select: {
            id: true,
            status: true,
            isIntercity: true,
            destCity: true,
            originWarehouseId: true,
            destWarehouseId: true,
            estimatedDispatchDate: true,
            receptionFrom: true,
            receptionTo: true,
            dropoffZone: { select: ZONE_VIEW_SELECT },
          },
        },
      },
    });
    const byShipment = new Map<string, { shipment: NonNullable<(typeof orders)[number]['shipment']>; shelfCode: string | null; packages: typeof orders; nextStep: string }>();
    for (const o of orders) {
      if (!o.shipment) continue;
      const entry = byShipment.get(o.shipment.id) ?? {
        shipment: o.shipment,
        shelfCode: o.shelfCode,
        packages: [] as typeof orders,
        nextStep:
          o.shipment.status === DeliveryStatus.AT_WAREHOUSE && o.shipment.isIntercity
            ? 'DISPATCH_TO_CARRIER'
            : o.shipment.status === DeliveryStatus.AT_WAREHOUSE || o.shipment.status === DeliveryStatus.AT_DEST_CITY
              ? 'DELIVERY_RUN'
              : 'WAITING_PACKAGES',
      };
      entry.packages.push(o);
      byShipment.set(o.shipment.id, entry);
    }
    // Resumen por zona (color) para ordenar el depósito y armar el reparto
    const byZone = new Map<string, { zone: (ZoneView & { textColor: string }) | null; shipments: number; packages: number }>();
    for (const e of byShipment.values()) {
      const key = e.shipment.dropoffZone?.id ?? 'SIN_ZONA';
      const z = byZone.get(key) ?? { zone: withText(e.shipment.dropoffZone), shipments: 0, packages: 0 };
      z.shipments += 1;
      z.packages += e.packages.length;
      byZone.set(key, z);
    }
    return {
      warehouse: { id: w.id, code: w.code, name: w.name },
      zones: [...byZone.values()].sort((a, b) => (a.zone?.name ?? '~').localeCompare(b.zone?.name ?? '~')),
      shipments: [...byShipment.values()].map((e) => ({ ...e, shipment: { ...e.shipment, dropoffZone: withText(e.shipment.dropoffZone) } })),
      packages: [...byShipment.values()].reduce((total, entry) => total + entry.packages.length, 0),
    };
  }

  /**
   * Faltantes: paquetes recogidos en una ruta que no llegaron al depósito
   * después de `hours` horas, y envíos interciudad con el transporte hace más
   * de estimatedDays + 1 días.
   */
  async discrepancies(userId: string, roles: string[], warehouseId?: string, hours = Number(process.env.WAREHOUSE_MISSING_HOURS) || 6) {
    const w = await this.operatorWarehouse(userId, roles, warehouseId);
    const limit = new Date(Date.now() - hours * 60 * 60 * 1000);
    const [notReceived, carrierLate] = await Promise.all([
      this.prisma.orderTicket.findMany({
        where: { deliveryStatus: DeliveryStatus.PICKED_UP, paymentStatus: PaymentStatus.HELD_IN_ESCROW, pickedUpAt: { lte: limit }, shipment: { originWarehouseId: w.id } },
        select: {
          id: true,
          pickedUpAt: true,
          product: { select: { title: true, seller: { select: { storeName: true } } } },
          pickupStop: { select: { runId: true, run: { select: { rider: { select: { id: true, user: { select: { displayName: true, phone: true } } } } } } } },
        },
      }),
      this.prisma.shipment.findMany({
        where: { status: DeliveryStatus.WITH_CARRIER, destWarehouseId: w.id },
        select: { id: true, dispatchedAt: true, estimatedDays: true, carrierName: true, carrierTrackingCode: true },
      }),
    ]);
    return {
      warehouse: { id: w.id, code: w.code },
      notReceived,
      carrierLate: carrierLate.filter((s) => s.dispatchedAt && s.dispatchedAt.getTime() + (s.estimatedDays + 1) * DAY_MS < Date.now()),
    };
  }
}
