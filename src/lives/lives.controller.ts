import {ParticipantDto} from './dto/participant.dto';
import { Body, Controller, Delete, Get, Header, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import {
  LiveGiftsEnabledGuard,
  isLiveGiftsEnabled,
} from '../config/live-gifts-enabled.guard';
import { ApiExcludeController, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import { Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { PREVIEW_BOT } from '../share/share-links.util';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiEndpoint } from '../swagger';
import { LiveProgrammingService } from './live-programming.service';
import { CreateLiveScheduleDto, UpdateLiveScheduleDto } from './dto/live-schedule.dto';
import { OptionalJwtAuthGuard } from './optional-jwt.guard';
import { LivesService, MSG_ALREADY_LIVE, MSG_LIVE_NOT_ON_AIR, MSG_LIVE_PRICE_HIGHER, MSG_LIVE_PRODUCT_NOT_OWNED, MSG_PRODUCT_NOT_IN_CATALOG } from './lives.service';
import { CoinsService, MSG_INSUFFICIENT_COINS } from './coins.service';
import { GiftsService, MSG_GIFT_OWN_LIVE } from './gifts.service';
import { GiftPayoutsService } from './gift-payouts.service';
import { MSG_LIVES_UNAVAILABLE } from './lives-client.service';
import { LIVES_SIG_HEADER, LIVES_TS_HEADER, verifyLivesSignature } from './lives-security.util';
import {
  AdjustCoinsDto,
  CoinHistoryQueryDto,
  CoinValueDto,
  CreateLiveDto,
  EndLiveDto,
  GiftPayoutsQueryDto,
  ListLivesQueryDto,
  LiveServiceEventDto,
  ModerateLiveDto,
  PinLiveProductDto,
  PurchaseCoinsDto,
  RecommendedLivesQueryDto,
  RecommendationEventDto,
  SendGiftDto,
  SetLiveCatalogDto,
  UpdateCoinPackageDto,
  UpdateGiftTypeDto,
  UpdateLiveDto,
  UpsertCoinPackageDto,
  UpsertGiftTypeDto,
} from './dto/lives.dto';

const uuid = new ParseUUIDPipe();
const userIdOf = (user: any): string | null => user?.userId ?? null;

@ApiTags('Lives')
@Controller('lives')
export class LivesController {
  constructor(
    private readonly lives: LivesService,
    private readonly gifts: GiftsService,
    private readonly payouts: GiftPayoutsService,
    private readonly programming: LiveProgrammingService,
  ) {}

  @Get()
  @UseGuards(OptionalJwtAuthGuard)
  @ApiEndpoint({
    summary: 'Lives EN VIVO, programados o terminados',
    description:
      'Por defecto muestra hasta los 500 EN VIVO más recientes que coinciden con los filtros, ordenados por `viewerCount * 10 + likesCount` y luego por inicio más reciente. Cada live incluye `viewerCount` y `likesCount`. `status=SCHEDULED` = próximos (fecha ascendente). `q` busca en título, tags, tienda y productos del catálogo.',
    validation: true,
  })
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: ['data', 'meta'],
      properties: {
        data: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'viewerCount', 'likesCount'],
            properties: {
              id: { type: 'string', format: 'uuid' },
              viewerCount: { type: 'integer', minimum: 0 },
              likesCount: { type: 'integer', minimum: 0 },
            },
          },
        },
        meta: {
          type: 'object',
          properties: {
            total: { type: 'integer' },
            page: { type: 'integer' },
            limit: { type: 'integer' },
            totalPages: { type: 'integer' },
          },
        },
      },
    },
  })
  list(@Query() query: ListLivesQueryDto, @CurrentUser() user?: { userId: string }) {
    return this.lives.list(query, { userId: user?.userId });
  }

  @Get('recommended')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiEndpoint({
    summary: 'Lives recomendados (parecidos a lo que busca)',
    description:
      '`section=live` ordena los lives en curso y `section=upcoming` los programados en las próximas 24 horas. ' +
      'Con sesión se usan las señales del usuario. Para invitados se acepta `interests`. Cada ítem incluye `reason` y `matchedInterests`. ',
    validation: true,
  })
  recommended(@CurrentUser() user: any, @Query() query: RecommendedLivesQueryDto) {
    return this.lives.recommended(userIdOf(user), query);
  }

  @Post('recommended/events')
  @HttpCode(200)
  @UseGuards(OptionalJwtAuthGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  recommendationEvent(@Body() dto: RecommendationEventDto, @CurrentUser() user?: { userId: string }) {
    return this.lives.recordRecommendation(dto, user?.userId);
  }

  @Get('schedules')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  schedules(@CurrentUser() user: { userId: string }) {
    return this.programming.schedules(user.userId);
  }

  @Post('schedules')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  createSchedule(@CurrentUser() user: { userId: string }, @Body() dto: CreateLiveScheduleDto) {
    return this.programming.createSchedule(user.userId, dto);
  }

  @Patch('schedules/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  updateSchedule(
    @CurrentUser() user: { userId: string },
    @Param('id', uuid) id: string,
    @Body() dto: UpdateLiveScheduleDto,
  ) {
    return this.programming.updateSchedule(user.userId, id, dto);
  }

  @Delete('schedules/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  deleteSchedule(@CurrentUser() user: { userId: string }, @Param('id', uuid) id: string) {
    return this.programming.updateSchedule(user.userId, id, {}, true);
  }

  @Post(':id/remind')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  remind(@CurrentUser() user: { userId: string }, @Param('id', uuid) id: string) {
    return this.programming.remind(user.userId, id, true);
  }

  @Delete(':id/remind')
  @UseGuards(JwtAuthGuard)
  unremind(@CurrentUser() user: { userId: string }, @Param('id', uuid) id: string) {
    return this.programming.remind(user.userId, id, false);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  cancel(@CurrentUser() user: { userId: string }, @Param('id', uuid) id: string, @Body() dto: EndLiveDto) {
    return this.lives.cancel(user.userId, id, dto);
  }

  @Get('gifts')
  @ApiEndpoint({ summary: 'Regalos disponibles (precio en monedas, imagen, animación)' })
  giftTypes() {
    return isLiveGiftsEnabled() ? this.gifts.list() : [];
  }

  @Get('me')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({ summary: 'Mis lives (todos los estados, o filtrados por status)', auth: ['SELLER'], validation: true })
  mine(@CurrentUser() user: any, @Query() query: ListLivesQueryDto) {
    return this.lives.mine(user.userId, query);
  }

  @Get('me/eligibility')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Requisitos de mi tienda para hacer lives',
    description: '`required` es 0 para tiendas exentas. `canSell` indica si el plan permite vender.',
    auth: ['SELLER'],
    errors: { 403: 'Necesitas una tienda para hacer lives' },
  })
  @ApiOkResponse({
    schema: { example: { followersCount: 12, required: 0, canSell: true } },
  })
  eligibility(@CurrentUser() user: { userId: string }) {
    return this.lives.eligibility(user.userId);
  }

  @Get('me/earnings')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Ganancias de regalos y ventas pagadas de mis lives',
    description:
      '`pending` = regalos todavía no asignados a un depósito. `processing` / `paid` / `failed` = depósitos. ' +
      '`available` es el saldo que cumplió la retención. `canWithdraw` indica si puede retirarse y `missingBs` cuánto falta para el mínimo. ' +
      '`sales` contiene `totalBs` (decimal como string), `orders` y `byLive` (filas con `liveId`, `title`, `orders` y `totalBs`).',
    auth: ['SELLER'],
  })
  earnings(@CurrentUser() user: any) {
    return this.payouts.earnings(user.userId);
  }

  @Post('me/earnings/withdraw')
  @UseGuards(JwtAuthGuard, RolesGuard, LiveGiftsEnabledGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({ summary: 'Retirar todo el saldo disponible de regalos', auth: ['SELLER'] })
  withdraw(@CurrentUser() user: { userId: string }) {
    return this.payouts.withdraw(user.userId);
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Crear (programar) un live',
    description: 'Aplica el mínimo de seguidores de la tienda. Queda SCHEDULED hasta POST /lives/:id/start.',
    auth: ['SELLER'],
    validation: true,
    errors: {
      400: [MSG_LIVE_PRODUCT_NOT_OWNED, 'La fecha programada ya pasó'],
      403: 'Necesitas una tienda para hacer lives',
    },
  })
  create(@CurrentUser() user: any, @Body() dto: CreateLiveDto) {
    return this.lives.create(user.userId, dto);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiEndpoint({
    summary: 'Detalle del live con su catálogo',
    description:
      '`products[].currentPrice` = precio que se cobra si compras ahora desde el live (precio de live solo mientras está EN VIVO). `stockAvailable` es el stock del producto (uno solo). Token opcional (`isOwner`). ' +
      'El dueño y los administradores reciben `topLikers`: un arreglo de hasta 5 objetos `{ userId: string, name: string, avatarUrl: string | null, count: integer }`, o `[]` si no hay datos. Para los espectadores se omite el campo.',
    errors: { 404: 'Live no encontrado' },
  })
  detail(
    @CurrentUser() user: any,
    @Param('id', uuid) id: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.vary('Accept').vary('User-Agent');
    const html = /(?:^|,)\s*text\/html\s*(?:;|,|$)/i.test(req.get('Accept') ?? '');
    if (
      PREVIEW_BOT.test(req.get('User-Agent') ?? '') ||
      (html && req.accepts('application/json', 'text/html') === 'text/html')
    ) {
      res.status(302).location(`/l/${encodeURIComponent(id)}`);
      return;
    }
    return this.lives.detail(id, userIdOf(user), user?.roles?.includes(Role.ADMIN));
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({ summary: 'Editar título, portada, tags o fecha del live', auth: ['SELLER'], validation: true })
  update(@CurrentUser() user: any, @Param('id', uuid) id: string, @Body() dto: UpdateLiveDto) {
    return this.lives.update(user.userId, id, dto);
  }

  @Put(':id/products')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Catálogo del live (reemplaza la lista)',
    description:
      'Productos ACTIVOS de tu tienda con precio de live opcional (menor al normal). Si el live está EN VIVO, los espectadores lo ven al instante (evento catalog.updated).',
    auth: ['SELLER'],
    validation: true,
    errors: { 400: [MSG_LIVE_PRODUCT_NOT_OWNED, MSG_LIVE_PRICE_HIGHER, 'Hay productos repetidos en el catálogo'] },
  })
  setCatalog(@CurrentUser() user: any, @Param('id', uuid) id: string, @Body() dto: SetLiveCatalogDto) {
    return this.lives.setCatalog(user.userId, id, dto);
  }

  @Post(':id/pin')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Fijar en pantalla un producto del catálogo (productId null = quitar)',
    auth: ['SELLER'],
    validation: true,
    errors: { 400: [MSG_LIVE_NOT_ON_AIR, MSG_PRODUCT_NOT_IN_CATALOG] },
  })
  pin(@CurrentUser() user: any, @Param('id', uuid) id: string, @Body() dto: PinLiveProductDto) {
    return this.lives.pin(user.userId, id, dto);
  }

  @Post(':id/start')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Empezar el live',
    description:
      'Crea la sala en el microservicio y devuelve `publish` (ingestUrl / streamKey para transmitir, wsUrl + token PUBLISHER para el chat). ' +
      'Llamarlo con el live ya EN VIVO devuelve un token nuevo (reconexión).',
    auth: ['SELLER'],
    errors: { 409: MSG_ALREADY_LIVE, 503: MSG_LIVES_UNAVAILABLE },
  })
  start(@CurrentUser() user: any, @Param('id', uuid) id: string) {
    return this.lives.start(user.userId, id);
  }

  @Post(':id/end')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({ summary: 'Terminar el live (o cancelar uno programado)', auth: ['SELLER'], validation: true })
  end(@CurrentUser() user: any, @Param('id', uuid) id: string, @Body() dto: EndLiveDto) {
    return this.lives.end(user.userId, id, dto);
  }

  @Post(':id/moderation')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Silenciar / expulsar a un espectador',
    auth: ['SELLER'],
    validation: true,
    errors: { 400: MSG_LIVE_NOT_ON_AIR, 503: MSG_LIVES_UNAVAILABLE },
  })
  moderate(@CurrentUser() user: any, @Param('id', uuid) id: string, @Body() dto: ModerateLiveDto) {
    return this.lives.moderate(user.userId, id, dto);
  }

  @Get(':id/gifts/summary')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({ summary: 'Regalos recibidos en un live y quién regaló más', auth: ['SELLER'] })
  giftSummary(@CurrentUser() user: any, @Param('id', uuid) id: string) {
    return this.gifts.liveSummary(user.userId, id);
  }

  @Get([':id/participants/:userId', ':id/users/:userId'])
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOkResponse({ type: ParticipantDto })
  participant(
    @Param('id', uuid) id: string,
    @Param('userId', uuid) userId: string,
    @CurrentUser() user?: { userId: string },
  ) {
    return this.lives.participant(id, userId, user?.userId);
  }

  @Post(':id/join')
  @HttpCode(200)
  @UseGuards(OptionalJwtAuthGuard)
  @ApiEndpoint({
    summary: 'Unirse a un live (token del microservicio)',
    description:
      'Devuelve `playbackUrl`, `wsUrl` y un `token` VIEWER de vida corta para conectarse al microservicio. Sin sesión se puede mirar pero no comentar, dar like ni regalar (`canInteract: false`).',
    errors: { 400: MSG_LIVE_NOT_ON_AIR, 503: MSG_LIVES_UNAVAILABLE },
  })
  join(@CurrentUser() user: any, @Param('id', uuid) id: string) {
    return this.lives.join(user?.userId ? user : null, id);
  }

  @Post(':id/gifts')
  @UseGuards(JwtAuthGuard, LiveGiftsEnabledGuard)
  @ApiEndpoint({
    summary: 'Enviar un regalo',
    description:
      'Descuenta las monedas y registra el regalo en una sola operación. Reintentar con el mismo `clientRequestId` no descuenta dos veces (`duplicate: true`). Devuelve el saldo nuevo.',
    auth: true,
    validation: true,
    errors: {
      400: [MSG_INSUFFICIENT_COINS, MSG_LIVE_NOT_ON_AIR, MSG_GIFT_OWN_LIVE],
      404: ['Live no encontrado', 'Regalo no encontrado'],
    },
  })
  sendGift(@CurrentUser() user: any, @Param('id', uuid) id: string, @Body() dto: SendGiftDto) {
    return this.gifts.send(user.userId, id, dto);
  }
}

