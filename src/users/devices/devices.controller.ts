import { Body, Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ApiEndpoint, MessageResponseDto, UserDeviceEntity } from '../../swagger';
import { DevicesService } from './devices.service';
import { RegisterDeviceDto } from './devices.dto';

@ApiTags('Users - Dispositivos (push)')
@Controller('users/me/devices')
@UseGuards(JwtAuthGuard)
export class DevicesController {
  constructor(private readonly service: DevicesService) {}

  @Post()
  @ApiEndpoint({
    summary: 'Registrar el token push (FCM) de este dispositivo',
    description:
      'Llamar al iniciar sesión y cada vez que FCM renueve el token. Idempotente por token; si el token estaba en otra cuenta pasa a esta. ' +
      'Al cerrar sesión llamar a `DELETE /users/me/devices/:token`.',
    auth: true,
    validation: true,
  })
  @ApiCreatedResponse({ type: UserDeviceEntity })
  register(@CurrentUser() user: any, @Body() dto: RegisterDeviceDto) {
    return this.service.register(user.userId, dto.token, dto.platform);
  }

  @Get()
  @ApiEndpoint({ summary: 'Mis dispositivos registrados para push', auth: true })
  @ApiOkResponse({ type: [UserDeviceEntity] })
  list(@CurrentUser() user: any) {
    return this.service.list(user.userId);
  }

  @Delete(':token')
  @ApiEndpoint({
    summary: 'Quitar el token push de este dispositivo (cerrar sesión)',
    description: 'El token va en la URL codificado con encodeURIComponent. Idempotente.',
    auth: true,
  })
  @ApiOkResponse({ type: MessageResponseDto, example: { message: 'Dispositivo eliminado' } })
  remove(@CurrentUser() user: any, @Param('token') token: string) {
    return this.service.remove(user.userId, token);
  }
}
