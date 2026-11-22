import { DeliveryEnabledGuard } from '../../config/delivery-enabled.guard';
import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { ApiEndpoint } from '../../swagger/api-endpoint.decorator';
import { DeliveryZonesService } from './delivery-zones.service';
import { AdminListZonesQueryDto, CreateDeliveryZoneDto, ListZonesQueryDto, UpdateDeliveryZoneDto } from './delivery-zones.dto';
import { AdminDeliveryZoneDto, DeliveryZoneDto } from '../../swagger/responses-v4';
import { MessageResponseDto } from '../../swagger/responses';

@ApiTags('Zonas de reparto')
@Controller('delivery-zones')
@UseGuards(DeliveryEnabledGuard)
export class DeliveryZonesController {
  constructor(private readonly zones: DeliveryZonesService) {}

  @Public()
  @Get()
  @ApiOkResponse({ type: [DeliveryZoneDto] })
  @ApiEndpoint({
    summary: 'Zonas de reparto para elegir',
    description:
      'Zonas activas que escribió el admin, con su color (`color`, `textColor`). El comprador elige la suya al guardar una dirección ' +
      '(`zoneId` + pin `lat/lng` + referencia) y la tienda al configurar su recojo (`pickupZoneId`). Filtra por `department` y `city`.',
    validation: true,
  })
  list(@Query() q: ListZonesQueryDto) {
    return this.zones.listPublic(q);
  }
}

@ApiTags('Admin · Zonas de reparto')
@Controller('admin/delivery-zones')
@UseGuards(DeliveryEnabledGuard, JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminDeliveryZonesController {
  constructor(private readonly zones: DeliveryZonesService) {}

  @Get()
  @ApiOkResponse({ type: [AdminDeliveryZoneDto] })
  @ApiEndpoint({ summary: 'Zonas de reparto (con cantidad de direcciones y tiendas)', auth: ['ADMIN'], validation: true })
  list(@Query() q: AdminListZonesQueryDto) {
    return this.zones.adminList(q);
  }

  @Post()
  @ApiCreatedResponse({ type: AdminDeliveryZoneDto })
  @ApiEndpoint({
    summary: 'Crear zona de reparto',
    description: 'Nombre, código corto y color (#RRGGBB). El color no se repite entre las zonas activas de la misma área de reparto (p. ej. La Paz – El Alto).',
    auth: ['ADMIN'],
    validation: true,
    errors: {
      400: ['El color debe tener el formato #RRGGBB', 'El código de la zona debe tener de 1 a 6 letras o números'],
      409: ['El color #RRGGBB ya lo usa la zona X', 'Ya existe una zona con ese nombre o código en esta ciudad/área'],
    },
  })
  create(@Body() dto: CreateDeliveryZoneDto) {
    return this.zones.create(dto);
  }

  @Get(':id')
  @ApiOkResponse({ type: AdminDeliveryZoneDto })
  @ApiEndpoint({ summary: 'Detalle de una zona', auth: ['ADMIN'], errors: { 404: 'Zona no encontrada' } })
  get(@Param('id') id: string) {
    return this.zones.get(id);
  }

  @Patch(':id')
  @ApiOkResponse({ type: AdminDeliveryZoneDto })
  @ApiEndpoint({
    summary: 'Editar zona (nombre, código, color, orden, activa)',
    auth: ['ADMIN'],
    validation: true,
    errors: { 400: 'La zona tiene envíos en curso: no se puede mover a otra ciudad', 404: 'Zona no encontrada', 409: 'El color #RRGGBB ya lo usa la zona X' },
  })
  update(@Param('id') id: string, @Body() dto: UpdateDeliveryZoneDto) {
    return this.zones.update(id, dto);
  }

  @Delete(':id')
  @ApiOkResponse({ type: MessageResponseDto, example: { message: 'Zona desactivada. Las direcciones y tiendas que la usan deberán elegir otra zona.' } })
  @ApiEndpoint({ summary: 'Desactivar zona', auth: ['ADMIN'], errors: { 404: 'Zona no encontrada' } })
  remove(@Param('id') id: string) {
    return this.zones.deactivate(id);
  }
}
