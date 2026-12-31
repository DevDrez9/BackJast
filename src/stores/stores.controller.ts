import {BusinessRecordDto,MapResponseDto,WallResponseDto,BusinessDto,EditBusinessDto,BusinessOrderDto,FollowPreferenceDto,WallDto,BoundsDto} from './community.dto';
import { LiveWordsDto } from './dto/live-words.dto';
import { FollowersQueryDto, FollowersResponseDto } from './dto/followers.dto';
import { Controller, Get, Post, Header, Patch, Put, Delete, Body, Param, SetMetadata, UseGuards, UseInterceptors, Query, Optional, ParseUUIDPipe, BadRequestException, HttpCode } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { THROTTLE_AFTER_AUTH } from '../common/guards/global-throttler.guard';
import { CacheInterceptor, CacheTTL } from '@nestjs/cache-manager';
import { StoresService } from './stores.service';
import { UpdateBankDetailsDto } from './dto/update-bank-details.dto';
import { TopRatedStoresDto } from './dto/top-rated-stores.dto';
import { SearchStoresQueryDto, SearchStoresResponseDto } from './dto/search-stores.dto';
import { UpdateStoreProfileDto } from './dto/update-store-profile.dto';
import { PaymentQrDto, UpdatePaymentQrDto } from './dto/payment-qr.dto';
import { CatalogQueryDto } from './dto/catalog-query.dto';
import { EarningsQueryDto } from './dto/earnings-query.dto';
import { EarningsService, MSG_EARNINGS_OWNER_ONLY } from './earnings.service';
import { MSG_EARNINGS_REPORT_BENEFIT } from '../plans/plan-benefits.util';
import { ApiTags, ApiOkResponse, ApiCreatedResponse, ApiNoContentResponse } from '@nestjs/swagger';
import {
  ApiEndpoint,
  TopRatedStoreDto,
  BankDetailsUpdatedDto,
  BankDetailsMaskedDto,
  StoreProfileDto,
  PublicStoreDto,
  StoreWhatsappDto,
  StoreFollowStatusDto,
  PublicSubscriptionPlanDto,
  StoreCatalogResponseDto,
  EarningsResponseDto,
} from '../swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { LivesService } from '../lives/lives.service';
import { ListLivesQueryDto } from '../lives/dto/lives.dto';
import { OptionalJwtAuthGuard } from '../lives/optional-jwt.guard';
import { Role } from '@prisma/client';

@ApiTags('Stores')
@Controller('stores')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SELLER)
export class StoresController {
  constructor(
    private readonly storesService: StoresService,
    private readonly earningsService: EarningsService,
    @Optional() private readonly lives?: LivesService,
  ) {}

  @Get('me/businesses')
  @ApiOkResponse({ type: [BusinessRecordDto] })
  businesses(@CurrentUser() user: { userId: string }) {
    return this.storesService.businesses(user.userId);
  }

  @Post('me/businesses')
  @ApiCreatedResponse({ type: BusinessRecordDto })
  createBusiness(@CurrentUser() user: { userId: string }, @Body() data: BusinessDto) {
    return this.storesService.businesses(user.userId, { create: data });
  }

  @Patch('me/businesses/:id')
  @ApiOkResponse({ type: BusinessRecordDto })
  editBusiness(@CurrentUser() user: { userId: string }, @Param('id') id: string, @Body() data: EditBusinessDto) {
    return this.storesService.businesses(user.userId, { id, data });
  }

  @Delete('me/businesses/:id')
  @ApiOkResponse({ schema: { type: 'object', properties: { deleted: { type: 'boolean' } } } })
  deleteBusiness(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.storesService.businesses(user.userId, { id });
  }

  @Put('me/businesses/order')
  @ApiOkResponse({ type: [BusinessRecordDto] })
  orderBusinesses(@CurrentUser() user: { userId: string }, @Body() data: BusinessOrderDto) {
    return this.storesService.businesses(user.userId, { ids: data.ids });
  }