@ApiTags('Monedas (regalos de lives)')
@Controller('coins')
export class CoinsController {
  constructor(private readonly coins: CoinsService) {}

  @Get('packages')
  @ApiEndpoint({ summary: 'Paquetes de monedas a la venta' })
  packages() {
    return isLiveGiftsEnabled() ? this.coins.listPackages() : [];
  }

  @Get('wallet')
  @UseGuards(JwtAuthGuard)
  @ApiEndpoint({ summary: 'Mi saldo de monedas y recargas con QR pendientes', auth: true })
  wallet(@CurrentUser() user: any) {
    return this.coins.wallet(user.userId);
  }

  @Get('history')
  @UseGuards(JwtAuthGuard)
  @ApiEndpoint({ summary: 'Movimientos de mis monedas (recargas y regalos)', auth: true, validation: true })
  history(@CurrentUser() user: any, @Query() query: CoinHistoryQueryDto) {
    return this.coins.history(user.userId, query);
  }

  @Post('purchase')
  @UseGuards(JwtAuthGuard, LiveGiftsEnabledGuard)
  @ApiEndpoint({
    summary: 'Recargar monedas (QR)',
    description: 'Devuelve el QR. Al pagarse llegan los eventos `coins.credited` y `payment.confirmed` por el socket del back. Las monedas no se devuelven en dinero.',
    auth: true,
    validation: true,
    errors: { 404: 'Paquete de monedas no encontrado' },
  })
  purchase(@CurrentUser() user: any, @Body() dto: PurchaseCoinsDto) {
    return this.coins.purchase(user.userId, dto.packageId);
  }
}

