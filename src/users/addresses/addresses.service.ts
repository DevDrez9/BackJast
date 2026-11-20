import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { loadActiveZone, ZONE_VIEW_SELECT, contrastText } from '../../delivery/delivery-zones/zone.util';
import { parseReceptionWindow } from '../../delivery/warehouses/route-window.util';
import { CreateAddressDto, UpdateAddressDto } from './address.dto';
import { isServedArea, servedAreas } from '../../delivery/coverage.util';
import { zoneKey } from '../../delivery/zones';

const MAX_ADDRESSES = 10;
export const MSG_ADDRESS_NEEDS_ZONE = 'Actualiza esta dirección: elige tu zona y marca tu ubicación en el mapa';
export const MSG_ADDRESS_ZONE_REQUIRED = 'En tu ciudad hay delivery a domicilio: elige tu zona y marca tu ubicación en el mapa';
export const MSG_ADDRESS_CITY_REQUIRED = 'Elige tu zona (ciudades con delivery) o tu departamento y ciudad (envío a la transportadora)';
export const MSG_ADDRESS_PIN_REQUIRED = 'Marca tu ubicación en el mapa';

const ADDRESS_INCLUDE = { zone: { select: ZONE_VIEW_SELECT } } satisfies Prisma.BuyerAddressInclude;

/**
 * Direcciones de entrega guardadas del comprador (las usa el checkout).
 * Sin dirección escrita: zona del admin + pin + referencia + horario en que
 * puede recibir.
 */
@Injectable()
export class AddressesService {
  constructor(private readonly prisma: PrismaService) {}

  private async buyerId(userId: string) {
    const buyer = await this.prisma.buyerProfile.findUnique({ where: { userId } });
    if (!buyer || buyer.deletedAt) throw new BadRequestException('Perfil de comprador no encontrado');
    return buyer.id;
  }

  private shape(a: Prisma.BuyerAddressGetPayload<{ include: typeof ADDRESS_INCLUDE }>, served: Map<string, string>) {
    // 19-11: en una ciudad sin delivery la dirección va sin zona ni pin (se recoge en la transportadora)
    const carrierPickup = !served.has(zoneKey(a.department, a.city));
    return {
      ...a,
      zone: a.zone ? { ...a.zone, textColor: contrastText(a.zone.color) } : null,
      deliveryMode: carrierPickup ? ('CARRIER_PICKUP' as const) : ('HOME' as const),
      // Direcciones viejas (con texto, sin zona ni pin): el front pide completarlas
      needsUpdate: !carrierPickup && (!a.zoneId || a.lat == null || a.lng == null),
    };
  }

  /** Zona + pin en ciudades con delivery; departamento + ciudad (sin pin) en las demás. */
  private async location(dto: { zoneId?: string; department?: CreateAddressDto['department']; city?: string; lat?: number; lng?: number }) {
    if (dto.zoneId) {
      const zone = await loadActiveZone(this.prisma, dto.zoneId);
      if (dto.lat == null || dto.lng == null) throw new BadRequestException(MSG_ADDRESS_PIN_REQUIRED);
      return { zoneId: zone.id, department: zone.department, city: zone.city, lat: dto.lat, lng: dto.lng };
    }
    if (!dto.department || !dto.city) throw new BadRequestException(MSG_ADDRESS_CITY_REQUIRED);
    if (await isServedArea(this.prisma, dto.department, dto.city)) throw new BadRequestException(MSG_ADDRESS_ZONE_REQUIRED);
    return { zoneId: null, department: dto.department, city: dto.city.trim(), lat: null, lng: null };
  }

