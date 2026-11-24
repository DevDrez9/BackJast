import { assertStoreActive } from '../plans/store-availability';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { FeaturedCreditStatus, FeaturedTarget, PlacementStatus, Prisma, ProductStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { FeaturedService } from './featured.service';
import { RedeemCreditDto } from './dto/featured.dto';
import { COMMISSION_SUB_STATUSES } from '../plans/commission.util';

const REWARD_PLAN_SELECT = { id: true, code: true, name: true, featuredEverySales: true, featuredRewardDays: true } as const;
type RewardPlan = { id: string; code: string; name: string; featuredEverySales: number | null; featuredRewardDays: number };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Beneficio de plan "1 producto destacado cada N ventas":
 * - Cada venta concretada (pago liberado a la tienda) suma 1 mientras el plan
 *   vigente de la tienda tiene `featuredEverySales`. Al llegar a N se crea un
 *   premio (FeaturedCredit) de `featuredRewardDays` días y el contador vuelve
 *   a empezar (lo que sobra se conserva).
 * - Cada orden se cuenta una sola vez (OrderTicket.rewardCountedAt).
 * - La tienda canjea el premio por un destacado de producto sin pagar; ocupa
 *   cupo igual que uno pagado.
 */
@Injectable()
export class FeaturedCreditsService {
  private readonly logger = new Logger(FeaturedCreditsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly featured: FeaturedService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Venta concretada (la llama el webhook PAYOUT_ACCEPTED). Idempotente.
   * Devuelve el premio creado, o null.
   */
  async onSaleCompleted(orderId: string) {
    const now = new Date();
    const claim = await this.prisma.orderTicket.updateMany({ where: { id: orderId, rewardCountedAt: null }, data: { rewardCountedAt: now } });
    if (!claim.count) return null;
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId },
      select: { product: { select: { seller: { select: { id: true, userId: true, deletedAt: true, plan: { select: REWARD_PLAN_SELECT } } } } } },
    });
    const seller = order?.product.seller;
    if (!seller || seller.deletedAt) return null;
    const plan = await this.effectivePlan(seller.id, seller.plan as RewardPlan);
    const every = plan?.featuredEverySales;
    if (!plan || !every || every < 1) return null;

    const credit = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.sellerProfile.update({ where: { id: seller.id }, data: { rewardSalesProgress: { increment: 1 } }, select: { rewardSalesProgress: true } });
      if (updated.rewardSalesProgress < every) return null;
      // Descuento condicional: dos ventas concurrentes no generan dos premios por el mismo tramo
      const consumed = await tx.sellerProfile.updateMany({
        where: { id: seller.id, rewardSalesProgress: { gte: every } },
        data: { rewardSalesProgress: { decrement: every } },
      });
      if (!consumed.count) return null;
      return tx.featuredCredit.create({
        data: { sellerId: seller.id, days: plan.featuredRewardDays || 7, planId: plan.id, salesTarget: every },
      });
    });
    if (credit) {
      try {
        await this.notifications.createNotification(
          seller.userId,
          '¡Ganaste un destacado!',
          `Llegaste a ${every} ventas: tienes ${credit.days} día(s) de destacado gratis para un producto.`,
          'SYSTEM',
          '/featured/credits',
        );
      } catch (err) {
        this.logger.error(`No se pudo avisar el premio a ${seller.userId}`, err as any);
      }
    }
    return credit;
  }

  /**
   * Plan que da los beneficios: el de la suscripción vigente (ACTIVE/GRACE),
   * igual que la comisión; si no hay, el plan asignado a la tienda.
   */
  private async effectivePlan(sellerId: string, assigned: RewardPlan | null): Promise<RewardPlan | null> {
    const sub = await this.prisma.sellerSubscription.findFirst({
      where: { sellerId, status: { in: COMMISSION_SUB_STATUSES } },
      orderBy: [{ currentPeriodEnd: 'desc' }],
      select: { plan: { select: REWARD_PLAN_SELECT } },
    });
    return (sub?.plan as RewardPlan | undefined) ?? assigned;
  }

  /** Premios de la tienda y avance hacia el próximo. */
  async mine(userId: string) {
    const seller = await this.prisma.sellerProfile.findUnique({
      where: { userId },
      select: { id: true, deletedAt: true, rewardSalesProgress: true, plan: { select: REWARD_PLAN_SELECT } },
    });
    if (!seller || seller.deletedAt) throw new ForbiddenException('Solo el dueño de la tienda puede ver sus premios');
    const plan = (await this.effectivePlan(seller.id, seller.plan as RewardPlan)) ?? (seller.plan as RewardPlan);
    const credits = await this.prisma.featuredCredit.findMany({
      where: { sellerId: seller.id },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { placement: { select: { id: true, status: true, startsAt: true, endsAt: true, product: { select: { id: true, title: true } } } } },
    });
    const every = plan.featuredEverySales;
    return {
      benefitActive: !!every,
      plan: { code: plan.code, name: plan.name },
      progress: every
        ? { salesCounted: Math.min(seller.rewardSalesProgress, every), salesTarget: every, remaining: Math.max(every - seller.rewardSalesProgress, 0), rewardDays: plan.featuredRewardDays }
        : null,
      available: credits.filter((c) => c.status === FeaturedCreditStatus.AVAILABLE).length,
      credits,
    };
  }

  /** Canjea un premio por N días de destacado de un producto (sin pago). */
  async redeem(userId: string, creditId: string, dto: RedeemCreditDto) {
    const seller = await this.prisma.sellerProfile.findUnique({ where: { userId } });
    if (!seller || seller.deletedAt) throw new ForbiddenException('Solo el dueño de la tienda puede canjear premios');
    await assertStoreActive(this.prisma, seller.id);
    const credit = await this.prisma.featuredCredit.findUnique({ where: { id: creditId } });
    if (!credit || credit.sellerId !== seller.id) throw new NotFoundException('Premio no encontrado');
    if (credit.status !== FeaturedCreditStatus.AVAILABLE) throw new BadRequestException('Este premio ya se usó');

    const product = await this.prisma.product.findUnique({ where: { id: dto.productId } });
    if (!product || product.deletedAt || product.sellerId !== seller.id) throw new NotFoundException('Producto no encontrado');
    if (product.status !== ProductStatus.ACTIVE) throw new BadRequestException('Solo se pueden destacar productos activos');

    const rate = await this.featured.resolveRate(FeaturedTarget.PRODUCT, seller.department);
    const now = new Date();
    const startsAt = dto.startsAt ? new Date(dto.startsAt) : now;
    if (startsAt.getTime() < now.getTime() - 5 * 60 * 1000) throw new BadRequestException('La fecha de inicio no puede estar en el pasado');
    if (startsAt.getTime() > now.getTime() + 60 * DAY_MS) throw new BadRequestException('Solo se puede reservar hasta 60 días por adelantado');
    const endsAt = new Date(startsAt.getTime() + credit.days * DAY_MS);

    const placement = await this.prisma.$transaction(async (tx) => {
      if (rate.maxSlots && (await this.featured.countOverlapping(tx, rate.id, startsAt, endsAt)) >= rate.maxSlots) {
        throw new BadRequestException('No hay cupos de destacado disponibles en esas fechas');
      }
      const used = await tx.featuredCredit.updateMany({ where: { id: credit.id, status: FeaturedCreditStatus.AVAILABLE }, data: { status: FeaturedCreditStatus.USED, usedAt: now } });
      if (!used.count) throw new BadRequestException('Este premio ya se usó');
      return tx.featuredPlacement.create({
        data: {
          sellerId: seller.id,
          target: FeaturedTarget.PRODUCT,
          productId: product.id,
          rateId: rate.id,
          creditId: credit.id,
          pricePerDay: new Prisma.Decimal(0),
          days: credit.days,
          amount: new Prisma.Decimal(0),
          startsAt,
          endsAt,
          status: startsAt <= now ? PlacementStatus.ACTIVE : PlacementStatus.SCHEDULED,
        },
        include: { product: { select: { id: true, title: true, imageUrls: true } } },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    return { placement: { ...placement, isReward: true }, message: `Destacado activado por ${credit.days} día(s)` };
  }

  /** Admin: premios de todas las tiendas (filtro por estado). */
  adminList(status?: FeaturedCreditStatus) {
    return this.prisma.featuredCredit.findMany({
      where: status ? { status } : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { seller: { select: { id: true, storeName: true } }, placement: { select: { id: true, status: true, productId: true } } },
    });
  }
}
