import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DeliveryStatus, DeliveryType, HandoffMethod, PaymentStatus, RunStatus, RunType, StopStatus, StopType } from '@prisma/client';
import { randomBytes } from 'crypto';
import * as QRCode from 'qrcode';
import { PrismaService } from '../../prisma/prisma.service';
import { getStoreAccess } from '../../common/utils/store-access.util';
import { DeliveryService } from '../delivery.service';
import { RunsService, ACTIVE_RUN_STATUSES } from '../runs/runs.service';
import { WarehousesService } from '../warehouses/warehouses.service';
import { InvalidQrError, decodeHandoff, encodeHandoff, hashJti } from './handoff-crypto';
import { buildLabelSvg } from './label-svg';
import { ZONE_VIEW_SELECT, contrastText } from '../delivery-zones/zone.util';

/** Vida del QR de entrega del comprador (segundos). */
export const DELIVERY_QR_TTL_SECONDS = Number(process.env.DELIVERY_QR_TTL_SECONDS) || 600;

export interface ScanInput {
  code: string;
  lat?: number | null;
  lng?: number | null;
  /** Solo admin/operador con varios depósitos */
  warehouseId?: string;
}

async function qrPng(code: string): Promise<string> {
  return QRCode.toDataURL(code, { errorCorrectionLevel: 'M', margin: 1, width: 320 });
}

/**
 * QR de custodia:
 * - Etiqueta del paquete (la imprime la tienda al dejarlo listo): la escanea el
 *   repartidor al recoger, el depósito al recibir y el repartidor al cargar.
 * - QR de entrega del comprador: dinámico, de un solo uso, vence en 10 min; lo
 *   escanea el repartidor al entregar (el PIN queda de respaldo).
 * Un único endpoint de escaneo decide la acción según quién escanea y el
 * estado del paquete.
 */
@Injectable()
export class HandoffService {
  private readonly logger = new Logger(HandoffService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly delivery: DeliveryService,
    private readonly runs: RunsService,
    private readonly warehouses: WarehousesService,
  ) {}

