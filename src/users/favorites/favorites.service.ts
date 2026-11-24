import { assertStoreVisible, sellingStoresWhere } from '../../plans/store-availability';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { productCardSelect, toProductCard, loadSellerRatings, ProductCardRow } from '../../products/product-card';

export const MAX_FAVORITES = 500;

/**
 * Favoritos del usuario guardados en el servidor (se sincronizan entre
 * dispositivos). Funcionan con cualquier rol. Los productos eliminados no se
 * listan; los pausados o sin stock sí (con su `status` / `stockAvailable`).
 */
@Injectable()
export class FavoritesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Tarjeta de producto (mismo formato que GET /products) + `status` (pausado/bajado). */
  private productSelect() {
    // La oferta vigente se filtra con la hora actual en cada consulta
    return productCardSelect();
  }

  private async withCards<T extends { product: ProductCardRow }>(rows: T[]) {
    const ratings = await loadSellerRatings(this.prisma, rows.map((r) => r.product.sellerId));
    return rows.map((r) => ({ ...r, product: toProductCard(r.product, ratings, { includeStatus: true }) }));
  }

  async list(userId: string) {
    const rows = await this.prisma.favorite.findMany({
      where: { userId, product: { deletedAt: null, seller: { ...await sellingStoresWhere(this.prisma) } } },
      orderBy: { createdAt: 'desc' },
      take: MAX_FAVORITES,
      select: { id: true, productId: true, createdAt: true, product: { select: this.productSelect() } },
    });
    return this.withCards(rows);
  }

  async ids(userId: string) {
    const rows = await this.prisma.favorite.findMany({
      where: { userId, product: { deletedAt: null, seller: { ...await sellingStoresWhere(this.prisma) } } },
      orderBy: { createdAt: 'desc' },
      select: { productId: true },
      take: MAX_FAVORITES,
    });
    return rows.map((r) => r.productId);
  }

  /** Agrega un favorito. Idempotente: si ya estaba, lo devuelve igual. */
  async add(userId: string, productId: string) {
    const product = await this.prisma.product.findUnique({ where: { id: productId }, select: { id: true, deletedAt: true, sellerId: true } });
    if (!product || product.deletedAt) throw new NotFoundException('Producto no encontrado');
    await assertStoreVisible(this.prisma, product.sellerId);
    const count = await this.prisma.favorite.count({ where: { userId } });
    const existing = await this.prisma.favorite.findUnique({ where: { userId_productId: { userId, productId } } });
    if (!existing && count >= MAX_FAVORITES) throw new BadRequestException(`Máximo ${MAX_FAVORITES} favoritos`);
    const fav = await this.prisma.favorite.upsert({
      where: { userId_productId: { userId, productId } },
      create: { userId, productId },
      update: {},
      select: { id: true, productId: true, createdAt: true, product: { select: this.productSelect() } },
    });
    return (await this.withCards([fav]))[0];
  }

  async remove(userId: string, productId: string) {
    await this.prisma.favorite.deleteMany({ where: { userId, productId } });
    return { message: 'Favorito eliminado' };
  }

  /** Sube los favoritos que el teléfono tenía guardados localmente (unión). */
  async sync(userId: string, productIds: string[]) {
    const unique = [...new Set(productIds)];
    if (unique.length) {
      const existing = await this.prisma.product.findMany({
        where: { id: { in: unique }, deletedAt: null, seller: { ...await sellingStoresWhere(this.prisma) } },
        select: { id: true },
      });
      const current = await this.prisma.favorite.count({ where: { userId } });
      const room = Math.max(MAX_FAVORITES - current, 0);
      await this.prisma.favorite.createMany({
        data: existing.slice(0, room).map((p) => ({ userId, productId: p.id })),
        skipDuplicates: true,
      });
    }
    return { productIds: await this.ids(userId) };
  }
}
