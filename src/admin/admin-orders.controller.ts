import { BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { ApiEndpoint } from '../swagger';
import { AdminOrderPageDto, AdminOrderDetailDto, AdminModeratedProductDto } from '../swagger/responses-pedidos';
import { ProductsService } from '../products/products.service';
import { EscrowService } from '../escrow/escrow.service';
import { MessageResponseDto } from '../swagger';
import { AdminOrdersService } from './admin-orders.service';
import { AdminOrdersQueryDto, AdminProductReasonDto, AdminProductStatusDto } from './dto/admin-orders.dto';

@ApiTags('Admin Panel')
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminOrdersController {
  constructor(
    private readonly orders: AdminOrdersService,
    private readonly products: ProductsService,
    private readonly escrow: EscrowService,
  ) {}

  @Get('orders')
  @ApiEndpoint({
    summary: 'Buscar órdenes (soporte)',
    description:
      '`q` acepta el código de la orden (id completo o sus primeros caracteres, con o sin `#JST-`; también el id del pago o del envío), ' +
      'el correo o el celular del comprador o de la tienda, o el nombre de la tienda. Filtros: `status` (entrega), `paymentStatus`, ' +
      '`sellerId`, `buyerId` (BuyerProfile.id o User.id), `from`/`to` (fecha de creación, hora de Bolivia). ' +
      'Más recientes primero. Paginado `{ data, total, page, limit }` (20 por página por defecto, máx. 100). ' +
      'Cada fila trae producto, tienda, comprador, envío, pago, `openTicketId` (disputa abierta) y el estado del pago a la tienda ' +
      '(`payoutFailedAt`, `payoutFailureCode`, `payoutFailureReason`; filtro `payoutFailed=true`). El detalle completo: `GET /admin/orders/:id`.',
    auth: ['ADMIN'],
    validation: true,
    errors: { 400: 'Rango de fechas inválido' },
  })
  @ApiOkResponse({ type: AdminOrderPageDto })
  search(@Query() query: AdminOrdersQueryDto) {
    return this.orders.search(query);
  }

  @Get('orders/:id')
  @ApiEndpoint({
    summary: 'Detalle de una orden (soporte)',
    description: 'Misma forma que `GET /orders/:id` (sin el QR de pago ni el PIN de entrega), más `tickets` (disputas de la orden, la más reciente primero).',
    auth: ['ADMIN'],
    errors: { 404: 'Orden no encontrada' },
  })
  @ApiOkResponse({ type: AdminOrderDetailDto })
  detail(@Param('id') id: string) {
    return this.orders.detail(id);
  }

  @Post('orders/:id/payout/retry')
  @HttpCode(HttpStatus.OK)
  @ApiEndpoint({
    summary: 'Reintentar el pago a la tienda de una orden con el pago fallido',
    description:
      'Solo órdenes HELD_IN_ESCROW con `payoutFailedAt` (listarlas con `GET /admin/orders?payoutFailed=true`). ' +
      '`payoutFailureCode`: **REJECTED** (el banco rechazó) → intento nuevo con clave nueva; **GATEWAY_ERROR** (error técnico) → ' +
      'misma clave, la pasarela no paga dos veces; **NO_BANK_ACCOUNT** → se envía igual cuando la tienda carga su cuenta. ' +
      'Antes de reintentar un GATEWAY_ERROR conviene revisar en la pasarela si el pago salió.',
    auth: ['ADMIN'],
    errors: { 400: 'La orden no tiene un pago fallido para reintentar' },
  })
  @ApiOkResponse({ type: MessageResponseDto, example: { message: 'Pago a la tienda reenviado' } })
  async retryPayout(@Param('id') id: string) {
    const ok = await this.escrow.retryFailedPayout(id);
    if (!ok) throw new BadRequestException('La orden no tiene un pago fallido para reintentar');
    return { message: 'Pago a la tienda reenviado' };
  }

  @Patch('products/:id/status')
  @ApiEndpoint({
    summary: 'Moderar una publicación: bajarla (BANNED) o restituirla (ACTIVE)',
    description:
      '**BANNED**: sale del catálogo, del buscador y de los carritos; la tienda no la puede reactivar. Las órdenes ya pagadas siguen su curso.\\n\\n' +
      '**ACTIVE**: solo para un producto BANNED. Si la tienda hoy no cumple las condiciones para publicar (KYC aprobado si sellerIdentityRequired es true, cuenta bancaria si los pagos están habilitados, ' +
      'cupo de productos activos de su plan) queda **PAUSED** y la tienda lo activa cuando pueda.\\n\\n' +
      'Se notifica a la tienda con el motivo y el cambio queda en `/admin/audit-logs` (entity PRODUCTS).',
    auth: ['ADMIN'],
    validation: true,
    errors: {
      400: ['El producto ya está bajado', 'Solo se puede restituir un producto bajado por la plataforma'],
      404: 'Producto no encontrado',
    },
  })
  @ApiOkResponse({ type: AdminModeratedProductDto })
  moderateProduct(@Param('id') id: string, @Body() dto: AdminProductStatusDto) {
    return this.products.adminSetStatus(id, dto.status, dto.reason);
  }

  @Delete('products/:id')
  @ApiEndpoint({
    summary: 'Eliminar una publicación como administrador',
    description: 'Cancela las ofertas, retira el producto de los carritos y avisa a la tienda con el motivo. El cambio queda en `/admin/audit-logs` (entity PRODUCTS).',
    auth: ['ADMIN'],
    validation: true,
    errors: { 404: 'Producto no encontrado' },
  })
  @ApiOkResponse({ type: AdminModeratedProductDto })
  deleteProduct(@Param('id') id: string, @Body() dto: AdminProductReasonDto) {
    return this.products.adminDeleteProduct(id, dto.reason);
  }
}
