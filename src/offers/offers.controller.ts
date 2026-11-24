import { Controller, Post, Get, Patch, Body, Param, UseGuards } from '@nestjs/common';
import { OffersService } from './offers.service';
import { CreateOfferDto } from './dto/create-offer.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Role } from '@prisma/client';
import { ApiTags, ApiOkResponse, ApiCreatedResponse } from '@nestjs/swagger';
import {
  ApiEndpoint,
  OfferEntity,
} from '../swagger';

@ApiTags('Offers')
@Controller('offers')
@UseGuards(JwtAuthGuard, RolesGuard)
export class OffersController {
  constructor(private readonly offersService: OffersService) {}

  @Post()
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Crear oferta sobre mi producto',
    description:
      'Una sola oferta ACTIVE por producto. Debe tener `endsAt` y/o `salesLimit`. Vence sola (cron cada minuto) o pasa a SOLD_OUT ' +
      'al llegar a salesLimit. El descuento se aplica automáticamente al crear órdenes.',
    auth: ['SELLER'],
    validation: true,
    errors: {
      400: [
        'La oferta necesita al menos un límite.',
        'Producto no válido',
        'Producto no activo',
        'El descuento porcentual debe estar entre 1% y 90%',
        'El descuento fijo debe ser menor al precio del producto',
        'Ya existe una oferta activa',
      ],
      404: 'Seller not found',
    },
  })
  @ApiCreatedResponse({ type: OfferEntity })
  createOffer(@CurrentUser() user: any, @Body() dto: CreateOfferDto) {
    return this.offersService.createOffer(user.userId, dto);
  }

  @Get('product/:id')
  @Public()
  @ApiEndpoint({
    summary: 'Oferta activa de un producto',
    description: '`id` = productId. Si no hay oferta vigente responde 200 con body VACÍO (null). Ojo: `GET /products` y `/products/:id` ya traen la oferta en `offers[0]`.',
  })
  @ApiOkResponse({ type: OfferEntity, description: 'La oferta, o body vacío si no hay ninguna activa' })
  getActiveOffer(@Param('id') id: string) {
    return this.offersService.getActiveOfferForProduct(id, true);
  }

  @Get('mine')
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Listar mis ofertas (todas, cualquier estado)',
    auth: ['SELLER'],
    errors: { 404: 'Not Found' },
  })
  @ApiOkResponse({ type: [OfferEntity] })
  getMyOffers(@CurrentUser() user: any) {
    return this.offersService.getMyOffers(user.userId);
  }

  @Patch(':id/cancel')
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Cancelar mi oferta',
    auth: ['SELLER'],
    errors: { 400: 'Solo ofertas activas se pueden cancelar', 404: 'Not Found' },
  })
  @ApiOkResponse({ type: OfferEntity })
  cancelOffer(@CurrentUser() user: any, @Param('id') id: string) {
    return this.offersService.cancelOffer(user.userId, id);
  }
}
