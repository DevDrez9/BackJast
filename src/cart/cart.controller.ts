import { Controller, Get, Post, Patch, Delete, Body, Param, UseGuards, HttpCode, HttpStatus } from '@nestjs/common';
import { CartService } from './cart.service';
import { ApiTags, ApiOkResponse, ApiCreatedResponse } from '@nestjs/swagger';
import {
  ApiEndpoint,
  CartDetailDto,
  CartItemEntity,
  CheckoutResponseDto,
  CheckoutQuoteResponseDto,
} from '../swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Role } from '@prisma/client';
import { AddCartItemDto, UpdateCartItemDto } from './dto/add-cart-item.dto';
import { CheckoutCartDto } from './dto/checkout-cart.dto';

@ApiTags('Cart')
@Controller('cart')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.BUYER)
export class CartController {
  constructor(private readonly cartService: CartService) {}

  @Get()
  @ApiEndpoint({
    summary: 'Ver mi carrito',
    description: 'Si el comprador no tiene carrito se crea vacío. Cada ítem trae el producto y los datos públicos de su vendedor (con el límite de ventas del plan).',
    auth: ['BUYER'],
    errors: { 400: 'Perfil no encontrado' },
  })
  @ApiOkResponse({ type: CartDetailDto })
  getCart(@CurrentUser() user: any) {
    return this.cartService.getCartView(user.userId);
  }

  @Post('items')
  @ApiEndpoint({
    summary: 'Agregar producto al carrito',
    description:
      'Si el producto (en la misma talla) ya está en el carrito, SUMA `quantity` a la cantidad existente; el stock se valida contra el total ' +
      'de ese producto en el carrito (todas sus tallas). Para cambiar la cantidad usar `PATCH /cart/items/:itemId`. ' +
      'Los productos con tallas (`measurements.sizes`) exigen `size`. El stock real se reserva recién en el checkout.',
    auth: ['BUYER'],
    validation: true,
    errors: {
      400: [
        'Producto no disponible',
        'Stock insuficiente',
        'No puedes comprar tu propio producto',
        'Perfil no encontrado',
        'Elige una talla para "{producto}" ({tallas})',
        'La talla {talla} no existe para "{producto}" ({tallas})',
        '"{producto}" no se vende por talla',
      ],
    },
  })
  @ApiCreatedResponse({ type: CartItemEntity })
  addItem(@CurrentUser() user: any, @Body() body: AddCartItemDto) {
    return this.cartService.addItem(user.userId, body.productId, body.quantity, body.size);
  }

  @Patch('items/:itemId')
  @ApiEndpoint({
    summary: 'Cambiar la cantidad de un ítem del carrito',
    description: '`itemId` = CartItem.id. Reemplaza la cantidad (no suma). El stock se valida contra el total del producto en el carrito.',
    auth: ['BUYER'],
    validation: true,
    errors: { 400: ['Producto no disponible', 'Stock insuficiente', 'Perfil no encontrado'], 404: 'Item no encontrado en el carrito' },
  })
  @ApiOkResponse({ type: CartItemEntity })
  updateItem(@CurrentUser() user: any, @Param('itemId') itemId: string, @Body() body: UpdateCartItemDto) {
    return this.cartService.updateItemQuantity(user.userId, itemId, body.quantity);
  }

  @Post('quote')
  @HttpCode(HttpStatus.OK)
  @ApiEndpoint({
    summary: 'Cotizar el carrito (productos + envío) antes de generar el QR',
    description:
      'Para ítems del marketplace, requiere orders.marketplaceDirectBuy; devuelve MARKETPLACE_CHAT_ONLY si está apagado. Misma lógica de precios y envíos que `POST /cart/checkout` pero sin reservar stock ni generar QR. No falla por producto: ' +
      'lo que no se puede comprar (sin stock, tienda sin recojo, sin tarifa de envío, talla inválida, límite de ventas) va en `errors` ' +
      'y el resto se cotiza igual. `canCheckout=true` cuando no hay errores. Un envío por zona de reparto de origen.\n\n' +
      '**Delivery prioritario:** `deliveryOptions` trae siempre las dos opciones (`STANDARD` y `PRIORITY`) con su `deliveryAmount` y `totalAmount` ' +
      'para mostrar el selector; `PRIORITY.available=false` + `reason` si no aplica (envío interciudad o ciudad sin tarifa prioritaria). ' +
      'Con `deliveryType=PRIORITY` los montos y `shipments` salen con la tarifa prioritaria; si no está disponible, salen con la normal, ' +
      '`deliveryError` explica por qué y `canCheckout=false`.',
    auth: ['BUYER'],
    validation: true,
    errors: { 400: ['Perfil no encontrado', 'Perfil de comprador no encontrado', 'Dirección de entrega no encontrada'] },
  })
  @ApiOkResponse({ type: CheckoutQuoteResponseDto })
  quote(@CurrentUser() user: any, @Body() body: CheckoutCartDto) {
    return this.cartService.quote(user.userId, body.addressId, body.deliveryType, { receptionFrom: body.receptionFrom, receptionTo: body.receptionTo });
  }

