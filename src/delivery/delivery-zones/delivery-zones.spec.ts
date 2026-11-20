import { ConflictException } from '@nestjs/common';
import { contrastText, loadActiveZone, normalizeColor, normalizeZoneCode } from './zone.util';
import { DeliveryZonesService } from './delivery-zones.service';

describe('zonas de reparto (util)', () => {
  it('normaliza el color y rechaza formatos inválidos', () => {
    expect(normalizeColor('e53935')).toBe('#E53935');
    expect(normalizeColor(' #1e88e5 ')).toBe('#1E88E5');
    expect(() => normalizeColor('rojo')).toThrow('#RRGGBB');
    expect(() => normalizeColor('#FFF')).toThrow('#RRGGBB');
  });

  it('texto legible sobre el color de la zona', () => {
    expect(contrastText('#FFEB3B')).toBe('#000000'); // amarillo → negro
    expect(contrastText('#1E88E5')).toBe('#000000');
    expect(contrastText('#0D47A1')).toBe('#FFFFFF'); // azul oscuro → blanco
    expect(contrastText('#000000')).toBe('#FFFFFF');
  });

  it('código corto en mayúsculas sin tildes', () => {
    expect(normalizeZoneCode('sop')).toBe('SOP');
    expect(normalizeZoneCode('Sáte 1')).toBe('SATE1');
    expect(() => normalizeZoneCode('')).toThrow();
    expect(() => normalizeZoneCode('DEMASIADO')).toThrow('1 a 6');
  });

  it('una zona inactiva no se puede elegir', async () => {
    const db = { deliveryZone: { findUnique: jest.fn().mockResolvedValue({ id: 'z', isActive: false }) } };
    await expect(loadActiveZone(db, 'z')).rejects.toThrow('Zona de reparto no encontrada o inactiva');
    db.deliveryZone.findUnique.mockResolvedValue(null);
    await expect(loadActiveZone(db, 'z')).rejects.toThrow('Zona de reparto no encontrada o inactiva');
  });
});

describe('DeliveryZonesService', () => {
  let prisma: any;
  let service: DeliveryZonesService;

  beforeEach(() => {
    prisma = {
      deliveryZone: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn(),
        create: jest.fn().mockImplementation(({ data }: any) => ({ id: 'z1', ...data })),
        update: jest.fn().mockImplementation(({ data }: any) => ({ id: 'z1', ...data })),
      },
      shipment: { count: jest.fn().mockResolvedValue(0) },
      buyerAddress: { updateMany: jest.fn() },
      sellerProfile: { updateMany: jest.fn() },
    };
    service = new DeliveryZonesService(prisma);
  });

  it('crea la zona en el área de reparto de su ciudad (La Paz y El Alto comparten área)', async () => {
    const z: any = await service.create({ department: 'LA_PAZ' as any, city: 'El Alto', name: 'Ciudad Satélite', code: 'sat', color: '8e24aa' });
    expect(prisma.deliveryZone.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ city: 'El Alto', area: 'LA_PAZ:la paz el alto', code: 'SAT', color: '#8E24AA' }),
    });
    expect(z.textColor).toBe('#FFFFFF');
  });

  it('el color no se repite entre las zonas activas del área', async () => {
    prisma.deliveryZone.findFirst.mockResolvedValue({ name: 'Sopocachi' });
    await expect(service.create({ department: 'LA_PAZ' as any, city: 'La Paz', name: 'Centro', code: 'CEN', color: '#1E88E5' })).rejects.toThrow(ConflictException);
    expect(prisma.deliveryZone.create).not.toHaveBeenCalled();
  });

  it('cambiar la ciudad de una zona actualiza las direcciones y tiendas que la usan', async () => {
    prisma.deliveryZone.findUnique.mockResolvedValue({ id: 'z1', department: 'LA_PAZ', city: 'La Paz', area: 'LA_PAZ:la paz el alto', color: '#E53935', isActive: true });
    await service.update('z1', { city: 'El Alto' });
    expect(prisma.buyerAddress.updateMany).toHaveBeenCalledWith({ where: { zoneId: 'z1' }, data: { department: 'LA_PAZ', city: 'El Alto' } });
    expect(prisma.sellerProfile.updateMany).toHaveBeenCalledWith({ where: { pickupZoneId: 'z1' }, data: { department: 'LA_PAZ', city: 'El Alto' } });
  });

  it('no se mueve a otra área una zona con envíos en curso', async () => {
    prisma.deliveryZone.findUnique.mockResolvedValue({ id: 'z1', department: 'LA_PAZ', city: 'La Paz', area: 'LA_PAZ:la paz el alto', color: '#E53935', isActive: true });
    prisma.shipment.count.mockResolvedValue(2);
    await expect(service.update('z1', { department: 'SANTA_CRUZ' as any, city: 'Santa Cruz' })).rejects.toThrow('envíos en curso');
  });
});
