import { AddressesService, MSG_ADDRESS_NEEDS_ZONE } from './addresses.service';
import { resetCoverageCache } from '../../delivery/coverage.util';

describe('AddressesService (zona + pin, sin dirección escrita)', () => {
  let prisma: any;
  let service: AddressesService;
  const zone = { id: 'z-sop', isActive: true, department: 'LA_PAZ', city: 'La Paz', name: 'Sopocachi', code: 'SOP', color: '#1E88E5' };

  beforeEach(() => {
    resetCoverageCache();
    prisma = {
      // Ciudades con delivery = depósitos activos (19-11)
      warehouse: { findMany: jest.fn().mockResolvedValue([{ zone: 'LA_PAZ:la paz el alto', city: 'La Paz' }]) },
      buyerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 'b1', deletedAt: null }) },
      deliveryZone: { findUnique: jest.fn().mockResolvedValue(zone) },
      buyerAddress: {
        count: jest.fn().mockResolvedValue(0),
        updateMany: jest.fn(),
        create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'a1', ...data, zone })),
        update: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'a1', buyerId: 'b1', zoneId: 'z-sop', lat: 1, lng: 1, ...data, zone })),
        findUnique: jest.fn().mockResolvedValue({ id: 'a1', buyerId: 'b1', deletedAt: null, receptionFrom: '15:00', receptionTo: '18:00' }),
      },
      $transaction: jest.fn().mockImplementation(async (fn: any) => fn(prisma)),
    };
    service = new AddressesService(prisma);
  });

  it('copia departamento y ciudad de la zona y guarda pin, referencia y horario', async () => {
    const a: any = await service.create('u1', { zoneId: 'z-sop', lat: -16.51, lng: -68.12, phone: '70000000', reference: ' portón negro ', receptionFrom: '15:00', receptionTo: '18:00' });
    const data = prisma.buyerAddress.create.mock.calls[0][0].data;
    expect(data).toEqual(expect.objectContaining({ zoneId: 'z-sop', department: 'LA_PAZ', city: 'La Paz', reference: 'portón negro', receptionFrom: '15:00', receptionTo: '18:00', isDefault: true }));
    expect(data).not.toHaveProperty('address');
    expect(a.zone.textColor).toBeDefined();
    expect(a.needsUpdate).toBe(false);
  });

  it('una zona inactiva o inexistente no se puede elegir', async () => {
    prisma.deliveryZone.findUnique.mockResolvedValue({ ...zone, isActive: false });
    await expect(service.create('u1', { zoneId: 'z-sop', lat: 1, lng: 1, phone: '70000000' })).rejects.toThrow('Zona de reparto no encontrada o inactiva');
    expect(prisma.buyerAddress.create).not.toHaveBeenCalled();
  });

  it('valida el horario de recepción', async () => {
    await expect(service.create('u1', { zoneId: 'z-sop', lat: 1, lng: 1, phone: '70000000', receptionFrom: '18:00', receptionTo: '15:00' })).rejects.toThrow('posterior');
    await expect(service.update('u1', 'a1', { receptionTo: '15:30' })).rejects.toThrow('al menos 60 minutos'); // 15:00–15:30
  });

  it('se puede quitar el horario (null = cualquier hora del reparto)', async () => {
    await service.update('u1', 'a1', { receptionFrom: null, receptionTo: null });
    expect(prisma.buyerAddress.update.mock.calls[0][0].data).toEqual(expect.objectContaining({ receptionFrom: null, receptionTo: null }));
  });

  it('marca las direcciones viejas para completarlas', async () => {
    prisma.buyerAddress.findMany = jest.fn().mockResolvedValue([{ id: 'old', department: 'LA_PAZ', city: 'La Paz', zoneId: null, zone: null, lat: null, lng: null }]);
    const [a]: any = await service.list('u1');
    expect(a.needsUpdate).toBe(true);
    expect(MSG_ADDRESS_NEEDS_ZONE).toContain('elige tu zona');
  });

  describe('ciudades sin delivery (19-11): recoge en la transportadora', () => {
    it('se guarda sin zona ni pin, con departamento y ciudad', async () => {
      const a: any = await service.create('u1', { department: 'ORURO' as any, city: 'Oruro', phone: '70000000' });
      const data = prisma.buyerAddress.create.mock.calls[0][0].data;
      expect(data).toEqual(expect.objectContaining({ zoneId: null, department: 'ORURO', city: 'Oruro', lat: null, lng: null }));
      expect(a.deliveryMode).toBe('CARRIER_PICKUP');
      expect(a.needsUpdate).toBe(false);
    });

    it('en una ciudad con delivery la zona es obligatoria', async () => {
      await expect(service.create('u1', { department: 'LA_PAZ' as any, city: 'El Alto', phone: '70000000' })).rejects.toThrow('elige tu zona');
    });

    it('con zona hace falta el pin', async () => {
      await expect(service.create('u1', { zoneId: 'z-sop', phone: '70000000' })).rejects.toThrow('Marca tu ubicación');
    });
  });
});
