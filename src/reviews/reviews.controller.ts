import { OptionalJwtAuthGuard } from '../lives/optional-jwt.guard';
import { Controller, Post, Get, Patch, Delete, Body, Param, Query, UseGuards } from '@nestjs/common';
import { ReviewsService } from './reviews.service';
import { CreateReviewDto } from './dto/create-review.dto';
import { UpdateReviewDto } from './dto/update-review.dto';
import { SellerReplyDto } from './dto/seller-reply.dto';
import { ApiTags, ApiOkResponse, ApiCreatedResponse, ApiQuery } from '@nestjs/swagger';
import {
  ApiEndpoint,
  ReviewEntity,
  ReviewListResponseDto,
  MyReviewDto,
} from '../swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Role } from '@prisma/client';

@ApiTags('Reviews')
@Controller('reviews')
export class ReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  @Post('chat/:sessionId')
  @UseGuards(JwtAuthGuard)
  @ApiCreatedResponse({ type: ReviewEntity })
  createChatReview(@Param('sessionId') id: string, @CurrentUser() user: any, @Body() dto: CreateReviewDto) {
    return this.reviewsService.createChatReview(id, user.userId, dto);
  }

  @Post('order/:orderId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.BUYER)
  @ApiEndpoint({
    summary: 'Reseñar una compra',
    description:
      'Solo el comprador de la orden y solo cuando el pago ya fue liberado (paymentStatus=RELEASED_TO_SELLER). Una reseña por orden ' +
      '(para siempre, aunque se elimine). El comentario pasa por un filtro: se rechazan insultos, correos y enlaces ajenos a WhatsApp.',
    auth: ['BUYER'],
    validation: true,
    errors: {
      400: [
        'Perfil de comprador no encontrado',
        'No eres el comprador de esta orden',
        'No puedes reseñar una orden antes de que el pago haya sido liberado al vendedor',
        'Ya dejaste una reseña para esta orden',
        'El comentario contiene contenido no permitido (lenguaje ofensivo, correos o enlaces ajenos a WhatsApp)',
      ],
      404: 'Orden no encontrada',
    },
  })
  @ApiCreatedResponse({ type: ReviewEntity })
  createReview(@Param('orderId') orderId: string, @CurrentUser() user: any, @Body() dto: CreateReviewDto) {
    return this.reviewsService.createReview(orderId, user.userId, dto);
  }

  @Get('product/:productId')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiEndpoint({
    summary: 'Reseñas de un producto + promedio',
    errors: { 404: 'Producto no encontrado' },
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20, description: '1–50' })
  @ApiOkResponse({ type: ReviewListResponseDto })
  getProductReviews(
    @Param('productId') productId: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @CurrentUser() user?: { roles: Role[] },
  ) {
    return this.reviewsService.getProductReviews(
      productId,
      Number(page) || 1,
      Number(limit) || 20,
      user?.roles?.includes(Role.ADMIN),
    );
  }

  @Get('seller/:sellerId')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiEndpoint({
    summary: 'Reseñas de una tienda (vendedor) + promedio',
    description: '`sellerId` = SellerProfile.id.',
    errors: { 404: 'Vendedor no encontrado' },
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20, description: '1–50' })
  @ApiOkResponse({ type: ReviewListResponseDto })
  getSellerReviews(
    @Param('sellerId') sellerId: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @CurrentUser() user?: { roles: Role[] },
  ) {
    return this.reviewsService.getSellerReviews(
      sellerId,
      Number(page) || 1,
      Number(limit) || 20,
      user?.roles?.includes(Role.ADMIN),
    );
  }

  @Get('mine')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.BUYER)
  @ApiEndpoint({
    summary: 'Mis reseñas',
    description:
      'Excluye las eliminadas/ocultas. Cada reseña trae el producto reseñado (`product`), la talla comprada y la tienda.',
    auth: ['BUYER'],
    errors: { 400: 'Perfil de comprador no encontrado' },
  })
  @ApiOkResponse({ type: [MyReviewDto] })
  getMyReviews(@CurrentUser() user: any) {
    return this.reviewsService.getMyReviews(user.userId);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.BUYER)
  @ApiEndpoint({
    summary: 'Editar mi reseña',
    description: 'Mandar `rating` y/o `comment`.',
    auth: ['BUYER'],
    validation: true,
    errors: {
      400: [
        'No puedes editar una reseña eliminada',
        'No enviaste ningún cambio (rating o comment)',
        'El comentario contiene contenido no permitido (lenguaje ofensivo, correos o enlaces ajenos a WhatsApp)',
      ],
      403: 'No eres el autor de esta reseña',
      404: 'Reseña no encontrada',
    },
  })
  @ApiOkResponse({ type: ReviewEntity })
  updateReview(@Param('id') id: string, @CurrentUser() user: any, @Body() dto: UpdateReviewDto) {
    return this.reviewsService.updateReview(id, user.userId, dto);
  }

  @Post(':id/reply')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Responder una reseña recibida (vendedor)',
    description: 'Una sola respuesta por reseña (no se puede editar). Pasa por el mismo filtro de contenido.',
    auth: ['SELLER'],
    validation: true,
    errors: {
      400: [
        'No puedes responder una reseña eliminada',
        'Ya respondiste esta reseña',
        'La respuesta no puede estar vacía',
        'La respuesta contiene contenido no permitido (lenguaje ofensivo, correos o enlaces ajenos a WhatsApp)',
      ],
      403: 'No eres el vendedor de esta reseña',
      404: 'Reseña no encontrada',
    },
  })
  @ApiCreatedResponse({ type: ReviewEntity })
  replyToReview(@Param('id') id: string, @CurrentUser() user: any, @Body() dto: SellerReplyDto) {
    return this.reviewsService.replyToReview(id, user.userId, dto);
  }

  @Delete('mine/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.BUYER)
  @ApiEndpoint({
    summary: 'Eliminar mi reseña (soft delete)',
    auth: ['BUYER'],
    errors: { 400: 'La reseña ya estaba eliminada', 403: 'No eres el autor de esta reseña', 404: 'Reseña no encontrada' },
  })
  @ApiOkResponse({ type: ReviewEntity })
  removeMyReview(@Param('id') id: string, @CurrentUser() user: any) {
    return this.reviewsService.removeOwnReview(id, user.userId);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiEndpoint({
    summary: 'Ocultar una reseña (moderación)',
    auth: ['ADMIN'],
    errors: { 400: 'La reseña ya estaba oculta', 404: 'Reseña no encontrada' },
  })
  @ApiOkResponse({ type: ReviewEntity })
  hideReview(@Param('id') id: string) {
    return this.reviewsService.adminHideReview(id);
  }
}