  /** Etiqueta del paquete (tienda: dueño o encargado). `reprint` invalida la anterior. */
  async label(userId: string, orderId: string, reprint = false) {
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId },
      include: {
        product: { select: { title: true, sellerId: true, seller: { select: { storeName: true } } } },
        shipment: {
          select: {
            id: true,
            deliveryType: true,
            isIntercity: true,
            destCity: true,
            originWarehouse: { select: { code: true, name: true } },
            dropoffZone: { select: ZONE_VIEW_SELECT },
          },
        },
      },
    });
    if (!order || order.deletedAt) throw new NotFoundException('Orden no encontrada');
    const access = await getStoreAccess(this.prisma, userId, order.product.sellerId);
    if (!access) throw new ForbiddenException('No tienes permisos sobre esta orden');
    if (order.paymentStatus !== PaymentStatus.HELD_IN_ESCROW) throw new BadRequestException('La orden no está pagada o está en disputa');

    if (!order.shipmentId || !order.shipment) throw new BadRequestException('La orden no tiene envío por la app');
    const { shipmentId, shipment } = order;
    let version = order.labelVersion;
    if (reprint) {
      const updated = await this.prisma.orderTicket.update({ where: { id: orderId }, data: { labelVersion: { increment: 1 } }, select: { labelVersion: true } });
      version = updated.labelVersion;
    }
    const code = encodeHandoff({ t: 'PKG', o: order.id, s: shipmentId, v: version });
    const zone = shipment.dropoffZone;
    const shortId = order.id.slice(0, 8).toUpperCase();
    const route =
      shipment.deliveryType === DeliveryType.PRIORITY
        ? 'PRIORITARIO · directo al comprador'
        : `Depósito ${shipment.originWarehouse?.code ?? ''}${shipment.isIntercity ? ` → ${shipment.destCity}` : ''}`;
    const labelSvg = await buildLabelSvg({
      code,
      zone,
      shortId,
      lines: [order.product.seller.storeName, `${order.quantity} × ${order.product.title}`, order.size ? `Talla ${order.size}` : '', route].filter(Boolean),
    });
    return {
      orderId: order.id,
      shipmentId,
      labelVersion: version,
      code,
      qrImageBase64: await qrPng(code),
      // Zona de entrega: el color va en la etiqueta y ordena el depósito y el reparto
      zone: zone ? { ...zone, textColor: contrastText(zone.color) } : null,
      // Etiqueta lista para imprimir (SVG 300×440) con la franja del color de la zona
      labelSvg,
      // Texto para imprimir junto al QR (sin datos del comprador)
      print: {
        storeName: order.product.seller.storeName,
        product: order.product.title,
        quantity: order.quantity,
        size: order.size,
        deliveryType: shipment.deliveryType,
        route,
        zoneCode: zone?.code ?? null,
        zoneName: zone?.name ?? null,
        zoneColor: zone?.color ?? null,
        shortId,
      },
    };
  }

  /** QR de entrega del comprador (un solo uso, vence en DELIVERY_QR_TTL_SECONDS). */
  async deliveryQr(userId: string, orderId: string) {
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId },
      include: { buyer: { select: { userId: true } }, shipment: { select: { id: true, status: true } } },
    });
    if (!order || order.deletedAt) throw new NotFoundException('Orden no encontrada');
    if (order.buyer.userId !== userId) throw new ForbiddenException('No tienes permisos');
    if (!order.shipmentId || !order.shipment) throw new BadRequestException('La orden no tiene envío por la app');
    const { shipmentId, shipment } = order;
    if (shipment.status !== DeliveryStatus.IN_TRANSIT) {
      throw new BadRequestException('El QR de entrega se genera cuando tu pedido está en camino');
    }
    const jti = randomBytes(16).toString('base64url');
    const expiresAt = new Date(Date.now() + DELIVERY_QR_TTL_SECONDS * 1000);
    await this.prisma.handoffToken.create({
      data: { jtiHash: hashJti(jti), type: 'DELIVERY', shipmentId, expiresAt, createdById: userId },
    });
    const code = encodeHandoff({ t: 'DLV', s: shipmentId, j: jti, e: expiresAt.getTime() });
    return { shipmentId, code, qrImageBase64: await qrPng(code), expiresAt };
  }

  /** Escaneo de un QR (repartidor u operador del depósito). */
  async scan(userId: string, roles: string[], input: ScanInput) {
    let payload;
    try {
      payload = decodeHandoff(input.code);
    } catch (err) {
      if (err instanceof InvalidQrError) throw new BadRequestException(err.message);
      throw err;
    }
    const coords = { lat: input.lat ?? null, lng: input.lng ?? null };

    if (payload.t === 'DLV') {
      if (payload.e < Date.now()) throw new BadRequestException('El QR de entrega venció: pide al comprador que lo actualice');
      const token = await this.prisma.handoffToken.findUnique({ where: { jtiHash: hashJti(payload.j) } });
      if (!token || token.shipmentId !== payload.s || token.type !== 'DELIVERY') throw new BadRequestException('Código QR inválido o alterado');
      if (token.usedAt) throw new BadRequestException('Este QR de entrega ya se usó');
      if (token.expiresAt < new Date()) throw new BadRequestException('El QR de entrega venció: pide al comprador que lo actualice');
      // Validar repartidor/estado ANTES de consumir el QR
      const profile = await this.runs.riderProfile(userId);
      const shipment = await this.prisma.shipment.findUnique({ where: { id: payload.s }, select: { dropoffDeliveryId: true, status: true } });
      if (!shipment) throw new NotFoundException('Envío no encontrado');
      if (shipment.dropoffDeliveryId !== profile.id) throw new ForbiddenException('Este envío no está asignado a ti');
      if (shipment.status !== DeliveryStatus.IN_TRANSIT) throw new BadRequestException('El envío no está en camino');
      const used = await this.prisma.handoffToken.updateMany({ where: { id: token.id, usedAt: null }, data: { usedAt: new Date(), usedById: userId } });
      if (!used.count) throw new BadRequestException('Este QR de entrega ya se usó');
      try {
        const res = await this.delivery.deliverWithQr(userId, payload.s, coords);
        return { action: 'DELIVERED', ...res };
      } catch (err) {
        // La entrega no se hizo: el QR vuelve a quedar disponible
        await this.prisma.handoffToken.update({ where: { id: token.id }, data: { usedAt: null, usedById: null } }).catch(() => undefined);
        throw err;
      }
    }

    // ---------------- etiqueta de paquete
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: payload.o },
      include: { shipment: true, pickupStop: { include: { run: true } } },
    });
    if (!order?.shipment || order.shipmentId !== payload.s) throw new BadRequestException('Código QR inválido o alterado');
    if (order.labelVersion !== payload.v) throw new BadRequestException('Esta etiqueta fue reemplazada: usa la etiqueta reimpresa');

    if (await this.warehouses.isOperator(userId)) {
      const res = await this.warehouses.receive(userId, roles, order.id, HandoffMethod.QR, coords, input.warehouseId);
      return { action: 'WAREHOUSE_RECEIVED', ...res };
    }

    const profile = await this.runs.riderProfile(userId);
    const shipment = order.shipment;

    // Recojo directo (prioritario o envío viejo sin depósito)
    if (shipment.pickupDeliveryId === profile.id && shipment.status === DeliveryStatus.ASSIGNED) {
      const res = await this.delivery.pickupPriorityOrder(profile, userId, order.id, HandoffMethod.QR, coords);
      return { action: 'STORE_PICKUP', ...res };
    }
    // Recojo estándar dentro de una ruta
    if (order.deliveryStatus === DeliveryStatus.READY_FOR_PICKUP && order.pickupStop?.run.riderId === profile.id) {
      const res = await this.runs.pickupPackage(profile.id, userId, order.id, HandoffMethod.QR, coords);
      return { action: 'STORE_PICKUP', ...res };
    }
    // Carga en el depósito para una ruta de entrega
    if (order.deliveryStatus === DeliveryStatus.AT_WAREHOUSE || order.deliveryStatus === DeliveryStatus.AT_DEST_CITY) {
      const inMyRun = await this.prisma.runStop.count({
        where: {
          shipmentId: shipment.id,
          type: StopType.BUYER_DROPOFF,
          status: { in: [StopStatus.PENDING, StopStatus.ARRIVED] },
          run: { riderId: profile.id, type: RunType.DELIVERY, status: { in: ACTIVE_RUN_STATUSES } },
        },
      });
      if (inMyRun) {
        const res = await this.runs.loadPackage(profile.id, userId, order.id, HandoffMethod.QR, coords);
        return { action: 'LOADED_FOR_DELIVERY', ...res };
      }
    }
    if (order.pickupStop && order.pickupStop.run.status === RunStatus.PLANNED) {
      throw new ForbiddenException('Acepta la ruta antes de recoger sus paquetes');
    }
    throw new ForbiddenException('Este paquete no está asignado a ti en este momento');
  }
}
