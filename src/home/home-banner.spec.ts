import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { HomeBanner, Role } from '@prisma/client';
import type { Request } from 'express';
import request from 'supertest';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import {
  AdminHomeBannerController,
  HomeBannerController,
} from './home-banner.controller';
import { HomeBannerService } from './home-banner.service';

const imageUrl = 'https://storage.example/media/uploads/categories/banner.webp';
const previousUrl =
  'https://storage.example/media/uploads/categories/previous.webp';
const adminRoute = '/admin/home-banner';

describe('Banner de inicio', () => {
  let app: INestApplication;
  let service: HomeBannerService;
  let row: HomeBanner | null;
  let nextId: number;
  let role: Role;

  const bannerTable = {
    findFirst: jest.fn(async (args?: { where?: { endsAt: { lte: Date } } }) => {
      return row && (!args?.where || row.endsAt <= args.where.endsAt.lte)
        ? row
        : null;
    }),
    delete: jest.fn(async () => {
      row = null;
    }),
    create: jest.fn(
      async ({ data }: { data: Omit<HomeBanner, 'createdAt' | 'id'> }) => {
        row = { ...data, id: String(nextId++), createdAt: new Date() };
        return row;
      },
    ),
    update: jest.fn(
      async ({ data }: { data: Pick<HomeBanner, 'startsAt' | 'endsAt'> }) => {
        row = { ...row!, ...data };
        return row;
      },
    ),
  };
  const executeRaw = jest.fn();
  const tx = { homeBanner: bannerTable, $executeRaw: executeRaw };
  const prisma = {
    homeBanner: bannerTable,
    $transaction: jest.fn(
      async (operation: (client: typeof tx) => Promise<unknown>) =>
        operation(tx),
    ),
  };
  const entries = new Map<string, unknown>();
  const cache = {
    get: jest.fn(async (key: string) => entries.get(key)),
    set: jest.fn(async (key: string, value: unknown) =>
      entries.set(key, value),
    ),
    del: jest.fn(async (key: string) => entries.delete(key)),
  };
  const storage = { deleteFile: jest.fn() };

  function seed(url: string, endsAt: number) {
    row = {
      id: String(nextId++),
      imageUrl: url,
      startsAt: new Date(endsAt - 3_600_000),
      endsAt: new Date(endsAt),
      createdAt: new Date(),
      createdById: 'admin',
    };
    return row;
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [HomeBannerController, AdminHomeBannerController],
      providers: [
        HomeBannerService,
        { provide: PrismaService, useValue: prisma },
        { provide: StorageService, useValue: storage },
        { provide: 'CACHE_MANAGER', useValue: cache },
        {
          provide: ConfigService,
          useValue: new ConfigService({
            STORAGE_PUBLIC_URL: 'https://storage.example/media',
          }),
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context) {
          const req = context.switchToHttp().getRequest() as Request;
          req.user = { userId: 'admin', roles: [role] };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    service = app.get(HomeBannerService);
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    entries.clear();
    role = Role.ADMIN;
    row = null;
    nextId = 1;
  });

  afterAll(async () => app?.close());

  it('publica solo los campos públicos y comprueba el vencimiento incluso con caché', async () => {
    const endsAt = Date.now() + 60_000;
    const current = seed(imageUrl, endsAt);
    await request(app.getHttpServer())
      .get('/home/banner')
      .expect(200, {
        banner: {
          id: current.id,
          imageUrl,
          endsAt: current.endsAt.toISOString(),
        },
      });
    expect(cache.set).toHaveBeenCalledWith(
      'home:banner',
      expect.anything(),
      30_000,
    );
    const clock = jest.spyOn(Date, 'now').mockReturnValue(endsAt);
    try {
      await request(app.getHttpServer())
        .get('/home/banner')
        .expect(200, { banner: null });
      expect(bannerTable.findFirst).toHaveBeenCalledTimes(1);
    } finally {
      clock.mockRestore();
    }
  });

  it('devuelve null cuando no hay banner', async () => {
    await request(app.getHttpServer())
      .get('/home/banner')
      .expect(200, { banner: null });
    await request(app.getHttpServer())
      .get(adminRoute)
      .expect(200, { banner: null });
  });

  it('oculta el vencido en público y lo marca inactivo para el administrador', async () => {
    seed(imageUrl, Date.now() - 1_000);
    await request(app.getHttpServer())
      .get('/home/banner')
      .expect(200, { banner: null });
    const { body } = await request(app.getHttpServer())
      .get(adminRoute)
      .expect(200);
    expect(body.banner).toMatchObject({ imageUrl, isActive: false });
  });

  it('reemplaza bajo bloqueo, invalida la caché y borra la imagen después del commit', async () => {
    seed(previousUrl, Date.now() + 60_000);
    await service.getPublic();
    storage.deleteFile.mockImplementationOnce(async () =>
      expect(row?.imageUrl).toBe(imageUrl),
    );
    const { body } = await request(app.getHttpServer())
      .post(adminRoute)
      .send({ imageUrl, durationHours: 2160 })
      .expect(201);
    expect(body.banner).toMatchObject({ id: '2', imageUrl, isActive: true });
    expect(
      Date.parse(body.banner.endsAt) - Date.parse(body.banner.startsAt),
    ).toBe(2160 * 3_600_000);
    expect(
      executeRaw.mock.calls.some(([sql]) =>
        String(sql).includes('pg_advisory_xact_lock'),
      ),
    ).toBe(true);
    expect(storage.deleteFile).toHaveBeenCalledWith(previousUrl);
    expect(await service.getPublic()).toMatchObject({ banner: { imageUrl } });
  });

  it.each([0, 2161, 1.5])(
    'rechaza %s horas con 400 en POST y PATCH',
    async (durationHours) => {
      await request(app.getHttpServer())
        .post(adminRoute)
        .send({ imageUrl, durationHours })
        .expect(400);
      await request(app.getHttpServer())
        .patch(adminRoute)
        .send({ durationHours })
        .expect(400);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('deniega todas las rutas de administración a un comprador', async () => {
    role = Role.BUYER;
    const http = request(app.getHttpServer());
    await http.get(adminRoute).expect(403);
    await http
      .post(adminRoute)
      .send({ imageUrl, durationHours: 1 })
      .expect(403);
    await http.patch(adminRoute).send({ durationHours: 1 }).expect(403);
    await http.delete(adminRoute).expect(403);
  });

  it.each([
    'https://external.example/media/uploads/categories/banner.webp',
    'https://storage.example/media/uploads/profiles/banner.webp',
  ])('rechaza una URL ajena a la carpeta de subida: %s', async (url) => {
    await request(app.getHttpServer())
      .post(adminRoute)
      .send({ imageUrl: url, durationHours: 1 })
      .expect(400);
  });

  it('renueva desde ahora incluso si el banner venció y devuelve 404 cuando no hay fila', async () => {
    await request(app.getHttpServer())
      .patch(adminRoute)
      .send({ durationHours: 1 })
      .expect(404);
    const current = seed(imageUrl, Date.now() - 60_000);
    const before = Date.now();
    const { body } = await request(app.getHttpServer())
      .patch(adminRoute)
      .send({ durationHours: 1 })
      .expect(200);
    expect(body.banner).toMatchObject({
      id: current.id,
      imageUrl,
      isActive: true,
    });
    expect(Date.parse(body.banner.startsAt)).toBeGreaterThanOrEqual(before);
    expect(
      Date.parse(body.banner.endsAt) - Date.parse(body.banner.startsAt),
    ).toBe(3_600_000);
  });

  it('el barrido conserva el activo y borra fila e imagen del vencido', async () => {
    seed(imageUrl, Date.now() + 60_000);
    await service.sweepExpired();
    expect(bannerTable.delete).not.toHaveBeenCalled();
    seed(previousUrl, Date.now() - 1_000);
    await service.sweepExpired();
    expect(row).toBeNull();
    expect(storage.deleteFile).toHaveBeenCalledWith(previousUrl);
  });

  it('el barrido conserva una imagen reutilizada por un banner posterior', async () => {
    seed(imageUrl, Date.now() - 1_000);
    cache.del.mockImplementationOnce(async (key) => {
      seed(imageUrl, Date.now() + 60_000);
      return entries.delete(key);
    });
    await service.sweepExpired();
    expect(row?.imageUrl).toBe(imageUrl);
    expect(storage.deleteFile).not.toHaveBeenCalled();
  });

  it('DELETE es idempotente y confirma aunque falle la limpieza de la imagen', async () => {
    seed(imageUrl, Date.now() + 60_000);
    storage.deleteFile.mockRejectedValueOnce(new Error('storage unavailable'));
    await request(app.getHttpServer())
      .delete(adminRoute)
      .expect(200, { deleted: true });
    expect(row).toBeNull();
    await request(app.getHttpServer())
      .delete(adminRoute)
      .expect(200, { deleted: true });
    expect(storage.deleteFile).toHaveBeenCalledTimes(1);
  });
});
