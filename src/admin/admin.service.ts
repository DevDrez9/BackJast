import { resolveDisplayName } from '../users/display-name.util';
import { Injectable, NotFoundException, BadRequestException, Inject } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { PaymentsService } from '../payments/payments.service';
import { KycStatus, AccountStatus, PaymentStatus, Prisma } from '@prisma/client';
import { SupportService } from '../support/support.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ResolutionAction } from '../support/dto/resolve-ticket.dto';
import { phoneSearchDigits } from '../common/utils/phone.util';
import { StorageService } from '../storage/storage.service';

/** Campos de User que el backoffice puede ver (sin hash ni secreto 2FA). */
const ADMIN_USER_SELECT = {
  id: true,
  email: true,
  displayName: true,
  phone: true,
  roles: true,
  status: true,
  strikes: true,
  createdAt: true,
  updatedAt: true,
  deletedAt: true,
  sellerProfile: { select: { id: true, storeName: true, kycStatus: true } },
  deliveryProfile: { select: { id: true, isVerified: true, isActive: true } },
  identityVerifications: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true, purpose: true } },
} as const;

/**
 * Búsqueda del panel por nombre, correo, tienda o celular. El celular se
 * busca por dígitos: "70000002", "+591 7000-0002" y "591 70000002" encuentran
 * la misma cuenta (esté guardada con o sin +591).
 */
function adminUserSearch(q?: string): Prisma.UserWhereInput | undefined {
  const text = q?.trim();
  if (!text) return undefined;
  const or: Prisma.UserWhereInput[] = [
    { displayName: { contains: text, mode: 'insensitive' } },
    { email: { contains: text, mode: 'insensitive' } },
    { sellerProfile: { storeName: { contains: text, mode: 'insensitive' } } },
  ];
  const digits = phoneSearchDigits(text);
  if (digits) or.push({ phone: { contains: digits } });
  if (/^[0-9a-f-]{8,36}$/i.test(text)) or.push({ id: { startsWith: text.toLowerCase() } });
  return { OR: or };
}

type AdminUserRow = {
  email: string;
  roles?: string[];
  displayName: string | null;
  sellerProfile?: { kycStatus: KycStatus } | null;
  deliveryProfile?: { isVerified: boolean; isActive: boolean } | null;
  identityVerifications?: { status: string; purpose: string }[];
};

/**
 * displayName nunca vacío (las cuentas antiguas se derivan del correo) y
 * `verification` con cada verificación por separado, para que el panel no
 * confunda la identidad con la habilitación del repartidor:
 * - `rider`: la que exige el repartidor para tomar envíos (deliveryProfile.isVerified).
 * - `seller`: KYC de la tienda. - `identity`: última verificación de rostro + CI.
 */
function adminUser<T extends AdminUserRow>(u: T) {
  const { identityVerifications, ...rest } = u;
  const identity = identityVerifications?.[0]?.status ?? null;
  const rider = u.deliveryProfile ? (u.deliveryProfile.isVerified ? 'VERIFIED' : 'UNVERIFIED') : null;
  const seller = u.sellerProfile?.kycStatus ?? null;
  // B10: la insignia de la fila sale de la verificación que importa para el rol
  // (repartidor → habilitación para tomar envíos; tienda → KYC; resto → identidad)
  const primary: 'rider' | 'seller' | 'identity' = u.deliveryProfile && u.roles?.includes('DELIVERY') ? 'rider' : u.sellerProfile ? 'seller' : 'identity';
  const status = primary === 'rider' ? rider : primary === 'seller' ? seller : identity;
  const label =
    status === 'VERIFIED' || status === 'APPROVED'
      ? 'Verificado'
      : status === 'PENDING' || status === 'MANUAL_REVIEW' || status === 'IN_REVIEW' || status === 'PROCESSING'
        ? 'En revisión'
        : status === 'REJECTED' || status === 'FAILED'
          ? 'Rechazado'
          : 'Sin verificar';
  return {
    ...rest,
    displayName: resolveDisplayName(u),
    verification: {
      identity,
      seller,
      rider,
      canDeliver: u.deliveryProfile ? u.deliveryProfile.isVerified && u.deliveryProfile.isActive : null,
      primary,
      label,
    },
  };
}

@Injectable()
export class AdminService {
  constructor(
    private prisma: PrismaService,
    private paymentsService: PaymentsService,
    private supportService: SupportService,
    private notificationsService: NotificationsService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private storage: StorageService,
  ) {}

