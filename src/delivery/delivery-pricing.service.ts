import { BadRequestException, Injectable } from '@nestjs/common';
import { BolivianDepartment, DeliveryType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { cityKey, zoneKey } from './zones';
import { priorityAvailability } from './shifts/shift-queries';

export interface RoutePoint {
  department: BolivianDepartment;
  city: string;
  /** Zona de recojo de la tienda (para ver si hay motos prioritarias en turno en esa zona) */
  zoneId?: string | null;
}

export interface DeliveryQuote {
  deliveryType: DeliveryType;
  isIntercity: boolean;
  /** Costo de delivery (recojo + entrega local): tarifa normal o prioritaria según deliveryType. */
  deliveryFee: Prisma.Decimal;
  /** Solo interciudad: envío entre ciudades + delivery extra en destino. */
  intercityFee: Prisma.Decimal;
  estimatedDays: number;
  total: Prisma.Decimal;
}

export const MSG_NO_DELIVERY_RATE = 'No hay una tarifa de delivery configurada para esta ciudad';
export const MSG_NO_INTERCITY_RATE = 'No hay envíos disponibles entre estas ciudades';
export const MSG_PRIORITY_NOT_AVAILABLE = 'El delivery prioritario no está disponible en esta ciudad';
export const MSG_PRIORITY_INTERCITY = 'El delivery prioritario solo está disponible para envíos dentro de la misma ciudad';
export const MSG_PRIORITY_NO_SHIFT = 'Ahora no hay motos de delivery prioritario en turno en esta zona';
export const MSG_PRIORITY_ALL_BUSY = 'Todas las motos de delivery prioritario están ocupadas en este momento. Prueba en unos minutos o elige el envío estándar';

/**
 * Cotiza el envío de un Shipment con las tarifas que define el admin:
 * - Local (misma zona de reparto, ver zones.ts): DeliveryRate.fee de la ciudad
 *   de origen (costo fijo por envío, sin importar cuántas tiendas).
 * - Interciudad: DeliveryRate.fee (origen) + IntercityRate.shippingFee + IntercityRate.extraDeliveryFee.
 * - Ciudad sin delivery (19-11): DeliveryRate.fee (origen) + IntercityRate.shippingFee (recoge en la transportadora).
 * Tarifas del lanzamiento: delivery 15 Bs y prioritario 30 Bs (prisma/sql/2026-11-19-lanzamiento-datos.sql).
 * - Prioritario (solo local): DeliveryRate.priorityFee de la MISMA tarifa que
 *   aplica al delivery normal (ciudad → departamento → general). Se calcula
 *   aparte del normal; si esa tarifa no tiene priorityFee, no hay prioritario.
 */
@Injectable()
export class DeliveryPricingService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Interciudad = zonas de reparto distintas. Las ciudades de una misma área
   * metropolitana (La Paz y El Alto, Cochabamba y Sacaba…) son un envío local.
   */
  isIntercity(origin: RoutePoint, dest: RoutePoint): boolean {
    return zoneKey(origin.department, origin.city) !== zoneKey(dest.department, dest.city);
  }

  /** Tarifa más específica: ciudad → departamento → general. */
  private async findRate(point: RoutePoint) {
    const rates = await this.prisma.deliveryRate.findMany({
      where: {
        isActive: true,
        OR: [{ department: point.department }, { department: null }],
      },
    });
    const city = cityKey(point.city);
    const byCity = rates.find((r) => r.department === point.department && r.city && cityKey(r.city) === city);
    const byDept = rates.find((r) => r.department === point.department && !r.city);
    const general = rates.find((r) => !r.department && !r.city);
    const rate = byCity ?? byDept ?? general;
    if (!rate) throw new BadRequestException(MSG_NO_DELIVERY_RATE);
    return rate;
  }

  /** Costo de delivery de la ciudad de origen según el tipo (normal o prioritario). */
  async getDeliveryFee(point: RoutePoint, type: DeliveryType = DeliveryType.STANDARD): Promise<Prisma.Decimal> {
    const rate = await this.findRate(point);
    if (type === DeliveryType.PRIORITY) {
      if (rate.priorityFee == null) throw new BadRequestException(MSG_PRIORITY_NOT_AVAILABLE);
      return new Prisma.Decimal(rate.priorityFee);
    }
    return new Prisma.Decimal(rate.fee);
  }

  /**
   * `carrierPickup` (19-11): ciudad sin delivery. Se cobra el recojo en origen
   * (DeliveryRate.fee) + el envío entre ciudades (IntercityRate.shippingFee),
   * SIN el delivery extra en destino: el comprador lo recoge en la oficina de
   * la transportadora.
   */
  async quote(origin: RoutePoint, dest: RoutePoint, type: DeliveryType = DeliveryType.STANDARD, opts: { carrierPickup?: boolean } = {}): Promise<DeliveryQuote> {
    const isIntercity = this.isIntercity(origin, dest);
    if (isIntercity && type === DeliveryType.PRIORITY) throw new BadRequestException(MSG_PRIORITY_INTERCITY);
    // El prioritario se ofrece solo si AHORA hay una moto libre en turno para
    // la zona de la tienda (BT2 del 05-11: con todas ocupadas, el comprador
    // pagaba Bs 25 por «directo a tu puerta» y esperaba sin plazo)
    if (type === DeliveryType.PRIORITY) {
      const motos = await priorityAvailability(this.prisma, zoneKey(origin.department, origin.city), origin.zoneId || undefined);
      if (!motos.onShift) throw new BadRequestException(MSG_PRIORITY_NO_SHIFT);
      if (!motos.free.length) throw new BadRequestException(MSG_PRIORITY_ALL_BUSY);
    }

    const deliveryFee = await this.getDeliveryFee(origin, type);
    let intercityFee = new Prisma.Decimal(0);
    let estimatedDays = 0;

    if (isIntercity) {
      const route = await this.prisma.intercityRate.findUnique({
        where: {
          originDepartment_destDepartment: {
            originDepartment: origin.department,
            destDepartment: dest.department,
          },
        },
      });
      if (!route || !route.isActive) throw new BadRequestException(MSG_NO_INTERCITY_RATE);
      intercityFee = opts.carrierPickup ? new Prisma.Decimal(route.shippingFee) : new Prisma.Decimal(route.shippingFee).add(route.extraDeliveryFee);
      estimatedDays = route.estimatedDays;
    }

    return {
      deliveryType: type,
      isIntercity,
      deliveryFee,
      intercityFee,
      estimatedDays,
      total: deliveryFee.add(intercityFee),
    };
  }
}
