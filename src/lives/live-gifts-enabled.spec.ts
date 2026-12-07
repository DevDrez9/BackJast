import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import request from 'supertest';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CoinsService } from './coins.service';
import { GiftPayoutsService } from './gift-payouts.service';
import { GiftsService } from './gifts.service';
import { LiveProgrammingService } from './live-programming.service';
import { CoinsController, LivesController } from './lives.controller';
import { LivesService } from './lives.service';
import { OptionalJwtAuthGuard } from './optional-jwt.guard';

describe('LIVE_GIFTS_ENABLED', () => {
  const original = process.env.LIVE_GIFTS_ENABLED;
  const user = { userId: 'buyer' };
  const liveId = '550e8400-e29b-41d4-a716-446655440000';
  const gifts = {
    list: jest.fn().mockResolvedValue([{ id: 'gift' }]),
    send: jest.fn().mockResolvedValue({ balance: 10 }),
  };
  const coins = {
    listPackages: jest.fn().mockResolvedValue([{ id: 'package' }]),
    purchase: jest.fn().mockResolvedValue({ id: 'payment' }),
  };
  const payouts = { withdraw: jest.fn().mockResolvedValue({ id: 'payout' }) };
  let app: INestApplication<Server>;

  beforeAll(async () => {
    const allow = { canActivate: () => true };
    const module = await Test.createTestingModule({
      controllers: [LivesController, CoinsController],
      providers: [
        { provide: LivesService, useValue: {} },
        { provide: LiveProgrammingService, useValue: {} },
        { provide: GiftsService, useValue: gifts },
        { provide: CoinsService, useValue: coins },
        { provide: GiftPayoutsService, useValue: payouts },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest<{ user: typeof user }>().user =
            user;
          return true;
        },
      })
      .overrideGuard(RolesGuard)
      .useValue(allow)
      .overrideGuard(OptionalJwtAuthGuard)
      .useValue(allow)
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterEach(() => {
    if (original === undefined) delete process.env.LIVE_GIFTS_ENABLED;
    else process.env.LIVE_GIFTS_ENABLED = original;
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('bloquea las escrituras y devuelve catálogos vacíos por defecto', async () => {
    delete process.env.LIVE_GIFTS_ENABLED;
    const http = request(app.getHttpServer());
    const disabled = {
      code: 'LIVE_GIFTS_DISABLED',
      message: 'Los regalos no están disponibles por ahora.',
    };
    await http.post(`/lives/${liveId}/gifts`).expect(403, disabled);
    await http.post('/coins/purchase').expect(403, disabled);
    await http.post('/lives/me/earnings/withdraw').expect(403, disabled);
    await http.get('/lives/gifts').expect(200, []);
    await http.get('/coins/packages').expect(200, []);
    expect(gifts.send).not.toHaveBeenCalled();
    expect(coins.purchase).not.toHaveBeenCalled();
    expect(payouts.withdraw).not.toHaveBeenCalled();
    expect(gifts.list).not.toHaveBeenCalled();
    expect(coins.listPackages).not.toHaveBeenCalled();
  });

  it('delega en los servicios cuando el valor es true', async () => {
    process.env.LIVE_GIFTS_ENABLED = 'true';
    const http = request(app.getHttpServer());
    await http.get('/lives/gifts').expect(200, [{ id: 'gift' }]);
    await http.get('/coins/packages').expect(200, [{ id: 'package' }]);
    const gift = { giftTypeId: 'gift' };
    await http
      .post(`/lives/${liveId}/gifts`)
      .send(gift)
      .expect(201, { balance: 10 });
    await http
      .post('/coins/purchase')
      .send({ packageId: 'package' })
      .expect(201, { id: 'payment' });
    await http
      .post('/lives/me/earnings/withdraw')
      .expect(201, { id: 'payout' });
    expect(gifts.send).toHaveBeenCalledWith(user.userId, liveId, gift);
    expect(coins.purchase).toHaveBeenCalledWith(user.userId, 'package');
    expect(payouts.withdraw).toHaveBeenCalledWith(user.userId);
  });
});
