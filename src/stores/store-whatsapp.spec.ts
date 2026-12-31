import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import request from 'supertest';
import { AdminOrdersController } from '../admin/admin-orders.controller';
import { AdminOrdersService } from '../admin/admin-orders.service';
import { JwtStrategy } from '../auth/jwt.strategy';
import { GlobalThrottlerGuard } from '../common/guards/global-throttler.guard';
import { EscrowService } from '../escrow/escrow.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProductsService } from '../products/products.service';
import { EarningsService } from './earnings.service';
import { StoresController } from './stores.controller';
import { StoresService } from './stores.service';

const phone = '+591 7000-0002';
const owner = { phone, status: 'ACTIVE', deletedAt: null };

describe('WhatsApp de la tienda', () => {
  const store = { id: 's1', userId: 'owner', showWhatsapp: true, user: owner };

  it('expone el booleano en ambos detalles públicos y refleja el interruptor en cada lectura', async () => {
    const findFirst = jest.fn().mockResolvedValue(store);
    const findUnique = jest.fn().mockResolvedValue({ id: 'p1', sellerId: 's1', status: 'ACTIVE', deletedAt: null, seller: store });
    const db = {
      sellerProfile: { findFirst },
      product: { findUnique, count: jest.fn().mockResolvedValue(1) },
      review: { aggregate: jest.fn().mockResolvedValue({ _avg: { rating: 0 }, _count: 0 }), groupBy: jest.fn().mockResolvedValue([]) },
    };
    const stores = new StoresService(db as never, {} as never, {} as never, {} as never);
    const products = new ProductsService(db as never, {} as never, {} as never);
    const publicStore = await stores.getPublicStore('s1', true);
    const detail = await products.getProductById('p1', true);
    expect(publicStore.hasWhatsapp).toBe(true);
    expect(detail.seller.hasWhatsapp).toBe(true);
    for (const response of [publicStore, detail]) {
      expect(JSON.stringify(response)).not.toMatch(/7000-0002|"phone"|"showWhatsapp"/);
    }
    findUnique.mockResolvedValueOnce({ id: 'p1', sellerId: 's1', seller: { ...store, showWhatsapp: false } });
    await expect(products.getProductById('p1', true)).resolves.toMatchObject({ seller: { hasWhatsapp: false } });
  });

  it('guarda false en el perfil del dueño y lo devuelve en el perfil propio', async () => {
    const findUnique = jest.fn().mockResolvedValue(store);
    const update = jest.fn().mockResolvedValue({ id: 's1', showWhatsapp: false });
    const db = { sellerProfile: { findUnique, update } };
    const service = new StoresService(db as never, {} as never, {} as never, { del: jest.fn() } as never);
    await expect(service.updateStoreProfile('owner', { showWhatsapp: false })).resolves.toMatchObject({ showWhatsapp: false });
    expect(findUnique).toHaveBeenCalledWith({ where: { userId: 'owner' } });
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: { showWhatsapp: false }, select: expect.objectContaining({ showWhatsapp: true }) }));
  });

  it.each([{ ...owner, phone: 'inválido' }, { ...owner, status: 'SUSPENDED' }, { ...owner, deletedAt: new Date() }])(
    'rechaza un teléfono inválido o una cuenta de tienda inactiva', async (user) => {
      const db = { sellerProfile: { findFirst: jest.fn().mockResolvedValue({ ...store, user }) } };
      const service = new StoresService(db as never, {} as never, {} as never, {} as never);
      await expect(service.getWhatsapp('s1', 'buyer')).rejects.toMatchObject({ status: 404, message: 'Esta tienda no muestra su WhatsApp' });
    },
  );

  it('responde el mismo 404 si la tienda está pausada por su plan', async () => {
    const db = {
      sellerProfile: { findFirst: jest.fn().mockResolvedValue(store), findUnique: jest.fn().mockResolvedValue({ id: 's1', plan: { canSell: false } }) },
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new StoresService(db as never, {} as never, {} as never, {} as never);
    await expect(service.getWhatsapp('s1', 'buyer')).rejects.toMatchObject({ status: 404, message: 'Esta tienda no muestra su WhatsApp' });
  });

  describe('rutas HTTP con JWT y RolesGuard', () => {
    let app: INestApplication;
    const jwt = new JwtService({ secret: 'test-whatsapp-secret' });
    const token = (userId: string) => `Bearer ${jwt.sign({ sub: userId })}`;
    const findFirst = jest.fn();
    const adminDeleteProduct = jest.fn().mockResolvedValue({ id: 'p1', moderationReason: 'Motivo válido' });
    const cache = { get: jest.fn(), set: jest.fn() };

    beforeAll(async () => {
      const db = {
        user: { findUnique: async ({ where: { id } }) => ({ id, status: 'ACTIVE', roles: [id === 'admin' ? 'ADMIN' : 'BUYER'] }) },
        sellerProfile: { findFirst, findUnique: jest.fn().mockResolvedValue({ id: 's1', plan: null }) },
        subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
        sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      };
      const service = new StoresService(db as never, {} as never, {} as never, cache as never);
      const module = await Test.createTestingModule({
        imports: [ThrottlerModule.forRoot([{ limit: 300, ttl: 60000 }])],
        controllers: [StoresController, AdminOrdersController],
        providers: [
          JwtStrategy,
          { provide: ConfigService, useValue: { get: () => 'test-whatsapp-secret' } },
          { provide: PrismaService, useValue: db },
          { provide: CACHE_MANAGER, useValue: cache },
          { provide: APP_GUARD, useClass: GlobalThrottlerGuard },
          { provide: StoresService, useValue: service },
          { provide: EarningsService, useValue: {} },
          { provide: AdminOrdersService, useValue: {} },
          { provide: ProductsService, useValue: { adminDeleteProduct } },
          { provide: EscrowService, useValue: {} },
        ],
      }).compile();
      app = module.createNestApplication();
      app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
      await app.init();
    });

    afterAll(async () => app?.close());

    it('exige JWT y devuelve dígitos y URL con no-store al usuario autenticado', async () => {
      findFirst.mockResolvedValue(store);
      await request(app.getHttpServer()).get('/stores/s1/whatsapp').expect(401);
      await request(app.getHttpServer()).get('/stores/s1/whatsapp').set('Authorization', token('buyer'))
        .expect('Cache-Control', 'private, no-store').expect(200, { phone: '59170000002', url: 'https://wa.me/59170000002' });
      expect(cache.set.mock.calls.every((call) => !JSON.stringify(call).includes('7000-0002'))).toBe(true);
    });

    it('responde 404 para oculto o bloqueado en ambos sentidos', async () => {
      findFirst.mockResolvedValueOnce({ ...store, showWhatsapp: false }).mockResolvedValueOnce(null);
      for (let i = 0; i < 2; i++) {
        await request(app.getHttpServer()).get('/stores/s1/whatsapp').set('Authorization', token('blocked'))
          .expect(404).expect(({ body }) => expect(body.message).toBe('Esta tienda no muestra su WhatsApp'));
      }
      expect(findFirst).toHaveBeenLastCalledWith(expect.objectContaining({ where: {
        id: 's1', deletedAt: null,
        user: { status: 'ACTIVE', deletedAt: null, blocksSent: { none: { blockedId: 'blocked' } }, blocksReceived: { none: { blockerId: 'blocked' } } },
      } }));
    });

    it('limita a 20 por usuario aunque cambie la tienda y deja pasar a otra cuenta en la misma IP', async () => {
      findFirst.mockResolvedValue(store);
      for (let i = 0; i < 20; i++) {
        await request(app.getHttpServer()).get(`/stores/s${i}/whatsapp`).set('Authorization', token('limited')).expect(200);
      }
      await request(app.getHttpServer()).get('/stores/s21/whatsapp').set('Authorization', token('limited')).expect(429);
      await request(app.getHttpServer()).get('/stores/s21/whatsapp').set('Authorization', token('another')).expect(200);
    });

    it('permite eliminar solo a ADMIN con un motivo de 5 a 500 caracteres', async () => {
      await request(app.getHttpServer()).delete('/admin/products/p1').set('Authorization', token('buyer')).send({ reason: 'Motivo válido' }).expect(403);
      for (const body of [{}, { reason: 'abcd' }, { reason: 'x'.repeat(501) }]) {
        await request(app.getHttpServer()).delete('/admin/products/p1').set('Authorization', token('admin')).send(body).expect(400);
      }
      expect(adminDeleteProduct).not.toHaveBeenCalled();
      await request(app.getHttpServer()).delete('/admin/products/p1').set('Authorization', token('admin')).send({ reason: 'Motivo válido' }).expect(200);
      expect(adminDeleteProduct).toHaveBeenCalledWith('p1', 'Motivo válido');
    });
  });
});