  @Patch(':sellerId/follow')
  @Roles()
  @ApiOkResponse({ type: FollowPreferenceDto })
  preference(
    @CurrentUser() user: { userId: string },
    @Param('sellerId') sellerId: string,
    @Body() data: FollowPreferenceDto,
  ) {
    return this.storesService.preference(user.userId, sellerId, data.notifyLives);
  }

  @Get('wall')
  @Public()
  @Roles()
  @ApiOkResponse({ type: WallResponseDto })
  wall(@Query() query: WallDto) {
    return this.storesService.wall(query);
  }

  @Get('map')
  @Public()
  @Roles()
  @ApiOkResponse({ type: MapResponseDto })
  map(@Query() query: BoundsDto) {
    return this.storesService.map(query);
  }

  @Get('me/followers')
  @Header('Cache-Control', 'no-store')
  @ApiEndpoint({
    summary: 'Seguidores de mi tienda, más recientes primero',
    auth: ['SELLER'],
    validation: true,
    errors: { 400: 'Cursor inválido', 404: 'Perfil de vendedor no encontrado' },
  })
  @ApiOkResponse({ type: FollowersResponseDto })
  followers(@CurrentUser() user: { userId: string }, @Query() query: FollowersQueryDto) {
    return this.storesService.followers(user.userId, query);
  }

  @Get('me/live-blocked-words')
  @ApiEndpoint({ summary: 'Palabras restringidas de mis lives', auth: ['SELLER'] })
  getWords(@CurrentUser() user: { userId: string }) {
    return this.storesService.liveWords(user.userId);
  }

  @Put('me/live-blocked-words')
  @ApiEndpoint({ summary: 'Actualizar palabras restringidas de mis lives', auth: ['SELLER'], validation: true })
  putWords(@CurrentUser() user: { userId: string }, @Body() dto: LiveWordsDto) {
    return this.storesService.liveWords(user.userId, dto.words);
  }

  @Get('profile')
  @ApiEndpoint({ summary: 'Perfil de mi tienda', auth: ['SELLER'], errors: { 404: 'Perfil de vendedor no encontrado' } })
  @ApiOkResponse({ type: StoreProfileDto })
  getStoreProfile(@CurrentUser() user: { userId: string }) {
    return this.storesService.getStoreProfile(user.userId);
  }

  @Get('me/earnings')
  @ApiEndpoint({
    summary: 'Ingresos y ganancia real de mi tienda (solo el dueño)',
    description:
      'Resumen de la sección de ingresos: ventas brutas, comisión, ingreso neto, inversión (valor de compra de lo vendido) y ' +
      '**ganancia real = neto − inversión**, con margen. Cuenta las órdenes pagadas (HELD_IN_ESCROW, PROCESSING_PAYOUT, ' +
      'RELEASED_TO_SELLER, DISPUTED) por fecha de pago; las reembolsadas no cuentan. El delivery no es ingreso de la tienda.\n\n' +
      'La inversión se copia del `costPrice` del producto al momento de la venta (cambiarlo después no altera ventas pasadas). ' +
      'Las ventas de productos sin costo cargado no entran en `profit`: se informan en `ordersWithoutCost` / `netWithoutCost`.\n\n' +
      '`byStatus` separa lo liberado, lo retenido en escrow y lo que está en disputa; `series` agrupa por día o mes (hora de Bolivia) ' +
      'y `topProducts` son los 10 productos con más ganancia. Por defecto: últimos 30 días.\n\n' +
      '**Beneficio de suscripción:** solo para planes con `hasEarningsReport` (ver `benefits` en GET /plans). Sin el beneficio responde 403.',
    auth: ['SELLER'],
    validation: true,
    errors: {
      400: ['Rango de fechas inválido', 'El rango máximo es de 366 días'],
      403: [MSG_EARNINGS_OWNER_ONLY, MSG_EARNINGS_REPORT_BENEFIT],
    },
  })
  @ApiOkResponse({ type: EarningsResponseDto })
  getEarnings(@CurrentUser() user: any, @Query() query: EarningsQueryDto) {
    return this.earningsService.getEarnings(user.userId, query);
  }