  // 1. Aprobación manual de KYC
  async updateKycStatus(sellerId: string, status: KycStatus) {
    const seller = await this.prisma.sellerProfile.findUnique({ where: { id: sellerId } });
    if (!seller) throw new NotFoundException('Vendedor no encontrado');
    
    const updated = await this.prisma.sellerProfile.update({
      where: { id: sellerId },
      data: { kycStatus: status }
    });

    await this.notificationsService.createNotification(
      seller.userId,
      'Actualización de KYC',
      `Tu estado de KYC ha sido actualizado a ${status}`,
      'SYSTEM'
    );

    return { ...updated, kycPhotoUrl: await this.storage.adminMediaUrl(updated.kycPhotoUrl) };
  }

  // 2. Gestión de usuarios (Ban/Unban)
  async updateUserStatus(userId: string, status: AccountStatus) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('Usuario no encontrado');

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { status },
      select: ADMIN_USER_SELECT,
    }).then(adminUser);

    await this.notificationsService.createNotification(
      userId,
      'Estado de Cuenta',
      `El estado de tu cuenta ha sido actualizado a ${status}`,
      'SYSTEM'
    );

    await this.cacheManager.del('user_session_' + userId);
    return updated;
  }

  async resetUserStrikes(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('Usuario no encontrado');

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { strikes: 0 },
      select: ADMIN_USER_SELECT,
    }).then(adminUser);

    await this.notificationsService.createNotification(
      userId,
      'Strikes Reseteados',
      'Tus strikes han sido reseteados a 0.',
      'SYSTEM'
    );

    return updated;
  }

  // 3. Los planes se administran en /admin/plans (PlansModule)

  // 4. Vista de auditoría
  async getAuditLogs(limit: number = 50, offset: number = 0) {
    const safeLimit = Math.min(Number(limit) || 50, 200);
    const safeOffset = Number(offset) || 0;
    return this.prisma.auditLog.findMany({
      take: safeLimit,
      skip: safeOffset,
      orderBy: { createdAt: 'desc' }
    });
  }

  async resolveDispute(orderId: string, action: ResolutionAction, adminId: string) {
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId, deletedAt: null },
    });
    if (!order) throw new NotFoundException('Orden no encontrada');
    if (order.paymentStatus !== PaymentStatus.DISPUTED) {
      throw new BadRequestException('La orden no está en disputa');
    }

    let ticket = await this.prisma.supportTicket.findFirst({
      where: { entityType: 'ORDER', relatedEntityId: order.id, status: { notIn: ['RESOLVED', 'CLOSED'] } }
    });

    if (!ticket) {
      // Órdenes que quedaron DISPUTED sin ticket (bug histórico de la
      // auto-disputa por 14 días): se crea el ticket en nombre del admin para
      // poder resolverlas en vez de dejarlas congeladas.
      ticket = await this.prisma.supportTicket.create({
        data: {
          creatorId: adminId,
          entityType: 'ORDER',
          relatedEntityId: order.id,
          reason: 'Ticket creado por el administrador para resolver una disputa sin ticket asociado',
          status: 'OPEN',
        },
      });
    }

    await this.supportService.resolveTicket(ticket.id, adminId, { resolutionAction: action });
    return { message: 'Disputa resuelta exitosamente' };
  }

  // 5. Listados para Backoffice
  async getUsers(limit: number = 50, offset: number = 0, q?: string) {
    const safeLimit = Math.min(Number(limit) || 50, 200);
    const safeOffset = Number(offset) || 0;
    return this.prisma.user.findMany({
      where: adminUserSearch(q),
      take: safeLimit,
      skip: safeOffset,
      orderBy: { createdAt: 'desc' },
      select: ADMIN_USER_SELECT,
    }).then((rows) => rows.map(adminUser));
  }

  async getPendingKyc(limit: number = 50, offset: number = 0, status?: 'PENDING' | 'MANUAL_REVIEW') {
    const safeLimit = Math.min(Number(limit) || 50, 200);
    const safeOffset = Number(offset) || 0;
    const rows = await this.prisma.sellerProfile.findMany({
      // Incluye MANUAL_REVIEW (3 fallos de OCR): antes no aparecían en ningún listado
      where: { kycStatus: status ? status : { in: ['PENDING', 'MANUAL_REVIEW'] } },
      take: safeLimit,
      skip: safeOffset,
      orderBy: { createdAt: 'asc' },
      include: { user: { select: { email: true, displayName: true, phone: true } } }
    });
    return Promise.all(rows.map(async (row) => ({
      ...row,
      kycPhotoUrl: await this.storage.adminMediaUrl(row.kycPhotoUrl),
    })));
  }
}
