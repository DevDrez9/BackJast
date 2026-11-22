import { BadRequestException } from '@nestjs/common';
import { SupportService, MSG_GENERAL_ONLY_DISMISS, MSG_TOO_MANY_GENERAL } from './support.service';

describe('SupportService — consultas GENERAL', () => {
  let prisma: any;
  let notifications: any;
  let payments: any;
  let escrow: any;
  let service: SupportService;

  beforeEach(() => {
    prisma = {
      supportTicket: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 't1', ...data })),
        findUnique: jest.fn(),
        update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 't1', ...data })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn(),
        findMany: jest.fn(),
      },
      orderTicket: { findUnique: jest.fn(), updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      paymentIntent: { findMany: jest.fn().mockResolvedValue([]) },
      review: { findMany: jest.fn().mockResolvedValue([]) },
      user: {
        findMany: jest.fn().mockResolvedValue([{ id: 'admin1' }]),
      },
      $transaction: jest.fn((ops: any[]) => Promise.all(ops)),
    };
    notifications = { createNotification: jest.fn() };
    payments = { refund: jest.fn() };
    escrow = { releaseNow: jest.fn() };
    service = new SupportService(prisma, {} as any, payments, { adminHideReview: jest.fn() } as any, notifications, escrow, { invalidate: jest.fn() } as any);
  });

  it('crea la consulta sin pedido: relatedEntityId = el usuario, con topic, y avisa a soporte', async () => {
    const t: any = await service.createTicket({ entityType: 'GENERAL', topic: 'PAYOUT', reason: '<b>No me llegó</b> el pago' } as any, 'u1');
    expect(prisma.supportTicket.create).toHaveBeenCalledWith({
      data: { entityType: 'GENERAL', relatedEntityId: 'u1', topic: 'PAYOUT', reason: expect.not.stringContaining('<b>'), imageUrls: [], creatorId: 'u1' },
    });
    expect(t.relatedEntityId).toBe('u1');
    // No toca órdenes ni fondos
    expect(prisma.orderTicket.updateMany).not.toHaveBeenCalled();
    expect(notifications.createNotification).toHaveBeenCalledWith('u1', 'Consulta recibida', expect.any(String), 'SUPPORT', '/support/my-tickets');
    expect(notifications.createNotification).toHaveBeenCalledWith('admin1', 'Nueva consulta de soporte', expect.any(String), 'SUPPORT', '/support/tickets');
  });

  it('ignora relatedEntityId enviado por el cliente en GENERAL', async () => {
    await service.createTicket({ entityType: 'GENERAL', topic: 'ACCOUNT', relatedEntityId: 'orden-ajena', reason: 'x' } as any, 'u1');
    expect(prisma.supportTicket.create.mock.calls[0][0].data.relatedEntityId).toBe('u1');
  });

  it('máximo 3 consultas abiertas por usuario', async () => {
    prisma.supportTicket.count.mockResolvedValue(3);
    await expect(service.createTicket({ entityType: 'GENERAL', topic: 'OTHER', reason: 'x' } as any, 'u1')).rejects.toThrow(MSG_TOO_MANY_GENERAL);
    expect(prisma.supportTicket.create).not.toHaveBeenCalled();
  });

  it('ORDER/REVIEW siguen exigiendo relatedEntityId', async () => {
    await expect(service.createTicket({ entityType: 'ORDER', reason: 'x' } as any, 'u1')).rejects.toThrow(BadRequestException);
  });

  it('se cierra con DISMISS y la nota llega al usuario', async () => {
    prisma.supportTicket.findUnique.mockResolvedValue({ id: 't1', entityType: 'GENERAL', relatedEntityId: 'u1', creatorId: 'u1' });
    const res: any = await service.resolveTicket('t1', 'admin1', { resolutionNote: 'Ya revisamos tu cuenta' } as any);
    expect(res.status).toBe('RESOLVED');
    expect(res.resolutionAction).toBe('DISMISS');
    expect(notifications.createNotification).toHaveBeenCalledWith('u1', 'Ticket de soporte resuelto', expect.stringContaining('Ya revisamos tu cuenta'), 'SUPPORT', '/support/my-tickets');
    expect(payments.refund).not.toHaveBeenCalled();
    expect(escrow.releaseNow).not.toHaveBeenCalled();
  });

  it('no acepta acciones de dinero sobre una consulta GENERAL (vuelve a OPEN)', async () => {
    prisma.supportTicket.findUnique.mockResolvedValue({ id: 't1', entityType: 'GENERAL', relatedEntityId: 'u1', creatorId: 'u1' });
    await expect(service.resolveTicket('t1', 'admin1', { resolutionAction: 'REFUND_BUYER' } as any)).rejects.toThrow(MSG_GENERAL_ONLY_DISMISS);
    expect(prisma.supportTicket.update).toHaveBeenCalledWith({ where: { id: 't1' }, data: { status: 'OPEN', supportAgentId: null } });
    expect(payments.refund).not.toHaveBeenCalled();
  });

  it('el listado del admin trae quién escribió en las GENERAL', async () => {
    prisma.supportTicket.count.mockResolvedValue(1);
    prisma.supportTicket.findMany.mockResolvedValue([{ id: 't1', entityType: 'GENERAL', relatedEntityId: 'u1' }]);
    prisma.user.findMany.mockResolvedValue([{ id: 'u1', email: 'a@b.com', phone: '+591700', displayName: 'Ana', sellerProfile: { id: 's1', storeName: 'Tienda Ana' } }]);
    const res: any = await service.getTickets({ entityType: 'GENERAL' }, undefined, true);
    expect(res.data[0].related).toMatchObject({ buyerEmail: 'a@b.com', storeName: 'Tienda Ana', sellerId: 's1', userName: 'Ana' });
  });
});

