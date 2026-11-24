import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Public } from '../common/decorators/public.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiEndpoint } from '../swagger/api-endpoint.decorator';
import { PlansService } from './plans.service';
import { SubscriptionsService } from './subscriptions.service';
import {
  AssignPlanDto,
  CreatePlanDto,
  ListSubscriptionsQueryDto,
  PlanOptionInputDto,
  RevenueQueryDto,
  SubscribeDto,
  UpdateMySubscriptionDto,
  UpdatePlanDto,
} from './dto/plans.dto';
import { AdminPlanDetailDto, AdminPlanDto, AdminSubscriptionPageDto, MySubscriptionDto, PlanRevenueDto, PlanWithBenefitsDto, RenewSubscriptionResponseDto, SellerSubscriptionDto, SubscribeResponseDto } from '../swagger/responses-v4';
import { SubscriptionPlanEntity } from '../swagger/entities';
import { MessageResponseDto } from '../swagger/responses';

@ApiTags('Planes')
@Controller('plans')
export class PlansPublicController {
  constructor(private readonly plans: PlansService) {}

  @Public()
  @Get()
  @ApiOkResponse({ type: [PlanWithBenefitsDto] })
  @ApiEndpoint({
    summary: 'Planes disponibles para las tiendas',
    description:
      'Cada plan trae sus `options` activas: `NONE` (solo comisión, precio 0), `MONTHLY` y/o `ANNUAL` con su precio y su comisión. ' +
      'Para suscribirse: `POST /stores/me/subscription { planOptionId }`.',
  })
  list() {
    return this.plans.listPublic();
  }
}

@ApiTags('Planes (tienda)')
@Controller('stores/me/subscription')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SELLER)
export class MySubscriptionController {
  constructor(private readonly subs: SubscriptionsService) {}

  @Get()
  @ApiOkResponse({ type: MySubscriptionDto })
  @ApiEndpoint({
    summary: 'Mi plan',
    description:
      '`terms`: plan vigente, comisión que se aplica a las ventas nuevas y límites. `current`: suscripción ACTIVE/GRACE (con `renewalPayment` si hay QR de renovación vivo). ' +
      '`pending`: suscripción esperando pago con su QR.',
    auth: ['SELLER'],
    errors: { 403: 'Perfil de vendedor no encontrado' },
  })
  mine(@CurrentUser() user: any) {
    return this.subs.getMine(user.userId);
  }

  @Post()
  @ApiCreatedResponse({ type: SubscribeResponseDto })
  @ApiEndpoint({
    summary: 'Elegir un plan',
    description:
      'Opción paga: devuelve el QR (`payment.qrData`); al pagarse el plan queda activo con su comisión. Subir de plan es inmediato (sin prorrateo). ' +
      'Bajar de plan se programa para el fin del período. Opción NONE: cambia el plan al instante (o al fin del período si hay una suscripción paga).',
    auth: ['SELLER'],
    validation: true,
    errors: {
      502: 'El cobro no está disponible en este momento. Intenta de nuevo en unos minutos. (code: PAYMENT_PROVIDER_ERROR)',
      400: 'Ya tienes esta suscripción. Para extenderla usa "Renovar".',
      403: 'Perfil de vendedor no encontrado',
      404: 'Opción de plan no disponible',
    },
  })
  subscribe(@CurrentUser() user: any, @Body() dto: SubscribeDto) {
    return this.subs.subscribe(user.userId, dto.planOptionId);
  }

  @Post('renew')
  @ApiCreatedResponse({ type: RenewSubscriptionResponseDto })
  @ApiEndpoint({
    summary: 'Renovar mi plan',
    description: 'QR para extender la suscripción. El período nuevo empieza al terminar el actual (no se pierden días).',
    auth: ['SELLER'],
    errors: {
      502: 'El cobro no está disponible en este momento. Intenta de nuevo en unos minutos. (code: PAYMENT_PROVIDER_ERROR)',
      400: ['No tienes una suscripción para renovar', 'Este plan ya no se ofrece. Elige otro plan.', 'Tienes un cambio de plan programado: elige el plan nuevo para pagarlo'],
      403: 'Perfil de vendedor no encontrado',
    },
  })
  renew(@CurrentUser() user: any) {
    return this.subs.renew(user.userId);
  }

  @Patch()
  @ApiOkResponse({ type: SellerSubscriptionDto })
  @ApiEndpoint({ summary: 'Renovación automática / cancelar al fin del período', auth: ['SELLER'], validation: true, errors: { 400: 'No tienes una suscripción vigente' } })
  update(@CurrentUser() user: any, @Body() dto: UpdateMySubscriptionDto) {
    return this.subs.updateMine(user.userId, dto);
  }

  @Delete('pending')
  @ApiOkResponse({ type: MessageResponseDto, example: { message: 'Pago de plan cancelado' } })
  @ApiEndpoint({ summary: 'Cancelar el pago de plan pendiente', auth: ['SELLER'], errors: { 400: 'No tienes un pago de plan pendiente' } })
  cancelPending(@CurrentUser() user: any) {
    return this.subs.cancelPending(user.userId);
  }
}

