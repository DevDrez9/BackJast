import { isSellerIdentityRequired } from '../config/app-settings';
import { assertPublicStoreVisible } from '../plans/store-availability';
import { Controller, Get, Headers, Param, Res, UseGuards } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { SellerProfile } from '@prisma/client';
import type { Response } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { Public } from '../common/decorators/public.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { OptionalJwtAuthGuard } from '../lives/optional-jwt.guard';
import { viewerAvatar } from '../lives/live-avatar';
import { resolveDisplayName } from '../users/display-name.util';
import { officialVideoName, ready, videoAuthorSelect, visibleSeller, visibleUser, visibleVideos } from '../videos/video-visibility';
import { ApiEndpoint } from '../swagger';
import { ShareConfigDto } from '../swagger/responses-pedidos';
import { appleAppSiteAssociation, assetLinks, OPEN_APP_SCRIPT_HASH, renderDownloadPage, renderSharePage, shareConfig } from './share-links.util';
import type { ShareConfig } from './share-links.util';

/** Autoriza el script de selección del enlace mediante su hash. */
const PAGE_CSP = `default-src 'none'; script-src 'sha256-${OPEN_APP_SCRIPT_HASH}'; img-src https: http: data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
const storePageSelect = { id: true, storeName: true, description: true, logoUrl: true, bannerUrl: true, city: true } as const;

/**
 * Enlaces para compartir (/p/:productId, /t/:sellerId, /l/:liveId, /v/:id,
 * /u/:userId) y archivos de
 * verificación de App Links / Universal Links. Se sirven en la raíz del
 * dominio de PUBLIC_WEB_URL (el dominio o su proxy debe apuntar al back para
 * /p/*, /t/*, /l/*, /v/*, /u/* y /.well-known/*).
 */
@ApiTags('Compartir')
@Controller()
export class ShareController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get('config/share')
  @ApiEndpoint({
    summary: 'Configuración de los enlaces para compartir',
    description:
      '`enabled=false` mientras no esté configurado `PUBLIC_WEB_URL`: el front no debe mostrar «Compartir». ' +
      'Con `enabled=true`, el enlace de un producto es `productUrlTemplate` con `{productId}` y el de una tienda `storeUrlTemplate` con `{sellerId}`. ' +
      '`androidPackage`/`iosAppIds` son los de la app que abre los enlaces.',
  })
  @ApiOkResponse({ type: ShareConfigDto })
  config() {
    return shareConfig();
  }

  @Public()
  @Get(['app', 'descargar'])
  @ApiExcludeEndpoint()
  downloadPage(@Headers('user-agent') userAgent: string | undefined, @Res() res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    res.vary('User-Agent');

    const config = shareConfig();
    const enabled = process.env.APP_DOWNLOADS_ENABLED === 'true';
    if (enabled && userAgent) {
      const isIos = /iPhone|iPad|iPod/i.test(userAgent) ||
        (/Macintosh/i.test(userAgent) && /Mobile/i.test(userAgent));
      if (isIos) return res.redirect(302, config.iosStoreUrl);
      if (/Android/i.test(userAgent)) return res.redirect(302, config.androidStoreUrl);
    }

    return res.status(200).type('text/html; charset=utf-8').send(renderDownloadPage(enabled, config));
  }

  @Public()
  @Get('.well-known/assetlinks.json')
  @ApiExcludeEndpoint()
  assetLinks(@Res() res: Response) {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.type('application/json').send(JSON.stringify(assetLinks()));
  }

  @Public()
  @Get(['.well-known/apple-app-site-association', 'apple-app-site-association'])
  @ApiExcludeEndpoint()
  appleAssociation(@Res() res: Response) {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.type('application/json').send(JSON.stringify(appleAppSiteAssociation()));
  }

  @Public()
  @Get('p/:productId')
  @ApiExcludeEndpoint()
  async productPage(@Param('productId') productId: string, @Res() res: Response) {
    const cfg = shareConfig();
    const product = await this.prisma.product
      .findFirst({
        where: { id: productId, status: 'ACTIVE', deletedAt: null, seller: { deletedAt: null } },
        select: { id: true, sellerId: true, title: true, description: true, price: true, imageUrls: true, city: true, seller: { select: { storeName: true } } },
      })
      .catch(() => null);
    if (product) await assertPublicStoreVisible(this.prisma, product.sellerId);
    const url = cfg.baseUrl ? `${cfg.baseUrl}/p/${encodeURIComponent(productId)}` : null;
    const html = product
      ? renderSharePage({
          route: 'p',
          id: productId,
          title: product.title,
          description: product.description,
          imageUrl: product.imageUrls?.[0] ?? null,
          canonicalUrl: url,
          heading: product.title,
          subheading: `Bs ${Number(product.price).toFixed(2)} · ${product.seller.storeName}${product.city ? ` · ${product.city}` : ''}`,
          config: cfg,
        })
      : renderSharePage({
          route: 'p',
          id: productId,
          title: 'Producto no disponible',
          description: 'Este producto ya no está publicado en Jast.',
          imageUrl: null,
          canonicalUrl: url,
          heading: 'Este producto ya no está disponible',
          subheading: 'Descarga Jast para ver otros productos.',
          config: cfg,
        });
    this.sendPage(res, html, product ? 200 : 404);
  }

  @Public()
  @Get('t/:sellerId')
  @ApiExcludeEndpoint()
  async storePage(@Param('sellerId') sellerId: string, @Res() res: Response) {
    const cfg = shareConfig();
    const store = await this.prisma.sellerProfile
      .findFirst({
        where: { id: sellerId, deletedAt: null },
        select: storePageSelect,
      })
      .catch(() => null);
    if (store) {
      await assertPublicStoreVisible(this.prisma, store.id);
      return this.sendStorePage(res, store, cfg);
    }

    const url = cfg.baseUrl ? `${cfg.baseUrl}/t/${encodeURIComponent(sellerId)}` : null;
    return this.sendPage(res, renderSharePage({
      route: 't',
      id: sellerId,
      title: 'Tienda no disponible',
      description: 'Esta tienda ya no está en Jast.',
      imageUrl: null,
      canonicalUrl: url,
      heading: 'Esta tienda ya no está disponible',
      subheading: 'Descarga Jast para ver otras tiendas.',
      config: cfg,
    }), 404);
  }

  @Public()
  @Get('u/:userId')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiExcludeEndpoint()
  async userPage(@Param('userId') userId: string, @Res() res: Response, @CurrentUser() viewer?: { userId: string }) {
    const config = shareConfig();
    const seller = await visibleSeller(this.prisma, viewer?.userId);
    const user = await this.prisma.user.findFirst({
      where: { id: userId, ...visibleUser(viewer?.userId), NOT: { roles: { has: 'ADMIN' } } },
      select: {
        ...videoAuthorSelect,
        sellerProfile: { where: seller, select: storePageSelect },
      },
    }).catch(() => null);
    const page = {
      route: 'u' as const,
      id: userId,
      canonicalUrl: config.baseUrl ? `${config.baseUrl}/u/${encodeURIComponent(userId)}` : null,
      config,
    };

    if (!user) {
      return this.sendPage(res, renderSharePage({
        ...page,
        title: 'Perfil no disponible',
        description: 'Este perfil ya no está disponible',
        imageUrl: null,
        heading: 'Este perfil ya no está disponible',
        subheading: 'Descarga Jast para ver otros videos.',
      }), 404);
    }

    const store = user.sellerProfile;
    if (store && await assertPublicStoreVisible(this.prisma, store.id).then(() => true, () => false)) {
      return this.sendStorePage(res, store, config);
    }

    const name = resolveDisplayName(user);
    return this.sendPage(res, renderSharePage({
      ...page,
      title: name,
      description: `Mira los videos de ${name} en Jast.`,
      imageUrl: viewerAvatar(user),
      heading: name,
      subheading: 'Perfil de videos',
    }), 200);
  }

  @Public()
  @Get('v/:id')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiExcludeEndpoint()
  async videoPage(@Param('id') id: string, @Res() res: Response, @CurrentUser() viewer?: { userId: string }) {
    const config = shareConfig();
    const userId = viewer?.userId;
    const video = await this.prisma.storeVideo.findFirst({
      where: { id, ...ready(), ...visibleVideos({
        deletedAt: null,
        user: { status: 'ACTIVE' },
        ...((await isSellerIdentityRequired(this.prisma)) ? { kycStatus: 'APPROVED' as const } : {}),
      }, userId) },
      select: {
        authorType: true, author: { select: videoAuthorSelect }, sellerId: true,
        caption: true, posterUrl: true, seller: { select: { storeName: true } },
      },
    });
    const available = video && (!video.sellerId || await assertPublicStoreVisible(this.prisma, video.sellerId).then(() => true, () => false));
    const title = available
      ? video.seller?.storeName ?? (video.authorType === 'ADMIN' ? officialVideoName : resolveDisplayName(video.author))
      : 'Video no disponible';
    const description = available ? video.caption || 'Mira este video en Jast' : 'Este video ya no está disponible.';
    return this.sendPage(res, renderSharePage({
      route: 'v', id, config, canonicalUrl: config.baseUrl ? config.baseUrl + '/v/' + encodeURIComponent(id) : null,
      title, description, heading: title, subheading: description, imageUrl: available ? video.posterUrl : null,
    }), available ? 200 : 404);
  }

  @Public()
  @Get('l/:liveId')
  @ApiExcludeEndpoint()
  async livePage(@Param('liveId') liveId: string, @Res() res: Response) {
    const cfg = shareConfig();
    const live = await this.prisma.live
      .findFirst({
        where: { id: liveId, seller: { deletedAt: null } },
        select: {
          sellerId: true, title: true, description: true, coverUrl: true,
          status: true, scheduledAt: true, seller: { select: { storeName: true } },
        },
      })
      .catch(() => null);
    const page = {
      route: 'l' as const,
      id: liveId,
      canonicalUrl: cfg.baseUrl ? `${cfg.baseUrl}/l/${encodeURIComponent(liveId)}` : null,
      config: cfg,
    };
    const visible = live && await assertPublicStoreVisible(this.prisma, live.sellerId).then(() => true, () => false);
    if (!live || !visible) {
      return this.sendPage(res, renderSharePage({
        ...page,
        title: 'Live no disponible',
        description: 'Este live ya no está disponible en Jast.',
        imageUrl: null,
        heading: 'Este live ya no está disponible',
        subheading: 'Descarga Jast para ver otros lives.',
      }), 404);
    }

    let status = 'Este live ya terminó';
    if (live.status === 'LIVE') status = 'En vivo ahora';
    if (live.status === 'SCHEDULED') {
      status = live.scheduledAt
        ? `Programado para ${live.scheduledAt.toLocaleString('es-BO', {
            timeZone: 'America/La_Paz', dateStyle: 'medium', timeStyle: 'short',
          })}`
        : 'Programado';
    }
    this.sendPage(res, renderSharePage({
      ...page,
      ...(live.status === 'ENDED' ? { route: 't' as const, id: live.sellerId } : {}),
      title: live.title,
      description: live.description ?? live.title,
      imageUrl: live.coverUrl,
      heading: live.title,
      subheading: [live.seller.storeName, status].filter(Boolean).join(' · '),
    }), 200);
  }

  private sendStorePage(res: Response, store: Pick<SellerProfile, keyof typeof storePageSelect>, config: ShareConfig) {
    return this.sendPage(res, renderSharePage({
      route: 't',
      id: store.id,
      title: store.storeName,
      description: store.description ?? `Mira los productos de ${store.storeName} en Jast.`,
      imageUrl: store.logoUrl ?? store.bannerUrl ?? null,
      canonicalUrl: config.baseUrl ? `${config.baseUrl}/t/${encodeURIComponent(store.id)}` : null,
      heading: store.storeName,
      subheading: [store.city, store.description].filter(Boolean).join(' · ') || null,
      config,
    }), 200);
  }

  private sendPage(res: Response, html: string, status: number) {
    res.status(status);
    res.setHeader('Content-Security-Policy', PAGE_CSP);
    res.setHeader('Cache-Control', 'no-store');
    res.type('text/html; charset=utf-8').send(html);
  }
}
