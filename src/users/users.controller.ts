import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { UserConsentsResponseDto } from './dto/user-consents.dto';
import { UsersService } from './users.service';
import { RegisterDto } from '../auth/dto/register.dto';
import { ApiBody, PickType, ApiTags, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiProperty } from '@nestjs/swagger';
import { UpdateMeDto } from './dto/update-me.dto';
import {
  ApiEndpoint,
  SellerProfileEntity,
  UserExportDto,
  MeResponseDto,
  MessageResponseDto,
} from '../swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Throttle } from '@nestjs/throttler';

class UpgradeToSellerDto extends PickType(RegisterDto, ['ci'] as const) {}

class BlockedUserDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() displayName: string;
  @ApiProperty({ type: String, nullable: true }) profilePictureUrl: string | null;
}

class UserFollowStatusDto {
  @ApiProperty() isFollowing: boolean;
  @ApiProperty() followersCount: number;
}

@ApiTags('Users')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Post(':id/follow')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiEndpoint({
    summary: 'Seguir a una persona',
    auth: true,
    errors: { 400: 'Cuenta propia o con tienda', 404: 'Usuario no encontrado', 429: 'Demasiadas solicitudes' },
  })
  @ApiCreatedResponse({ type: UserFollowStatusDto })
  follow(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.usersService.setFollowing(user.userId, id, true);
  }

  @Delete(':id/follow')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiEndpoint({
    summary: 'Dejar de seguir a una persona',
    auth: true,
    errors: { 400: 'Cuenta propia o con tienda', 404: 'Usuario no encontrado', 429: 'Demasiadas solicitudes' },
  })
  @ApiOkResponse({ type: UserFollowStatusDto })
  unfollow(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.usersService.setFollowing(user.userId, id, false);
  }

  @Post(':id/block')
  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  @ApiEndpoint({
    summary: 'Bloquear usuario',
    description: 'Usa el User.id. Repetir la solicitud devuelve 204.',
    auth: true,
    errors: { 400: 'No puedes bloquearte a ti mismo', 404: 'Usuario no encontrado' },
  })
  @ApiNoContentResponse()
  blockUser(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.usersService.blockUser(user.userId, id);
  }

  @Delete(':id/block')
  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  @ApiEndpoint({
    summary: 'Desbloquear usuario',
    description: 'Usa el User.id. Devuelve 204 aunque no exista el bloqueo.',
    auth: true,
  })
  @ApiNoContentResponse()
  unblockUser(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.usersService.unblockUser(user.userId, id);
  }

  @Get('me/blocks')
  @UseGuards(JwtAuthGuard)
  @ApiEndpoint({ summary: 'Listar usuarios que bloqueé', auth: true })
  @ApiOkResponse({ type: BlockedUserDto, isArray: true })
  listBlockedUsers(@CurrentUser() user: { userId: string }) {
    return this.usersService.listBlockedUsers(user.userId);
  }

  @Get('me/consents')
  @UseGuards(JwtAuthGuard)
  @ApiEndpoint({
    summary: 'Consultar mis consentimientos',
    description: 'Devuelve el último registro por tipo y las versiones vigentes. Un tipo sin historial se devuelve como null.',
    auth: true,
  })
  @ApiOkResponse({ type: UserConsentsResponseDto })
  getConsents(@CurrentUser() user: { userId: string }) {
    return this.usersService.getConsents(user.userId);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiEndpoint({
    summary: 'Mi perfil',
    description:
      'Datos de la cuenta + perfiles: `buyerProfile` (tier, preferencias), `sellerProfile` (tienda, kycStatus, plan, ' +
      '`hasBankAccount` y `bankAccountRequired`), `deliveryProfile` (repartidor) y `staffMembership` (encargado de tienda). Los perfiles que el usuario no tiene vienen en null. ' +
      'Usarlo al iniciar la app y después de cambiar de rol.',
    auth: true,
    errors: { 404: 'Usuario no encontrado' },
  })
  @ApiOkResponse({ type: MeResponseDto })
  getMe(@CurrentUser() user: any) {
    return this.usersService.getMe(user.userId);
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  @ApiEndpoint({
    summary: 'Editar mi perfil (nombre, foto y preferencias)',
    description:
      'Nombre visible (`displayName`, 2–60 caracteres; lo ven tiendas, compradores y repartidores), foto de perfil (subida antes con ' +
      '`POST /storage/upload`, context=profiles) y departamento/ciudad preferidos del comprador. Devuelve el perfil actualizado.',
    auth: true,
    validation: true,
    errors: { 400: 'El nombre debe tener al menos 2 caracteres', 404: 'Usuario no encontrado' },
  })
  @ApiOkResponse({ type: MeResponseDto })
  updateMe(@CurrentUser() user: any, @Body() dto: UpdateMeDto) {
    return this.usersService.updateMe(user.userId, dto);
  }

  @Post('upgrade-to-seller')
  @UseGuards(JwtAuthGuard)
  @ApiEndpoint({
    summary: 'Convertirme en vendedor (crea mi tienda)',
    description:
      'Para usuarios que se registraron sin `ci`. Crea un SellerProfile con nombre provisional `Tienda-xxxxxxxx`, department LA_PAZ, ' +
      'city "Por definir", plan PARTICULAR y kycStatus UNVERIFIED, y agrega el rol SELLER.\n\n' +
      'El nuevo rol funciona desde el siguiente request (no hace falta re-loguear); el campo `roles` del JWT queda desactualizado, ' +
      'así que la UI debe refrescar con `GET /users/me`.\n\n' +
      'Envía `ci` (5 a 12 dígitos). Se admite omitirlo por compatibilidad con la app anterior. Para publicar, completa el perfil, verifica tu identidad si sellerIdentityRequired es true y configura la cuenta bancaria si hay pagos habilitados.',
    auth: true,
    validation: true,
    errors: { 400: 'El usuario ya tiene un perfil de vendedor', 409: 'El carnet de identidad ya está registrado' },
  })
  @ApiCreatedResponse({ type: SellerProfileEntity })
  @ApiBody({ type: UpgradeToSellerDto, required: false })
  upgradeToSeller(@CurrentUser() user: any, @Body() body: UpgradeToSellerDto) {
    return this.usersService.upgradeToSeller(user.userId, body?.ci);
  }

  @Post('export-data')
  @UseGuards(JwtAuthGuard)
  @ApiEndpoint({
    summary: 'Exportar mis datos personales (GDPR)',
    description:
      'Devuelve el User (sin passwordHash) con buyerProfile (+ orders), sellerProfile (+ products) y notifications.\n\n' +
      'Para leer el perfil propio en la UI usar `GET /users/me` (más liviano).',
    auth: true,
    errors: { 400: 'Usuario no encontrado' },
  })
  @ApiCreatedResponse({ type: UserExportDto })
  exportData(@CurrentUser() user: any) {
    return this.usersService.exportUserData(user.userId);
  }

  @Post('delete-account')
  @UseGuards(JwtAuthGuard)
  @ApiEndpoint({
    summary: 'Eliminar mi cuenta (soft delete, GDPR)',
    description:
      'Marca la cuenta como BANNED, renombra email y celular (`deleted_<timestamp>_...`), setea deletedAt y borra la foto de KYC. ' +
      'Desde ese momento el token deja de funcionar (401). El front debe borrar la sesión local.\n\n' +
      'También libera el celular, vacía el carrito, pausa los productos y cancela las ofertas si era vendedor.',
    auth: true,
    errors: { 400: 'Usuario no encontrado' },
  })
  @ApiCreatedResponse({ type: MessageResponseDto, example: { message: 'Cuenta eliminada' } })
  deleteAccount(@CurrentUser() user: any) {
    return this.usersService.deleteAccount(user.userId);
  }
}
