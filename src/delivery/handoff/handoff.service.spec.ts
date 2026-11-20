import { Test } from '@nestjs/testing';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { HandoffService } from './handoff.service';
import { decodeHandoff, encodeHandoff, hashJti, loadKeyring } from './handoff-crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { DeliveryService } from '../delivery.service';
import { RunsService } from '../runs/runs.service';
import { WarehousesService } from '../warehouses/warehouses.service';

describe('QR de custodia (AES-256-GCM)', () => {
  const env = { QR_ENCRYPTION_KEYS: 'k2:clave-nueva,k1:clave-vieja', QR_ENCRYPTION_KID: 'k2' } as any;

  it('cifra y descifra; no se puede leer sin la clave', () => {
    const ring = loadKeyring(env);
    const code = encodeHandoff({ t: 'PKG', o: 'o1', s: 's1', v: 1 }, ring);
    expect(code.startsWith('JP1.k2.')).toBe(true);
    expect(code).not.toContain('o1');
    expect(decodeHandoff(code, ring)).toEqual({ t: 'PKG', o: 'o1', s: 's1', v: 1 });
  });

  it('un QR alterado (un solo carácter) se rechaza', () => {
    const ring = loadKeyring(env);
    const code = encodeHandoff({ t: 'DLV', s: 's1', j: 'abc', e: Date.now() + 1000 }, ring);
    const tampered = code.slice(0, -3) + (code.slice(-3, -2) === 'A' ? 'B' : 'A') + code.slice(-2);
    expect(() => decodeHandoff(tampered, ring)).toThrow('Código QR inválido o alterado');
  });

  it('rotación de clave: un QR firmado con la clave vieja sigue valiendo; uno de otra clave no', () => {
    const old = loadKeyring({ QR_ENCRYPTION_KEYS: 'k1:clave-vieja' } as any);
    const code = encodeHandoff({ t: 'PKG', o: 'o1', s: 's1', v: 2 }, old);
    expect(decodeHandoff(code, loadKeyring(env)).t).toBe('PKG');
    const other = loadKeyring({ QR_ENCRYPTION_KEYS: 'k1:otra-clave' } as any);
    expect(() => decodeHandoff(code, other)).toThrow('Código QR inválido o alterado');
  });

  it('textos que no son un QR de la plataforma', () => {
    expect(() => decodeHandoff('hola')).toThrow('Código QR no reconocido');
    expect(() => decodeHandoff('JP1.kx.AAAA')).toThrow('Código QR no reconocido');
  });
});