  @Get('top-rated')
  @Public()
  @ApiEndpoint({
    summary: 'Ranking de tiendas mejor calificadas (por ciudad o nacional)',
    description:
      'Mínimo 3 reseñas visibles. Solo se exige KYC aprobado si sellerIdentityRequired es true. Orden: averageRating desc, luego totalReviews desc. ' +
      '`city` es opcional: sin ella es el ranking nacional (o del `department`). La ciudad se compara exacta, sin distinguir mayúsculas, ' +
      'con la ciudad que cada tienda configura en `PATCH /stores/profile`. Si no hay resultados se omite la ciudad y se conserva el departamento.',
    validation: true,
  })
  @ApiOkResponse({ type: [TopRatedStoreDto] })
  getTopRatedStores(@Query() query: TopRatedStoresDto) {
    return this.storesService.getTopRatedStores(query);
  }

  @Get('search')
  @Public()
  @ApiEndpoint({
    summary: 'Buscar tiendas por nombre en toda Bolivia',
    description:
      'Todas las palabras deben aparecer en el nombre, sin distinguir mayúsculas. Primero aparecen los nombres que empiezan por el texto buscado.',
    validation: true,
  })
  @ApiOkResponse({ type: SearchStoresResponseDto })
  searchStores(@Query() query: SearchStoresQueryDto) {
    return this.storesService.searchStores(query);
  }

  @Patch('bank-details')
  @ApiEndpoint({
    summary: 'Configurar / actualizar mi cuenta bancaria',
    description:
      'Los 3 datos sensibles se guardan cifrados. Es requisito para publicar productos y para recibir los payouts.',
    auth: ['SELLER'],
    validation: true,
    errors: { 404: 'Perfil de vendedor no encontrado' },
  })
  @ApiOkResponse({ type: BankDetailsUpdatedDto })
  updateBankDetails(@CurrentUser() user: any, @Body() dto: UpdateBankDetailsDto) {
    return this.storesService.updateBankDetails(user.userId, dto);
  }

  @Get('bank-details')
  @ApiEndpoint({
    summary: 'Ver mi cuenta bancaria (enmascarada)',
    description: 'Devuelve los últimos 4 dígitos con prefijo `****`. Campos en null si nunca se configuró.',
    auth: ['SELLER'],
    errors: { 404: 'Perfil de vendedor no encontrado' },
  })
  @ApiOkResponse({ type: BankDetailsMaskedDto })
  getBankDetails(@CurrentUser() user: any) {
    return this.storesService.getBankDetails(user.userId);
  }

  @Get('subscription/plans')
  @UseInterceptors(CacheInterceptor)
  @CacheTTL(300000)
  @Public()
  @ApiEndpoint({
    summary: 'Planes de suscripción disponibles (alias de GET /plans)',
    description:
      'Cada plan con sus `options` activas (NONE / MONTHLY / ANNUAL: precio y comisión). Para suscribirse: `POST /stores/me/subscription`. Cacheado 5 min.',
  })
  @ApiOkResponse({ type: [PublicSubscriptionPlanDto] })
  getSubscriptionPlans() {
    return this.storesService.getSubscriptionPlans();
  }

  @Get('me/payment-qr')
  @ApiEndpoint({
    summary: 'Consultar el QR de cobro de mi tienda',
    auth: ['SELLER'],
    errors: { 404: 'Perfil de vendedor no encontrado' },
  })
  @ApiOkResponse({ type: PaymentQrDto })
  getPaymentQr(@CurrentUser() user: { userId: string }) {
    return this.storesService.getPaymentQr(user.userId);
  }

