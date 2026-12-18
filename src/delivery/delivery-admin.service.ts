import { findUserByEmail } from '../users/find-user-by-email.util';
import { ZONE_VIEW_SELECT } from './delivery-zones/zone.util';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { DeliveryStatus, DeliveryType, PaymentStatus, Prisma, RiderType, Role, ShiftType } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { assertTransition } from './shipment-state';
import { canonicalCity, zoneKey } from './zones';
import { markShipmentFailed, riderShipment } from './delivery.service';
import { SHIPMENT_RIDERS_INCLUDE, withRiders } from './rider-contact.util';
import { displayNameFromEmail, normalizeDisplayName, resolveDisplayName } from '../users/display-name.util';
import { RealtimeHub } from '../common/realtime/realtime-hub.service';
import { emitShipmentUpdated } from '../common/realtime/realtime-events';
import { RunsService } from './runs/runs.service';
import {
  AssignShipmentDto,
  CreateRiderDto,
  ListShipmentsQueryDto,
  UpdateRiderDto,
  UpsertDeliveryRateDto,
  UpsertIntercityRateDto,
} from './dto/delivery-admin.dto';

const RIDER_SELECT = {
  id: true,
  userId: true,
  isVerified: true,
  isActive: true,
  department: true,
  city: true,
  vehicleType: true,
  licensePlate: true,
  riderType: true,
  employmentType: true,
  createdAt: true,
  user: { select: { id: true, email: true, displayName: true, phone: true, status: true } },
} satisfies Prisma.DeliveryProfileSelect;

type RiderRow = Prisma.DeliveryProfileGetPayload<{ select: typeof RIDER_SELECT }>;

/** AdminRiderDto: perfil del repartidor + user con displayName siempre presente. */
function adminRider(r: RiderRow | null) {
  if (!r) return null;
  return { ...r, user: { ...r.user, displayName: resolveDisplayName(r.user) } };
}