describe('HandoffService.scan', () => {
  let service: HandoffService;
  let prisma: any;
  let delivery: any;
  let runs: any;
  let warehouses: any;

  const profile = { id: 'r1' };
  const futureQr = (shipmentId = 'sh1', jti = 'jti-1', exp = Date.now() + 600_000) => encodeHandoff({ t: 'DLV', s: shipmentId, j: jti, e: exp });

  beforeEach(async () => {
    prisma = {
      handoffToken: { findUnique: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }), update: jest.fn().mockResolvedValue({}), create: jest.fn() },
      shipment: { findUnique: jest.fn().mockResolvedValue({ dropoffDeliveryId: 'r1', status: 'IN_TRANSIT' }) },
      orderTicket: { findUnique: jest.fn() },
      runStop: { count: jest.fn().mockResolvedValue(0) },
    };
    delivery = { deliverWithQr: jest.fn().mockResolvedValue({ message: 'Entrega confirmada' }), pickupPriorityOrder: jest.fn().mockResolvedValue({ message: 'Orden recogida' }) };
    runs = { riderProfile: jest.fn().mockResolvedValue(profile), pickupPackage: jest.fn().mockResolvedValue({}), loadPackage: jest.fn().mockResolvedValue({}) };
    warehouses = { isOperator: jest.fn().mockResolvedValue(false), receive: jest.fn().mockResolvedValue({ shelfCode: 'LPZ-ABC123' }) };
    const module = await Test.createTestingModule({
      providers: [
        HandoffService,
        { provide: PrismaService, useValue: prisma },
        { provide: DeliveryService, useValue: delivery },
        { provide: RunsService, useValue: runs },
        { provide: WarehousesService, useValue: warehouses },
      ],
    }).compile();
    service = module.get(HandoffService);
  });

  describe('QR de entrega del comprador (libera el escrow a +24 h)', () => {
    const token = (over: any = {}) => ({ id: 't1', jtiHash: hashJti('jti-1'), shipmentId: 'sh1', type: 'DELIVERY', usedAt: null, expiresAt: new Date(Date.now() + 600_000), ...over });

    it('válido: consume el token (una sola vez) y entrega', async () => {
      prisma.handoffToken.findUnique.mockResolvedValue(token());
      const res: any = await service.scan('riderUser', ['DELIVERY'], { code: futureQr(), lat: -16.5, lng: -68.1 });
      expect(prisma.handoffToken.updateMany).toHaveBeenCalledWith({ where: { id: 't1', usedAt: null }, data: expect.objectContaining({ usedById: 'riderUser' }) });
      expect(delivery.deliverWithQr).toHaveBeenCalledWith('riderUser', 'sh1', { lat: -16.5, lng: -68.1 });
      expect(res.action).toBe('DELIVERED');
    });

    it('reusado: rechaza sin entregar', async () => {
      prisma.handoffToken.findUnique.mockResolvedValue(token({ usedAt: new Date() }));
      await expect(service.scan('riderUser', ['DELIVERY'], { code: futureQr() })).rejects.toThrow('Este QR de entrega ya se usó');
      expect(delivery.deliverWithQr).not.toHaveBeenCalled();
    });

    it('dos escaneos simultáneos: solo uno consume el token', async () => {
      prisma.handoffToken.findUnique.mockResolvedValue(token());
      prisma.handoffToken.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
      const results = await Promise.allSettled([
        service.scan('riderUser', ['DELIVERY'], { code: futureQr() }),
        service.scan('riderUser', ['DELIVERY'], { code: futureQr() }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(delivery.deliverWithQr).toHaveBeenCalledTimes(1);
    });

    it('vencido: rechaza (por la fecha del QR y por la del token)', async () => {
      await expect(service.scan('riderUser', ['DELIVERY'], { code: futureQr('sh1', 'jti-1', Date.now() - 1) })).rejects.toThrow('venció');
      prisma.handoffToken.findUnique.mockResolvedValue(token({ expiresAt: new Date(Date.now() - 1000) }));
      await expect(service.scan('riderUser', ['DELIVERY'], { code: futureQr() })).rejects.toThrow('venció');
      expect(delivery.deliverWithQr).not.toHaveBeenCalled();
    });

    it('QR de otro envío (jti válido de otro shipment): rechaza', async () => {
      prisma.handoffToken.findUnique.mockResolvedValue(token({ shipmentId: 'otro' }));
      await expect(service.scan('riderUser', ['DELIVERY'], { code: futureQr() })).rejects.toThrow('Código QR inválido o alterado');
    });

    it('otro repartidor: 403 y el token NO se consume', async () => {
      prisma.handoffToken.findUnique.mockResolvedValue(token());
      prisma.shipment.findUnique.mockResolvedValue({ dropoffDeliveryId: 'otro', status: 'IN_TRANSIT' });
      await expect(service.scan('riderUser', ['DELIVERY'], { code: futureQr() })).rejects.toThrow(ForbiddenException);
      expect(prisma.handoffToken.updateMany).not.toHaveBeenCalled();
    });

    it('si la entrega falla, el token vuelve a quedar disponible', async () => {
      prisma.handoffToken.findUnique.mockResolvedValue(token());
      delivery.deliverWithQr.mockRejectedValue(new BadRequestException('El estado del envío cambió concurrentemente'));
      await expect(service.scan('riderUser', ['DELIVERY'], { code: futureQr() })).rejects.toThrow('cambió concurrentemente');
      expect(prisma.handoffToken.update).toHaveBeenCalledWith({ where: { id: 't1' }, data: { usedAt: null, usedById: null } });
    });
  });

  describe('etiqueta del paquete', () => {
    const label = (v = 1) => encodeHandoff({ t: 'PKG', o: 'o1', s: 'sh1', v });
    const order = (over: any = {}) => ({ id: 'o1', shipmentId: 'sh1', labelVersion: 1, deliveryStatus: 'READY_FOR_PICKUP', pickupStop: null, shipment: { id: 'sh1', status: 'READY_FOR_PICKUP', pickupDeliveryId: null }, ...over });

    it('una etiqueta reimpresa invalida la anterior', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order({ labelVersion: 2 }));
      await expect(service.scan('u', ['DELIVERY'], { code: label(1) })).rejects.toThrow('Esta etiqueta fue reemplazada');
    });

    it('operador del depósito: recibe el paquete', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order({ deliveryStatus: 'PICKED_UP' }));
      warehouses.isOperator.mockResolvedValue(true);
      const res: any = await service.scan('op1', ['WAREHOUSE_OPERATOR'], { code: label() });
      expect(warehouses.receive).toHaveBeenCalledWith('op1', ['WAREHOUSE_OPERATOR'], 'o1', 'QR', { lat: null, lng: null }, undefined);
      expect(res.action).toBe('WAREHOUSE_RECEIVED');
    });

    it('repartidor prioritario asignado: recojo directo en la tienda', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order({ deliveryStatus: 'ASSIGNED', shipment: { id: 'sh1', status: 'ASSIGNED', pickupDeliveryId: 'r1' } }));
      const res: any = await service.scan('riderUser', ['DELIVERY'], { code: label() });
      expect(delivery.pickupPriorityOrder).toHaveBeenCalledWith(profile, 'riderUser', 'o1', 'QR', { lat: null, lng: null });
      expect(res.action).toBe('STORE_PICKUP');
    });

    it('repartidor estándar con el paquete en su ruta de recojo', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order({ pickupStop: { run: { riderId: 'r1', status: 'IN_PROGRESS' } } }));
      const res: any = await service.scan('riderUser', ['DELIVERY'], { code: label() });
      expect(runs.pickupPackage).toHaveBeenCalledWith('r1', 'riderUser', 'o1', 'QR', { lat: null, lng: null });
      expect(res.action).toBe('STORE_PICKUP');
    });

    it('carga en el depósito para su ruta de entrega', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order({ deliveryStatus: 'AT_WAREHOUSE', shipment: { id: 'sh1', status: 'AT_WAREHOUSE', pickupDeliveryId: null } }));
      prisma.runStop.count.mockResolvedValue(1);
      const res: any = await service.scan('riderUser', ['DELIVERY'], { code: label() });
      expect(runs.loadPackage).toHaveBeenCalled();
      expect(res.action).toBe('LOADED_FOR_DELIVERY');
    });

    it('un paquete que no le toca: 403', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order({ pickupStop: { run: { riderId: 'otro', status: 'IN_PROGRESS' } } }));
      await expect(service.scan('riderUser', ['DELIVERY'], { code: label() })).rejects.toThrow('Este paquete no está asignado a ti en este momento');
    });
  });
});