  @Delete('items/:itemId')
  @ApiEndpoint({
    summary: 'Quitar un ítem del carrito',
    description: '`itemId` = CartItem.id (no el productId). Devuelve el ítem eliminado.',
    auth: ['BUYER'],
    errors: { 400: 'Perfil no encontrado', 404: 'Item no encontrado en el carrito' },
  })
  @ApiOkResponse({ type: CartItemEntity })
  removeItem(@CurrentUser() user: any, @Param('itemId') itemId: string) {
    return this.cartService.removeItem(user.userId, itemId);
  }

  @Post('checkout')
  @ApiEndpoint({
    summary: 'Checkout del carrito: un solo QR con todo (productos + envío)',
    description:
      'Para ítems del marketplace, requiere orders.marketplaceDirectBuy; devuelve MARKETPLACE_CHAT_ONLY si está apagado. Todo o nada: valida cada producto, agrupa los ítems por zona de reparto de la tienda (un envío por zona de origen; La Paz y El Alto son la misma zona), calcula el envío ' +
      '(costo fijo de delivery + recargo interciudad si corresponde), reserva stock y genera un QR por el total. Con entrega coordinada envía {} sin addressId ni deliveryType. El QR vence por defecto en cinco minutos. ' +
      'Con `deliveryType=PRIORITY` todos los envíos usan la tarifa prioritaria (solo envíos locales) y quedan con `shipments[].deliveryType=PRIORITY`. ' +
      'Si algo falla no se crea ninguna orden y el error dice qué producto revisar. Los ítems comprados se quitan del carrito.\n\n' +
      'El front muestra `qrData.qrImageBase64` (o `paymentIntent.qrCodeUrl`) y consulta `GET /orders/:id` hasta ver paymentStatus=HELD_IN_ESCROW. ' +
      'Cada orden queda ligada al chat comprador-tienda del producto.',
    auth: ['BUYER'],
    validation: true,
    errors: {
      502: 'El cobro no está disponible en este momento. Intenta de nuevo en unos minutos. (code: PAYMENT_PROVIDER_ERROR)',
      400: [
        'El carrito está vacío',
        'Perfil no encontrado',
        'Dirección de entrega no encontrada',
        'La tienda {tienda} aún no configuró su ubicación de recojo (zona y pin en el mapa)',
        'Actualiza esta dirección: elige tu zona y marca tu ubicación en el mapa',
        'La zona de tu dirección ya no está disponible: elige otra zona',
        'Tu horario de recepción (HH:mm–HH:mm) no coincide con el reparto de la tarde (14:00–19:00). Cámbialo o elige delivery prioritario',
        'No hay una tarifa de delivery configurada para esta ciudad',
        'No hay envíos disponibles entre estas ciudades',
        'El delivery prioritario no está disponible en esta ciudad',
        'El delivery prioritario solo está disponible para envíos dentro de la misma ciudad',
        'Stock insuficiente para "{producto}"',
        'Fallo al generar la orden o el código QR. El stock fue liberado.',
      ],
    },
  })
  @ApiCreatedResponse({ type: CheckoutResponseDto })
  checkout(@CurrentUser() user: any, @Body() body: CheckoutCartDto) {
    return this.cartService.checkout(user.userId, body.addressId, body.deliveryType, { receptionFrom: body.receptionFrom, receptionTo: body.receptionTo });
  }
}