@ApiTags('Admin - Lives')
@Controller('admin/lives')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class LivesAdminController {
  constructor(
    private readonly lives: LivesService,
    private readonly gifts: GiftsService,
    private readonly coins: CoinsService,
    private readonly payouts: GiftPayoutsService,
    private readonly programming: LiveProgrammingService,
  ) {}

  @Get()
  @UseGuards(OptionalJwtAuthGuard)
  @ApiEndpoint({ summary: 'Todos los lives (filtro opcional por status)', auth: ['ADMIN'], validation: true })
  list(@Query() query: ListLivesQueryDto) {
    return this.lives.list(query, { anyStatus: !query.status });
  }

  @Post(':id/end')
  @HttpCode(200)
  @ApiEndpoint({ summary: 'Cortar un live (moderación)', auth: ['ADMIN'], validation: true })
  end(@CurrentUser() user: any, @Param('id', uuid) id: string, @Body() dto: EndLiveDto) {
    return this.lives.end(user.userId, id, dto, 'ADMIN');
  }

  // ---------------------------------------------------------------- regalos
  @Get('gifts')
  @ApiEndpoint({ summary: 'Regalos (con su valor en Bs y el reparto plataforma / tienda)', auth: ['ADMIN'] })
  giftTypes() {
    return this.gifts.adminList();
  }

  @Post('gifts')
  @ApiEndpoint({ summary: 'Crear regalo (precio en monedas, imagen, % de la plataforma)', auth: ['ADMIN'], validation: true })
  createGift(@Body() dto: UpsertGiftTypeDto) {
    return this.gifts.create(dto);
  }

  @Patch('gifts/:id')
  @ApiEndpoint({ summary: 'Editar regalo (no cambia los ya enviados)', auth: ['ADMIN'], validation: true })
  updateGift(@Param('id', uuid) id: string, @Body() dto: UpdateGiftTypeDto) {
    return this.gifts.update(id, dto);
  }

  @Delete('gifts/:id')
  @ApiEndpoint({ summary: 'Eliminar regalo', auth: ['ADMIN'] })
  deleteGift(@Param('id', uuid) id: string) {
    return this.gifts.remove(id);
  }

  @Put('coin-value')
  @ApiEndpoint({ summary: 'Valor en Bs de 1 moneda (para pagar los regalos a las tiendas)', auth: ['ADMIN'], validation: true })
  coinValue(@Body() dto: CoinValueDto) {
    return this.gifts.setCoinValue(dto.coinValueBs);
  }

  // ---------------------------------------------------------------- monedas
  @Get('coin-packages')
  @ApiEndpoint({ summary: 'Paquetes de monedas', auth: ['ADMIN'] })
  packages() {
    return this.coins.adminPackages();
  }

  @Post('coin-packages')
  @ApiEndpoint({ summary: 'Crear paquete de monedas', auth: ['ADMIN'], validation: true })
  createPackage(@Body() dto: UpsertCoinPackageDto) {
    return this.coins.createPackage(dto);
  }

  @Patch('coin-packages/:id')
  @ApiEndpoint({ summary: 'Editar paquete (los QR ya emitidos conservan sus monedas)', auth: ['ADMIN'], validation: true })
  updatePackage(@Param('id', uuid) id: string, @Body() dto: UpdateCoinPackageDto) {
    return this.coins.updatePackage(id, dto);
  }

  @Delete('coin-packages/:id')
  @ApiEndpoint({ summary: 'Eliminar paquete', auth: ['ADMIN'] })
  deletePackage(@Param('id', uuid) id: string) {
    return this.coins.deletePackage(id);
  }

  @Post('coins/adjust')
  @ApiEndpoint({ summary: 'Ajuste manual de monedas de un usuario (+/−, con nota)', auth: ['ADMIN'], validation: true })
  adjust(@CurrentUser() user: any, @Body() dto: AdjustCoinsDto) {
    return this.coins.adjust(user.userId, dto);
  }

  // ---------------------------------------------------------------- pagos de regalos
  @Get('gift-payouts')
  @ApiEndpoint({ summary: 'Pagos de regalos a tiendas y totales (plataforma / tiendas)', auth: ['ADMIN'], validation: true })
  giftPayouts(@Query() query: GiftPayoutsQueryDto) {
    return this.payouts.adminList(query);
  }

  @Post('gift-payouts/:id/retry')
  @HttpCode(200)
  @ApiEndpoint({ summary: 'Reintentar un pago de regalos fallido', auth: ['ADMIN'] })
  retryPayout(@Param('id', uuid) id: string) {
    return this.payouts.retry(id);
  }
}

