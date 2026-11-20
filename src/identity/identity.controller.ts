import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Put, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { ApiBody, ApiConsumes, ApiTags, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiEndpoint } from '../swagger/api-endpoint.decorator';
import { IdentityService, IdentityDocKind } from './identity.service';
import {
  IdentityDecisionDto,
  IdentityReviewQueryDto,
  StartIdentityDto,
  UploadIdentityBody,
} from './dto/identity.dto';
import { IdentityActionResponseDto, IdentityAdminDetailDto, IdentityReviewPageDto, IdentityVerificationDto } from '../swagger/responses-v4';

const KINDS: IdentityDocKind[] = ['CI_FRONT', 'CI_BACK', 'SELFIE'];

@ApiTags('Identidad (rostro + carnet)')
@Controller('identity')
@UseGuards(JwtAuthGuard, RolesGuard)
export class IdentityController {
  constructor(private readonly identity: IdentityService) {}

  @Get('verifications/me')
  @ApiOkResponse({ type: [IdentityVerificationDto] })
  @ApiEndpoint({ summary: 'Mis verificaciones de identidad (la última por propósito)', auth: true })
  mine(@CurrentUser() user: any) {
    return this.identity.mine(user.userId);
  }

  @Post('verifications')
  @ApiCreatedResponse({ type: IdentityActionResponseDto })
  @Throttle({ default: { limit: 5, ttl: 3600000 } })
  @ApiEndpoint({
    summary: 'Iniciar verificación (vendedor o repartidor)',
    description:
      'Declara el CI y acepta el consentimiento. Devuelve `livenessChallenge`: el gesto y el código que deben verse en la selfie (prueba de vida). ' +
      'Luego subir `CI_FRONT`, `CI_BACK` y `SELFIE` y enviar con `/submit`. Un vendedor con KYC ya aprobado no tiene que verificarse de nuevo.',
    auth: true,
    throttle: '5 solicitudes / hora',
    validation: true,
    errors: { 400: ['Número de carnet inválido', 'Debes aceptar el tratamiento de tus datos para verificar tu identidad'], 409: 'Este carnet ya está verificado en otra cuenta' },
  })
  start(@CurrentUser() user: any, @Body() dto: StartIdentityDto) {
    return this.identity.start(user.userId, dto.purpose, dto.ciNumber, dto.consent);
  }

  @Put('verifications/:id/documents/:kind')
  @ApiOkResponse({ type: IdentityVerificationDto })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: UploadIdentityBody })
  @ApiEndpoint({
    summary: 'Subir foto: CI_FRONT, CI_BACK o SELFIE',
    description: 'Imagen JPG/PNG/WEBP/HEIC de hasta 8 MB. Se guarda en el contexto privado `identity` del storage. Reemplaza la foto anterior del mismo tipo.',
    auth: true,
    errors: { 400: ['El archivo es obligatorio', 'La imagen debe ser JPG, PNG, WEBP o HEIC', 'Esta verificación ya fue enviada'], 404: 'Verificación no encontrada', 413: 'File too large' },
  })
  upload(@CurrentUser() user: any, @Param('id') id: string, @Param('kind') kind: string, @UploadedFile() file: Express.Multer.File) {
    if (!KINDS.includes(kind as IdentityDocKind)) throw new BadRequestException('Tipo de foto inválido (CI_FRONT, CI_BACK o SELFIE)');
    return this.identity.upload(user.userId, id, kind as IdentityDocKind, file);
  }

  @Post('verifications/:id/submit')
  @ApiCreatedResponse({ type: IdentityActionResponseDto })
  @ApiEndpoint({
    summary: 'Enviar a verificar',
    description: 'El proveedor configurado decide en segundo plano o la verificación queda en revisión del admin (MANUAL_REVIEW). El resultado llega por notificación.',
    auth: true,
    errors: { 400: ['Faltan fotos: anverso, reverso y selfie', 'Esta verificación ya fue enviada'], 404: 'Verificación no encontrada' },
  })
  submit(@CurrentUser() user: any, @Param('id') id: string) {
    return this.identity.submit(user.userId, id);
  }
}

@ApiTags('Admin - Identidad')
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN, Role.SUPPORT)
export class AdminIdentityController {
  constructor(private readonly identity: IdentityService) {}

  @Get('identity/verifications')
  @ApiOkResponse({ type: IdentityReviewPageDto })
  @ApiEndpoint({ summary: 'Verificaciones para revisar (por defecto MANUAL_REVIEW)', auth: ['ADMIN', 'SUPPORT'], validation: true })
  list(@Query() q: IdentityReviewQueryDto) {
    return this.identity.listForReview(q.status, q.purpose, q.page, q.limit);
  }

  @Get('identity/verifications/:id')
  @ApiOkResponse({ type: IdentityAdminDetailDto })
  @ApiEndpoint({ summary: 'Detalle para revisar: fotos, CI declarado, OCR, puntajes y el mismo CI en otras cuentas', auth: ['ADMIN', 'SUPPORT'], errors: { 404: 'Verificación no encontrada' } })
  get(@Param('id') id: string) {
    return this.identity.adminGet(id);
  }

  @Post('identity/verifications/:id/decision')
  @ApiCreatedResponse({ type: IdentityAdminDetailDto })
  @Roles(Role.ADMIN)
  @ApiEndpoint({
    summary: 'Aprobar o rechazar una verificación',
    description: 'Aprobar sincroniza el KYC del vendedor (kycStatus=APPROVED). Un CI aprobado no puede aprobarse en otra cuenta.',
    auth: ['ADMIN'],
    validation: true,
    errors: { 400: ['Indica el motivo del rechazo', 'Solo se deciden verificaciones en revisión'], 404: 'Verificación no encontrada', 409: 'Este carnet ya está verificado en otra cuenta' },
  })
  decide(@CurrentUser() user: any, @Param('id') id: string, @Body() dto: IdentityDecisionDto) {
    return this.identity.adminDecide(user.userId, id, dto.decision, dto.reason);
  }
}
