import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ApiEndpoint, FavoriteDto, FavoriteIdsDto, MessageResponseDto } from '../../swagger';
import { FavoritesService, MAX_FAVORITES } from './favorites.service';
import { AddFavoriteDto, SyncFavoritesDto } from './favorites.dto';

@ApiTags('Users - Favoritos')
@Controller('users/me/favorites')
@UseGuards(JwtAuthGuard)
export class FavoritesController {
  constructor(private readonly service: FavoritesService) {}

  @Get()
  @ApiEndpoint({
    summary: 'Mis favoritos',
    description:
      `Más recientes primero (máx. ${MAX_FAVORITES}). Cada favorito trae el producto con su tienda y la oferta vigente. ` +
      'Los productos eliminados no aparecen; los pausados o sin stock sí (revisar `product.status` y `product.stockAvailable`).',
    auth: true,
  })
  @ApiOkResponse({ type: [FavoriteDto] })
  list(@CurrentUser() user: any) {
    return this.service.list(user.userId);
  }

  @Get('ids')
  @ApiEndpoint({ summary: 'Ids de mis productos favoritos (para pintar los corazones)', auth: true })
  @ApiOkResponse({ type: FavoriteIdsDto })
  async ids(@CurrentUser() user: any) {
    return { productIds: await this.service.ids(user.userId) };
  }

  @Post()
  @ApiEndpoint({
    summary: 'Agregar un producto a favoritos',
    description: 'Idempotente: si ya estaba, devuelve el mismo favorito.',
    auth: true,
    validation: true,
    errors: { 400: `Máximo ${MAX_FAVORITES} favoritos`, 404: 'Producto no encontrado' },
  })
  @ApiCreatedResponse({ type: FavoriteDto })
  add(@CurrentUser() user: any, @Body() dto: AddFavoriteDto) {
    return this.service.add(user.userId, dto.productId);
  }

  @Post('sync')
  @HttpCode(HttpStatus.OK)
  @ApiEndpoint({
    summary: 'Subir los favoritos guardados en el teléfono',
    description: 'Para migrar los favoritos locales al iniciar sesión. Se suman a los del servidor (no se borra nada). Devuelve los ids resultantes.',
    auth: true,
    validation: true,
  })
  @ApiOkResponse({ type: FavoriteIdsDto })
  sync(@CurrentUser() user: any, @Body() dto: SyncFavoritesDto) {
    return this.service.sync(user.userId, dto.productIds);
  }

  @Delete(':productId')
  @ApiEndpoint({ summary: 'Quitar un producto de favoritos', description: '`productId` = Product.id. Idempotente.', auth: true })
  @ApiOkResponse({ type: MessageResponseDto, example: { message: 'Favorito eliminado' } })
  remove(@CurrentUser() user: any, @Param('productId', ParseUUIDPipe) productId: string) {
    return this.service.remove(user.userId, productId);
  }
}
