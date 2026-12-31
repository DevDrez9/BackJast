import { VideoCleanup } from '../videos/video-media';
import { isSellerIdentityRequired } from '../config/app-settings';
import { storeCategories, withCategories } from '../stores/store-categories';
import { invalidateStore } from '../plans/invalidate-store';
import { findUserByEmail } from './find-user-by-email.util';
import { recountFollowers } from '../stores/recount-followers';
import { ZONE_VIEW_SELECT } from '../delivery/delivery-zones/zone.util';
import { isPaymentsEnabled } from '../config/payments-enabled';
import { hasPickupLocation } from '../stores/pickup-location.util';
import { PLAN_BENEFIT_SELECT, planBenefits } from '../plans/plan-benefits.util';
import { Injectable, ConflictException, BadRequestException, ForbiddenException, NotFoundException, Inject, Optional, Logger, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { ConsentType, Prisma, Role, User } from '@prisma/client';
import { LEGAL_VERSIONS } from '../legal/legal-versions';
import * as bcrypt from 'bcrypt';
import { encryptDeterministic } from '../utils/encryption.util';
import { Cron } from '@nestjs/schedule';
import { displayNameFromEmail, normalizeDisplayName, resolveDisplayName } from './display-name.util';
import { resolveSellerTerms } from '../plans/commission.util';
import { grantLaunchTrial, trialOpen } from '../plans/launch-trial.util';
import { phoneLookupVariants } from '../common/utils/phone.util';
import { activeStore, activeUser, visibleUser } from './user-follow.util';

const CONSENT_ORDER: Prisma.UserConsentOrderByWithRelationInput[] = [
  { createdAt: 'desc' },
  { id: 'desc' },
];

async function lockUserPair(tx: Prisma.TransactionClient, first: string, second: string) {
  // Bloquear y seguir adquieren las filas en el mismo orden y esperan si una cuenta se está dando de baja.
  await tx.$queryRaw`
    SELECT id FROM "User" WHERE id IN (${first}, ${second})
    ORDER BY id FOR NO KEY UPDATE
  `;
}

@Injectable()
export class UsersService implements OnModuleInit {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private prisma: PrismaService,
    private storageService: StorageService,
    @Optional() @Inject(CACHE_MANAGER) private cacheManager?: Cache,
    @Optional() private readonly videoCleanup?: VideoCleanup,
  ) {}

  async blockUser(blockerId: string, blockedId: string) {
    if (blockerId === blockedId) throw new BadRequestException('No puedes bloquearte a ti mismo');
    await this.prisma.$transaction(async (tx) => {
      await lockUserPair(tx, blockerId, blockedId);
      const user = await tx.user.findUnique({
        where: { id: blockedId, deletedAt: null }, select: { id: true },
      });
      if (!user) throw new NotFoundException('Usuario no encontrado');
      await tx.userBlock.createMany({
        data: { blockerId, blockedId },
        skipDuplicates: true,
      });
      await tx.userFollow.deleteMany({
        where: {
          OR: [
            { followerId: blockerId, followedId: blockedId },
            { followerId: blockedId, followedId: blockerId },
          ],
        },
      });
    });
  }

  async setFollowing(followerId: string, followedId: string, isFollowing: boolean) {
    if (followerId === followedId) throw new BadRequestException('No puedes seguirte a ti mismo');
    return this.prisma.$transaction(async (tx) => {
      await lockUserPair(tx, followerId, followedId);
      const [follower, target] = await Promise.all([
        tx.user.findUnique({ where: { id: followerId, ...activeUser }, select: { id: true } }),
        tx.user.findFirst({
          where: { id: followedId, ...visibleUser(followerId) },
          select: { sellerProfile: { where: activeStore, select: { id: true } } },
        }),
      ]);
      if (!follower) throw new ForbiddenException('Tu cuenta debe estar activa');
      if (!target) throw new NotFoundException('Usuario no encontrado');
      if (target.sellerProfile) throw new BadRequestException('Esta cuenta tiene tienda. Sigue a la tienda.');

      const pair = { followerId, followedId };
      if (isFollowing) await tx.userFollow.createMany({ data: pair, skipDuplicates: true });
      else await tx.userFollow.deleteMany({ where: pair });
      const followersCount = await tx.userFollow.count({ where: { followedId, follower: activeUser } });
      return { isFollowing, followersCount };
    });
  }

  async unblockUser(blockerId: string, blockedId: string) {
    await this.prisma.userBlock.deleteMany({ where: { blockerId, blockedId } });
  }

  async listBlockedUsers(blockerId: string) {
    const blocks = await this.prisma.userBlock.findMany({
      where: { blockerId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { blocked: { select: { id: true, displayName: true, email: true, profilePictureUrl: true } } },
    });
    return blocks.map(({ blocked }) => ({
      id: blocked.id,
      displayName: resolveDisplayName(blocked),
      profilePictureUrl: blocked.profilePictureUrl,
    }));
  }

  /**
   * Rellena displayName de los usuarios que no lo tienen (cuentas creadas
   * antes de que existiera el campo). Se deriva del correo. Idempotente.
   */
  async onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    try {
      await this.backfillDisplayNames();
    } catch (err) {
      this.logger.warn(`No se pudo completar displayName de usuarios existentes: ${(err as Error).message}`);
    }
  }

  async backfillDisplayNames(batchSize = 500) {
    let total = 0;
    for (;;) {
      const users = await this.prisma.user.findMany({
        where: { displayName: null },
        select: { id: true, email: true },
        take: batchSize,
      });
      if (!users.length) break;
      for (const u of users) {
        await this.prisma.user.update({ where: { id: u.id }, data: { displayName: displayNameFromEmail(u.email) } });
      }
      total += users.length;
      if (users.length < batchSize) break;
    }
    if (total) this.logger.log(`displayName completado para ${total} usuario(s)`);
    return total;
  }

  /**
   * JwtStrategy cachea {roles, status} 60 s. Al cambiar roles o eliminar la
   * cuenta se invalida para que el cambio aplique en el siguiente request.
   */
  private async invalidateSession(userId: string) {
    try {
      await this.cacheManager?.del(`user_session_${userId}`);
    } catch (err) {
      this.logger.warn(`No se pudo invalidar la sesión cacheada de ${userId}`);
    }
  }

  async getConsents(userId: string) {
    const [terms, privacy, imageUse] = await Promise.all(
      [ConsentType.TERMS, ConsentType.PRIVACY, ConsentType.IMAGE_USE].map((type) =>
        this.prisma.userConsent.findFirst({
          where: { userId, type },
          orderBy: CONSENT_ORDER,
          select: { version: true, granted: true, createdAt: true },
        }),
      ),
    );

    return {
      terms: terms ? { version: terms.version, acceptedAt: terms.createdAt } : null,
      privacy: privacy ? { version: privacy.version, acceptedAt: privacy.createdAt } : null,
      imageUse: imageUse
        ? { granted: imageUse.granted, version: imageUse.version, updatedAt: imageUse.createdAt }
        : null,
      currentVersions: {
        terms: LEGAL_VERSIONS.TERMS,
        privacy: LEGAL_VERSIONS.PRIVACY,
        imageUse: LEGAL_VERSIONS.IMAGE_USE,
      },
    };
  }

  /** Perfil propio completo, sin datos sensibles (hash, secreto 2FA, CI, banco). */
  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        displayName: true,
        phone: true,
        roles: true,
        status: true,
        profilePictureUrl: true,
        strikes: true,
        isTwoFactorEnabled: true,
        createdAt: true,
        consents: {
          where: { type: ConsentType.IMAGE_USE },
          orderBy: CONSENT_ORDER,
          take: 1,
          select: { granted: true },
        },
        buyerProfile: {
          select: { id: true, tierLevel: true, monthlySpentAmount: true, preferredDepartment: true, preferredCity: true },
        },
        sellerProfile: {
          select: {
            id: true,
            storeName: true,
            followersCount: true,
            logoUrl: true,
            bannerUrl: true,
            description: true,
            department: true,
            city: true,
            kycStatus: true,
            kycOcrFails: true,
            bankName: true,
            accountNumber: true,
            pickupZoneId: true,
            pickupZone: { select: ZONE_VIEW_SELECT },
            pickupReference: true,
            pickupPhone: true,
            pickupHours: true,
            showOnMap: true, publicLat: true, publicLng: true, publicAddress: true,
            showWhatsapp: true,
            pickupLat: true,
            pickupLng: true,
            autoReplyEnabled: true,
            autoReplyTemplate: true,
            viewCount: true,
            createdAt: true,
            ...storeCategories,
            storeCategory: { select: { id: true, name: true } },
            storeSubcategory: { select: { id: true, name: true } },
            plan: { select: { id: true, code: true, name: true, salesLimitPerPeriod: true, activeProductsLimit: true, ...PLAN_BENEFIT_SELECT } },
          },
        },
        deliveryProfile: { select: { id: true, isVerified: true, isActive: true, department: true, city: true, riderType: true } },
        staffMembership: {
          select: { id: true, sellerId: true, isActive: true, canPrepareOrders: true, seller: { select: { storeName: true, logoUrl: true } } },
        },
      },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');

    const sellerIdentityRequired = await isSellerIdentityRequired(this.prisma);
    const { sellerProfile, consents, ...rest } = user;
    // Comisión y límites vigentes (plan + suscripción): ver plans/commission.util.ts
    const planTerms = sellerProfile ? await resolveSellerTerms(this.prisma, sellerProfile.id).catch(() => null) : null;
    // BB1: `plan` es el plan VIGENTE (el de la suscripción activa si la hay), el
    // mismo que `planTerms` y «Mi plan». Antes salía el planId guardado en la
    // tienda, que podía quedar desfasado (p. ej. tras volver a correr el seed).
    let effectivePlan = sellerProfile?.plan ?? null;
    if (sellerProfile && planTerms?.planId && planTerms.planId !== sellerProfile.plan?.id) {
      effectivePlan =
        (await this.prisma.subscriptionPlan.findUnique({
          where: { id: planTerms.planId },
          select: { id: true, code: true, name: true, salesLimitPerPeriod: true, activeProductsLimit: true, ...PLAN_BENEFIT_SELECT },
        })) ?? effectivePlan;
    }
    return {
      ...rest,
      sellerIdentityRequired,
      imageUseConsent: consents[0]?.granted ?? false,
      displayName: rest.displayName ?? displayNameFromEmail(rest.email),
      sellerProfile: sellerProfile
        ? (({ accountNumber, ...sp }) => ({
            ...sp,
            planTerms,
            needsIdentity: sellerIdentityRequired && sp.kycStatus !== 'APPROVED',
            hasBankAccount: !!accountNumber,
            bankAccountRequired: isPaymentsEnabled(),
            // Para vender: zona de recojo + pin (ya no hay dirección escrita)
            hasPickupLocation: hasPickupLocation(sp),
            /** @deprecated usar hasPickupLocation */
            hasPickupAddress: hasPickupLocation(sp),
            plan: effectivePlan ? { ...effectivePlan, benefits: planBenefits(effectivePlan) } : effectivePlan,
          }))(withCategories(sellerProfile))
        : null,
    };
  }

  /** Actualiza nombre visible, foto de perfil y preferencias de ubicación del comprador. */
  async updateMe(
    userId: string,
    dto: { displayName?: string; profilePictureUrl?: string; preferredDepartment?: any; preferredCity?: string },
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { buyerProfile: true } });
    if (!user) throw new NotFoundException('Usuario no encontrado');

    const storage = process.env.STORAGE_PUBLIC_URL?.trim();
    if (dto.profilePictureUrl && storage) {
      const base = URL.parse(storage);
      const url = URL.parse(dto.profilePictureUrl);
      const prefix = base?.pathname.replace(/\/+$/, '') + '/';
      if (!base || !url || url.origin !== base.origin || url.username || url.password ||
          !url.pathname.startsWith(prefix) || !/^(?:uploads\/)?profiles\/[^/]+$/.test(url.pathname.slice(prefix.length))) {
        throw new BadRequestException('Sube la foto de perfil con POST /storage/upload (context=profiles)');
      }
    }

    if (dto.displayName !== undefined) {
      const name = normalizeDisplayName(dto.displayName);
      if (!name) throw new BadRequestException('El nombre debe tener al menos 2 caracteres');
      await this.prisma.user.update({ where: { id: userId }, data: { displayName: name } });
    }

    if (dto.profilePictureUrl !== undefined) {
      await this.prisma.user.update({ where: { id: userId }, data: { profilePictureUrl: dto.profilePictureUrl } });
      if (user.profilePictureUrl && user.profilePictureUrl !== dto.profilePictureUrl) {
        this.storageService.deleteFile(user.profilePictureUrl).catch(() => undefined);
      }
    }
    if ((dto.preferredDepartment !== undefined || dto.preferredCity !== undefined) && user.buyerProfile) {
      await this.prisma.buyerProfile.update({
        where: { id: user.buyerProfile.id },
        data: {
          ...(dto.preferredDepartment !== undefined ? { preferredDepartment: dto.preferredDepartment } : {}),
          ...(dto.preferredCity !== undefined ? { preferredCity: dto.preferredCity } : {}),
        },
      });
    }
    return this.getMe(userId);
  }

  async findByEmail(email: string): Promise<User | null> {
    return findUserByEmail(this.prisma, email);
  }

  /**
   * Busca por celular aceptando cómo lo escriba la persona ("70000002",
   * "+591 7000-0002") y cuentas antiguas guardadas sin +591.
   */
  async findByPhone(phone: string): Promise<User | null> {
    const variants = phoneLookupVariants(phone);
    const exact = await this.prisma.user.findUnique({ where: { phone: variants[0] } });
    if (exact) return exact;
    return this.prisma.user.findFirst({ where: { phone: { in: variants } } });
  }

  async findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { id } });
  }

  async findSellerProfile(userId: string) {
    return this.prisma.sellerProfile.findUnique({ where: { userId } });
  }

  async incrementFailedLogin(userId: string) {
    const user = await this.findById(userId);
    if (!user) return;
    const fails = user.failedLoginAttempts + 1;
    // Bloquear cuenta si llega a 5 intentos fallidos
    const updateData: Prisma.UserUpdateInput = { failedLoginAttempts: fails };
    if (fails >= 5) {
      updateData.lockedUntil = new Date(Date.now() + 15 * 60 * 1000); // 15 minutos
    }
    await this.prisma.user.update({ where: { id: userId }, data: updateData });
  }

  async resetFailedLogin(userId: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { failedLoginAttempts: 0, lockedUntil: null },
    });
  }

  async update2faSecret(userId: string, secret: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorSecret: secret },
    });
  }

  async enable2fa(userId: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { isTwoFactorEnabled: true },
    });
  }

  async disable2fa(userId: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { isTwoFactorEnabled: false, twoFactorSecret: null },
    });
  }

  async updatePassword(userId: string, passwordHash: string) {
    const salt = await bcrypt.genSalt();
    const hashedPassword = await bcrypt.hash(passwordHash, salt);
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: hashedPassword, failedLoginAttempts: 0, lockedUntil: null }
    });
  }

  /**
   * Cambio de contraseña con sesión iniciada: exige la contraseña actual.
   * Nota: los JWT ya emitidos siguen siendo válidos hasta que venzan (no hay
   * lista de revocación); el front debería volver a iniciar sesión.
   */
  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.deletedAt) throw new NotFoundException('Usuario no encontrado');
    const ok = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!ok) throw new UnauthorizedException('La contraseña actual no es correcta');
    if (currentPassword === newPassword) {
      throw new BadRequestException('La nueva contraseña debe ser distinta de la actual');
    }
    await this.updatePassword(userId, newPassword);
    return { message: 'Contraseña actualizada' };
  }

  async checkCiExists(ci: string): Promise<boolean> {
    // Busca si el CI existe (encriptado determinísticamente)
    const encryptedCi = encryptDeterministic(ci);
    const seller = await this.prisma.sellerProfile.findUnique({ where: { kycCiNumber: encryptedCi } });
    return !!seller;
  }

  async createUser(data: Prisma.UserCreateInput, ci?: string): Promise<User> {
    const email = data.email.trim().toLowerCase();
    if (await this.findByEmail(email)) throw new ConflictException('El correo ya est\u00e1 registrado');
    let encryptedCi: string | undefined;
    if (ci) {
      encryptedCi = encryptDeterministic(ci);
    }

    const salt = await bcrypt.genSalt();
    const hashedPassword = await bcrypt.hash(data.passwordHash, salt);

    const isSeller = Array.isArray(data.roles) ? data.roles.includes(Role.SELLER) : (data.roles as any)?.set?.includes(Role.SELLER);

    try {
      // Creamos el usuario...
      const { sellerProfile, ...user } = await this.prisma.user.create({
        data: {
          ...data,
          email,
          displayName: normalizeDisplayName(data.displayName) ?? displayNameFromEmail(data.email),
          passwordHash: hashedPassword,
          buyerProfile: {
            create: {}
          },
          sellerProfile: (isSeller && encryptedCi) ? {
            create: {
              storeName: `Tienda-${randomUUID().slice(0, 8)}`, // Provisional: se cambia con PATCH /stores/profile
              kycCiNumber: encryptedCi,
              plan: { connect: { id: await this.defaultPlanId() } }
            }
          } : undefined
        },
        include: { sellerProfile: { select: { id: true } } },
      });
      if (sellerProfile) await this.grantSellerTrial(sellerProfile.id);
      return user;
    } catch (error: any) {
      if (error.code === 'P2002') {
        throw new ConflictException('El correo electrónico, celular o carnet de identidad ya están registrados');
      }
      throw error;
    }
  }

  /**
   * Plan por defecto (isDefault) para tiendas nuevas. Si la base no tiene
   * ninguno se crea SIN_SUSCRIPCION (19-11: sin comisión y sin vender hasta
   * tener la suscripción; ver prisma/sql/2026-11-19-lanzamiento-datos.sql).
   */
  async defaultPlanId(): Promise<string> {
    const plan = await this.prisma.subscriptionPlan.findFirst({ where: { isDefault: true, deletedAt: null }, select: { id: true } });
    if (plan) return plan.id;
    const created = await this.prisma.subscriptionPlan.upsert({
      where: { code: 'SIN_SUSCRIPCION' },
      update: { isDefault: true, isActive: true, deletedAt: null },
      create: {
        code: 'SIN_SUSCRIPCION',
        name: 'Sin suscripción',
        isDefault: true,
        isPublic: false,
        canSell: false,
        options: { create: [{ billingPeriod: 'NONE', price: 0, commissionPercentage: 0 }] },
      },
      select: { id: true },
    });
    invalidateStore(this.prisma);
    return created.id;
  }

  async upgradeToSeller(userId: string, ci?: string) {
    // Verificar si ya tiene el perfil
    const existingProfile = await this.prisma.sellerProfile.findUnique({
      where: { userId }
    });

    if (existingProfile) {
      throw new BadRequestException('El usuario ya tiene un perfil de vendedor');
    }

    const planId = await this.defaultPlanId();

    const { kycCiNumber, ...sellerProfile } = await this.prisma.sellerProfile.create({
      data: {
        userId,
        ...(ci ? { kycCiNumber: encryptDeterministic(ci) } : {}),
        storeName: `Tienda-${randomUUID().slice(0, 8)}`, // Provisional: se cambia con PATCH /stores/profile
        department: 'LA_PAZ', 
        city: 'Por definir',
        planId,
      }
    }).catch((error) => {
      // Con el adaptador de Postgres `meta.target` no viene: el índice está en la causa.
      const unique = error.meta?.driverAdapterError?.cause?.constraint?.index ?? error.meta?.target;
      if (error.code === 'P2002' && String(unique).includes('kycCiNumber')) {
        throw new ConflictException('El carnet de identidad ya está registrado');
      }
      throw error;
    });

    // Actualizar el array de roles del usuario
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user && !user.roles.includes('SELLER')) {
      await this.prisma.user.update({
        where: { id: userId },
        data: {
          roles: {
            push: 'SELLER'
          }
        }
      });
    }

    await this.grantSellerTrial(sellerProfile.id);
    await this.invalidateSession(userId);
    return sellerProfile;
  }

  private async grantSellerTrial(sellerId: string) {
    if (trialOpen()) {
      await grantLaunchTrial(this.prisma, sellerId).catch((err) =>
        this.logger.error(`No se pudo dar la prueba gratis a la tienda ${sellerId}: ${(err as Error)?.message ?? err}`),
      );
    }
    invalidateStore(this.prisma, sellerId);
  }

  async saveCiIfOptional(userId: string, ci: string) {
    if (await isSellerIdentityRequired(this.prisma)) return false;
    await this.prisma.sellerProfile.updateMany({
      where: { userId, kycStatus: { not: 'APPROVED' } },
      data: { kycCiNumber: encryptDeterministic(ci) },
    });
    return true;
  }

  async updateKycStatus(userId: string, url: string, ci: string) {
    const encryptedCi = encryptDeterministic(ci);
    return this.prisma.sellerProfile.update({
      where: { userId },
      data: {
        kycStatus: 'PENDING',
        kycPhotoUrl: url,
        kycCiNumber: encryptedCi,
      }
    });
  }

  async updateKycStatusFinal(userId: string, ci: string, status: import('@prisma/client').KycStatus) {
    const encryptedCi = encryptDeterministic(ci);
    return this.prisma.sellerProfile.update({
      where: { userId },
      data: {
        kycStatus: status,
        kycCiNumber: encryptedCi,
        kycOcrFails: 0
      }
    });
  }

  async handleKycFailure(userId: string) {
    if (!(await isSellerIdentityRequired(this.prisma))) return;
    const profile = await this.prisma.sellerProfile.findUnique({ where: { userId } });
    if (!profile) return;
    
    const fails = profile.kycOcrFails + 1;
    const newStatus = fails >= 3 ? 'MANUAL_REVIEW' : profile.kycStatus;

    await this.prisma.sellerProfile.update({
      where: { userId },
      data: {
        kycOcrFails: { increment: 1 },
        kycStatus: newStatus
      }
    });

    if (fails >= 3) {
      throw new BadRequestException('Has fallado 3 intentos de verificación OCR. Tu cuenta pasará a revisión manual por soporte.');
    } else {
      throw new BadRequestException(`La imagen no parece contener el CI proporcionado. Intento fallido ${fails}/3.`);
    }
  }

  async verifyKycImage(ci: string, imageBuffer: Buffer): Promise<boolean | null> {
    if (!(await isSellerIdentityRequired(this.prisma))) return null;
    try {
      // Importación dinámica para que no ralentice el arranque
      const Tesseract = await import('tesseract.js');
      const result = await Tesseract.recognize(imageBuffer, 'spa');
      const text = result.data.text.replace(/\s+/g, '');
      // Verificamos si el CI proporcionado está contenido en el texto de la imagen
      return text.includes(ci);
    } catch (error) {
      console.error('Error al procesar OCR:', error);
      return false;
    }
  }

  // Se ejecuta el primer día de cada mes a la media noche
  @Cron('0 0 1 * *')
  async updateBuyerTiers() {
    console.log('Iniciando actualización de Gamificación (Buyer Tiers)...');
    
    const oneMonthAgo = new Date();
    oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);

    const batchSize = 1000;
    let cursorId: string | undefined = undefined;
    let hasMore = true;

    while (hasMore) {
      const buyers = await this.prisma.buyerProfile.findMany({
        take: batchSize,
        ...(cursorId && { skip: 1, cursor: { id: cursorId } }),
        orderBy: { id: 'asc' }
      });

      if (buyers.length === 0) {
        hasMore = false;
        break;
      }

      for (const buyer of buyers) {
        // Calcular compras liberadas en el último mes
        const recentPurchases = await this.prisma.orderTicket.aggregate({
          where: {
            buyerId: buyer.id,
            paymentStatus: 'RELEASED_TO_SELLER',
            updatedAt: { gte: oneMonthAgo }
          },
          _sum: { totalAmount: true }
        });

        const monthlySpent = recentPurchases._sum.totalAmount ? Number(recentPurchases._sum.totalAmount) : 0;
        
        let newTier: import('@prisma/client').BuyerTier = 'FRECUENTE';
        if (monthlySpent >= 10000) newTier = 'PREMIUM';
        else if (monthlySpent >= 5000) newTier = 'DESTACADO';
        else if (monthlySpent >= 1000) newTier = 'ACTIVO';

        await this.prisma.buyerProfile.update({
          where: { id: buyer.id },
          data: {
            monthlySpentAmount: monthlySpent,
            tierLevel: newTier
          }
        });
      }

      cursorId = buyers[buyers.length - 1].id;
    }

    console.log('Gamificación de compradores actualizada correctamente usando lotes.');
  }

  async exportUserData(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        buyerProfile: {
          include: {
            orders: true,
            addresses: true
          }
        },
        sellerProfile: {
          include: {
            products: true
          }
        },
        notifications: true
      }
    });

    if (!user) throw new BadRequestException('Usuario no encontrado');

    // Removemos la contraseña y el secreto 2FA por seguridad
    const { passwordHash, twoFactorSecret, sellerProfile, ...userData } = user;
    return { ...userData, sellerProfile: sellerProfile ? { ...sellerProfile, kycPhotoUrl: null } : sellerProfile };
  }

  async deleteAccount(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { sellerProfile: true, buyerProfile: true, deliveryProfile: true, staffMembership: true }
    });
    if (!user) throw new BadRequestException('Usuario no encontrado');

    // Borrar foto KYC si existe (Cumplimiento GDPR)
    if (user.sellerProfile?.kycPhotoUrl) {
      await this.storageService.deleteFile(user.sellerProfile.kycPhotoUrl);
    }

    // Soft delete para mantener la integridad referencial de órdenes pasadas.
    // Email y celular se liberan (se renombran) para que puedan volver a usarse.
    const now = new Date();
    const tag = `deleted_${now.getTime()}_`;
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          status: 'BANNED',
          email: `${tag}${user.email}`,
          phone: `${tag}${user.phone}`,
          deletedAt: now,
          isTwoFactorEnabled: false,
          twoFactorSecret: null,
        }
      });
      await tx.storeVideo.updateMany({ where: { authorId: userId, deletedAt: null }, data: { deletedAt: now } });
      await tx.storeVideoComment.deleteMany({ where: { userId } });
      await tx.userFollow.deleteMany({ where: { OR: [{ followerId: userId }, { followedId: userId }] } });
      const follows = await tx.storeFollow.findMany({
        where: { userId }, select: { sellerId: true }, orderBy: { sellerId: 'asc' },
      });
      await tx.storeFollow.deleteMany({ where: { userId } });
      for (const { sellerId } of follows) await recountFollowers(tx, sellerId);
      if (user.buyerProfile) {
        await tx.buyerProfile.update({ where: { id: user.buyerProfile.id }, data: { deletedAt: now } });
        await tx.cartItem.deleteMany({ where: { cart: { buyerId: user.buyerProfile.id } } });
      }
      if (user.sellerProfile) {
        // La tienda deja de vender: productos pausados y ofertas canceladas.
        await tx.sellerProfile.update({
          where: { id: user.sellerProfile.id },
          data: { deletedAt: now, kycPhotoUrl: null },
        });
        await tx.product.updateMany({
          where: { sellerId: user.sellerProfile.id, status: 'ACTIVE' },
          data: { status: 'PAUSED' },
        });
        await tx.offer.updateMany({
          where: { sellerId: user.sellerProfile.id, status: 'ACTIVE' },
          data: { status: 'CANCELLED' },
        });
      }
      if (user.deliveryProfile) {
        await tx.deliveryProfile.update({ where: { id: user.deliveryProfile.id }, data: { deletedAt: now, isActive: false } });
      }
      if (user.staffMembership) {
        await tx.storeStaff.update({ where: { id: user.staffMembership.id }, data: { isActive: false } });
      }
      if (user.sellerProfile) {
        // Los encargados de la tienda pierden el acceso
        await tx.storeStaff.updateMany({ where: { sellerId: user.sellerProfile.id }, data: { isActive: false } });
      }
    });
    if (user.sellerProfile) invalidateStore(this.prisma, user.sellerProfile.id);

    await this.invalidateSession(userId);
    // El cron también detecta bajas si el proceso se interrumpe.
    void this.videoCleanup?.account(userId).catch(error => this.logger.warn('Limpieza de videos pendiente', error));
    return { message: 'Cuenta eliminada' };
  }
}
