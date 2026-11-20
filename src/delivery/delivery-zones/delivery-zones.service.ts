import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { canonicalCity, zoneKey } from '../zones';
import { AdminListZonesQueryDto, CreateDeliveryZoneDto, ListZonesQueryDto, UpdateDeliveryZoneDto } from './delivery-zones.dto';
import { contrastText, normalizeColor, normalizeZoneCode } from './zone.util';

/**
 * Zonas de reparto que escribe el admin, cada una con su color:
 * - El comprador (dirección de entrega) y la tienda (recojo) eligen su zona y
 *   marcan el pin; ya no se guarda una dirección escrita.
 * - El color y el código de la zona de destino van en la etiqueta QR del
 *   paquete y en el estante del depósito.
 * - El ruteo agrupa las paradas por zona.
 * Una zona pertenece a una ciudad; su `area` (zones.ts) decide el depósito.
 */
@Injectable()
export class DeliveryZonesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Forma pública: `lat`/`lng`/`radiusM` para centrar el mapa. Si el admin no
   * los cargó se usa el promedio de los pines de direcciones y tiendas de la
   * zona (`centerSource: 'PINS'`); sin pines quedan en null.
   */
  private shape<T extends { id?: string; color: string; centerLat?: Prisma.Decimal | null; centerLng?: Prisma.Decimal | null; radiusM?: number | null }>(
    z: T,
    pins?: Map<string, { lat: number; lng: number }>,
  ) {
    const { centerLat, centerLng, ...rest } = z;
    const own = centerLat != null && centerLng != null ? { lat: Number(centerLat), lng: Number(centerLng) } : null;
    const fromPins = !own && z.id ? pins?.get(z.id) ?? null : null;
    const center = own ?? fromPins;
    return {
      ...rest,
      textColor: contrastText(z.color),
      lat: center?.lat ?? null,
      lng: center?.lng ?? null,
      radiusM: z.radiusM ?? null,
      centerSource: own ? ('ADMIN' as const) : fromPins ? ('PINS' as const) : null,
    };
  }

  /** Promedio de los pines (direcciones + puntos de recojo) por zona, en dos consultas. */
  private async pinCenters(zoneIds: string[]): Promise<Map<string, { lat: number; lng: number }>> {
    const out = new Map<string, { lat: number; lng: number }>();
    if (!zoneIds.length) return out;
    try {
      const [addr, stores] = await Promise.all([
        this.prisma.buyerAddress.groupBy({
          by: ['zoneId'],
          where: { zoneId: { in: zoneIds }, deletedAt: null, lat: { not: null }, lng: { not: null } },
          _avg: { lat: true, lng: true },
          _count: { _all: true },
        }),
        this.prisma.sellerProfile.groupBy({
          by: ['pickupZoneId'],
          where: { pickupZoneId: { in: zoneIds }, pickupLat: { not: null }, pickupLng: { not: null } },
          _avg: { pickupLat: true, pickupLng: true },
          _count: { _all: true },
        }),
      ]);
      const acc = new Map<string, { lat: number; lng: number; n: number }>();
      const add = (id: string | null, lat: any, lng: any, n: number) => {
        if (!id || lat == null || lng == null || !n) return;
        const cur = acc.get(id) ?? { lat: 0, lng: 0, n: 0 };
        acc.set(id, { lat: cur.lat + Number(lat) * n, lng: cur.lng + Number(lng) * n, n: cur.n + n });
      };
      for (const a of addr as any[]) add(a.zoneId, a._avg.lat, a._avg.lng, a._count._all);
      for (const st of stores as any[]) add(st.pickupZoneId, st._avg.pickupLat, st._avg.pickupLng, st._count._all);
      for (const [id, v] of acc) out.set(id, { lat: Math.round((v.lat / v.n) * 1e6) / 1e6, lng: Math.round((v.lng / v.n) * 1e6) / 1e6 });
    } catch {
      // sin centro calculado el front usa su tabla propia
    }
    return out;
  }

  /** Zonas activas para elegir (comprador / tienda). */
  async listPublic(q: ListZonesQueryDto) {
    const rows = await this.prisma.deliveryZone.findMany({
      where: {
        isActive: true,
        ...(q.department ? { department: q.department } : {}),
        ...(q.city ? { city: canonicalCity(q.city) } : {}),
      },
      orderBy: [{ department: 'asc' }, { city: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, department: true, city: true, area: true, name: true, code: true, color: true, sortOrder: true, centerLat: true, centerLng: true, radiusM: true },
    });
    const pins = await this.pinCenters(rows.filter((z) => z.centerLat == null || z.centerLng == null).map((z) => z.id));
    return rows.map((z) => this.shape(z, pins));
  }

  async adminList(q: AdminListZonesQueryDto) {
    const rows = await this.prisma.deliveryZone.findMany({
      where: {
        ...(q.includeInactive ? {} : { isActive: true }),
        ...(q.department ? { department: q.department } : {}),
        ...(q.city ? { city: canonicalCity(q.city) } : {}),
      },
      orderBy: [{ department: 'asc' }, { city: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { addresses: { where: { deletedAt: null } }, stores: true } } },
    });
    const pins = await this.pinCenters(rows.filter((z) => z.centerLat == null || z.centerLng == null).map((z) => z.id));
    return rows.map((z) => this.shape(z, pins));
  }

  async get(id: string) {
    const z = await this.prisma.deliveryZone.findUnique({ where: { id } });
    if (!z) throw new NotFoundException('Zona no encontrada');
    return this.shape(z);
  }

  /** El color identifica la zona en el depósito: no se repite entre las zonas activas del área. */
  private async assertColorFree(area: string, color: string, exceptId?: string) {
    const clash = await this.prisma.deliveryZone.findFirst({
      where: { area, color, isActive: true, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { name: true },
    });
    if (clash) throw new ConflictException(`El color ${color} ya lo usa la zona ${clash.name}`);
  }

  private conflict(err: any): never {
    if (err?.code === 'P2002') throw new ConflictException('Ya existe una zona con ese nombre o código en esta ciudad/área');
    throw err;
  }

  async create(dto: CreateDeliveryZoneDto) {
    const city = canonicalCity(dto.city);
    const area = zoneKey(dto.department, city);
    const color = normalizeColor(dto.color);
    const code = normalizeZoneCode(dto.code);
    await this.assertColorFree(area, color);
    try {
      const z = await this.prisma.deliveryZone.create({
        data: {
          department: dto.department, city, area, name: dto.name, code, color, sortOrder: dto.sortOrder ?? 0,
          centerLat: dto.lat ?? null, centerLng: dto.lng ?? null, radiusM: dto.radiusM ?? null,
        },
      });
      return this.shape(z);
    } catch (err) {
      this.conflict(err);
    }
  }

  async update(id: string, dto: UpdateDeliveryZoneDto) {
    const current = await this.prisma.deliveryZone.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Zona no encontrada');
    const department = dto.department ?? current.department;
    const city = dto.city ? canonicalCity(dto.city) : current.city;
    const area = zoneKey(department, city);
    if (area !== current.area) {
      const used = await this.prisma.shipment.count({ where: { dropoffZoneId: id, status: { notIn: ['DELIVERED', 'RETURNED_TO_STORE'] }, paymentIntent: { paidAt: { not: null } } } });
      if (used) throw new BadRequestException('La zona tiene envíos en curso: no se puede mover a otra ciudad');
    }
    const color = dto.color ? normalizeColor(dto.color) : current.color;
    const isActive = dto.isActive ?? current.isActive;
    if (isActive && (color !== current.color || area !== current.area || !current.isActive)) await this.assertColorFree(area, color, id);
    const data: Prisma.DeliveryZoneUpdateInput = {
      department,
      city,
      area,
      color,
      isActive,
      ...(dto.name ? { name: dto.name } : {}),
      ...(dto.code ? { code: normalizeZoneCode(dto.code) } : {}),
      ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      ...(dto.lat !== undefined ? { centerLat: dto.lat } : {}),
      ...(dto.lng !== undefined ? { centerLng: dto.lng } : {}),
      ...(dto.radiusM !== undefined ? { radiusM: dto.radiusM } : {}),
    };
    try {
      const z = await this.prisma.deliveryZone.update({ where: { id }, data });
      // Las direcciones y tiendas copian departamento y ciudad de la zona
      if (department !== current.department || city !== current.city) {
        await this.prisma.buyerAddress.updateMany({ where: { zoneId: id }, data: { department, city } });
        await this.prisma.sellerProfile.updateMany({ where: { pickupZoneId: id }, data: { department, city } });
      }
      return this.shape(z);
    } catch (err) {
      this.conflict(err);
    }
  }

  /** Baja lógica: deja de ofrecerse. Lo ya pagado sigue con su zona. */
  async deactivate(id: string) {
    await this.get(id);
    await this.prisma.deliveryZone.update({ where: { id }, data: { isActive: false } });
    return { message: 'Zona desactivada. Las direcciones y tiendas que la usan deberán elegir otra zona.' };
  }
}
