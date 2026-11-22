import { DeliveryEnabledGuard } from '../../config/delivery-enabled.guard';
import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ApiEndpoint } from '../../swagger/api-endpoint.decorator';
import { MessageResponseDto } from '../../swagger/responses';
import { ShiftsService } from './shifts.service';
import { CreateShiftDto, DeliveryShiftDto, ListShiftsQueryDto, SetShiftRidersDto, ShiftGenerationDto, UpdateShiftDto } from './shifts.dto';

const SHIFT_400 = [
  'Elige al menos un día de la semana',
  'La hora de fin debe ser posterior a la de inicio (los turnos no cruzan la medianoche)',
  'Un turno dura al menos 30 minutos',
  'Zona de reparto no encontrada o inactiva',
  'La zona no pertenece a la ciudad del turno',
  'No hay un depósito activo en esta ciudad: créalo antes de armar turnos de recojo o entrega',
  '<repartidor> no opera en la ciudad del turno',
  '<repartidor> no es repartidor prioritario (moto): los turnos prioritarios son para riderType PRIORITY',
];

@ApiTags('Admin - Turnos de reparto')
@Controller('admin/delivery/shifts')
@UseGuards(DeliveryEnabledGuard, JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminShiftsController {
  constructor(private readonly shifts: ShiftsService) {}

  @Get()
  @ApiOkResponse({ type: [DeliveryShiftDto] })
  @ApiEndpoint({
    summary: 'Horario de turnos (recojo, entrega y prioritario) por ciudad y zona',
    description: 'Filtros opcionales: `type`, `department`, `city`, `zoneId`, `riderId`. Sin `includeInactive` solo los activos. Cada turno trae sus repartidores, si está en curso (`onNow`) y las próximas fechas (`next`).',
    auth: ['ADMIN'],
    validation: true,
  })
  list(@Query() q: ListShiftsQueryDto) {
    return this.shifts.list(q);
  }

  @Get(':id')
  @ApiOkResponse({ type: DeliveryShiftDto })
  @ApiEndpoint({ summary: 'Detalle de un turno', auth: ['ADMIN'], errors: { 404: 'Turno no encontrado' } })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.shifts.get(id);
  }

  @Post()
  @ApiCreatedResponse({ type: DeliveryShiftDto })
  @ApiEndpoint({
    summary: 'Crear un turno',
    description:
      '`PICKUP`: al empezar (15 min antes) el back arma las rutas de recojo de las tiendas de la zona con pedidos listos y se las asigna a los repartidores del turno. ' +
      '`DELIVERY`: lo mismo con los paquetes del depósito que van a compradores de la zona. ' +
      '`PRIORITY`: las motos del turno quedan en espera; cada envío prioritario se asigna solo a la moto libre más cercana. ' +
      'Sin `zoneId` el turno cubre todas las zonas de la ciudad. Para varias franjas en un día se crean varios turnos.',
    auth: ['ADMIN'],
    validation: true,
    errors: { 400: SHIFT_400 },
  })
  create(@Body() dto: CreateShiftDto) {
    return this.shifts.create(dto);
  }

  @Patch(':id')
  @ApiOkResponse({ type: DeliveryShiftDto })
  @ApiEndpoint({ summary: 'Editar días, horas, zona, nombre o activar/desactivar un turno', auth: ['ADMIN'], validation: true, errors: { 400: SHIFT_400, 404: 'Turno no encontrado' } })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateShiftDto) {
    return this.shifts.update(id, dto);
  }

  @Put(':id/riders')
  @ApiOkResponse({ type: DeliveryShiftDto })
  @ApiEndpoint({
    summary: 'Asignar los repartidores del turno (reemplaza la lista)',
    description: 'PRIORITY: solo motos (`riderType` PRIORITY). PICKUP / DELIVERY: `riderType` STANDARD. Todos de la ciudad del turno, verificados y activos. A los nuevos les llega un aviso.',
    auth: ['ADMIN'],
    validation: true,
    errors: { 400: SHIFT_400.slice(6), 404: 'Turno no encontrado' },
  })
  setRiders(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetShiftRidersDto) {
    return this.shifts.setRiders(id, dto.riderIds);
  }

  @Post(':id/generate')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: ShiftGenerationDto })
  @ApiEndpoint({
    summary: 'Generar ahora las rutas del turno',
    description: 'Para pedidos que quedaron listos después del inicio. Arma las rutas pendientes de la zona y se las asigna a los repartidores del turno. Solo PICKUP / DELIVERY.',
    auth: ['ADMIN'],
    errors: { 400: ['Los turnos prioritarios no generan rutas: cada envío se despacha solo a una moto', 'El turno está desactivado', 'Ya se están generando rutas para este depósito, espera un momento'], 404: 'Turno no encontrado' },
  })
  generate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.shifts.generateNow(id, user.userId);
  }

  @Delete(':id')
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiEndpoint({ summary: 'Eliminar un turno', description: 'Las rutas que ya generó siguen su curso.', auth: ['ADMIN'], errors: { 404: 'Turno no encontrado' } })
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.shifts.remove(id);
  }
}