  @Put('me/payment-qr')
  @ApiEndpoint({
    summary: 'Guardar el QR de cobro de mi tienda',
    description: 'Subir la imagen antes con POST /storage/upload (context=profiles).',
    auth: ['SELLER'],
    validation: true,
    errors: { 400: 'El vencimiento debe ser futuro y como máximo a 2 años', 404: 'Perfil de vendedor no encontrado' },
  })
  @ApiOkResponse({ type: PaymentQrDto })
  updatePaymentQr(@CurrentUser() user: { userId: string }, @Body() dto: UpdatePaymentQrDto) {
    return this.storesService.updatePaymentQr(user.userId, dto);
  }

  @Delete('me/payment-qr')
  @HttpCode(204)
  @ApiEndpoint({
    summary: 'Quitar el QR de cobro de mi tienda',
    auth: ['SELLER'],
    errors: { 404: 'Perfil de vendedor no encontrado' },
  })
  @ApiNoContentResponse()
  async deletePaymentQr(@CurrentUser() user: { userId: string }) {
    await this.storesService.deletePaymentQr(user.userId);
  }

  @Patch('profile')
  @ApiEndpoint({
    summary: 'Editar el perfil público de mi tienda',
    description:
      'Nombre, logo, banner, descripción («Sobre la tienda»), categoría/subcategoría, departamento y ciudad, ubicación de recojo (zona + pin) ' +
      '(`pickup*`, obligatoria para vender) y respuesta automática del chat. Todos opcionales; mandar solo lo que cambia. ' +
      'Devuelve el perfil propio completo, incluidos recojo, respuesta automática y `showWhatsapp` (también en `GET /users/me` → `sellerProfile`). ' +
      'Las imágenes se suben antes con `POST /storage/upload` (context=profiles); las anteriores se borran del storage. ' +
      'La ciudad es la que usa el ranking `GET /stores/top-rated`.',
    auth: ['SELLER'],
    validation: true,
    errors: {
      400: ['No enviaste ningún cambio', 'La subcategoría no pertenece a la categoría de la tienda'],
      404: ['Perfil de vendedor no encontrado', 'Categoría no encontrada', 'Subcategoría no encontrada'],
      409: 'Ya existe una tienda con ese nombre',
    },
  })
  @ApiOkResponse({ type: StoreProfileDto })
  updateStoreProfile(@CurrentUser() user: any, @Body() dto: UpdateStoreProfileDto) {
    return this.storesService.updateStoreProfile(user.userId, dto);
  }

  @Get(':sellerId/catalog')
  @UseGuards(OptionalJwtAuthGuard)
  @Public()
  @ApiEndpoint({
    summary: 'Catálogo de una tienda por fecha de publicación',
    description:
      'Productos ACTIVE de la tienda, más recientes primero (`publishedAt` desc). Cada producto trae su `publishedAt` para mostrar la fecha. ' +
      'Con `groupBy=day` devuelve `groups: [{ date: "2026-09-28", products: [...] }]` (hora de Bolivia). Scroll infinito con `nextCursor`.',
    validation: true,
    errors: { 400: 'Cursor inválido', 404: 'Tienda no encontrada' },
  })
  @ApiOkResponse({ type: StoreCatalogResponseDto })
  getCatalog(@Param('sellerId') sellerId: string, @Query() query: CatalogQueryDto, @CurrentUser() user?: { roles: Role[] }) {
    return this.storesService.getCatalog(sellerId, query, user?.roles?.includes(Role.ADMIN));
  }

  @Get(':sellerId/lives')
  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  storeLives(
    @Param('sellerId', ParseUUIDPipe) sellerId: string,
    @Query() query: ListLivesQueryDto,
    @CurrentUser() user?: { userId: string },
  ) {
    if (query.status === 'ENDED') throw new BadRequestException('Usa status=SCHEDULED o status=LIVE');
    return this.lives!.list({ ...query, sellerId }, { userId: user?.userId });
  }

  @Get(':sellerId/live-schedules')
  @Public()
  liveSchedules(@Param('sellerId', ParseUUIDPipe) sellerId: string) {
    return this.lives!.storeSchedules(sellerId);
  }