describe('SupportService — «Reportado por» y textos (BN4, 30-10)', () => {
  const build = (rows: any[], users: any[] = []) => {
    const prisma: any = {
      supportTicket: { count: jest.fn().mockResolvedValue(rows.length), findMany: jest.fn().mockResolvedValue(rows), create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'abcdef12-0000', ...data })) },
      user: { findMany: jest.fn().mockResolvedValue(users) },
      $transaction: jest.fn((ops: any[]) => Promise.all(ops)),
    };
    const notifications = { createNotification: jest.fn() };
    return { prisma, notifications, service: new SupportService(prisma, {} as any, {} as any, {} as any, notifications as any, {} as any, { invalidate: jest.fn() } as any) };
  };

  it('auto-disputa: reportado por Sistema aunque el ticket sea del comprador', async () => {
    const { service } = build([{ id: 't1', entityType: 'ORDER', relatedEntityId: 'o1', creatorId: 'buyer', reason: 'Auto-disputa: orden pagada sin entrega dentro del plazo esperado' }]);
    const res: any = await service.getTickets({});
    expect(res.data[0].reportedBy).toEqual({ type: 'SYSTEM', displayName: 'Sistema', userId: null });
    expect(res.data[0].creatorId).toBe('buyer');
  });

  it('ticket abierto por el usuario: su nombre', async () => {
    const { service } = build([{ id: 't1', entityType: 'ORDER', relatedEntityId: 'o1', creatorId: 'u1', reason: 'Llegó roto' }], [{ id: 'u1', email: 'ana@x.com', displayName: 'Ana' }]);
    const res: any = await service.getTickets({});
    expect(res.data[0].reportedBy).toEqual({ type: 'USER', displayName: 'Ana', userId: 'u1' });
  });

  it('el aviso a soporte muestra el tema en español, no el enum', async () => {
    const { service, notifications, prisma } = build([]);
    prisma.supportTicket.count.mockResolvedValue(0);
    prisma.user.findMany.mockResolvedValue([{ id: 'admin1' }]);
    await service.createTicket({ entityType: 'GENERAL', topic: 'OTHER', reason: 'prueba QA' } as any, 'u1');
    const msg = notifications.createNotification.mock.calls.find((c: any[]) => c[1] === 'Nueva consulta de soporte')[2];
    expect(msg).toContain('Otro');
    expect(msg).not.toContain('(OTHER)');
  });
});

describe('ticketOrigin / códigos cortos', () => {
  const { ticketOrigin, TICKET_REASON_PREFIX } = require('./ticket-origin.util');
  const { orderCode, ticketCode } = require('../common/utils/display-code.util');
  it('distingue quién abrió el ticket', () => {
    expect(ticketOrigin(`${TICKET_REASON_PREFIX.RIDER_FAILED}Nadie atendió`)).toBe('RIDER');
    expect(ticketOrigin(`${TICKET_REASON_PREFIX.SUPPORT_FAILED}Dirección errada`)).toBe('SUPPORT');
    expect(ticketOrigin(`${TICKET_REASON_PREFIX.AUTO_DISPUTE}plazo vencido`)).toBe('SYSTEM');
    expect(ticketOrigin('Entrega fallida: Nadie atendio')).toBe('RIDER');
    expect(ticketOrigin('El producto llegó roto')).toBe('USER');
  });
  it('códigos como los muestra la app', () => {
    expect(orderCode('06b14f02-59cb-474d-ab9b-e6a5a123d375')).toBe('#JST-06B14F02');
    expect(ticketCode('17e40ca6-7f48-42a7-8e3b-d528349df40d')).toBe('#17E40CA6');
  });
});
