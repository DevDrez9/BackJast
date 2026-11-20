import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOkResponse, ApiCreatedResponse } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import {
  ApiEndpoint,
  FeaturedRateEntity,
  FeaturedAvailabilityDto,
  FeaturedPurchaseResponseDto,
  FeaturedPlacementEntity,
  FeaturedCancelResponseDto,
  FeaturedRevenueDto,
  MessageResponseDto,
} from '../swagger';
import { FeaturedService } from './featured.service';
import { FeaturedCreditsService } from './featured-credits.service';
import {
  AvailabilityQueryDto,
  CancelPlacementDto,
  CreatePlacementDto,
  ListCreditsQueryDto,
  ListPlacementsQueryDto,
  RedeemCreditDto,
  RevenueQueryDto,
  UpsertFeaturedRateDto,
} from './dto/featured.dto';
import { AdminFeaturedCreditDto, FeaturedCreditsMineDto, RedeemCreditResponseDto } from '../swagger/responses-v4';

@ApiTags('Featured (destacados pagados)')
@Controller('featured')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SELLER)
export class FeaturedController {
  constructor(
    private readonly service: FeaturedService,
    private readonly credits: FeaturedCreditsService,
  ) {}

  @Get('credits')
  @ApiOkResponse({ type: FeaturedCreditsMineDto })
  @ApiEndpoint({
    summary: 'Mis premios de destacado (beneficio del plan) y avance',
    description:
      'Beneficio "1 producto destacado gratis cada N ventas" del plan vigente. `progress` = ventas contadas hacia el próximo premio ' +
      '(una venta cuenta cuando el pago se libera a la tienda). `credits` = premios ganados (AVAILABLE / USED).',
    auth: ['SELLER'],
    errors: { 403: 'Solo el dueño de la tienda puede ver sus premios' },
  })
  myCredits(@CurrentUser() user: any) {
    return this.credits.mine(user.userId);
  }

  @Post('credits/:id/redeem')
  @ApiCreatedResponse({ type: RedeemCreditResponseDto })
  @ApiEndpoint({
    summary: 'Canjear un premio por días de destacado de un producto',
    description: 'Sin pago. Usa la tarifa de producto del departamento (o nacional) solo para el cupo: si no hay cupo en esas fechas no se puede canjear.',
    auth: ['SELLER'],
    validation: true,
    errors: {
      400: ['Este premio ya se usó', 'Solo se pueden destacar productos activos', 'No hay cupos de destacado disponibles en esas fechas', 'No hay una tarifa de destacado disponible'],
      403: 'Solo el dueño de la tienda puede canjear premios',
      404: ['Premio no encontrado', 'Producto no encontrado'],
    },
  })
  redeem(@CurrentUser() user: any, @Param('id') id: string, @Body() dto: RedeemCreditDto) {
    return this.credits.redeem(user.userId, id, dto);
  }

  @Get('rates')
  @Public()
  @ApiEndpoint({ summary: 'Tarifas diarias de destacado vigentes' })
  @ApiOkResponse({ type: [FeaturedRateEntity] })
  rates() {
    return this.service.listRates(true);
  }

  @Get('availability')
  @Public()
  @ApiEndpoint({
    summary: 'Precio y cupos disponibles para un rango',
    validation: true,
    errors: { 400: 'No hay una tarifa de destacado disponible' },
  })
  @ApiOkResponse({ type: FeaturedAvailabilityDto })
  availability(@Query() q: AvailabilityQueryDto) {
    return this.service.availability(q.target, q.department, q.from, q.days);
  }