  private reception(from: string | null | undefined, to: string | null | undefined) {
    try {
      return parseReceptionWindow(from, to);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
  }

  async list(userId: string) {
    const buyerId = await this.buyerId(userId);
    const rows = await this.prisma.buyerAddress.findMany({
      where: { buyerId, deletedAt: null },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
      include: ADDRESS_INCLUDE,
    });
    const served = await servedAreas(this.prisma);
    return rows.map((a) => this.shape(a, served));
  }

  async create(userId: string, dto: CreateAddressDto) {
    const buyerId = await this.buyerId(userId);
    const loc = await this.location(dto);
    const reception = this.reception(dto.receptionFrom, dto.receptionTo);
    const count = await this.prisma.buyerAddress.count({ where: { buyerId, deletedAt: null } });
    if (count >= MAX_ADDRESSES) throw new BadRequestException(`Máximo ${MAX_ADDRESSES} direcciones guardadas`);
    const isDefault = dto.isDefault ?? count === 0;
    const row = await this.prisma.$transaction(async (tx) => {
      if (isDefault) await tx.buyerAddress.updateMany({ where: { buyerId }, data: { isDefault: false } });
      return tx.buyerAddress.create({
        data: {
          buyerId,
          label: dto.label ?? null,
          ...loc,
          reference: dto.reference?.trim() || null,
          phone: dto.phone,
          receptionFrom: reception?.from ?? null,
          receptionTo: reception?.to ?? null,
          isDefault,
        },
        include: ADDRESS_INCLUDE,
      });
    });
    return this.shape(row, await servedAreas(this.prisma));
  }

  async update(userId: string, id: string, dto: UpdateAddressDto) {
    const buyerId = await this.buyerId(userId);
    const current = await this.findOwn(buyerId, id);
    // Cambia la ubicación si llega zona, o departamento/ciudad (pasa a una ciudad sin delivery)
    const movesLocation = dto.zoneId !== undefined || dto.department !== undefined || dto.city !== undefined;
    const loc = movesLocation
      ? await this.location({
          zoneId: dto.zoneId,
          department: dto.department ?? (dto.zoneId ? undefined : current.department),
          city: dto.city ?? (dto.zoneId ? undefined : current.city),
          lat: dto.lat ?? (current.lat == null ? undefined : Number(current.lat)),
          lng: dto.lng ?? (current.lng == null ? undefined : Number(current.lng)),
        })
      : null;
    const touchesReception = dto.receptionFrom !== undefined || dto.receptionTo !== undefined;
    const reception = touchesReception
      ? this.reception(
          dto.receptionFrom !== undefined ? dto.receptionFrom : current.receptionFrom,
          dto.receptionTo !== undefined ? dto.receptionTo : current.receptionTo,
        )
      : undefined;
    const row = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) await tx.buyerAddress.updateMany({ where: { buyerId }, data: { isDefault: false } });
      return tx.buyerAddress.update({
        where: { id },
        data: {
          ...(dto.label !== undefined ? { label: dto.label } : {}),
          ...(loc ?? {}),
          ...(!loc && dto.lat !== undefined ? { lat: dto.lat } : {}),
          ...(!loc && dto.lng !== undefined ? { lng: dto.lng } : {}),
          ...(dto.reference !== undefined ? { reference: dto.reference?.trim() || null } : {}),
          ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
          ...(reception !== undefined ? { receptionFrom: reception?.from ?? null, receptionTo: reception?.to ?? null } : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
        },
        include: ADDRESS_INCLUDE,
      });
    });
    return this.shape(row, await servedAreas(this.prisma));
  }

  async remove(userId: string, id: string) {
    const buyerId = await this.buyerId(userId);
    await this.findOwn(buyerId, id);
    await this.prisma.buyerAddress.update({ where: { id }, data: { deletedAt: new Date(), isDefault: false } });
    return { message: 'Dirección eliminada' };
  }

  private async findOwn(buyerId: string, id: string) {
    const address = await this.prisma.buyerAddress.findUnique({ where: { id } });
    if (!address || address.deletedAt || address.buyerId !== buyerId) throw new NotFoundException('Dirección no encontrada');
    return address;
  }
}