@ApiTags('Admin - Planes')
@Controller('admin/plans')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminPlansController {
  constructor(
    private readonly plans: PlansService,
    private readonly subs: SubscriptionsService,
  ) {}

  @Get()
  @ApiOkResponse({ type: [AdminPlanDto] })
  @ApiEndpoint({ summary: 'Todos los planes (incluye opciones inactivas)', auth: ['ADMIN'] })
  list() {
    return this.plans.listAll();
  }

  @Post('launch-trial')
  @ApiEndpoint({
    summary: 'Prueba gratis del lanzamiento para todas las tiendas',
    description:
      'Da una prueba gratis de LAUNCH_TRIAL_MONTHS meses (1 mes por defecto) del plan LAUNCH_PLAN_CODE (TIENDA, 60 Bs/mes) a cada tienda sin suscripción vigente ni prueba anterior. ' +
      'Con `?restart=true` además vuelve a empezar desde hoy las pruebas que siguen sin pagar (correrlo el día del lanzamiento).',
    auth: ['ADMIN'],
  })
  launchTrial(@Query('restart') restart?: string) {
    return this.subs.grantLaunchTrialToAll(restart === 'true');
  }

  @Post()
  @ApiCreatedResponse({ type: SubscriptionPlanEntity })
  @ApiEndpoint({
    summary: 'Crear plan',
    description:
      'Ejemplos: solo comisión alta → `options:[{NONE,0,12}]`; mensual + comisión → `[{MONTHLY,49,6}]`; anual con comisión más baja → `[{MONTHLY,49,6},{ANNUAL,490,3}]`; ' +
      'solo suscripción → comisión 0. `fallbackPlanId` = plan al que cae la tienda al vencer (debe tener NONE).',
    auth: ['ADMIN'],
    validation: true,
    errors: {
      400: [
        'La opción NONE (solo comisión) debe tener precio 0',
        'Una opción MONTHLY o ANNUAL debe tener precio mayor a 0',
        'Solo puede haber una opción por período',
        'El plan por defecto debe tener una opción NONE (solo comisión)',
        'El plan de respaldo debe tener una opción NONE (solo comisión)',
      ],
      409: 'Ya existe un plan con ese código',
    },
  })
  create(@Body() dto: CreatePlanDto) {
    return this.plans.create(dto);
  }

  @Get('subscriptions')
  @ApiOkResponse({ type: AdminSubscriptionPageDto })
  @ApiEndpoint({ summary: 'Suscripciones de las tiendas (filtros: estado, vencen antes de, tienda)', auth: ['ADMIN'], validation: true })
  subscriptions(@Query() q: ListSubscriptionsQueryDto) {
    return this.subs.list(q);
  }

  @Get('revenue')
  @ApiOkResponse({ type: PlanRevenueDto })
  @ApiEndpoint({ summary: 'Ingresos por suscripciones por plan', auth: ['ADMIN'], validation: true })
  revenue(@Query() q: RevenueQueryDto) {
    return this.plans.revenue(q);
  }

  @Post('sellers/:sellerId/assign')
  @ApiCreatedResponse({ type: SubscribeResponseDto })
  @ApiEndpoint({
    summary: 'Asignar un plan a una tienda',
    description: '`charge=true` genera el QR para que la tienda pague; `charge=false` la activa sin cobro con `periodStart`/`periodEnd` (no se renueva sola).',
    auth: ['ADMIN'],
    validation: true,
    errors: { 400: 'La fecha de fin debe ser posterior al inicio', 404: ['Tienda no encontrada', 'Opción de plan no disponible'] },
  })
  assign(@CurrentUser() user: any, @Param('sellerId') sellerId: string, @Body() dto: AssignPlanDto) {
    return this.subs.assign(user.userId, sellerId, dto);
  }

  @Get(':id')
  @ApiOkResponse({ type: AdminPlanDetailDto })
  @ApiEndpoint({ summary: 'Detalle de un plan', auth: ['ADMIN'], errors: { 404: 'Plan no encontrado' } })
  get(@Param('id') id: string) {
    return this.plans.get(id);
  }

  @Patch(':id')
  @ApiOkResponse({ type: SubscriptionPlanEntity })
  @ApiEndpoint({ summary: 'Editar plan (límites, visibilidad, respaldo, por defecto)', auth: ['ADMIN'], validation: true, errors: { 404: 'Plan no encontrado' } })
  update(@Param('id') id: string, @Body() dto: UpdatePlanDto) {
    return this.plans.update(id, dto);
  }

  @Post(':id/options')
  @ApiCreatedResponse({ type: SubscriptionPlanEntity })
  @ApiEndpoint({
    summary: 'Agregar o cambiar la opción de un período',
    description: 'Crea una opción nueva y desactiva la anterior del mismo período. Las suscripciones vigentes mantienen su precio y comisión hasta renovar.',
    auth: ['ADMIN'],
    validation: true,
    errors: { 404: 'Plan no encontrado' },
  })
  upsertOption(@Param('id') id: string, @Body() dto: PlanOptionInputDto) {
    return this.plans.upsertOption(id, dto);
  }

  @Delete(':id/options/:optionId')
  @ApiOkResponse({ type: AdminPlanDetailDto })
  @ApiEndpoint({ summary: 'Desactivar una opción', auth: ['ADMIN'], errors: { 404: ['Plan no encontrado', 'Opción no encontrada'] } })
  deactivateOption(@Param('id') id: string, @Param('optionId') optionId: string) {
    return this.plans.deactivateOption(id, optionId);
  }

  @Delete(':id')
  @ApiOkResponse({ type: MessageResponseDto, example: { message: 'Plan eliminado' } })
  @ApiEndpoint({ summary: 'Eliminar plan (baja lógica)', auth: ['ADMIN'], errors: { 400: ['No se puede eliminar el plan por defecto', 'Este plan es respaldo de otros planes'] } })
  remove(@Param('id') id: string) {
    return this.plans.remove(id);
  }
}
