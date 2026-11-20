import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { DeliveryPricingService } from './delivery-pricing.service';
import { PrismaService } from '../prisma/prisma.service';

describe('DeliveryPricingService (tarifas fijas del admin)', () => {
  let service: DeliveryPricingService;
  let prisma: any;

  const rate = (department: string | null, city: string | null, fee: string, priorityFee: string | null = null) => ({
    department,
    city,
    fee: new Prisma.Decimal(fee),
    priorityFee: priorityFee == null ? null : new Prisma.Decimal(priorityFee),
    isActive: true,
  });

  beforeEach(async () => {
    // Turno de motos en curso todo el día, todos los días, con una moto activa
    const motos = { type: 'PRIORITY', weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '00:00', endTime: '23:59', riders: [{ deliveryProfile: { id: 'm1', userId: 'u-m1', riderType: 'PRIORITY', isActive: true, isVerified: true, deletedAt: null } }] };
    prisma = {
      deliveryRate: { findMany: jest.fn() },
      intercityRate: { findUnique: jest.fn() },
      deliveryShift: { findMany: jest.fn().mockResolvedValue([motos]) },
      shipment: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const module = await Test.createTestingModule({
      providers: [DeliveryPricingService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = module.get(DeliveryPricingService);
  });

  it('elige la tarifa más específica: ciudad > departamento > general', async () => {
    prisma.deliveryRate.findMany.mockResolvedValue([rate(null, null, '20'), rate('LA_PAZ', null, '15'), rate('LA_PAZ', 'El Alto', '12')]);
    expect((await service.getDeliveryFee({ department: 'LA_PAZ' as any, city: 'el alto' })).toString()).toBe('12');
    expect((await service.getDeliveryFee({ department: 'LA_PAZ' as any, city: 'La Paz' })).toString()).toBe('15');

    prisma.deliveryRate.findMany.mockResolvedValue([rate(null, null, '20')]);
    expect((await service.getDeliveryFee({ department: 'ORURO' as any, city: 'Oruro' })).toString()).toBe('20');
  });

  it('sin ninguna tarifa configurada rechaza', async () => {
    prisma.deliveryRate.findMany.mockResolvedValue([]);
    await expect(service.getDeliveryFee({ department: 'LA_PAZ' as any, city: 'La Paz' })).rejects.toThrow('No hay una tarifa de delivery configurada');
  });

  it('local: solo el costo fijo', async () => {
    prisma.deliveryRate.findMany.mockResolvedValue([rate('LA_PAZ', null, '15')]);
    const q = await service.quote({ department: 'LA_PAZ' as any, city: 'La Paz' }, { department: 'LA_PAZ' as any, city: ' la paz' });
    expect(q.isIntercity).toBe(false);
    expect(q.total.toString()).toBe('15');
    expect(prisma.intercityRate.findUnique).not.toHaveBeenCalled();
  });

  it('La Paz ↔ El Alto (misma área metropolitana) es local: no pide tarifa interciudad', async () => {
    prisma.deliveryRate.findMany.mockResolvedValue([rate('LA_PAZ', null, '15'), rate('LA_PAZ', 'El Alto', '12')]);
    const q = await service.quote({ department: 'LA_PAZ' as any, city: 'La Paz' }, { department: 'LA_PAZ' as any, city: 'El Alto' });
    expect(q.isIntercity).toBe(false);
    expect(q.total.toString()).toBe('15');
    expect(prisma.intercityRate.findUnique).not.toHaveBeenCalled();
  });

  it('variantes del nombre de la ciudad no generan un falso interciudad', () => {
    expect(service.isIntercity({ department: 'SANTA_CRUZ' as any, city: 'Sta. Cruz' }, { department: 'SANTA_CRUZ' as any, city: 'Santa Cruz de la Sierra' })).toBe(false);
    expect(service.isIntercity({ department: 'COCHABAMBA' as any, city: 'Sacaba' }, { department: 'COCHABAMBA' as any, city: 'cbba' })).toBe(false);
    expect(service.isIntercity({ department: 'SANTA_CRUZ' as any, city: 'Santa Cruz' }, { department: 'SANTA_CRUZ' as any, city: 'Montero' })).toBe(true);
  });

  it('interciudad: costo fijo de origen + envío + delivery extra', async () => {
    prisma.deliveryRate.findMany.mockResolvedValue([rate('COCHABAMBA', null, '15')]);
    prisma.intercityRate.findUnique.mockResolvedValue({ isActive: true, shippingFee: new Prisma.Decimal('25'), extraDeliveryFee: new Prisma.Decimal('10'), estimatedDays: 2 });

    const q = await service.quote({ department: 'COCHABAMBA' as any, city: 'Cochabamba' }, { department: 'LA_PAZ' as any, city: 'La Paz' });

    expect(q.isIntercity).toBe(true);
    expect(q.deliveryFee.toString()).toBe('15');
    expect(q.intercityFee.toString()).toBe('35');
    expect(q.total.toString()).toBe('50');
    expect(q.estimatedDays).toBe(2);
  });

  it('misma provincia pero otra ciudad también es interciudad', async () => {
    expect(service.isIntercity({ department: 'SANTA_CRUZ' as any, city: 'Santa Cruz' }, { department: 'SANTA_CRUZ' as any, city: 'Montero' })).toBe(true);
  });

  describe('delivery prioritario', () => {
    it('usa priorityFee de la misma tarifa que el normal (ciudad > departamento > general)', async () => {
      prisma.deliveryRate.findMany.mockResolvedValue([
        rate(null, null, '20', '35'),
        rate('LA_PAZ', null, '15', '25'),
        rate('LA_PAZ', 'El Alto', '12', '20'),
      ]);
      expect((await service.getDeliveryFee({ department: 'LA_PAZ' as any, city: 'El Alto' }, 'PRIORITY')).toString()).toBe('20');
      expect((await service.getDeliveryFee({ department: 'LA_PAZ' as any, city: 'La Paz' }, 'PRIORITY')).toString()).toBe('25');
      expect((await service.getDeliveryFee({ department: 'LA_PAZ' as any, city: 'La Paz' }, 'STANDARD')).toString()).toBe('15');
      prisma.deliveryRate.findMany.mockResolvedValue([rate(null, null, '20', '35')]);
      expect((await service.getDeliveryFee({ department: 'ORURO' as any, city: 'Oruro' }, 'PRIORITY')).toString()).toBe('35');
    });

    it('se cotiza aparte del normal: el total es la tarifa prioritaria, no un recargo', async () => {
      prisma.deliveryRate.findMany.mockResolvedValue([rate('LA_PAZ', null, '10', '18')]);
      const q = await service.quote({ department: 'LA_PAZ' as any, city: 'La Paz' }, { department: 'LA_PAZ' as any, city: 'El Alto' }, 'PRIORITY');
      expect(q.deliveryType).toBe('PRIORITY');
      expect(q.isIntercity).toBe(false);
      expect(q.deliveryFee.toString()).toBe('18');
      expect(q.intercityFee.toString()).toBe('0');
      expect(q.total.toString()).toBe('18');
    });

    it('sin priorityFee en la tarifa que aplica, no hay prioritario (aunque la general lo tenga)', async () => {
      prisma.deliveryRate.findMany.mockResolvedValue([rate(null, null, '20', '35'), rate('LA_PAZ', 'La Paz', '12')]);
      await expect(
        service.quote({ department: 'LA_PAZ' as any, city: 'La Paz' }, { department: 'LA_PAZ' as any, city: 'La Paz' }, 'PRIORITY'),
      ).rejects.toThrow('El delivery prioritario no está disponible en esta ciudad');
    });

    it('sin motos en turno ahora no se ofrece el prioritario', async () => {
      prisma.deliveryRate.findMany.mockResolvedValue([rate('LA_PAZ', null, '10', '18')]);
      prisma.deliveryShift.findMany.mockResolvedValue([]);
      await expect(
        service.quote({ department: 'LA_PAZ' as any, city: 'La Paz', zoneId: 'z-sop' }, { department: 'LA_PAZ' as any, city: 'La Paz' }, 'PRIORITY'),
      ).rejects.toThrow('Ahora no hay motos de delivery prioritario en turno en esta zona');
      // busca turnos de la ciudad que cubran la zona de la tienda
      expect(prisma.deliveryShift.findMany.mock.calls[0][0].where).toEqual(
        expect.objectContaining({ type: 'PRIORITY', area: 'LA_PAZ:la paz el alto', OR: [{ zoneId: null }, { zoneId: 'z-sop' }] }),
      );
    });

    it('un turno de motos sin repartidores activos no cuenta', async () => {
      prisma.deliveryRate.findMany.mockResolvedValue([rate('LA_PAZ', null, '10', '18')]);
      prisma.deliveryShift.findMany.mockResolvedValue([{ weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '00:00', endTime: '23:59', riders: [{ deliveryProfile: { isActive: false, isVerified: true, deletedAt: null } }] }]);
      await expect(
        service.quote({ department: 'LA_PAZ' as any, city: 'La Paz' }, { department: 'LA_PAZ' as any, city: 'La Paz' }, 'PRIORITY'),
      ).rejects.toThrow('Ahora no hay motos');
    });

    it('con motos en turno pero todas ocupadas no se ofrece el prioritario (BT2)', async () => {
      prisma.deliveryRate.findMany.mockResolvedValue([rate('LA_PAZ', null, '10', '18')]);
      prisma.shipment.findMany.mockResolvedValue([{ pickupDeliveryId: 'm1' }]);
      await expect(
        service.quote({ department: 'LA_PAZ' as any, city: 'La Paz' }, { department: 'LA_PAZ' as any, city: 'La Paz' }, 'PRIORITY'),
      ).rejects.toThrow('Todas las motos de delivery prioritario están ocupadas');
      // ocupada = prioritario en curso con actividad reciente (no uno olvidado de ayer)
      const where = prisma.shipment.findMany.mock.calls[0][0].where;
      expect(where).toEqual(expect.objectContaining({ deliveryType: 'PRIORITY', pickupDeliveryId: { in: ['m1'] } }));
      expect(where.OR).toHaveLength(4);
    });

    it('interciudad no admite prioritario (ni consulta tarifas)', async () => {
      await expect(
        service.quote({ department: 'COCHABAMBA' as any, city: 'Cochabamba' }, { department: 'LA_PAZ' as any, city: 'La Paz' }, 'PRIORITY'),
      ).rejects.toThrow('solo está disponible para envíos dentro de la misma ciudad');
      expect(prisma.deliveryRate.findMany).not.toHaveBeenCalled();
      expect(prisma.intercityRate.findUnique).not.toHaveBeenCalled();
    });

    it('por defecto la cotización es STANDARD', async () => {
      prisma.deliveryRate.findMany.mockResolvedValue([rate('LA_PAZ', null, '10', '18')]);
      const q = await service.quote({ department: 'LA_PAZ' as any, city: 'La Paz' }, { department: 'LA_PAZ' as any, city: 'La Paz' });
      expect(q.deliveryType).toBe('STANDARD');
      expect(q.total.toString()).toBe('10');
    });
  });

  it('ruta interciudad desactivada o inexistente rechaza', async () => {
    prisma.deliveryRate.findMany.mockResolvedValue([rate(null, null, '15')]);
    prisma.intercityRate.findUnique.mockResolvedValue({ isActive: false });
    await expect(
      service.quote({ department: 'TARIJA' as any, city: 'Tarija' }, { department: 'PANDO' as any, city: 'Cobija' }),
    ).rejects.toThrow('No hay envíos disponibles entre estas ciudades');
  });
});
