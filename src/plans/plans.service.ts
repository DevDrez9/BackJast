import { invalidateStore } from './invalidate-store';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { BillingPeriod, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { planBenefits } from './plan-benefits.util';
import { CreatePlanDto, PlanOptionInputDto, RevenueQueryDto, UpdatePlanDto } from './dto/plans.dto';

const ACTIVE_OPTIONS = { where: { isActive: true }, orderBy: { billingPeriod: 'asc' as const } };

/** Valida una opción: NONE con precio 0, MONTHLY/ANNUAL con precio > 0. */
export function assertOptionShape(o: PlanOptionInputDto) {
  if (o.billingPeriod === BillingPeriod.NONE && Number(o.price) !== 0) {
    throw new BadRequestException('La opción NONE (solo comisión) debe tener precio 0');
  }
  if (o.billingPeriod !== BillingPeriod.NONE && !(Number(o.price) > 0)) {
    throw new BadRequestException('Una opción MONTHLY o ANNUAL debe tener precio mayor a 0');
  }
}

/**
 * Planes del admin. El plan define límites y a qué plan cae la tienda cuando
 * vence; cada opción (NONE / MONTHLY / ANNUAL) define precio y comisión.
 * Editar el precio o la comisión de un período crea una opción nueva y
 * desactiva la anterior: las suscripciones vigentes conservan su snapshot.
 */
@Injectable()
export class PlansService {
  constructor(private readonly prisma: PrismaService) {}

  /** Planes visibles para las tiendas (con sus opciones activas y sus beneficios para mostrar). */
  async listPublic() {
    const plans = await this.prisma.subscriptionPlan.findMany({
      where: { isActive: true, isPublic: true, deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: { options: ACTIVE_OPTIONS },
    });
    return plans.map((p) => ({ ...p, benefits: planBenefits(p) }));
  }

  async listAll() {
    const plans = await this.prisma.subscriptionPlan.findMany({
      where: { deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: {
        options: { orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }] },
        fallbackPlan: { select: { id: true, code: true, name: true } },
        _count: { select: { sellers: true } },
      },
    });
    return plans.map((p) => ({ ...p, benefits: planBenefits(p) }));
  }

  async get(id: string) {
    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { id },
      include: { options: { orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }] }, fallbackPlan: { select: { id: true, code: true, name: true } } },
    });
    if (!plan || plan.deletedAt) throw new NotFoundException('Plan no encontrado');
    return plan;
  }

  /** El plan de respaldo debe existir y tener opción NONE (la tienda cae ahí sin pagar). */
  private async assertFallback(tx: Prisma.TransactionClient, fallbackPlanId: string | null | undefined, selfId?: string) {
    if (!fallbackPlanId) return;
    if (fallbackPlanId === selfId) throw new BadRequestException('Un plan no puede ser su propio respaldo');
    const fb = await tx.subscriptionPlan.findUnique({ where: { id: fallbackPlanId }, include: { options: { where: { isActive: true } } } });
    if (!fb || fb.deletedAt || !fb.isActive) throw new BadRequestException('Plan de respaldo no encontrado');
    if (!fb.options.some((o) => o.billingPeriod === BillingPeriod.NONE)) {
      throw new BadRequestException('El plan de respaldo debe tener una opción NONE (solo comisión)');
    }
  }

  async create(dto: CreatePlanDto) {
    const periods = new Set<BillingPeriod>();
    for (const o of dto.options) {
      assertOptionShape(o);
      if (periods.has(o.billingPeriod)) throw new BadRequestException('Solo puede haber una opción por período');
      periods.add(o.billingPeriod);
    }
    if (!dto.options.length) throw new BadRequestException('El plan necesita al menos una opción');
    if (dto.isDefault && !periods.has(BillingPeriod.NONE)) {
      throw new BadRequestException('El plan por defecto debe tener una opción NONE (solo comisión)');
    }
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        await this.assertFallback(tx, dto.fallbackPlanId);
        if (dto.isDefault) await tx.subscriptionPlan.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
        return tx.subscriptionPlan.create({
          data: {
            code: dto.code,
            name: dto.name,
            description: dto.description ?? null,
            isPublic: dto.isPublic ?? true,
            isDefault: dto.isDefault ?? false,
            salesLimitPerPeriod: dto.salesLimitPerPeriod ?? null,
            activeProductsLimit: dto.activeProductsLimit ?? null,
            hasEarningsReport: dto.hasEarningsReport ?? false,
            hasLivesWithoutVerification: dto.hasLivesWithoutVerification ?? false,
            featuredEverySales: dto.featuredEverySales ?? null,
            featuredRewardDays: dto.featuredRewardDays ?? 7,
            fallbackPlanId: dto.fallbackPlanId ?? null,
            sortOrder: dto.sortOrder ?? 0,
            options: { create: dto.options.map((o) => ({ billingPeriod: o.billingPeriod, price: o.price, commissionPercentage: o.commissionPercentage })) },
          },
          include: { options: ACTIVE_OPTIONS },
        });
      });
      invalidateStore(this.prisma);
      return result;
    } catch (err: any) {
      if (err?.code === 'P2002') throw new ConflictException('Ya existe un plan con ese código');
      throw err;
    }
  }

  async update(id: string, dto: UpdatePlanDto) {
    const plan = await this.get(id);
    const result = await this.prisma.$transaction(async (tx) => {
      if (dto.fallbackPlanId !== undefined) await this.assertFallback(tx, dto.fallbackPlanId, id);
      if (dto.isDefault === true) {
        if (!plan.options.some((o) => o.isActive && o.billingPeriod === BillingPeriod.NONE)) {
          throw new BadRequestException('El plan por defecto debe tener una opción NONE (solo comisión)');
        }
        await tx.subscriptionPlan.updateMany({ where: { isDefault: true, id: { not: id } }, data: { isDefault: false } });
      }
      if (dto.isDefault === false && plan.isDefault) {
        throw new BadRequestException('Marca otro plan como predeterminado en lugar de desmarcar este');
      }
      if (dto.isActive === false && plan.isDefault) throw new BadRequestException('No se puede desactivar el plan por defecto');
      return tx.subscriptionPlan.update({
        where: { id },
        data: {
          name: dto.name,
          description: dto.description,
          isActive: dto.isActive,
          isPublic: dto.isPublic,
          isDefault: dto.isDefault,
          salesLimitPerPeriod: dto.salesLimitPerPeriod,
          activeProductsLimit: dto.activeProductsLimit,
          hasEarningsReport: dto.hasEarningsReport,
          hasLivesWithoutVerification: dto.hasLivesWithoutVerification,
          featuredEverySales: dto.featuredEverySales,
          featuredRewardDays: dto.featuredRewardDays,
          fallbackPlanId: dto.fallbackPlanId,
          sortOrder: dto.sortOrder,
        },
        include: { options: ACTIVE_OPTIONS },
      });
    });
    invalidateStore(this.prisma);
    return result;
  }

  /**
   * Agrega o reemplaza la opción de un período: la opción activa anterior del
   * mismo período queda inactiva (las suscripciones vigentes la conservan).
   */
  async upsertOption(planId: string, dto: PlanOptionInputDto) {
    assertOptionShape(dto);
    await this.get(planId);
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.planOption.updateMany({ where: { planId, billingPeriod: dto.billingPeriod, isActive: true }, data: { isActive: false } });
      await tx.planOption.create({ data: { planId, billingPeriod: dto.billingPeriod, price: dto.price, commissionPercentage: dto.commissionPercentage } });
      return tx.subscriptionPlan.findUnique({ where: { id: planId }, include: { options: ACTIVE_OPTIONS } });
    });
    invalidateStore(this.prisma);
    return result;
  }

  async deactivateOption(planId: string, optionId: string) {
    const plan = await this.get(planId);
    const option = plan.options.find((o) => o.id === optionId);
    if (!option) throw new NotFoundException('Opción no encontrada');
    if (option.billingPeriod === BillingPeriod.NONE) {
      if (plan.isDefault) throw new BadRequestException('El plan por defecto necesita su opción NONE');
      const usedAsFallback = await this.prisma.subscriptionPlan.count({ where: { fallbackPlanId: planId, deletedAt: null } });
      if (usedAsFallback) throw new BadRequestException('Este plan es respaldo de otros planes: necesita su opción NONE');
    }
    await this.prisma.planOption.update({ where: { id: optionId }, data: { isActive: false } });
    invalidateStore(this.prisma);
    return this.get(planId);
  }

  /** Baja lógica. Las tiendas que lo tienen lo conservan hasta que venza su suscripción. */
  async remove(id: string) {
    const plan = await this.get(id);
    if (plan.isDefault) throw new BadRequestException('No se puede eliminar el plan por defecto');
    const usedAsFallback = await this.prisma.subscriptionPlan.count({ where: { fallbackPlanId: id, deletedAt: null } });
    if (usedAsFallback) throw new BadRequestException('Este plan es respaldo de otros planes');
    await this.prisma.subscriptionPlan.update({ where: { id }, data: { deletedAt: new Date(), isActive: false, isPublic: false } });
    invalidateStore(this.prisma);
    return { message: 'Plan eliminado' };
  }

  /** Ingresos por suscripciones entre dos fechas, por plan. */
  async revenue(q: RevenueQueryDto) {
    const from = new Date(q.from);
    const to = new Date(q.to);
    to.setUTCHours(23, 59, 59, 999);
    const rows = await this.prisma.paymentLog.groupBy({
      by: ['subscriptionPlanId'],
      where: { eventType: 'SUBSCRIPTION_PAYMENT', createdAt: { gte: from, lte: to } },
      _sum: { amount: true },
      _count: { _all: true },
    });
    const plans = await this.prisma.subscriptionPlan.findMany({
      where: { id: { in: rows.map((r) => r.subscriptionPlanId).filter((x): x is string => !!x) } },
      select: { id: true, code: true, name: true },
    });
    const byPlan = rows.map((r) => ({
      plan: plans.find((p) => p.id === r.subscriptionPlanId) ?? null,
      payments: r._count._all,
      amount: (r._sum.amount ?? new Prisma.Decimal(0)).toFixed(2),
    }));
    const total = rows.reduce((acc, r) => acc.add(r._sum.amount ?? 0), new Prisma.Decimal(0));
    return { from: q.from, to: q.to, total: total.toFixed(2), byPlan };
  }
}
