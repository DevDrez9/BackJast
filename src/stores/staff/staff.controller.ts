import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOkResponse, ApiCreatedResponse } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ApiEndpoint, StaffMetricsResponseDto, StoreStaffEntity, MessageResponseDto } from '../../swagger';
import { StaffService } from './staff.service';
import { CreateStaffDto, StaffMetricsQueryDto, UpdateStaffDto } from './staff.dto';

const OWNER_ONLY = 'Solo el dueño de la tienda puede gestionar encargados';

@ApiTags('Stores - Encargados')
@Controller('stores/staff')
@UseGuards(JwtAuthGuard, RolesGuard)
export class StaffController {
  constructor(private readonly service: StaffService) {}

  @Get('me/metrics')
  @Roles(Role.STORE_MANAGER)
  @ApiEndpoint({ summary: 'Mis métricas de respuesta (encargado)', auth: ['STORE_MANAGER'], validation: true, errors: { 403: 'No eres encargado activo de una tienda' } })
  @ApiOkResponse({ type: StaffMetricsResponseDto })
  myMetrics(@CurrentUser() user: any, @Query() query: StaffMetricsQueryDto) {
    return this.service.myMetrics(user.userId, query);
  }

  @Get('metrics')
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Eficiencia de los encargados: mensajes respondidos por hora',
    description:
      'Por encargado (y el dueño): mensajes enviados, conversaciones atendidas, tiempo medio de respuesta, horas con actividad, ' +
      'mensajes por hora activa y máximo en una hora, más la serie por hora (UTC) o por día (hora de Bolivia). Por defecto: últimas 24 h.',
    auth: ['SELLER'],
    validation: true,
    errors: { 400: ['Rango de fechas inválido', 'El rango máximo es de 92 días'], 403: OWNER_ONLY },
  })
  @ApiOkResponse({ type: StaffMetricsResponseDto })
  metrics(@CurrentUser() user: any, @Query() query: StaffMetricsQueryDto) {
    return this.service.metrics(user.userId, query);
  }

  @Get()
  @Roles(Role.SELLER)
  @ApiEndpoint({ summary: 'Listar encargados de mi tienda', auth: ['SELLER'], errors: { 403: OWNER_ONLY } })
  @ApiOkResponse({ type: [StoreStaffEntity] })
  list(@CurrentUser() user: any) {
    return this.service.list(user.userId);
  }

  @Post()
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Agregar encargado (máximo 4 activos)',
    description: 'Crea una cuenta con rol STORE_MANAGER o vincula una existente por correo.',
    auth: ['SELLER'],
    validation: true,
    errors: {
      400: [
        'Tu tienda ya tiene 4 encargados activos (máximo permitido)',
        'Para una cuenta nueva indica celular y contraseña inicial',
        'Ese usuario ya tiene su propia tienda',
      ],
      403: OWNER_ONLY,
      409: ['Ese usuario ya es encargado de tu tienda', 'Ese usuario ya es encargado de otra tienda', 'El correo o celular ya están registrados'],
    },
  })
  @ApiCreatedResponse({ type: StoreStaffEntity })
  create(@CurrentUser() user: any, @Body() dto: CreateStaffDto) {
    return this.service.create(user.userId, dto);
  }

  @Patch(':id')
  @Roles(Role.SELLER)
  @ApiEndpoint({ summary: 'Activar/desactivar encargado o cambiar permisos', auth: ['SELLER'], validation: true, errors: { 403: OWNER_ONLY, 404: 'Encargado no encontrado' } })
  @ApiOkResponse({ type: StoreStaffEntity })
  update(@CurrentUser() user: any, @Param('id') id: string, @Body() dto: UpdateStaffDto) {
    return this.service.update(user.userId, id, dto);
  }

  @Delete(':id')
  @Roles(Role.SELLER)
  @ApiEndpoint({ summary: 'Quitar encargado', auth: ['SELLER'], errors: { 403: OWNER_ONLY, 404: 'Encargado no encontrado' } })
  @ApiOkResponse({ type: MessageResponseDto, example: { message: 'Encargado eliminado' } })
  remove(@CurrentUser() user: any, @Param('id') id: string) {
    return this.service.remove(user.userId, id);
  }
}
