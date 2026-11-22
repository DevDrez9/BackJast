import { Injectable, BadRequestException, NotFoundException, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OffersService } from '../offers/offers.service';
import { ChatService } from '../chat/chat.service';
import { DeliveryStatus, DeliveryType, PaymentStatus, ProductStatus, Prisma } from '@prisma/client';
import { v4 as uuidv4 } from 'uuid';
import { CheckoutOptions, CheckoutService, MSG_OWN_PRODUCT, assertDeliveryInput } from '../orders/checkout.service';
import { resolveSize } from '../products/sizes.util';
import { availabilityOf, salesBlockedSellers } from '../plans/sales-limit.util';

/**
 * Datos del vendedor que se devuelven dentro del carrito. Antes se incluía el
 * SellerProfile completo (URL de la foto del carnet, CI y datos bancarios
 * cifrados); ahora solo lo público + lo que el checkout necesita del plan.
 */
const CART_SELLER_SELECT = {
  id: true,
  userId: true,
  storeName: true,
  logoUrl: true,
  department: true,
  city: true,
  plan: { select: { code: true, name: true, salesLimitPerPeriod: true } },
} satisfies Prisma.SellerProfileSelect;

const CART_INCLUDE = {
  items: {
    orderBy: { createdAt: 'asc' },
    include: {
      product: {
        include: { seller: { select: CART_SELLER_SELECT } },
      },
    },
  },
} satisfies Prisma.CartInclude;

@Injectable()
export class CartService {
  private readonly logger = new Logger(CartService.name);

  constructor(
    private prisma: PrismaService,
    private paymentsService: PaymentsService,
    private notificationsService: NotificationsService,
    private offersService: OffersService,
    private chatService: ChatService,
    private checkoutService: CheckoutService,
  ) {}

  async getCart(userId: string) {
    const buyerProfile = await this.prisma.buyerProfile.findUnique({
      where: { userId, deletedAt: null }
    });
    if (!buyerProfile) throw new BadRequestException('Perfil no encontrado');

    let cart = await this.prisma.cart.findUnique({
      where: { buyerId: buyerProfile.id },
      include: CART_INCLUDE,
    });

    if (!cart) {
      cart = await this.prisma.cart.create({
        data: { buyerId: buyerProfile.id },
        include: CART_INCLUDE,
      });
    }

    return cart;
  }

  /** GET /cart: cada producto dice si se puede pagar (sin stock / tienda en el límite de ventas: BN1). */
  async getCartView(userId: string) {
    const cart = await this.getCart(userId);
    if (!cart.items?.length) return cart;
    const blocked = await salesBlockedSellers(this.prisma);
    return {
      ...cart,
      items: cart.items.map((item) => (item.product ? { ...item, product: { ...item.product, ...availabilityOf(item.product, blocked) } } : item)),
    };
  }

  async addItem(userId: string, productId: string, quantity: number, rawSize?: string | null) {
    const cart = await this.getCart(userId);

    const product = await this.prisma.product.findUnique({
      where: { id: productId, deletedAt: null },
      include: { seller: { select: { userId: true } } },
    });
    if (!product || product.status !== ProductStatus.ACTIVE) {
      throw new BadRequestException('Producto no disponible');
    }
    if (product.seller?.userId === userId) {
      throw new BadRequestException(MSG_OWN_PRODUCT);
    }

    const size = resolveSize(product, rawSize);

    // El stock es único por producto: se compara contra la cantidad TOTAL de
    // ese producto que quedaría en el carrito (sumando todas sus tallas).
    const existingItem = cart.items.find((i) => i.productId === productId && (i.size ?? null) === size);
    const inCart = cart.items.filter((i) => i.productId === productId).reduce((acc, i) => acc + i.quantity, 0);
    if (product.stockAvailable < inCart + quantity) {
      throw new BadRequestException('Stock insuficiente');
    }

    if (existingItem) {
      return this.prisma.cartItem.update({
        where: { id: existingItem.id },
        data: { quantity: existingItem.quantity + quantity }
      });
    }
    return this.prisma.cartItem.create({
      data: {
        cartId: cart.id,
        productId,
        quantity,
        size,
      }
    });
  }

  /** Cambia la cantidad de un ítem (reemplaza, no suma). */
  async updateItemQuantity(userId: string, itemId: string, quantity: number) {
    const cart = await this.getCart(userId);
    const item = cart.items.find((i) => i.id === itemId);
    if (!item) throw new NotFoundException('Item no encontrado en el carrito');

    const product = item.product;
    if (product.deletedAt || product.status !== ProductStatus.ACTIVE) {
      throw new BadRequestException('Producto no disponible');
    }
    const others = cart.items
      .filter((i) => i.productId === item.productId && i.id !== item.id)
      .reduce((acc, i) => acc + i.quantity, 0);
    if (product.stockAvailable < others + quantity) {
      throw new BadRequestException('Stock insuficiente');
    }
    return this.prisma.cartItem.update({ where: { id: itemId }, data: { quantity } });
  }

  /** Cotiza el carrito completo (productos + envío) sin reservar stock ni generar QR. */
  async quote(userId: string, addressId: string | undefined, deliveryType?: DeliveryType, options: CheckoutOptions = {}) {
    assertDeliveryInput(addressId, deliveryType, options);
    const cart = await this.getCart(userId);
    return this.checkoutService.quote(
      userId,
      cart.items.map((i) => ({ productId: i.productId, quantity: i.quantity, size: i.size })),
      addressId,
      deliveryType,
      options,
    );
  }

  async removeItem(userId: string, itemId: string) {
    const cart = await this.getCart(userId);
    const item = cart.items.find(i => i.id === itemId);
    if (!item) throw new NotFoundException('Item no encontrado en el carrito');

    return this.prisma.cartItem.delete({
      where: { id: itemId }
    });
  }

  /**
   * Checkout de todo el carrito con UN solo QR (productos + envío). Si algún
   * producto no se puede comprar, no se crea nada (todo o nada) y el error
   * indica cuál quitar del carrito.
   */
  async checkout(userId: string, addressId: string | undefined, deliveryType?: DeliveryType, options: CheckoutOptions = {}) {
    assertDeliveryInput(addressId, deliveryType, options);
    const cart = await this.getCart(userId);
    if (cart.items.length === 0) {
      throw new BadRequestException('El carrito está vacío');
    }

    const result = await this.checkoutService.checkout(
      userId,
      cart.items.map((i) => ({ productId: i.productId, quantity: i.quantity, size: i.size })),
      addressId,
      deliveryType,
      options,
    );

    try {
      await this.prisma.cartItem.deleteMany({ where: { cartId: cart.id, id: { in: cart.items.map((i) => i.id) } } });
    } catch (cleanupErr) {
      this.logger.error(`No se pudo vaciar el carrito ${cart.id} tras el checkout`, cleanupErr as any);
    }

    return { message: 'Checkout exitoso', ...result };
  }
}
