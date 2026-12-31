import { Header } from '@nestjs/common';
import { Controller, Get, Post, Patch, Delete, Body, Param, Query, UseGuards, UseInterceptors } from '@nestjs/common';
import { ProductsService } from './products.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { SearchProductDto } from './dto/search-product.dto';
import { UpdateProductStatusDto } from './dto/update-product-status.dto';
import { MyProductsQueryDto } from './dto/my-products-query.dto';
import { ApiTags, ApiOkResponse, ApiCreatedResponse } from '@nestjs/swagger';
import {
  ApiEndpoint,
  ProductSearchResponseDto,
  MyProductsResponseDto,
  ProductDetailDto,
  ProductWithSubcategoryDto,
  OwnerProductDto,
  ReindexResponseDto,
} from '../swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Role } from '@prisma/client';

import { OptionalJwtAuthGuard } from '../lives/optional-jwt.guard';
import { SearchHistoryInterceptor } from '../search/search-history.interceptor';

@ApiTags('Products')
@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(OptionalJwtAuthGuard)
  @UseInterceptors(SearchHistoryInterceptor)
  @ApiEndpoint({
    summary: 'Buscar / listar productos del catálogo',
    description:
      'Solo productos ACTIVE y no eliminados. `sort=recent` ordena por fecha de publicación y `sort=popular` por vistas. ' +
      '`sort=mix` varía el orden de los productos con stock si no se envía `q` ni `sellerId`.\n\n' +
      '**Respuesta liviana (tarjetas):** cada ítem trae `id, title, price, imageUrl` (primera foto), `city, department, publishedAt, viewCount, stockAvailable, hasSizes`, ' +
      '`offer` (`discountPrice` ya calculado, o null), `seller` (`id, storeName, logoUrl, averageRating, totalReviews, isVerified`), `categoryId, subcategoryId`. ' +
      'Descripción, medidas y todas las fotos: `GET /products/:id`. `view=full` devuelve el formato anterior (temporal).\n\n' +
      '**Texto (`q`):** si MeiliSearch está habilitado lo resuelve Meili (relevancia, `total` estimado); si Meili está caído, vacío o no encuentra nada, ' +
      'se busca en Postgres (cada palabra en título, descripción, subcategoría, categoría o tienda; plural → singular). `searchEngine` dice quién respondió.\n\n' +
      '**Paginación:** `page`+`limit` (offset) o scroll infinito mandando el `nextCursor` de la respuesta como `cursor` (ignora page).\n\n' +
      'Con `sellerId` lista los productos activos de una tienda (página pública de la tienda). Un JWT válido permite registrar la búsqueda.',
    validation: true,
  })
  @ApiOkResponse({ type: ProductSearchResponseDto })
  searchProducts(@Query() query: SearchProductDto, @CurrentUser() user?: { userId?: string; roles: Role[] }) {
    return user?.roles?.includes(Role.ADMIN)
      ? this.productsService.searchProducts(query, true)
      : user?.userId ? this.productsService.searchProducts(query, false, user.userId) : this.productsService.searchProducts(query);
  }

  @Get('mine')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Mis productos (todos los estados)',
    description:
      'Productos del vendedor autenticado: ACTIVE, PAUSED y BANNED (no los eliminados). Más recientes primero. Filtro opcional `status`. ' +
      'Cada producto trae su valor de compra (`costPrice`) y la ganancia por unidad (`unitNet`, `unitProfit`, `marginPercent`, tras la comisión del plan).',
    auth: ['SELLER'],
    validation: true,
    errors: { 400: 'Perfil de vendedor no encontrado' },
  })
  @ApiOkResponse({ type: MyProductsResponseDto })
  getMyProducts(@CurrentUser() user: any, @Query() query: MyProductsQueryDto) {
    return this.productsService.getMyProducts(user.userId, query);
  }

  @Get(':id')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiEndpoint({
    summary: 'Detalle de un producto',
    description:
      'Producto completo: descripción, todas las fotos, medidas por talla (`measurements`) y `sizes` (tallas elegibles). ' +
      'Vendedor con ubicación, `averageRating`, `totalReviews`, `isVerified`, `followersCount` y `hasWhatsapp`; subcategoría con su categoría y la oferta activa (offers[0] si existe). ' +
      'No expone `deletedAt` ni el valor de compra.',
    errors: { 404: 'Producto no encontrado o no disponible' },
  })
  @ApiOkResponse({ type: ProductDetailDto })
  getProductById(@Param('id') id: string, @CurrentUser() user?: { roles: Role[] }) {
    return this.productsService.getProductById(id, user?.roles?.includes(Role.ADMIN));
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Publicar un producto',
    description:
      'Requisitos del vendedor: kycStatus=APPROVED si sellerIdentityRequired es true y, si los pagos están habilitados, cuenta bancaria configurada (`PATCH /stores/bank-details`). ' +
      'Respeta el límite de productos activos del plan. Las imágenes (máx. 5) se suben antes con `POST /storage/upload-multiple` (context=products).\n\n' +
      '`costPrice` (opcional) = valor de compra / capital por unidad: es privado del dueño y permite ver la ganancia real ' +
      '(`unitProfit` en la respuesta, `profit` en `GET /orders/my-sales` y `GET /stores/me/earnings`).',
    auth: ['SELLER'],
    validation: true,
    errors: {
      400: [
        'Solo si sellerIdentityRequired es true: debes tener el KYC aprobado antes de publicar productos.',
        'Debes configurar una cuenta bancaria antes de publicar productos.',
        'Has alcanzado el límite de productos activos de tu plan actual',
      ],
      404: ['Perfil de vendedor no encontrado', 'Subcategoría no encontrada o inválida'],
    },
  })
  @ApiCreatedResponse({ type: OwnerProductDto })
  createProduct(
    @CurrentUser() user: any,
    @Body() createProductDto: CreateProductDto,
  ) {
    return this.productsService.createProduct(user.userId, createProductDto);
  }
  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Editar mi producto',
    description:
      'Todos los campos opcionales (mismas reglas que al crear). Mandar solo lo que cambia. `costPrice: null` borra el valor de compra; ' +
      'cambiarlo no altera las ventas ya hechas (cada venta guarda el costo de su momento).',
    auth: ['SELLER'],
    validation: true,
    errors: {
      400: 'Perfil de vendedor no encontrado',
      404: ['Producto no encontrado o no te pertenece', 'Subcategoría no encontrada o inválida'],
    },
  })
  @ApiOkResponse({ type: OwnerProductDto })
  updateProduct(
    @Param('id') id: string,
    @CurrentUser() user: any,
    @Body() updateProductDto: UpdateProductDto,
  ) {
    return this.productsService.updateProduct(user.userId, id, updateProductDto);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Eliminar mi producto',
    description:
      'Baja definitiva (soft delete): sale del catálogo y de "mis productos", se cancelan sus ofertas activas, se quita de los carritos ' +
      'y se borran sus imágenes. Las órdenes existentes no se tocan. Para ocultarlo temporalmente usar `PATCH /products/:id/status` con PAUSED.',
    auth: ['SELLER'],
    errors: { 400: 'Perfil de vendedor no encontrado', 404: 'Producto no encontrado o no te pertenece' },
  })
  @ApiOkResponse({ type: ProductWithSubcategoryDto })
  deleteProduct(
    @Param('id') id: string,
    @CurrentUser() user: any,
  ) {
    return this.productsService.deleteProduct(user.userId, id);
  }

  @Post('reindex')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiEndpoint({
    summary: 'Reindexar la búsqueda y limpiar la caché del catálogo',
    description:
      'Vuelve a cargar en MeiliSearch todos los productos ACTIVE desde Postgres y ESPERA a que Meili los procese (si una tarea falla devuelve 400 con el motivo). ' +
      'Además limpia la caché compartida (categorías, listados, portada, tiendas). Con MeiliSearch deshabilitado solo limpia la caché (`indexed: null`). ' +
      'El backend también reindexa solo al arrancar si el índice está vacío o desincronizado, y los seeds lo hacen al terminar.',
    auth: ['ADMIN'],
    errors: { 400: 'No se pudo reindexar MeiliSearch: <motivo>' },
  })
  @ApiCreatedResponse({ type: ReindexResponseDto })
  reindexAllProducts() {
    return this.productsService.reindexAllProducts();
  }
  @Patch(':id/status')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Pausar o reactivar mi producto',
    description:
      'PAUSED lo oculta del catálogo sin perder nada (imágenes, stock, reseñas). ACTIVE lo vuelve a publicar y exige lo mismo que publicar: ' +
      'KYC aprobado si sellerIdentityRequired es true, cuenta bancaria si los pagos están habilitados y cupo en el plan. Un producto BANNED por la plataforma no se puede reactivar.',
    auth: ['SELLER'],
    validation: true,
    errors: {
      400: [
        'Perfil de vendedor no encontrado',
        'Este producto fue bloqueado por la plataforma y no se puede reactivar',
        'Solo si sellerIdentityRequired es true: debes tener el KYC aprobado antes de publicar productos.',
        'Debes configurar una cuenta bancaria antes de publicar productos.',
        'Has alcanzado el límite de productos activos de tu plan actual',
      ],
      404: 'Producto no encontrado o no te pertenece',
    },
  })
  @ApiOkResponse({ type: ProductWithSubcategoryDto })
  updateStatus(@Param('id') id: string, @CurrentUser() user: any, @Body() dto: UpdateProductStatusDto) {
    return this.productsService.updateProductStatus(user.userId, id, dto.status);
  }
}
