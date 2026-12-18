import { Test } from '@nestjs/testing';
import { StaffService, MAX_STORE_STAFF } from './staff.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeHub } from '../../common/realtime/realtime-hub.service';

describe('StaffService (encargados de tienda)', () => {
  let service: StaffService;
  let prisma: any;
  const realtime = { disconnectUser: jest.fn() };

  beforeEach(async () => {
    prisma = {
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
      sellerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 's1', userId: 'owner', deletedAt: null }) },
      user: { findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'newUser' }), update: jest.fn() },
      storeStaff: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'st1', ...data })),
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      chatSession: { updateMany: jest.fn() },
      staffResponseStat: { findMany: jest.fn().mockResolvedValue([]) },
    };
    prisma.$transaction = jest.fn().mockImplementation(async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma)));
    const module = await Test.createTestingModule({
      providers: [StaffService, { provide: PrismaService, useValue: prisma }, { provide: RealtimeHub, useValue: realtime }],
    }).compile();
    service = module.get(StaffService);
  });

  it('al eliminar un encargado se cierran sus sockets (deja de recibir mensajes de la tienda)', async () => {
    prisma.storeStaff.findUnique.mockResolvedValue({ id: 'st1', sellerId: 's1', userId: 'staffUser', isActive: true });
    await service.remove('owner', 'st1');
    expect(realtime.disconnectUser).toHaveBeenCalledWith('staffUser');
  });

  it('al desactivarlo también', async () => {
    prisma.storeStaff.findUnique.mockResolvedValue({ id: 'st1', sellerId: 's1', userId: 'staffUser', isActive: true });
    prisma.storeStaff.update.mockResolvedValue({ id: 'st1' });
    await service.update('owner', 'st1', { isActive: false });
    expect(realtime.disconnectUser).toHaveBeenCalledWith('staffUser');
  });

  it('el límite es de 4 encargados activos', () => {
    expect(MAX_STORE_STAFF).toBe(4);
  });

  it('crea la cuenta STORE_MANAGER y la vincula a la tienda', async () => {
    const staff: any = await service.create('owner', { email: 'Enc@Tienda.com', phone: '70000002', password: 'ClaveInicial123' });
    const userData = prisma.user.create.mock.calls[0][0].data;
    expect(userData.email).toBe('enc@tienda.com');
    expect(userData.roles).toEqual(['STORE_MANAGER']);
    expect(userData.passwordHash).not.toBe('ClaveInicial123');
    expect(staff).toEqual(expect.objectContaining({ sellerId: 's1', userId: 'newUser', canPrepareOrders: false }));
  });

  it('el quinto encargado se rechaza (el conteo va dentro de la transacción serializable)', async () => {
    prisma.storeStaff.count.mockResolvedValue(4);
    await expect(service.create('owner', { email: 'x@y.com', phone: '70000003', password: 'ClaveInicial123' })).rejects.toThrow(
      'Tu tienda ya tiene 4 encargados activos',
    );
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.$transaction.mock.calls[0][1]).toEqual({ isolationLevel: 'Serializable' });
  });

  it('vincula una cuenta existente agregándole el rol', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u5', roles: ['BUYER'], status: 'ACTIVE', deletedAt: null, sellerProfile: null, staffMembership: null });
    await service.create('owner', { email: 'existente@x.com' });
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u5' }, data: { roles: { push: 'STORE_MANAGER' } } });
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it.each([
    [{ id: 'u5', roles: [], status: 'ACTIVE', sellerProfile: { deletedAt: null }, staffMembership: null }, 'Ese usuario ya tiene su propia tienda'],
    [{ id: 'u5', roles: [], status: 'ACTIVE', sellerProfile: null, staffMembership: { sellerId: 'otra' } }, 'Ese usuario ya es encargado de otra tienda'],
    [{ id: 'owner', roles: [], status: 'ACTIVE', sellerProfile: null, staffMembership: null }, 'No puedes agregarte'],
  ])('rechaza vincular %#', async (user, msg) => {
    prisma.user.findUnique.mockResolvedValue(user);
    await expect(service.create('owner', { email: 'a@b.com' })).rejects.toThrow(msg);
  });

  it('cuenta nueva sin contraseña o celular', async () => {
    await expect(service.create('owner', { email: 'a@b.com' })).rejects.toThrow('indica celular y contraseña inicial');
  });

  it('reactivar un encargado también respeta el límite', async () => {
    prisma.storeStaff.findUnique.mockResolvedValue({ id: 'st1', sellerId: 's1', userId: 'u', isActive: false });
    prisma.storeStaff.count.mockResolvedValue(4);
    await expect(service.update('owner', 'st1', { isActive: true })).rejects.toThrow('4 encargados activos');
  });

  it('un encargado (no dueño) no gestiona encargados', async () => {
    prisma.sellerProfile.findUnique.mockResolvedValue(null);
    await expect(service.list('staffUser')).rejects.toThrow('Solo el dueño de la tienda');
  });

  describe('métricas por hora', () => {
    const h = (iso: string) => new Date(iso);

    it('agrega por encargado: mensajes, chats atendidos, tiempo medio y mensajes por hora', async () => {
      prisma.staffResponseStat.findMany.mockResolvedValue([
        { staffUserId: 'st', staffUser: { email: 'e@x' }, hourBucket: h('2026-10-01T14:00:00Z'), replies: 12, answeredChats: 4, totalResponseSec: 400 },
        { staffUserId: 'st', staffUser: { email: 'e@x' }, hourBucket: h('2026-10-01T15:00:00Z'), replies: 6, answeredChats: 2, totalResponseSec: 260 },
        { staffUserId: 'owner', staffUser: { email: 'o@x' }, hourBucket: h('2026-10-01T15:00:00Z'), replies: 2, answeredChats: 1, totalResponseSec: 30 },
      ]);

      const res: any = await service.metrics('owner', { from: '2026-10-01T00:00:00Z', to: '2026-10-02T00:00:00Z' });

      const st = res.items[0];
      expect(st.staffUserId).toBe('st');
      expect(st.role).toBe('STAFF');
      expect(st.displayName).toBe('E'); // derivado del correo e@x
      expect(st.totals).toEqual({ replies: 18, answeredChats: 6, avgResponseSec: 110, activeHours: 2, repliesPerActiveHour: 9, maxRepliesInAnHour: 12 });
      expect(st.series.map((x: any) => [x.bucket, x.replies, x.avgResponseSec])).toEqual([
        ['2026-10-01T14:00:00.000Z', 12, 100],
        ['2026-10-01T15:00:00.000Z', 6, 130],
      ]);
      expect(res.items[1].role).toBe('OWNER');
    });

    it('granularity=day agrupa por día en hora de Bolivia', async () => {
      prisma.staffResponseStat.findMany.mockResolvedValue([
        { staffUserId: 'st', staffUser: { email: 'e@x' }, hourBucket: h('2026-10-02T02:00:00Z'), replies: 3, answeredChats: 1, totalResponseSec: 60 }, // 01/10 22:00 BO
        { staffUserId: 'st', staffUser: { email: 'e@x' }, hourBucket: h('2026-10-01T20:00:00Z'), replies: 2, answeredChats: 1, totalResponseSec: 60 },
      ]);
      const res: any = await service.metrics('owner', { from: '2026-10-01T00:00:00Z', to: '2026-10-03T00:00:00Z', granularity: 'day' });
      expect(res.items[0].series).toEqual([{ bucket: '2026-10-01', replies: 5, answeredChats: 2, avgResponseSec: 60 }]);
    });

    it('rango máximo de 92 días', async () => {
      await expect(service.metrics('owner', { from: '2026-01-01T00:00:00Z', to: '2026-10-01T00:00:00Z' })).rejects.toThrow('92 días');
    });

    it('el encargado solo ve sus propias métricas', async () => {
      prisma.storeStaff.findUnique.mockResolvedValue({ userId: 'st', sellerId: 's1', isActive: true });
      await service.myMetrics('st', {});
      expect(prisma.staffResponseStat.findMany.mock.calls[0][0].where).toEqual(expect.objectContaining({ sellerId: 's1', staffUserId: 'st' }));
    });
  });
});
