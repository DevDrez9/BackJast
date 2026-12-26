import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AccessStatsService } from '../analytics/access-stats.service';
import { JwtStrategy } from '../auth/jwt.strategy';
import { AdminStatsController } from './admin-stats.controller';

describe('GET /admin/stats/daily-users', () => {
  const config = { get: () => 'secreto-de-prueba' };
  const jwt = new JwtService({ secret: config.get() });
  const route = '/admin/stats/daily-users';
  const dailyUsers = jest.fn();
  let app: INestApplication;

  beforeAll(async () => {
    const cache = {
      get: (key: string) => Promise.resolve({
        id: key, status: 'ACTIVE', roles: key.endsWith('admin') ? ['ADMIN'] : ['BUYER'],
      }),
    };
    const module = await Test.createTestingModule({
      controllers: [AdminStatsController],
      providers: [
        { provide: JwtStrategy, useValue: new JwtStrategy(config as never, {} as never, cache as never) },
        { provide: AccessStatsService, useValue: { dailyUsers } },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterAll(async () => { await app?.close(); });
  beforeEach(() => { dailyUsers.mockReset().mockResolvedValue({ timezone: 'America/La_Paz' }); });

  it('devuelve 401 sin sesión, 403 para comprador y 200 sin caché HTTP para ADMIN', async () => {
    await request(app.getHttpServer()).get(route).expect(401);
    await request(app.getHttpServer()).get(route).auth(jwt.sign({ sub: 'buyer' }), { type: 'bearer' }).expect(403);
    expect(dailyUsers).not.toHaveBeenCalled();
    await request(app.getHttpServer()).get(route).auth(jwt.sign({ sub: 'admin' }), { type: 'bearer' })
      .expect(200).expect('Cache-Control', 'no-store').expect({ timezone: 'America/La_Paz' });
    expect(dailyUsers).toHaveBeenCalledWith(30);
  });

  it('devuelve 400 para days=5', async () => {
    await request(app.getHttpServer()).get(`${route}?days=5`).auth(jwt.sign({ sub: 'admin' }), { type: 'bearer' }).expect(400);
    expect(dailyUsers).not.toHaveBeenCalled();
  });

  it.each([7, 30, 90])('acepta days=%i', async (days) => {
    await request(app.getHttpServer()).get(`${route}?days=${days}`).auth(jwt.sign({ sub: 'admin' }), { type: 'bearer' }).expect(200);
    expect(dailyUsers).toHaveBeenCalledWith(days);
  });
});
