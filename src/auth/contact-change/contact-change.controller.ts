import { Body, Controller, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ApiEndpoint } from '../../swagger';
import { ContactChangeRequestedDto, ContactChangeConfirmedDto } from '../../swagger/responses-pedidos';
import { ConfirmContactChangeDto, RequestContactChangeDto } from './contact-change.dto';
import { ContactChangeService, MSG } from './contact-change.service';

@ApiTags('Users')
@Controller('users/me/contact-change')
@UseGuards(JwtAuthGuard)
export class ContactChangeController {
  constructor(private readonly service: ContactChangeService) {}

  @Post('cancel')
  @HttpCode(200)
  @ApiOkResponse({schema:{type:'object',properties:{cancelled:{type:'boolean'}}}})
  cancel(@CurrentUser() user: any) { return this.service.cancel(user.userId); }

  @Throttle({ default: { limit: 3, ttl: 3600000 } })
  @Post()
  @ApiEndpoint({
    summary: 'Pedir el cambio de correo o celular (envía un código de 6 dígitos)',
    description:
      'Enviar `email` **o** `phone` (uno a la vez) y la contraseña actual. Responde `changeId`, `channel` (a dónde se envió el código), ' +
      '`sentTo` (correo enmascarado) y `expiresAt` (10 minutos).\n\n' +
      '- **Correo:** el código va al correo nuevo.\n' +
      '- **Celular:** el código va al correo de la cuenta (`channel: EMAIL`). Cuando se configure un proveedor de SMS irá por SMS (`channel: SMS`).\n\n' +
      'Pedir otro código anula el anterior. Máximo 3 solicitudes por hora.',
    auth: true,
    validation: true,
    throttle: '3 solicitudes / hora',
    errors: {
      400: [MSG.oneField, MSG.sameEmail, MSG.samePhone],
      401: [MSG.badPassword],
      404: 'Usuario no encontrado',
      409: [MSG.emailTaken, MSG.phoneTaken],
      429: [MSG.tooMany],
    },
  })
  @ApiCreatedResponse({ type: ContactChangeRequestedDto })
  request(@CurrentUser() user: any, @Body() dto: RequestContactChangeDto) {
    return this.service.request(user.userId, dto);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post(':changeId/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiEndpoint({
    summary: 'Confirmar el cambio de correo o celular con el código',
    description:
      'Aplica el cambio y **cierra las demás sesiones** (los tokens anteriores, incluido el actual, dejan de valer). ' +
      'Responde el perfil (`GET /users/me`) más `accessToken`: el front debe guardar este token nuevo. ' +
      'Si cambió el celular, el login pasa a ser con el número nuevo. Se avisa por correo al correo anterior. ' +
      '5 intentos por código.',
    auth: true,
    validation: true,
    throttle: '10 solicitudes / minuto',
    errors: {
      400: [MSG.wrongCode, MSG.expired, MSG.maxAttempts, MSG.notPending],
      404: [MSG.notFound, 'Usuario no encontrado'],
      409: [MSG.emailTaken, MSG.phoneTaken],
    },
  })
  @ApiOkResponse({ type: ContactChangeConfirmedDto })
  confirm(@CurrentUser() user: any, @Param('changeId') changeId: string, @Body() dto: ConfirmContactChangeDto) {
    return this.service.confirm(user.userId, changeId, dto.code);
  }
}