  @Get('following/me')
  @Roles(Role.BUYER, Role.SELLER)
  following(@CurrentUser() user: { userId: string }) {
    return this.storesService.following(user.userId);
  }

  @Get(':sellerId/follow')
  @Roles()
  @Header('Cache-Control', 'no-store')
  @ApiEndpoint({
    summary: 'Consultar mi seguimiento de la tienda',
    auth: true,
    errors: { 404: 'Tienda no encontrada' },
  })
  @ApiOkResponse({ type: StoreFollowStatusDto })
  getFollowStatus(@CurrentUser() user: { userId: string }, @Param('sellerId') sellerId: string) {
    return this.storesService.getFollowStatus(user.userId, sellerId);
  }

  @Post(':sellerId/follow')
  @Roles(Role.BUYER, Role.SELLER)
  @ApiEndpoint({
    summary: 'Seguir una tienda',
    auth: ['BUYER', 'SELLER'],
    errors: {
      400: 'No puedes seguir tu propia tienda',
      403: 'Tu cuenta debe estar activa',
      404: 'Tienda no encontrada',
    },
  })
  @ApiCreatedResponse({ type: StoreFollowStatusDto })
  follow(@CurrentUser() user: { userId: string }, @Param('sellerId') sellerId: string) {
    return this.storesService.setFollowing(user.userId, sellerId, true);
  }

  @Delete(':sellerId/follow')
  @Roles(Role.BUYER, Role.SELLER)
  @ApiEndpoint({
    summary: 'Dejar de seguir una tienda',
    auth: ['BUYER', 'SELLER'],
    errors: {
      400: 'No puedes seguir tu propia tienda',
      403: 'Tu cuenta debe estar activa',
      404: 'Tienda no encontrada',
    },
  })
  @ApiOkResponse({ type: StoreFollowStatusDto })
  unfollow(@CurrentUser() user: { userId: string }, @Param('sellerId') sellerId: string) {
    return this.storesService.setFollowing(user.userId, sellerId, false);
  }

  @Get(':sellerId/whatsapp')
  @Roles()
  @SetMetadata(THROTTLE_AFTER_AUTH, true)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60000, getTracker: (req) => req.user.userId } })
  @Header('Cache-Control', 'private, no-store')
  @ApiEndpoint({
    summary: 'Consultar el WhatsApp de una tienda',
    auth: true,
    throttle: '20 solicitudes por minuto por usuario',
    errors: { 404: 'Esta tienda no muestra su WhatsApp' },
  })
  @ApiOkResponse({ type: StoreWhatsappDto })
  getWhatsapp(@Param('sellerId') sellerId: string, @CurrentUser() user: { userId: string }) {
    return this.storesService.getWhatsapp(sellerId, user.userId);
  }

  // Debe ir al final: ':sellerId' capturaría 'staff', 'profile', etc.
  @Get(':sellerId')
  @Header('Cache-Control', 'no-store')
  @UseGuards(OptionalJwtAuthGuard)
  @Public()
  @ApiEndpoint({
    summary: 'Perfil público de una tienda',
    description:
      '`sellerId` = SellerProfile.id (p. ej. `product.sellerId`). `userId` identifica la cuenta del dueño. Incluye rating promedio, total de reseñas, productos activos y `followersCount`. ' +
      '`hasWhatsapp` indica si la tienda tiene WhatsApp habilitado. ' +
      'Los productos se listan con `GET /products?sellerId=` y las reseñas con `GET /reviews/seller/:sellerId`.',
    errors: { 404: 'Tienda no encontrada' },
  })
  @ApiOkResponse({ type: PublicStoreDto })
  getPublicStore(@Param('sellerId') sellerId: string, @CurrentUser() user?: { roles: Role[]; userId: string }) {
    return this.storesService.getPublicStore(sellerId, user?.roles?.includes(Role.ADMIN), user?.userId);
  }
}
