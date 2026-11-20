import { Body, Controller, Get, Patch, Post, UseGuards } from '@nestjs/common';
import { UsersService } from './users.service';
import { ApiTags, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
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

@ApiTags('Users')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiEndpoint({
    summary: 'Mi perfil',
    description:
      'Datos de la cuenta + perfiles: `buyerProfile` (tier, preferencias), `sellerProfile` (tienda, kycStatus, plan, ' +
      '`hasBankAccount`) `deliveryProfile` (repartidor) y `staffMembership` (encargado de tienda). Los perfiles que el usuario no tiene vienen en null. ' +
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
      'Siguientes pasos para poder vender: `PATCH /stores/profile`, `POST /auth/kyc/upload` y `PATCH /stores/bank-details`.',
    auth: true,
    errors: { 400: 'El usuario ya tiene un perfil de vendedor' },
  })
  @ApiCreatedResponse({ type: SellerProfileEntity })
  upgradeToSeller(@CurrentUser() user: any) {
    return this.usersService.upgradeToSeller(user.userId);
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
