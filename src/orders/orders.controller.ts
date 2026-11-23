import { HandoffReviewResponseDto, MarkNotDeliveredDto, NotDeliveredResponseDto, PendingHandoffQueryDto, PendingHandoffResponseDto, RejectReceiptDto } from './dto/handoff.dto';
import { Controller, Post, Body, UseGuards, HttpCode, HttpStatus, Param, Get, Headers, UnauthorizedException, Query, Req, Patch } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import * as crypto from 'crypto';
import type { Request } from 'express';
import { OrdersService } from './orders.service';
import { CreateOrderDto, QuoteOrderDto } from './dto/create-order.dto';
import { WebhookPaymentDto } from './dto/webhook-payment.dto';
import { DisputeOrderDto } from './dto/dispute-order.dto';
import { ListOrdersQueryDto, ListSalesQueryDto } from './dto/list-orders.dto';
import { ApiTags, ApiOkResponse, ApiCreatedResponse, ApiHeader } from '@nestjs/swagger';
import {
  ApiEndpoint,
  OrderWithQrDto,
  PurchaseListResponseDto,
  SalesListResponseDto,
  SalesSummaryDto,
  CheckoutQuoteResponseDto,
  MarkReadyResponseDto,
  DeliveryCodeDto,
  OrderDetailDto,
  WebhookAckDto,
  OrderTicketEntity,
  DisputeResponseDto,
} from '../swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Role } from '@prisma/client';
import { Throttle } from '@nestjs/throttler';