/**
 * Llamadas del microservicio de lives al back (firmadas con HMAC,
 * LIVES_SERVICE_SECRET). No es para la app.
 */
@ApiExcludeController()
@SkipThrottle()
@Controller('internal/lives')
export class LivesInternalController {
  constructor(private readonly lives: LivesService) {}

  private verify(req: RawBodyRequest<Request>, ts?: string, sig?: string) {
    const secret = process.env.LIVES_SERVICE_SECRET ?? '';
    const body = req.rawBody ?? (req.method === 'GET' ? Buffer.from('') : undefined);
    if (!verifyLivesSignature(secret, ts, body, sig)) throw new UnauthorizedException('Firma del microservicio de lives inválida');
  }

  @Post('events')
  @HttpCode(200)
  events(@Req() req: RawBodyRequest<Request>, @Headers(LIVES_TS_HEADER) ts: string, @Headers(LIVES_SIG_HEADER) sig: string, @Body() dto: LiveServiceEventDto) {
    this.verify(req, ts, sig);
    return this.lives.handleServiceEvent(dto);
  }

  @Get(':liveId/viewers/:userId')
  viewer(@Req() req: RawBodyRequest<Request>, @Headers(LIVES_TS_HEADER) ts: string, @Headers(LIVES_SIG_HEADER) sig: string, @Param('liveId', uuid) liveId: string, @Param('userId', uuid) userId: string) {
    this.verify(req, ts, sig);
    return this.lives.viewerStatus(liveId, userId);
  }
}
