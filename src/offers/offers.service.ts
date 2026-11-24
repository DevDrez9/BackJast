import { assertStoreActive, sellingStoresWhere } from '../plans/store-availability';
import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateOfferDto } from './dto/create-offer.dto';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';

@Injectable()
export class OffersService {
  constructor(private prisma: PrismaService) {}

  async createOffer(userId: string, dto: CreateOfferDto) {
    const seller = await this.prisma.sellerProfile.findUnique({ where: { userId } });
    if (!seller) throw new NotFoundException('Seller not found');
    await assertStoreActive(this.prisma, seller.id);
    if (!dto.endsAt && !dto.salesLimit) throw new BadRequestException('La oferta necesita al menos un límite.');
    const product = await this.prisma.product.findUnique({ where: { id: dto.productId } });
    if (!product || product.sellerId !== seller.id) throw new BadRequestException('Producto no válido');
    if (product.status !== 'ACTIVE') throw new BadRequestException('Producto no activo');

    if (dto.discountType === 'PERCENTAGE' && (dto.discountValue <= 0 || dto.discountValue > 90)) {
      throw new BadRequestException('El descuento porcentual debe estar entre 1% y 90%');
    }
    if (dto.discountType === 'FIXED_AMOUNT' && dto.discountValue >= Number(product.price)) {
      throw new BadRequestException('El descuento fijo debe ser menor al precio del producto');
    }
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.offer.findFirst({ where: { productId: product.id, status: 'ACTIVE' } });
      if (existing) throw new BadRequestException('Ya existe una oferta activa');
      return tx.offer.create({ data: { ...dto, sellerId: seller.id } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  computeEffectivePrice(product: { price: any }, offer: any): number {
    const price = Number(product.price);
    if (offer.discountType === 'PERCENTAGE') return Math.max(price - price * (Number(offer.discountValue) / 100), 1);
    return Math.max(price - Number(offer.discountValue), 1);
  }

  async registerOfferSale(offerId: string, quantity = 1) {
    return this.prisma.$transaction(async (tx) => {
      const offer = await tx.offer.findUnique({ where: { id: offerId } });
      return this.applyOfferSale(tx, offer, quantity);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async applyOfferSale(tx: any, offer: any, quantity = 1) {
    if (!offer || offer.status !== 'ACTIVE') throw new BadRequestException('Oferta inactiva');
    if (offer.endsAt && offer.endsAt < new Date()) throw new BadRequestException('Oferta expirada');
    if (offer.salesLimit !== null && offer.unitsSold + quantity > offer.salesLimit) throw new BadRequestException('Límite de ventas');
    const newUnitsSold = offer.unitsSold + quantity;
    const soldOut = offer.salesLimit !== null && newUnitsSold >= offer.salesLimit;
    return tx.offer.update({ where: { id: offer.id }, data: { unitsSold: newUnitsSold, status: soldOut ? 'SOLD_OUT' : offer.status } });
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async expireOffers() {
    await this.prisma.offer.updateMany({ where: { status: 'ACTIVE', endsAt: { lt: new Date() } }, data: { status: 'EXPIRED' } });
  }

  async getMyOffers(userId: string) {
    const seller = await this.prisma.sellerProfile.findUnique({ where: { userId } });
    if (!seller) throw new NotFoundException();
    return this.prisma.offer.findMany({ where: { sellerId: seller.id } });
  }

  async getActiveOfferForProduct(productId: string, publicOnly = false) {
    return this.prisma.offer.findFirst({
      where: {
        productId,
        ...(publicOnly ? { seller: { deletedAt: null, ...await sellingStoresWhere(this.prisma) } } : {}),
        status: 'ACTIVE',
        OR: [
          { endsAt: null },
          { endsAt: { gte: new Date() } }
        ]
      }
    });
  }

  async cancelOffer(userId: string, offerId: string) {
    const seller = await this.prisma.sellerProfile.findUnique({ where: { userId } });
    const offer = await this.prisma.offer.findUnique({ where: { id: offerId } });
    if (!seller || !offer || offer.sellerId !== seller.id) throw new NotFoundException();
    if (offer.status !== 'ACTIVE') throw new BadRequestException('Solo ofertas activas se pueden cancelar');
    return this.prisma.offer.update({ where: { id: offerId }, data: { status: 'CANCELLED' } });
  }
}