  @Post('placements')
  @ApiEndpoint({
    summary: 'Comprar días de destacado (genera QR)',
    description:
      'Calcula `pricePerDay × days` con la tarifa del departamento de la tienda (o la nacional) y genera un QR. ' +
      'El destacado se activa cuando la pasarela confirma el pago. El pago va directo a la plataforma (no pasa por escrow).',
    auth: ['SELLER'],
    validation: true,
    errors: {
      502: 'El cobro no está disponible en este momento. Intenta de nuevo en unos minutos. (code: PAYMENT_PROVIDER_ERROR)',
      400: [
        'No hay una tarifa de destacado disponible',
        'La duración debe estar entre N y M días',
        'La fecha de inicio no puede estar en el pasado',
        'No hay cupos de destacado disponibles en esas fechas',
        'Solo se pueden destacar productos activos',
      ],
      403: 'Solo el dueño de la tienda puede comprar destacados',
      404: 'Producto no encontrado',
    },
  })
  @ApiCreatedResponse({ type: FeaturedPurchaseResponseDto })
  create(@CurrentUser() user: any, @Body() dto: CreatePlacementDto) {
    return this.service.createPlacement(user.userId, dto);
  }

  @Get('placements/mine')
  @ApiEndpoint({
    summary: 'Mis destacados',
    description: 'Más recientes primero. Cada destacado trae `department` (de la tarifa), `refundedAmount`, el producto, la tienda y el estado del pago (con el QR mientras está AWAITING_PAYMENT).',
    auth: ['SELLER'],
  })
  @ApiOkResponse({ type: [FeaturedPlacementEntity] })
  mine(@CurrentUser() user: any) {
    return this.service.myPlacements(user.userId);
  }
}

@ApiTags('Admin - Destacados')
@Controller('admin/featured')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class FeaturedAdminController {
  constructor(
    private readonly service: FeaturedService,
    private readonly credits: FeaturedCreditsService,
  ) {}

  @Get('credits')
  @ApiOkResponse({ type: [AdminFeaturedCreditDto] })
  @ApiEndpoint({ summary: 'Premios de destacado de las tiendas (beneficio "cada N ventas")', auth: ['ADMIN'], validation: true })
  creditsList(@Query() q: ListCreditsQueryDto) {
    return this.credits.adminList(q.status);
  }

  @Get('rates')
  @ApiEndpoint({ summary: 'Todas las tarifas de destacado', auth: ['ADMIN'] })
  @ApiOkResponse({ type: [FeaturedRateEntity] })
  rates() {
    return this.service.listRates(false);
  }

  @Post('rates')
  @ApiEndpoint({
    summary: 'Crear o actualizar tarifa diaria de destacado',
    description: 'Una tarifa por (target, department). Sin department = nacional. Cambiar el precio no afecta compras ya hechas.',
    auth: ['ADMIN'],
    validation: true,
  })
  @ApiCreatedResponse({ type: FeaturedRateEntity })
  upsertRate(@Body() dto: UpsertFeaturedRateDto) {
    return this.service.upsertRate(dto);
  }

  @Delete('rates/:id')
  @ApiEndpoint({ summary: 'Eliminar (o desactivar si tiene compras) una tarifa', auth: ['ADMIN'] })
  @ApiOkResponse({ type: MessageResponseDto, example: { message: 'Tarifa eliminada' } })
  deleteRate(@Param('id') id: string) {
    return this.service.deleteRate(id);
  }

  @Get('placements')
  @ApiEndpoint({ summary: 'Listar destacados comprados', auth: ['ADMIN'], validation: true })
  @ApiOkResponse({ type: [FeaturedPlacementEntity] })
  placements(@Query() q: ListPlacementsQueryDto) {
    return this.service.listPlacements(q);
  }

  @Patch('placements/:id/cancel')
  @ApiEndpoint({ summary: 'Cancelar destacado (reembolso prorrateado opcional)', auth: ['ADMIN'], validation: true })
  @ApiOkResponse({ type: FeaturedCancelResponseDto })
  cancel(@Param('id') id: string, @Body() dto: CancelPlacementDto) {
    return this.service.cancel(id, dto);
  }

  @Get('revenue')
  @ApiEndpoint({ summary: 'Ingresos por destacados por día', auth: ['ADMIN'], validation: true })
  @ApiOkResponse({ type: FeaturedRevenueDto })
  revenue(@Query() q: RevenueQueryDto) {
    return this.service.revenue(q.from, q.to);
  }
}
