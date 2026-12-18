import { AdminUsersQuery, UserStatusDto, SuspendUserDto } from './dto/admin-users.dto';
import { Controller, Get, Post, Patch, Param, Body, UseGuards, Query, Req, ParseEnumPipe, ParseBoolPipe, DefaultValuePipe, ParseIntPipe, BadRequestException } from '@nestjs/common';
import { AdminService } from './admin.service';
import { ApiTags, ApiOkResponse, ApiCreatedResponse, ApiBody, ApiQuery } from '@nestjs/swagger';
import {
  ApiEndpoint,
  AdminUserListItemDto,
  PendingKycItemDto,
  SellerProfileEntity,
  UserRecordDto,
  AuditLogEntity,
  MessageResponseDto,
  AdminKycStatusBody,
  AdminResolveDisputeBody,
} from '../swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role, KycStatus, AccountStatus } from '@prisma/client';
import { ResolutionAction } from '../support/dto/resolve-ticket.dto';

export enum AdminResolutionAction {
  REFUND_BUYER = 'REFUND_BUYER',
  RELEASE_TO_SELLER = 'RELEASE_TO_SELLER'
}

@ApiTags('Admin Panel')
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('users')
  @ApiEndpoint({ summary: 'Listar usuarios', description: 'Más recientes primero.', auth: ['ADMIN'], errors: { 400: 'Validation failed (numeric string is expected)' } })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 50, description: 'Por defecto 50, máximo efectivo 200' })
  @ApiQuery({ name: 'offset', required: false, type: Number, example: 0 })
  @ApiQuery({ name: 'q', required: false, type: String, example: '70000002', description: 'Busca por nombre, correo, tienda o celular (con o sin +591, con espacios o guiones)' })
  @ApiOkResponse({ type: [AdminUserListItemDto] })
  getUsers(@Query() query: AdminUsersQuery) {
    const { limit, offset, q, status, sanctioned } = query;
    return this.adminService.getUsers(limit, offset, q, status, sanctioned === 'true');
  }

  @Get('kyc-pending')
  @ApiEndpoint({
    summary: 'Vendedores con KYC por revisar (PENDING y MANUAL_REVIEW)',
    description: 'Más antiguos primero. `kycPhotoUrl` es la foto a revisar. MANUAL_REVIEW = el OCR falló 3 veces. Filtrar con `?status=PENDING|MANUAL_REVIEW`.',
    auth: ['ADMIN'],
    errors: { 400: 'Validation failed (numeric string is expected)' },
  })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 50, description: 'Por defecto 50, máximo efectivo 200' })
  @ApiQuery({ name: 'offset', required: false, type: Number, example: 0 })
  @ApiQuery({ name: 'status', required: false, enum: ['PENDING', 'MANUAL_REVIEW'] })
  @ApiOkResponse({ type: [PendingKycItemDto] })
  getPendingKyc(
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number,
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number,
    @Query('status', new ParseEnumPipe(['PENDING', 'MANUAL_REVIEW'], { optional: true })) status?: 'PENDING' | 'MANUAL_REVIEW',
  ) {
    return this.adminService.getPendingKyc(limit, offset, status);
  }

  @Patch('kyc/:sellerId')
  @ApiEndpoint({
    summary: 'Cambiar el estado KYC de un vendedor (aprobar / rechazar)',
    description: '`sellerId` = SellerProfile.id. Notifica al vendedor.',
    auth: ['ADMIN'],
    errors: { 400: 'Validation failed (enum string is expected)', 404: 'Vendedor no encontrado' },
  })
  @ApiBody({ type: AdminKycStatusBody })
  @ApiOkResponse({ type: SellerProfileEntity })
  updateKycStatus(
    @Param('sellerId') sellerId: string,
    @Body('status', new ParseEnumPipe(KycStatus)) status: KycStatus
  ) {
    return this.adminService.updateKycStatus(sellerId, status);
  }

  @Patch('users/:userId/status')
  @ApiEndpoint({
    summary: 'Cambiar el estado de cuenta de un usuario (banear / reactivar)',
    description: 'Invalida la caché de sesión: el usuario queda bloqueado (401) de inmediato si el estado no es ACTIVE.',
    auth: ['ADMIN'],
    errors: { 400: 'Validation failed (enum string is expected)', 404: 'Usuario no encontrado' },
  })
  @ApiOkResponse({ type: AdminUserListItemDto })
  updateUserStatus(@Param('userId') userId: string, @Body() body: UserStatusDto, @Req() req: any) {
    return this.adminService.updateUserStatus(userId, body.status, req.user.userId, body.resetStrikes);
  }

  @Patch('users/:userId/suspend')
  @ApiEndpoint({ summary: 'Suspender una cuenta', description: 'De 1 a 365 días o null para suspensión indefinida.', auth: ['ADMIN'] })
  @ApiOkResponse({ type: AdminUserListItemDto })
  suspendUser(@Param('userId') userId: string, @Body() body: SuspendUserDto, @Req() req: any) {
    return this.adminService.updateUserStatus(userId, AccountStatus.SUSPENDED, req.user.userId, false, body.days);
  }

  @Patch('users/:userId/strikes/reset')
  @ApiEndpoint({
    summary: 'Resetear strikes del chat a 0',
    description: 'No reactiva la cuenta: si el usuario fue baneado por 3 strikes, además hay que usar PATCH /admin/users/:userId/status con ACTIVE.',
    auth: ['ADMIN'],
    errors: { 404: 'Usuario no encontrado' },
  })
  @ApiOkResponse({ type: AdminUserListItemDto })
  resetUserStrikes(@Param('userId') userId: string, @Req() req: any) {
    return this.adminService.resetUserStrikes(userId, req.user.userId);
  }

  @Get('audit-logs')
  @ApiEndpoint({
    summary: 'Registros de auditoría',
    description: 'Toda mutación HTTP (POST/PUT/PATCH/DELETE) queda registrada, exitosa o no. Más recientes primero.',
    auth: ['ADMIN'],
    errors: { 400: ['limit and offset must be positive numbers', 'Validation failed (numeric string is expected)'] },
  })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 50, description: 'Por defecto 50, máximo efectivo 200' })
  @ApiQuery({ name: 'offset', required: false, type: Number, example: 0 })
  @ApiOkResponse({ type: [AuditLogEntity] })
  getAuditLogs(
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number,
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number
  ) {
    if (limit < 1 || offset < 0) {
      throw new BadRequestException('limit and offset must be positive numbers');
    }
    return this.adminService.getAuditLogs(limit, offset);
  }

  @Patch('orders/:orderId/resolve-dispute')
  @ApiEndpoint({
    summary: 'Resolver la disputa de una orden',
    description: 'Atajo sobre el ticket abierto de la orden (ver PATCH /support/ticket/:id/resolve). Solo órdenes DISPUTED. Si la orden no tiene ticket abierto, se crea uno a nombre del admin y se resuelve.',
    auth: ['ADMIN'],
    errors: {
      400: [
        'Validation failed (enum string is expected)',
        'La orden no está en disputa',
        'No hay un ticket de soporte abierto para esta orden',
        '{mensaje de error de la pasarela de pagos}',
      ],
      404: 'Orden no encontrada',
      409: 'El ticket ya fue resuelto, cerrado o está siendo procesado por otro agente',
      500: ['No se pudo procesar la devolución de fondos', 'Internal server error'],
    },
  })
  @ApiBody({ type: AdminResolveDisputeBody })
  @ApiOkResponse({ type: MessageResponseDto, example: { message: 'Disputa resuelta exitosamente' } })
  resolveDispute(
    @Param('orderId') orderId: string,
    @Body('action', new ParseEnumPipe(AdminResolutionAction)) action: AdminResolutionAction,
    @Req() req: any
  ) {
    return this.adminService.resolveDispute(orderId, action as unknown as ResolutionAction, req.user.userId);
  }
}
