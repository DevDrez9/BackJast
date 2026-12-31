import { Test, TestingModule } from '@nestjs/testing';
import { StoresService } from './stores.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotFoundException, BadRequestException } from '@nestjs/common';
import { BolivianDepartment } from '@prisma/client';

import { PaymentsService } from '../payments/payments.service';
import { StorageService } from '../storage/storage.service';
import { CACHE_MANAGER } from '@nestjs/cache-manager';

describe('StoresService', () => {
  let service: StoresService;
  let prismaService: PrismaService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StoresService,
        {
          provide: PrismaService,
          useValue: {
            warehouse: { findMany: jest.fn().mockResolvedValue([{ zone: 'LA_PAZ:la paz el alto', city: 'La Paz' }]) },
            sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
            sellerProfile: { findUnique: jest.fn().mockImplementation(async ({ where }) => where.id ? { id: where.id } : null), update: jest.fn(), findFirst: jest.fn() },
            category: { findUnique: jest.fn() },
            subcategory: { findUnique: jest.fn() },
            review: { aggregate: jest.fn() },
            product: { count: jest.fn(), findMany: jest.fn() },
            subscriptionPlan: { findUnique: jest.fn(), findFirst: jest.fn().mockResolvedValue(null) },
            paymentLog: { create: jest.fn(), findFirst: jest.fn() }
          },
        },
        { provide: StorageService, useValue: { deleteFile: jest.fn().mockResolvedValue(undefined) } },
        { provide: CACHE_MANAGER, useValue: { del: jest.fn() } },
        {
          provide: PaymentsService,
          useValue: { generateQr: jest.fn().mockResolvedValue('qr_data') }
        }
      ],
    }).compile();

    service = module.get<StoresService>(StoresService);
    prismaService = module.get<PrismaService>(PrismaService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('rota solo la vitrina y conserva el orden por puntaje al paginar el muro', async () => {
    const rows = Array.from({ length: 65 }, (_, i) => ({ id: `store-${i}`, score: 65 - i, isLive: i % 4 === 0 }));
    const cache = { get: jest.fn().mockResolvedValue(rows) };
    const wall = new StoresService(prismaService, {} as never, {} as never, cache as never);
    const random = jest.spyOn(Math, 'random').mockReturnValueOnce(0.1).mockReturnValueOnce(0.2);
    try {
      const first = await wall.wall({ cursor: 0, limit: 10 });
      const second = await wall.wall({ cursor: 0, limit: 10 });
      expect(first.items).toHaveLength(10);
      expect(first.items).not.toEqual(second.items);
      expect([...first.items, ...second.items].every(row => row.score > 5)).toBe(true);
      expect(first.nextCursor).toBe(10);
      await expect(wall.wall({ cursor: 0, limit: 20 })).resolves.toEqual({ items: rows.slice(0, 20), nextCursor: 20 });
      await expect(wall.wall({ cursor: 20, limit: 10 })).resolves.toEqual({ items: rows.slice(20, 30), nextCursor: 30 });
    } finally {
      random.mockRestore();
    }
  });

  describe('updatePaymentQr', () => {
    const imageUrl = 'https://images.example.com/qr.webp';

    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-09T12:00:00.000Z'));
    });

    afterEach(() => jest.useRealTimers());

    it.each(['invalid', '2026-12-09T11:59:59.999Z', '2026-12-09T12:00:00.000Z', '2028-12-09T12:00:00.001Z'])(
      'rechaza el vencimiento %s',
      async (expiresAt) => {
        await expect(service.updatePaymentQr('user1', { imageUrl, expiresAt })).rejects.toBeInstanceOf(BadRequestException);
        expect(prismaService.sellerProfile.update).not.toHaveBeenCalled();
      },
    );

    it('guarda y devuelve el vencimiento en el límite de dos años', async () => {
      const expiresAt = '2028-12-09T12:00:00.000Z';
      (prismaService.sellerProfile.update as jest.Mock).mockResolvedValue({ paymentQrUrl: imageUrl, paymentQrExpiresAt: new Date(expiresAt) });
      await expect(service.updatePaymentQr('user1', { imageUrl, expiresAt })).resolves.toEqual({ imageUrl, expiresAt, expired: false });
      expect(prismaService.sellerProfile.update).toHaveBeenCalledWith({
        where: { userId: 'user1' },
        data: { paymentQrUrl: imageUrl, paymentQrExpiresAt: new Date(expiresAt) },
        select: { paymentQrUrl: true, paymentQrExpiresAt: true },
      });
    });
  });

  describe('updateStoreProfile', () => {
    it('actualiza nombre y ciudad devolviendo solo datos públicos', async () => {
      (prismaService.sellerProfile.findUnique as jest.Mock).mockResolvedValue({ id: 'seller1', department: 'LA_PAZ', storeCategoryId: null, storeSubcategoryId: null });
      (prismaService.sellerProfile.update as jest.Mock).mockResolvedValue({ id: 'seller1', storeName: 'Mi Tienda', city: 'La Paz' });

      const res = await service.updateStoreProfile('user1', { storeName: ' Mi Tienda ', city: 'La Paz' });

      const args = (prismaService.sellerProfile.update as jest.Mock).mock.calls[0][0];
      expect(args.data).toEqual(expect.objectContaining({ storeName: 'Mi Tienda', city: 'La Paz' }));
      expect(args.select.bankAccount).toBeUndefined();
      expect(args.select.kycPhotoUrl).toBeUndefined();
      expect(res.storeName).toBe('Mi Tienda');
    });

    it('nombre duplicado → 409', async () => {
      (prismaService.sellerProfile.findUnique as jest.Mock).mockResolvedValue({ id: 'seller1' });
      (prismaService.sellerProfile.update as jest.Mock).mockRejectedValue(Object.assign(new Error('dup'), { code: 'P2002' }));
      await expect(service.updateStoreProfile('user1', { storeName: 'Repetida' })).rejects.toThrow('Ya existe una tienda con ese nombre');
    });

    it('rechaza una subcategoría de otra categoría', async () => {
      (prismaService.sellerProfile.findUnique as jest.Mock).mockResolvedValue({ id: 'seller1', storeCategoryId: 'cat1' });
      (prismaService as any).subcategory.findUnique.mockResolvedValue({ id: 'sub9', categoryId: 'cat9', deletedAt: null });
      await expect(service.updateStoreProfile('user1', { storeSubcategoryId: 'sub9' })).rejects.toThrow(BadRequestException);
    });
  });

  describe('getPublicStore', () => {
    it('devuelve el User.id del dueño y las estadísticas públicas de la tienda', async () => {
      (prismaService.sellerProfile as any).findFirst.mockResolvedValue({ id: 'seller1', userId: 'owner1', storeName: 'S', kycStatus: 'APPROVED', showWhatsapp: true, user: { phone: '+59170000002', status: 'ACTIVE', deletedAt: null } });
      (prismaService as any).review.aggregate.mockResolvedValue({ _avg: { rating: 4.5 }, _count: 8 });
      (prismaService as any).product.count.mockResolvedValue(3);

      const res = await service.getPublicStore('seller1');

      expect(res).toEqual(expect.objectContaining({ id: 'seller1', userId: 'owner1', isVerified: true, averageRating: 4.5, totalReviews: 8, activeProducts: 3 }));
      const { select } = (prismaService.sellerProfile.findFirst as jest.Mock).mock.calls[0][0];
      expect(select).toHaveProperty('userId', true);
      expect(res.hasWhatsapp).toBe(true);
      expect(res).not.toHaveProperty('user');
      expect(res).not.toHaveProperty('email');
      expect(res).not.toHaveProperty('phone');
      expect(res).not.toHaveProperty('kycStatus');
    });

    it('404 si la tienda no existe', async () => {
      (prismaService.sellerProfile as any).findFirst.mockResolvedValue(null);
      await expect(service.getPublicStore('x')).rejects.toThrow(NotFoundException);
    });
  });

  describe('getCatalog (fecha de publicación)', () => {
    const p = (id: string, iso: string) => ({ id, publishedAt: new Date(iso) });

    beforeEach(() => {
      (prismaService.sellerProfile.findFirst as jest.Mock).mockResolvedValue({ id: 'seller1' });
    });

    it('404 si la tienda no existe', async () => {
      (prismaService.sellerProfile.findFirst as jest.Mock).mockResolvedValue(null);
      await expect(service.getCatalog('nope', {})).rejects.toThrow(NotFoundException);
    });

    it('ordena por publishedAt desc (más recientes primero) y devuelve nextCursor si hay más', async () => {
      (prismaService.product.findMany as jest.Mock).mockResolvedValue([
        p('c', '2026-09-30T15:00:00Z'),
        p('b', '2026-09-29T15:00:00Z'),
        p('a', '2026-09-28T15:00:00Z'),
      ]);

      const res: any = await service.getCatalog('seller1', { limit: 2 });

      const args = (prismaService.product.findMany as jest.Mock).mock.calls[0][0];
      expect(args.orderBy).toEqual([{ publishedAt: 'desc' }, { id: 'desc' }]);
      expect(args.take).toBe(3);
      expect(res.data.map((x: any) => x.id)).toEqual(['c', 'b']);
      expect(Buffer.from(res.nextCursor, 'base64url').toString()).toBe('2026-09-29T15:00:00.000Z|b');
    });

    it('con cursor pide los anteriores a (publishedAt, id)', async () => {
      (prismaService.product.findMany as jest.Mock).mockResolvedValue([]);
      const cursor = Buffer.from('2026-09-29T15:00:00.000Z|b').toString('base64url');

      await service.getCatalog('seller1', { cursor });

      const where = (prismaService.product.findMany as jest.Mock).mock.calls[0][0].where;
      expect(where.OR).toEqual([
        { publishedAt: { lt: new Date('2026-09-29T15:00:00.000Z') } },
        { publishedAt: new Date('2026-09-29T15:00:00.000Z'), id: { lt: 'b' } },
      ]);
    });

    it('cursor inválido → 400', async () => {
      await expect(service.getCatalog('seller1', { cursor: 'basura' })).rejects.toThrow(BadRequestException);
    });

    it('groupBy=day agrupa por día en hora de Bolivia (UTC-4)', async () => {
      (prismaService.product.findMany as jest.Mock).mockResolvedValue([
        p('c', '2026-09-30T02:00:00Z'), // 29/09 22:00 en La Paz
        p('b', '2026-09-29T20:00:00Z'), // 29/09 16:00
        p('a', '2026-09-28T15:00:00Z'), // 28/09
      ]);

      const res: any = await service.getCatalog('seller1', { groupBy: 'day' });

      expect(res.groups.map((g: any) => [g.date, g.products.map((x: any) => x.id)])).toEqual([
        ['2026-09-29', ['c', 'b']],
        ['2026-09-28', ['a']],
      ]);
    });
  });
});
