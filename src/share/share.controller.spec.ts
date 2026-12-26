import { createHash } from 'node:crypto';
import type { Response } from 'express';
import type { PrismaService } from '../prisma/prisma.service';
import { ShareController } from './share.controller';
import { assertPublicStoreVisible } from '../plans/store-availability';

jest.mock('../plans/store-availability', () => ({
  assertPublicStoreVisible: jest.fn(),
  queryPausedStores: jest.fn().mockResolvedValue([]),
}));

describe('página de live compartido', () => {
  const findFirst = jest.fn();
  const controller = new ShareController({ live: { findFirst } } as unknown as PrismaService);
  const live = {
    sellerId: 's1', seller: { storeName: 'Moda' }, title: 'Ofertas',
    coverUrl: 'https://jota.bo/cover.jpg', description: null, status: 'LIVE',
  };
  const res = {
    status: jest.fn().mockReturnThis(), type: jest.fn().mockReturnThis(),
    setHeader: jest.fn(), send: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.replaceProperty(process, 'env', { PUBLIC_WEB_URL: 'https://jota.bo' });
    jest.mocked(assertPublicStoreVisible).mockResolvedValue(undefined);
    findFirst.mockResolvedValue(live);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('sirve el enlace del video vigente y oculta el vencido', async () => {
    const page = new ShareController({ storeVideo: { findFirst } } as unknown as PrismaService);
    findFirst.mockResolvedValueOnce({ ...live, caption: 'Nuevo', posterUrl: live.coverUrl }).mockResolvedValueOnce(null);
    await page.videoPage('abc', res as unknown as Response);
    expect(res.send.mock.calls[0][0]).toContain('jast://open/v/abc');
    expect(res.send.mock.calls[0][0]).toContain(live.coverUrl);
    await page.videoPage('abc', res as unknown as Response);
    expect(res.status).toHaveBeenLastCalledWith(404);
    expect(res.send.mock.calls[1][0]).not.toContain(live.coverUrl);
  });

  it.each([['BUYER', 'Ana Lopez'], ['ADMIN', 'Jast']])('sirve videos de %s sin tienda', async (authorType, name) => {
    const page = new ShareController({ storeVideo: { findFirst } } as unknown as PrismaService);
    findFirst.mockResolvedValueOnce({
      authorType, sellerId: null, seller: null, caption: 'Video nuevo', posterUrl: live.coverUrl,
      author: { email: 'ana.lopez@example.com' },
    }).mockResolvedValueOnce(null);
    const viewer = { userId: 'viewer' };
    await page.videoPage('abc', res as unknown as Response, viewer);
    expect(res.status).toHaveBeenLastCalledWith(200);
    expect(res.send.mock.calls[0][0]).toContain(name);
    expect(res.send.mock.calls[0][0]).toContain(live.coverUrl);
    expect(assertPublicStoreVisible).not.toHaveBeenCalled();
    expect(findFirst.mock.calls[0][0].where.OR).toContainEqual({ authorType: 'BUYER', author: {
      status: 'ACTIVE', deletedAt: null,
      blocksSent: { none: { blockedId: viewer.userId } },
      blocksReceived: { none: { blockerId: viewer.userId } },
    } });
    await page.videoPage('abc', res as unknown as Response, viewer);
    expect(res.status).toHaveBeenLastCalledWith(404);
  });

  it.each([
    ['LIVE', 'En vivo ahora'],
    ['SCHEDULED', 'Programado para'],
    ['ENDED', 'Este live ya terminó'],
  ])('muestra portada, tienda y estado %s', async (status, label) => {
    findFirst.mockResolvedValueOnce({ ...live, status, scheduledAt: new Date('2026-12-20T18:00Z') });
    await controller.livePage('abc', res as unknown as Response);
    expect(assertPublicStoreVisible).toHaveBeenCalledWith(expect.anything(), 's1');
    expect(res.status).toHaveBeenCalledWith(200);
    const html = res.send.mock.calls[0][0];
    expect(html).toContain('Ofertas');
    expect(html).toContain(`Moda · ${label}`);
    expect(html).toContain(live.coverUrl);
    expect(html).toContain('https://jota.bo/l/abc');
    expect(html).toContain(status === 'ENDED' ? 'jast://open/t/s1' : 'jast://open/l/abc');
    const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
    const hash = createHash('sha256').update(script).digest('base64');
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Security-Policy', expect.stringContaining(`script-src 'sha256-${hash}'`),
    );
  });

  it.each(['inexistente', 'tienda pausada', 'id inválido'])('devuelve HTML 404 si %s', async (reason) => {
    if (reason === 'inexistente') findFirst.mockResolvedValueOnce(null);
    if (reason === 'id inválido') findFirst.mockRejectedValueOnce(new Error());
    if (reason === 'tienda pausada') jest.mocked(assertPublicStoreVisible).mockRejectedValueOnce(new Error());
    await controller.livePage('abc', res as unknown as Response);
    expect(res.status).toHaveBeenCalledWith(404);
    const html = res.send.mock.calls[0][0];
    expect(html).toContain('Este live ya no está disponible');
    expect(html).toContain('Descargar en Google Play');
    expect(html).not.toContain('Ofertas');
  });
});