@ApiTags('Orders')
@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.BUYER)
  @ApiEndpoint({
    summary: 'Comprar ahora: crear orden + QR de pago (producto + envío)',
    description:
      'Sin liveId, requiere orders.marketplaceDirectBuy; devuelve MARKETPLACE_CHAT_ONLY si está apagado. Compra directa con un QR. Con la entrega coordinada, omite addressId y deliveryType. Pagado el QR, la orden queda en AWAITING_HANDOFF y se abre el chat. ' +
      'Con delivery por la app habilitado, proporciona una dirección y elige STANDARD o PRIORITY. El QR de compra vence por defecto en cinco minutos.',
    auth: ['BUYER'],
    validation: true,
    errors: {
      502: 'El cobro no está disponible en este momento. Intenta de nuevo en unos minutos. (code: PAYMENT_PROVIDER_ERROR)',
      400: [
        'Perfil de comprador no encontrado',
        'Dirección de entrega no encontrada',
        '"{producto}" no está disponible para compra',
        'La tienda {tienda} aún no configuró su ubicación de recojo (zona y pin en el mapa)',
        'Actualiza esta dirección: elige tu zona y marca tu ubicación en el mapa',
        'La zona de tu dirección ya no está disponible: elige otra zona',
        'Tu horario de recepción (HH:mm–HH:mm) no coincide con el reparto de la tarde (14:00–19:00). Cámbialo o elige delivery prioritario',
        'La tienda {tienda} superó su límite de ventas para este período',
        'No puedes comprar tu propio producto',
        'No hay una tarifa de delivery configurada para esta ciudad',
        'No hay envíos disponibles entre estas ciudades',
        'El delivery prioritario no está disponible en esta ciudad',
        'El delivery prioritario solo está disponible para envíos dentro de la misma ciudad',
        'Stock insuficiente para "{producto}"',
        'Fallo al generar la orden o el código QR. El stock fue liberado.',
        'Elige una talla para "{producto}" ({tallas})',
        'La talla {talla} no existe para "{producto}" ({tallas})',
        '"{producto}" no se vende por talla',
      ],
      404: 'Producto no encontrado',
    },
  })
  @ApiCreatedResponse({ type: OrderWithQrDto })
  createOrder(
    @CurrentUser() user: any,
    @Body() createOrderDto: CreateOrderDto,
  ) {
    return this.ordersService.createOrder(user.userId, createOrderDto);
  }

  @Post('quote')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.BUYER)
  @ApiEndpoint({
    summary: 'Cotizar "comprar ahora" (producto + envío) antes de generar el QR',
    description:
      'Sin liveId, requiere orders.marketplaceDirectBuy; devuelve MARKETPLACE_CHAT_ONLY si está apagado. Mismo cálculo que `POST /orders` sin reservar stock ni generar QR. Si el producto no se puede comprar (sin stock, tienda sin recojo, ' +
      'sin tarifa de envío, talla inválida…) el motivo va en `errors` y `canCheckout=false`. ' +
      '`deliveryOptions` trae el total con delivery normal y con prioritario (o `available=false` + `reason`); ' +
      'con `deliveryType=PRIORITY` no disponible, `deliveryError` explica el motivo y `canCheckout=false`.',
    auth: ['BUYER'],
    validation: true,
    errors: { 400: ['Perfil de comprador no encontrado', 'Dirección de entrega no encontrada'] },
  })
  @ApiOkResponse({ type: CheckoutQuoteResponseDto })
  quoteOrder(@CurrentUser() user: any, @Body() dto: QuoteOrderDto) {
    return this.ordersService.quoteOrder(user.userId, dto);
  }

  @Get('my-purchases')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.BUYER)
  @ApiEndpoint({
    summary: 'Mis compras',
    description:
      'Órdenes del comprador, más recientes primero. Paginado: `{ data, total, page, limit }` (page 1 y 20 por página por defecto, máx. 100). ' +
      'Cada orden trae el producto con su tienda (`product.seller`), el envío con sus repartidores, el resumen del QR y la reseña si ya la dejó. ' +
      'Para agrupar por checkout usar `paymentIntentId` (o `GET /payment-intents/:id`).',
    validation: true,
    auth: ['BUYER'],
    errors: { 400: 'Perfil no encontrado' },
  })
  @ApiOkResponse({ type: PurchaseListResponseDto })
  getPurchases(@CurrentUser() user: any, @Query() query: ListOrdersQueryDto) {
    return this.ordersService.getPurchases(user.userId, query);
  }

  @Get('my-sales')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER, Role.STORE_MANAGER)
  @ApiEndpoint({
    summary: 'Mis ventas',
    description:
      'Órdenes COBRADAS de productos del vendedor, más recientes primero. Las que nunca se pagaron (QR pendiente, vencido o cancelado) ya NO vienen; ' +
      'con `?includeUnpaid=true` se incluyen y traen `paidAt: null`. Cada orden trae `paidAt` e `intentStatus` (estado del QR). ' +
      '`summary` = totales NETOS de TODAS las ventas cobradas de la tienda (no solo la página): `inEscrow`, `processingPayout`, `released`, `disputed`, `refunded` y `counts`. ' +
      'Paginado: `{ data, total, page, limit }` (page 1 y 20 por página por defecto). Cada orden trae `buyer.displayName`, la talla, quién la preparó (`readyBy`), ' +
      '`commissionPercentage` aplicada y `netAmount` (lo que recibe la tienda tras la comisión). ' +
      'Para "pedidos por preparar" filtrar en el front paymentStatus=HELD_IN_ESCROW.\n\n' +
      '`shipment.deliveryType` = `PRIORITY` marca los pedidos con delivery prioritario (prepararlos primero); `?deliveryType=PRIORITY` filtra solo esos.\n\n' +
      '**Solo para el DUEÑO** (los encargados no los reciben): `unitCost` y `costAmount` (valor de compra copiado del producto al vender; ' +
      '`null` si el producto no tenía costo cargado) y `profit` = `netAmount` − `costAmount` (ganancia real; `null` sin costo).',
    validation: true,
    auth: ['SELLER', 'STORE_MANAGER'],
    errors: { 400: 'No eres vendedor' },
  })
  @ApiOkResponse({ type: SalesListResponseDto })
  getSales(@CurrentUser() user: any, @Query() query: ListSalesQueryDto) {
    return this.ordersService.getSales(user.userId, query);
  }

  @Get('my-sales/summary')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER, Role.STORE_MANAGER)
  @ApiEndpoint({
    summary: 'Totales de la tienda (custodia, en pago, liberado, en disputa)',
    description:
      'Mismo `summary` que trae `GET /orders/my-sales`, sin el listado. Montos NETOS (lo que recibe la tienda tras la comisión) ' +
      'como Decimal en string, sobre todas las ventas cobradas. Usarlo en «Mis ventas» y «Mis cobros» para que las dos pantallas coincidan.',
    auth: ['SELLER', 'STORE_MANAGER'],
    errors: { 400: 'No eres vendedor' },
  })
  @ApiOkResponse({ type: SalesSummaryDto })
  getSalesSummary(@CurrentUser() user: any) {
    return this.ordersService.getSalesSummary(user.userId);
  }

  @Get('pending-handoff')
  @UseGuards(JwtAuthGuard)
  @ApiOkResponse({ type: PendingHandoffResponseDto })
  getPendingHandoff(@CurrentUser() user: any, @Query() query: PendingHandoffQueryDto) {
    return this.ordersService.getPendingHandoff(user.userId, query);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  @ApiEndpoint({
    summary: 'Detalle de una orden',
    description:
      'Accesible por el comprador, la tienda (dueño o encargado) y los repartidores asignados. Sirve para hacer polling del pago ' +
      '(paymentIntent.status) y seguimiento (deliveryStatus, shipment.status, confirmationDeadline). Incluye el envío con sus repartidores ' +
      '(`shipment.pickupRider` / `shipment.dropoffRider` = `{ id, displayName, phone, vehicleType, licensePlate }`). ' +
      'Solo el comprador ve el QR. En lugar de polling se pueden escuchar los eventos Socket.IO `paymentConfirmed` y `shipmentUpdated`.',
    auth: true,
    errors: { 403: 'No tienes permisos para ver esta orden (el admin usa GET /admin/orders/:id)', 404: 'Orden no encontrada' },
  })
  @ApiOkResponse({ type: OrderDetailDto })
  getOrderById(@Param('id') id: string, @CurrentUser() user: any) {
    return this.ordersService.getOrderById(id, user.userId);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } }) // Solo 10 webhooks por minuto por IP
  @Post('webhook/payment')
  @HttpCode(HttpStatus.OK)
  @ApiEndpoint({
    summary: '[Server-to-server] Webhook de la pasarela de pagos',
    description:
      '⚠️ NO lo usa el frontend. Lo llama la pasarela. Requiere header `X-Signature` = HMAC-SHA256 (base64) del body crudo con WEBHOOK_SECRET.\n\n' +
      'Eventos: `QR_PAYMENT_COMPLETED` + status `EXITO` (orden → HELD_IN_ESCROW; con entrega coordinada pasa a AWAITING_HANDOFF y se abre el chat), ' +
      '`PAYOUT_ACCEPTED` (→ RELEASED_TO_SELLER), `PAYOUT_REJECTED` (→ vuelve a HELD_IN_ESCROW). Idempotente: duplicados o montos que no coinciden se ignoran con 200.',
    accessNote: 'header `X-Signature` (HMAC), sin JWT.',
    validation: true,
    throttle: '10 solicitudes / minuto',
    errors: {
      401: [
        'Configuración de webhook inválida (Falta WEBHOOK_SECRET en el servidor)',
        'Falta la cabecera X-Signature',
        'Falta cuerpo crudo para validar firma',
        'Firma criptográfica inválida (HMAC Mismatch)',
      ],
    },
  })
  @ApiHeader({ name: 'x-signature', required: true, description: 'HMAC-SHA256 en base64 del body crudo (los headers HTTP no distinguen mayúsculas)' })
  @ApiOkResponse({ type: WebhookAckDto })
  async handlePaymentWebhook(
    @Body() webhookDto: WebhookPaymentDto,
    @Headers('x-signature') signature: string,
    @Req() req: RawBodyRequest<Request>,
  ) {
    const webhookSecret = process.env.WEBHOOK_SECRET;
    
    if (!webhookSecret) {
      throw new UnauthorizedException('Configuración de webhook inválida (Falta WEBHOOK_SECRET en el servidor)');
    }

    if (!signature) {
      throw new UnauthorizedException('Falta la cabecera X-Signature');
    }

    if (!req.rawBody) {
      throw new UnauthorizedException('Falta cuerpo crudo para validar firma');
    }
    
    const hash = crypto
      .createHmac('sha256', webhookSecret)
      .update(req.rawBody)
      .digest('base64');
      
    if (hash.length !== signature.length || !crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(signature))) {
      throw new UnauthorizedException('Firma criptográfica inválida (HMAC Mismatch)');
    }

    await this.ordersService.handleWebhook(webhookDto);
    return { received: true };
  }

  @Patch(':id/ready')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER, Role.STORE_MANAGER)
  @ApiEndpoint({
    summary: 'Marcar pedido como listo para que el repartidor lo recoja',
    description:
      'Lo hace el dueño de la tienda o un encargado con `canPrepareOrders`. Requiere paymentStatus=HELD_IN_ESCROW. ' +
      'AWAITING_STORE → READY_FOR_PICKUP. Cuando todas las órdenes del envío están listas, el envío entra al pool de repartidores.',
    auth: ['SELLER', 'STORE_MANAGER'],
    errors: {
      400: ['La orden no está pagada o está en disputa', 'La orden ya fue marcada como lista'],
      403: ['No tienes permisos sobre esta orden', 'No tienes permiso para preparar pedidos'],
      404: 'Orden no encontrada',
    },
  })
  @ApiOkResponse({ type: MarkReadyResponseDto })
  markReady(@Param('id') id: string, @CurrentUser() user: any) {
    return this.ordersService.markReady(id, user.userId);
  }

  @Get(':id/delivery-code')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.BUYER)
  @ApiEndpoint({
    summary: 'PIN de entrega (comprador)',
    description: 'PIN de 6 dígitos que el comprador le dicta al repartidor al recibir. Un PIN por envío. Disponible desde que se confirma el pago.',
    auth: ['BUYER'],
    errors: { 400: 'El PIN se genera cuando se confirma el pago', 403: 'No tienes permisos', 404: 'Orden no encontrada' },
  })
  @ApiOkResponse({ type: DeliveryCodeDto })
  getDeliveryCode(@Param('id') id: string, @CurrentUser() user: any) {
    return this.ordersService.getDeliveryCode(id, user.userId);
  }

  @Post(':id/cancel')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.BUYER)
  @ApiEndpoint({
    summary: 'Cancelar una orden que todavía no pagué',
    description:
      'Solo con paymentStatus=AWAITING_QR. Como el QR es único por checkout, se cancelan TODAS las órdenes de ese pago (REFUNDED, sin cobro) ' +
      'y el stock vuelve a estar disponible. Si de todos modos llega un pago, el backend lo devuelve automáticamente.',
    auth: ['BUYER'],
    errors: {
      400: ['No tienes permisos', 'Solo se pueden cancelar órdenes que aún no fueron pagadas'],
      404: 'Orden no encontrada',
    },
  })
  @ApiCreatedResponse({ type: [OrderTicketEntity] })
  cancelOrder(@Param('id') id: string, @CurrentUser() user: any) {
    return this.ordersService.cancelUnpaidOrder(id, user.userId);
  }

  @Post(':id/mark-delivered')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER, Role.STORE_MANAGER)
  @ApiOkResponse({ type: OrderTicketEntity })
  markDelivered(@Param('id') id: string, @CurrentUser() user: any) {
    return this.ordersService.markDelivered(id, user.userId);
  }

  @Post(':id/reject-receipt')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.BUYER)
  @ApiOkResponse({ type: DisputeResponseDto })
  rejectReceipt(@Param('id') id: string, @CurrentUser() user: any, @Body() dto: RejectReceiptDto) {
    return this.ordersService.rejectReceipt(id, user.userId, dto.reason);
  }

  @Post(':id/mark-not-delivered')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER, Role.STORE_MANAGER)
  @ApiOkResponse({ type: NotDeliveredResponseDto })
  markNotDelivered(@Param('id') id: string, @CurrentUser() user: any, @Body() dto: MarkNotDeliveredDto) {
    return this.ordersService.markNotDelivered(id, user.userId, dto.reason);
  }

  @Post(':id/request-review')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER, Role.STORE_MANAGER)
  @ApiOkResponse({ type: HandoffReviewResponseDto })
  requestReview(@Param('id') id: string, @CurrentUser() user: any) {
    return this.ordersService.requestReview(id, user.userId);
  }

  @Post(':id/confirm-receipt')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.BUYER)
  @ApiEndpoint({
    summary: 'Confirmar que recibí el pedido (comprador)',
    description:
      'En entrega coordinada registra la confirmación del comprador y libera el pago si la tienda ya confirmó. En delivery por la app, adelanta confirmationDeadline para que el próximo cron ' +
      '(cada 10 min) inicie el payout al vendedor (si no, se libera solo 24 h después de la entrega). Después de liberado (RELEASED_TO_SELLER) el comprador puede dejar reseña.',
    auth: ['BUYER'],
    errors: {
      400: [
        'No tienes permisos',
        'La orden no está en estado retenido (escrow)',
        'No puedes confirmar recepción si la orden no ha sido entregada',
      ],
      404: 'Orden no encontrada',
    },
  })
  @ApiCreatedResponse({ type: OrderTicketEntity })
  confirmReceipt(
    @Param('id') id: string,
    @CurrentUser() user: any,
  ) {
    return this.ordersService.confirmReceipt(id, user.userId);
  }

  @Post(':id/dispute')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.BUYER)
  @ApiEndpoint({
    summary: 'Abrir disputa sobre mi compra',
    description:
      'Solo con el pago HELD_IN_ESCROW (antes de que se libere). Congela los fondos (paymentStatus=DISPUTED) y crea un SupportTicket ' +
      'que resuelve un ADMIN (reembolso total/parcial o liberar al vendedor). Equivale a `POST /support` con entityType=ORDER.',
    auth: ['BUYER'],
    validation: true,
    errors: {
      400: [
        'Ya hay una disputa abierta para esta orden',
        'Solo el comprador puede disputar esta orden mediante este canal',
        'Solo puedes disputar una orden cuyo pago esté retenido (HELD_IN_ESCROW)',
        'La orden ya no está retenida en escrow o cambió concurrentemente',
      ],
      404: 'Orden no encontrada',
    },
  })
  @ApiCreatedResponse({ type: DisputeResponseDto })
  disputeOrder(
    @Param('id') id: string,
    @Body() dto: DisputeOrderDto,
    @CurrentUser() user: any,
  ) {
    return this.ordersService.disputeOrder(id, user.userId, dto.reason);
  }
}