/** Lo mismo que ve el repartidor (órdenes con tiendas y recojo) + repartidores y comprador. */
const ADMIN_SHIPMENT_INCLUDE = {
  ...SHIPMENT_RIDERS_INCLUDE,
  dropoffZone: { select: ZONE_VIEW_SELECT },
  buyer: { select: { user: { select: { email: true, displayName: true } } } },
  orders: {
    select: {
      id: true,
      quantity: true,
      size: true,
      deliveryStatus: true,
      paymentStatus: true,
      readyAt: true,
      pickedUpAt: true,
      product: {
        select: {
          id: true,
          title: true,
          imageUrls: true,
          seller: {
            select: {
              id: true,
              storeName: true,
              department: true,
              city: true,
              pickupZone: { select: ZONE_VIEW_SELECT },
              pickupReference: true,
              pickupLat: true,
              pickupLng: true,
              pickupPhone: true,
              pickupHours: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.ShipmentInclude;

/**
 * Backoffice de la logística: alta de repartidores, tarifas, asignación
 * manual, llegada de envíos interciudad, fallas y reporte para liquidar a los
 * repartidores (se les paga fuera de la app).
 */
@Injectable()
export class DeliveryAdminService {
  private readonly logger = new Logger(DeliveryAdminService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly runs: RunsService,
    @Optional() private readonly realtime?: RealtimeHub,
  ) {}

  /** Envío actualizado (ShipmentEntity con repartidores) para las acciones del admin. */
  private async shipmentResult(shipmentId: string, message: string) {
    await emitShipmentUpdated(this.prisma, this.realtime, shipmentId);
    const s = await this.prisma.shipment.findUnique({ where: { id: shipmentId }, include: SHIPMENT_RIDERS_INCLUDE });
    if (!s) throw new NotFoundException('Envío no encontrado');
    return { ...withRiders(s), message };
  }

  private async notify(userId: string, title: string, message: string, link?: string) {
    try {
      await this.notifications.createNotification(userId, title, message, 'ORDER', link);
    } catch (err) {
      this.logger.error(`No se pudo notificar a ${userId}`, err as any);
    }
  }

  // ------------------------------------------------------------ repartidores

  async createRider(dto: CreateRiderDto) {
    const email = dto.email.trim().toLowerCase();
    if (await findUserByEmail(this.prisma, email)) throw new ConflictException('El correo ya est\u00e1 registrado');
    const passwordHash = await bcrypt.hash(dto.password, await bcrypt.genSalt());
    try {
      const user = await this.prisma.user.create({
        data: {
          email,
          displayName: normalizeDisplayName(dto.displayName) ?? displayNameFromEmail(dto.email),
          phone: dto.phone,
          passwordHash,
          roles: [Role.DELIVERY],
          deliveryProfile: {
            create: {
              isVerified: true,
              department: dto.department,
              city: canonicalCity(dto.city),
              vehicleType: dto.vehicleType,
              licensePlate: dto.licensePlate,
              riderType: dto.riderType ?? 'STANDARD',
              employmentType: dto.employmentType ?? 'STAFF',
            },
          },
        },
        select: { id: true, deliveryProfile: { select: RIDER_SELECT } },
      });
      return adminRider(user.deliveryProfile);
    } catch (error: any) {
      if (error.code === 'P2002') throw new ConflictException('El correo o celular ya están registrados');
      throw error;
    }
  }

  async listRiders(onlyPending = false) {
    const rows = await this.prisma.deliveryProfile.findMany({
      where: { deletedAt: null, ...(onlyPending ? { isVerified: false } : {}) },
      orderBy: { createdAt: 'asc' },
      select: RIDER_SELECT,
    });
    return rows.map(adminRider);
  }

  async updateRider(id: string, dto: UpdateRiderDto) {
    const rider = await this.prisma.deliveryProfile.findUnique({ where: { id } });
    if (!rider) throw new NotFoundException('Repartidor no encontrado');
    const { displayName, ...profile } = dto;
    if (displayName !== undefined) {
      const name = normalizeDisplayName(displayName);
      if (name) await this.prisma.user.update({ where: { id: rider.userId }, data: { displayName: name } });
    }
    const updated = await this.prisma.deliveryProfile.update({
      where: { id },
      data: { ...profile, city: canonicalCity(profile.city) },
      select: RIDER_SELECT,
    });
    // Si cambió de ciudad o de tipo, sale de los turnos que ya no le corresponden
    if (dto.riderType !== undefined || dto.city !== undefined || dto.department !== undefined) {
      const area = zoneKey(updated.department, updated.city);
      const types: ShiftType[] = updated.riderType === RiderType.PRIORITY ? [ShiftType.PRIORITY] : [ShiftType.PICKUP, ShiftType.DELIVERY];
      await this.prisma.deliveryShiftRider.deleteMany({
        where: { deliveryProfileId: id, OR: [{ shift: { area: { not: area } } }, { shift: { type: { notIn: types } } }] },
      });
    }
    return adminRider(updated);
  }

  // ------------------------------------------------------------------ tarifas

  listDeliveryRates() {
    return this.prisma.deliveryRate.findMany({ orderBy: [{ department: 'asc' }, { city: 'asc' }] });
  }

  async upsertDeliveryRate(dto: UpsertDeliveryRateDto) {
    if (dto.city && !dto.department) throw new BadRequestException('Para una tarifa por ciudad indica también el departamento');
    const department = dto.department ?? null;
    const city = dto.city ? canonicalCity(dto.city) : null;
    // @@unique con columnas null no evita duplicados en Postgres: se busca a mano.
    const existing = await this.prisma.deliveryRate.findFirst({ where: { department, city } });
    // priorityFee: undefined = conservar la actual (o ninguna al crear); null = quitar el prioritario
    const priorityFee = dto.priorityFee === undefined ? (existing?.priorityFee ?? null) : dto.priorityFee;
    if (priorityFee != null && new Prisma.Decimal(priorityFee).lt(dto.fee)) {
      throw new BadRequestException('La tarifa prioritaria no puede ser menor que la tarifa normal');
    }
    const data = { department, city, fee: dto.fee, priorityFee, isActive: dto.isActive ?? true };
    return existing
      ? this.prisma.deliveryRate.update({ where: { id: existing.id }, data })
      : this.prisma.deliveryRate.create({ data });
  }

  async deleteDeliveryRate(id: string) {
    await this.prisma.deliveryRate.delete({ where: { id } }).catch(() => {
      throw new NotFoundException('Tarifa no encontrada');
    });
    return { message: 'Tarifa eliminada' };
  }

  listIntercityRates() {
    return this.prisma.intercityRate.findMany({ orderBy: [{ originDepartment: 'asc' }, { destDepartment: 'asc' }] });
  }

  upsertIntercityRate(dto: UpsertIntercityRateDto) {
    const data = {
      shippingFee: dto.shippingFee,
      extraDeliveryFee: dto.extraDeliveryFee,
      estimatedDays: dto.estimatedDays ?? 2,
      isActive: dto.isActive ?? true,
    };
    return this.prisma.intercityRate.upsert({
      where: {
        originDepartment_destDepartment: {
          originDepartment: dto.originDepartment,
          destDepartment: dto.destDepartment,
        },
      },
      update: data,
      create: { originDepartment: dto.originDepartment, destDepartment: dto.destDepartment, ...data },
    });
  }

  async deleteIntercityRate(id: string) {
    await this.prisma.intercityRate.delete({ where: { id } }).catch(() => {
      throw new NotFoundException('Tarifa no encontrada');
    });
    return { message: 'Tarifa eliminada' };
  }

  // ------------------------------------------------------------------- envíos

  async listShipments(query: ListShipmentsQueryDto) {
    const take = query.limit ?? 20;
    const skip = ((query.page ?? 1) - 1) * take;
    const where: Prisma.ShipmentWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.deliveryType ? { deliveryType: query.deliveryType } : {}),
      ...(query.city
        ? { OR: [{ originCity: { contains: query.city, mode: 'insensitive' } }, { destCity: { contains: query.city, mode: 'insensitive' } }] }
        : {}),
      // Solo envíos de checkouts COBRADOS (BK7 del 04-11: antes el QR vencido o
      // cancelado seguía apareciendo como «Preparando en tienda»)
      paymentIntent: { paidAt: { not: null } },
    };
    // N5 del 19-11: el conteo y la página en paralelo (antes, una transacción en serie)
    const [total, data] = await Promise.all([
      this.prisma.shipment.count({ where }),
      this.prisma.shipment.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip,
        take,
        include: ADMIN_SHIPMENT_INCLUDE,
      }),
    ]);
    // En la lista va solo la primera foto de cada producto (respuesta más liviana)
    const light = data.map((s) => ({ ...s, orders: s.orders.map((o) => ({ ...o, product: { ...o.product, imageUrls: o.product.imageUrls.slice(0, 1) } })) }));
    return { data: light.map((s) => riderShipment(s)), total, page: query.page ?? 1, limit: take };
  }

  /** Asigna o reasigna un repartidor (recojo en origen o entrega en destino). */
  async assign(shipmentId: string, dto: AssignShipmentDto) {
    const [shipment, rider] = await Promise.all([
      this.prisma.shipment.findUnique({ where: { id: shipmentId } }),
      this.prisma.deliveryProfile.findUnique({ where: { id: dto.deliveryProfileId }, include: { user: true } }),
    ]);
    if (!shipment) throw new NotFoundException('Envío no encontrado');
    if (!rider || rider.deletedAt || !rider.isVerified || !rider.isActive) {
      throw new BadRequestException('El repartidor no existe, no está verificado o está inactivo');
    }

    if (shipment.deliveryType === DeliveryType.STANDARD && shipment.originWarehouseId) {
      throw new BadRequestException('Los envíos estándar se reparten en rutas: reasigna la ruta en /admin/delivery/runs');
    }
    if (dto.leg === 'PICKUP') {
      if (zoneKey(rider.department, rider.city) !== shipment.originZone) {
        throw new BadRequestException('El repartidor no opera en la zona de origen');
      }
      assertTransition(shipment.status, DeliveryStatus.ASSIGNED, 'ADMIN', shipment.isIntercity);
      await this.prisma.$transaction(async (tx) => {
        const res = await tx.shipment.updateMany({
          where: { id: shipmentId, status: shipment.status },
          data: {
            status: DeliveryStatus.ASSIGNED,
            pickupDeliveryId: rider.id,
            dropoffDeliveryId: shipment.isIntercity ? shipment.dropoffDeliveryId : rider.id,
            assignedAt: new Date(),
          },
        });
        if (res.count === 0) throw new BadRequestException('El estado del envío cambió concurrentemente');
        await tx.orderTicket.updateMany({
          where: { shipmentId, deliveryStatus: DeliveryStatus.READY_FOR_PICKUP },
          data: { deliveryStatus: DeliveryStatus.ASSIGNED },
        });
      });
      // La ruta de rastreo pasa al repartidor nuevo
      await this.runs.cancelPriorityRuns(shipmentId);
      await this.runs.createPriorityRun(shipmentId, rider.id).catch((err) => this.logger.error(`No se pudo crear la ruta del envío ${shipmentId}`, err as any));
    } else {
      if (!shipment.isIntercity) throw new BadRequestException('En un envío local el repartidor de origen es quien entrega');
      if (zoneKey(rider.department, rider.city) !== shipment.destZone) {
        throw new BadRequestException('El repartidor no opera en la zona destino');
      }
      if (shipment.status === DeliveryStatus.AT_DEST_CITY) {
        assertTransition(shipment.status, DeliveryStatus.IN_TRANSIT, 'ADMIN', true);
        await this.prisma.$transaction(async (tx) => {
          const res = await tx.shipment.updateMany({
            where: { id: shipmentId, status: DeliveryStatus.AT_DEST_CITY },
            data: { status: DeliveryStatus.IN_TRANSIT, dropoffDeliveryId: rider.id },
          });
          if (res.count === 0) throw new BadRequestException('El estado del envío cambió concurrentemente');
          await tx.orderTicket.updateMany({
            where: { shipmentId, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
            data: { deliveryStatus: DeliveryStatus.IN_TRANSIT },
          });
        });
      } else if (shipment.status === DeliveryStatus.IN_TRANSIT || shipment.status === DeliveryStatus.WITH_CARRIER) {
        // Reasignación del repartidor de destino sin cambiar de estado
        await this.prisma.shipment.update({ where: { id: shipmentId }, data: { dropoffDeliveryId: rider.id } });
      } else {
        throw new BadRequestException('El envío todavía no puede asignarse a un repartidor de destino');
      }
    }

    await this.notify(rider.userId, 'Envío asignado', `Se te asignó el envío ${shipmentId}.`, `/delivery/shipments/${shipmentId}`);
    return this.shipmentResult(shipmentId, 'Repartidor asignado');
  }

  /** Interciudad: el paquete llegó a la ciudad destino y entra al pool de allá. */
  async markArrived(shipmentId: string, dto: { carrierOffice?: string } = {}) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: { buyer: { select: { userId: true } } },
    });
    if (!shipment) throw new NotFoundException('Envío no encontrado');
    if (shipment.destWarehouseId) throw new BadRequestException('La llegada la registra el depósito de destino al escanear cada paquete');
    assertTransition(shipment.status, DeliveryStatus.AT_DEST_CITY, 'ADMIN', shipment.isIntercity);
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.shipment.updateMany({
        where: { id: shipmentId, status: DeliveryStatus.WITH_CARRIER },
        data: { status: DeliveryStatus.AT_DEST_CITY, arrivedAt: new Date(), ...(dto.carrierOffice?.trim() ? { carrierOffice: dto.carrierOffice.trim() } : {}) },
      });
      if (res.count === 0) throw new BadRequestException('El estado del envío cambió concurrentemente');
      await tx.orderTicket.updateMany({
        where: { shipmentId, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
        data: { deliveryStatus: DeliveryStatus.AT_DEST_CITY },
      });
    });
    if (shipment.carrierPickup) {
      // 19-11: ciudad sin delivery → el comprador lo recoge en la oficina
      const office = dto.carrierOffice?.trim() || shipment.carrierOffice;
      const carrier = shipment.carrierName ? ` de ${shipment.carrierName}` : '';
      await this.notify(
        shipment.buyer.userId,
        'Tu pedido llegó a tu ciudad',
        `Recógelo en la oficina${carrier}${office ? `: ${office}` : ''}${shipment.carrierTrackingCode ? ` (guía ${shipment.carrierTrackingCode})` : ''}. Cuando lo tengas, toca «Ya lo recogí».`,
        '/orders',
      );
    } else {
      await this.notify(shipment.buyer.userId, 'Tu pedido llegó a tu ciudad', 'Pronto un repartidor lo llevará a tu dirección.', '/orders');
    }
    return this.shipmentResult(shipmentId, 'Envío marcado como llegado a destino');
  }

  async fail(shipmentId: string, reason: string, adminId: string) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: { buyer: { select: { userId: true } } },
    });
    if (!shipment) throw new NotFoundException('Envío no encontrado');
    assertTransition(shipment.status, DeliveryStatus.FAILED_DELIVERY, 'ADMIN', shipment.isIntercity);
    await markShipmentFailed(this.prisma, shipment, reason, adminId, 'SUPPORT');
    return this.shipmentResult(shipmentId, 'Envío marcado como fallido');
  }

  /**
   * Reintento tras una falla: envío → IN_TRANSIT, órdenes DISPUTED →
   * HELD_IN_ESCROW y se cierran los tickets abiertos de la falla.
   */
  async retry(shipmentId: string, adminId: string) {
    const shipment = await this.prisma.shipment.findUnique({ where: { id: shipmentId } });
    if (!shipment) throw new NotFoundException('Envío no encontrado');
    // Estándar: el paquete vuelve al depósito y sale en la próxima ruta de entrega
    const viaWarehouse = shipment.deliveryType === DeliveryType.STANDARD && !!shipment.originWarehouseId;
    const target = viaWarehouse ? (shipment.isIntercity ? DeliveryStatus.AT_DEST_CITY : DeliveryStatus.AT_WAREHOUSE) : DeliveryStatus.IN_TRANSIT;
    assertTransition(shipment.status, target, 'ADMIN', shipment.isIntercity);
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.shipment.updateMany({
        where: { id: shipmentId, status: DeliveryStatus.FAILED_DELIVERY },
        data: { status: target, codeAttempts: 0, failedReason: null, ...(viaWarehouse ? { dropoffDeliveryId: null } : {}) },
      });
      if (res.count === 0) throw new BadRequestException('El estado del envío cambió concurrentemente');
      const orders = await tx.orderTicket.findMany({
        where: { shipmentId, paymentStatus: PaymentStatus.DISPUTED, deliveryStatus: DeliveryStatus.FAILED_DELIVERY },
        select: { id: true },
      });
      await tx.orderTicket.updateMany({
        where: { id: { in: orders.map((o) => o.id) } },
        data: { paymentStatus: PaymentStatus.HELD_IN_ESCROW, deliveryStatus: target },
      });
      await tx.supportTicket.updateMany({
        where: { entityType: 'ORDER', relatedEntityId: { in: orders.map((o) => o.id) }, status: { in: ['OPEN', 'IN_PROGRESS'] } },
        data: {
          status: 'RESOLVED',
          supportAgentId: adminId,
          resolutionAction: 'DELIVERY_RETRY',
          resolutionNote: 'Se programó un nuevo intento de entrega',
          resolvedAt: new Date(),
        },
      });
    });
    return this.shipmentResult(shipmentId, viaWarehouse ? 'El envío vuelve al depósito y saldrá en la próxima ruta de entrega' : 'Reintento de entrega programado');
  }

  /**
   * Devolución a la tienda tras una falla. Las órdenes siguen DISPUTED: el
   * admin decide el reembolso con PATCH /admin/orders/:id/resolve-dispute.
   */
  async returnToStore(shipmentId: string) {
    const shipment = await this.prisma.shipment.findUnique({ where: { id: shipmentId } });
    if (!shipment) throw new NotFoundException('Envío no encontrado');
    assertTransition(shipment.status, DeliveryStatus.RETURNED_TO_STORE, 'ADMIN', shipment.isIntercity);
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.shipment.updateMany({
        where: { id: shipmentId, status: DeliveryStatus.FAILED_DELIVERY },
        data: { status: DeliveryStatus.RETURNED_TO_STORE },
      });
      if (res.count === 0) throw new BadRequestException('El estado del envío cambió concurrentemente');
      await tx.orderTicket.updateMany({
        where: { shipmentId, deliveryStatus: DeliveryStatus.FAILED_DELIVERY },
        data: { deliveryStatus: DeliveryStatus.RETURNED_TO_STORE },
      });
    });
    return this.shipmentResult(shipmentId, 'Envío marcado como devuelto a la tienda. Resuelve la disputa de cada orden.');
  }

  /**
   * Reporte para liquidar a los repartidores fuera de la app: envíos
   * entregados en el rango, agrupados por repartidor (origen y destino).
   */
  async report(from: string, to: string) {
    const start = new Date(from);
    const end = new Date(to);
    end.setHours(23, 59, 59, 999);
    if (isNaN(start.getTime()) || isNaN(end.getTime()) || start > end) {
      throw new BadRequestException('Rango de fechas inválido');
    }

    const shipments = await this.prisma.shipment.findMany({
      where: { status: DeliveryStatus.DELIVERED, deliveredAt: { gte: start, lte: end } },
      select: {
        id: true,
        isIntercity: true,
        originCity: true,
        destCity: true,
        deliveredAt: true,
        deliveryType: true,
        deliveryFee: true,
        intercityFee: true,
        pickupDeliveryId: true,
        dropoffDeliveryId: true,
      },
      orderBy: { deliveredAt: 'asc' },
    });

    type RiderRow = {
      deliveryProfileId: string;
      pickups: number;
      dropoffs: number;
      shipments: string[];
      collectedFees: Prisma.Decimal;
      priorityDeliveries: number;
      priorityFees: Prisma.Decimal;
    };
    const riders = new Map<string, RiderRow>();
    const bump = (id: string | null, kind: 'pickups' | 'dropoffs', s: (typeof shipments)[number]) => {
      if (!id) return;
      const r = riders.get(id) ?? {
        deliveryProfileId: id,
        pickups: 0,
        dropoffs: 0,
        shipments: [],
        collectedFees: new Prisma.Decimal(0),
        priorityDeliveries: 0,
        priorityFees: new Prisma.Decimal(0),
      };
      r[kind] += 1;
      if (!r.shipments.includes(s.id)) {
        r.shipments.push(s.id);
        r.collectedFees = r.collectedFees.add(s.deliveryFee).add(s.intercityFee);
        if (s.deliveryType === DeliveryType.PRIORITY) {
          r.priorityDeliveries += 1;
          r.priorityFees = r.priorityFees.add(s.deliveryFee);
        }
      }
      riders.set(id, r);
    };
    for (const s of shipments) {
      bump(s.pickupDeliveryId, 'pickups', s);
      if (s.dropoffDeliveryId !== s.pickupDeliveryId) bump(s.dropoffDeliveryId, 'dropoffs', s);
      else if (s.dropoffDeliveryId) riders.get(s.dropoffDeliveryId)!.dropoffs += 1;
    }

    const profiles = await this.prisma.deliveryProfile.findMany({
      where: { id: { in: [...riders.keys()] } },
      select: RIDER_SELECT,
    });

    const items = [...riders.values()]
      .map((r) => ({
        ...r,
        deliveries: r.shipments.length,
        collectedFees: r.collectedFees.toDecimalPlaces(2),
        priorityFees: r.priorityFees.toDecimalPlaces(2),
        rider: adminRider(profiles.find((p) => p.id === r.deliveryProfileId) ?? null),
      }))
      .sort((a, b) => b.deliveries - a.deliveries);
    // Totales sobre los envíos (no por repartidor: un interciudad con repartidor
    // de origen y de destino aparece en los dos, pero se cobró una sola vez).
    const priority = shipments.filter((s) => s.deliveryType === DeliveryType.PRIORITY);
    const sumFees = (list: typeof shipments) =>
      list.reduce((acc, s) => acc.add(s.deliveryFee).add(s.intercityFee), new Prisma.Decimal(0)).toDecimalPlaces(2);
    return {
      from: start,
      to: end,
      totalShipments: shipments.length,
      totalFees: sumFees(shipments),
      byDeliveryType: {
        STANDARD: { shipments: shipments.length - priority.length, fees: sumFees(shipments.filter((s) => s.deliveryType !== DeliveryType.PRIORITY)) },
        PRIORITY: { shipments: priority.length, fees: sumFees(priority) },
      },
      items,
    };
  }
}