describe('página de perfil de videos compartido', () => {
  const findFirst = jest.fn();
  const controller = new ShareController({ user: { findFirst } } as unknown as PrismaService);
  const res = {
    status: jest.fn().mockReturnThis(), type: jest.fn().mockReturnThis(),
    setHeader: jest.fn(), send: jest.fn(),
  };
  const buyer = {
    id: 'u1', status: 'ACTIVE', deletedAt: null as Date | null, roles: ['BUYER'],
    displayName: null, email: 'ana.lopez@example.com', phone: '+59171234567',
    profilePictureUrl: 'https://jota.bo/avatar.jpg', sellerProfile: null,
  };
  const store = {
    id: 's1', storeName: 'Moda', description: 'Ropa local', logoUrl: 'https://jota.bo/logo.jpg',
    bannerUrl: null, city: 'La Paz',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.replaceProperty(process, 'env', { PUBLIC_WEB_URL: 'https://jota.bo' });
    jest.mocked(assertPublicStoreVisible).mockResolvedValue(undefined);
    findFirst.mockResolvedValue(buyer);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('muestra nombre y avatar públicos del comprador y omite sus datos de contacto', async () => {
    await controller.userPage(buyer.id, res as unknown as Response, { userId: 'viewer' });

    const { where, select } = findFirst.mock.calls[0][0];
    expect(where).toMatchObject({
      blocksSent: { none: { blockedId: 'viewer' } },
      blocksReceived: { none: { blockerId: 'viewer' } },
    });
    expect(select).not.toHaveProperty('phone');
    expect(res.status).toHaveBeenCalledWith(200);
    const html = res.send.mock.calls[0][0];
    expect(html).toContain('<h1>Ana Lopez</h1>');
    expect(html).toContain('Mira los videos de Ana Lopez en Jast.');
    expect(html).toContain('Perfil de videos');
    expect(html).toContain(buyer.profilePictureUrl);
    expect(html).toContain('<link rel="canonical" href="https://jota.bo/u/u1">');
    expect(html).toContain('jast://open/u/u1');
    expect(html).not.toContain(buyer.email);
    expect(html).not.toContain('71234567');
  });

  it('muestra la misma página que el enlace de una tienda visible', async () => {
    findFirst.mockResolvedValueOnce({ ...buyer, sellerProfile: store });
    await controller.userPage(buyer.id, res as unknown as Response);

    expect(findFirst.mock.calls[0][0].select.sellerProfile.where).toMatchObject({ deletedAt: null });
    expect(assertPublicStoreVisible).toHaveBeenCalledWith(expect.anything(), store.id);
    expect(res.status).toHaveBeenCalledWith(200);
    const html = res.send.mock.calls[0][0];
    expect(html).toContain('jast://open/t/s1');
    expect(html).toContain('https://jota.bo/t/s1');
    expect(html).toContain(store.logoUrl);
    expect(html).not.toContain(buyer.email);
    expect(html).not.toContain('71234567');

    const storeController = new ShareController({ sellerProfile: { findFirst } } as unknown as PrismaService);
    findFirst.mockResolvedValueOnce(store);
    await storeController.storePage(store.id, res as unknown as Response);
    expect(res.send.mock.calls[1][0]).toBe(html);
  });

  it('muestra el perfil personal si su tienda deja de estar visible', async () => {
    findFirst.mockResolvedValueOnce({ ...buyer, sellerProfile: store });
    jest.mocked(assertPublicStoreVisible).mockRejectedValueOnce(new Error());
    await controller.userPage(buyer.id, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send.mock.calls[0][0]).toContain('jast://open/u/u1');
    expect(res.send.mock.calls[0][0]).not.toContain(store.storeName);
  });

  it.each([
    ['suspendida', { ...buyer, status: 'SUSPENDED' }],
    ['borrada', { ...buyer, deletedAt: new Date() }],
    ['ADMIN', { ...buyer, roles: ['BUYER', 'ADMIN'] }],
    ['inexistente', null],
  ] as const)('devuelve HTML 404 para una cuenta %s', async (_label, account) => {
    findFirst.mockImplementationOnce(async ({ where }) => {
      if (account && account.id === where.id && account.status === where.status &&
          account.deletedAt === where.deletedAt && !account.roles.includes(where.NOT.roles.has)) {
        return account;
      }
      return null;
    });
    await controller.userPage(buyer.id, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(assertPublicStoreVisible).not.toHaveBeenCalled();
    const html = res.send.mock.calls[0][0];
    expect(html).toContain('Perfil no disponible');
    expect(html).toContain('Este perfil ya no está disponible');
    expect(html).toContain('Descarga Jast para ver otros videos.');
    expect(html).not.toContain(buyer.profilePictureUrl);
    expect(html).not.toContain(buyer.email);
    expect(html).not.toContain('71234567');
  });

  it('devuelve HTML 404 si la consulta rechaza un identificador inválido', async () => {
    findFirst.mockRejectedValueOnce(new Error());
    await controller.userPage('id-invalido', res as unknown as Response);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.send.mock.calls[0][0]).toContain('Perfil no disponible');
  });
});

describe('enlace de descarga de Jast', () => {
  const appStore = 'https://apps.apple.com/app/id6844052607';
  const googlePlay = 'https://play.google.com/store/apps/details?id=devdrez.jota_store';
  const controller = new ShareController({} as PrismaService);
  const response = {
    setHeader: jest.fn(),
    vary: jest.fn(),
    status: jest.fn().mockReturnThis(),
    type: jest.fn().mockReturnThis(),
    send: jest.fn(),
    redirect: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.replaceProperty(process, 'env', {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function download(userAgent?: string) {
    controller.downloadPage(userAgent, response as unknown as Response);
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(response.vary).toHaveBeenCalledWith('User-Agent');
  }

  it.each(['iPhone', 'Android'])('muestra el próximo lanzamiento en %s', (userAgent) => {
    download(userAgent);
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.type).toHaveBeenCalledWith('text/html; charset=utf-8');
    expect(response.send).toHaveBeenCalledWith(expect.stringContaining('Jast llega muy pronto'));
    expect(response.send).toHaveBeenCalledWith(expect.stringContaining('Muy pronto en App Store y Google Play'));
    expect(response.redirect).not.toHaveBeenCalled();
  });

  it.each([
    ['iPhone', appStore],
    ['iPad', appStore],
    ['iPod', appStore],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X) Mobile/15E148 Safari/604.1', appStore],
    ['Android', googlePlay],
  ])('redirige %s a su tienda con HTTP 302', (userAgent, storeUrl) => {
    process.env.APP_DOWNLOADS_ENABLED = 'true';
    download(userAgent);
    expect(response.redirect).toHaveBeenCalledWith(302, storeUrl);
  });

  it('usa IOS_STORE_URL cuando está definida', () => {
    process.env.APP_DOWNLOADS_ENABLED = 'true';
    process.env.IOS_STORE_URL = 'https://apps.apple.com/bo/app/id6844052607';
    download('iPhone');
    expect(response.redirect).toHaveBeenCalledWith(302, process.env.IOS_STORE_URL);
  });

  it.each(['Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605.1', undefined])(
    'muestra ambos enlaces para el User-Agent %s',
    (userAgent) => {
      process.env.APP_DOWNLOADS_ENABLED = 'true';
      download(userAgent);
      expect(response.status).toHaveBeenCalledWith(200);
      expect(response.type).toHaveBeenCalledWith('text/html; charset=utf-8');
      const html = response.send.mock.calls[0][0];
      expect(html).toContain(`href="${appStore}">Descargar en App Store`);
      expect(html).toContain(`href="${googlePlay}">Descargar en Google Play`);
      expect(html).toContain('<link rel="stylesheet" href="/estilo.css">');
      expect(html).not.toMatch(/<style\b|<script\b|\sstyle=/i);
      expect(response.redirect).not.toHaveBeenCalled();
    },
  );
});
