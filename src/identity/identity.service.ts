import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { Queue } from 'bull';
import { IdentityPurpose, IdentityStatus, Prisma } from '@prisma/client';
import { createHmac, randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { NotificationsService } from '../notifications/notifications.service';
import { decrypt, encryptDeterministic } from '../utils/encryption.util';
import { ageAt, identityProviderFromEnv, IdentityProvider } from './identity-provider';

export type IdentityDocKind = 'CI_FRONT' | 'CI_BACK' | 'SELFIE';
export const IDENTITY_CONSENT_VERSION = process.env.IDENTITY_CONSENT_VERSION || '2026-10';
export const IDENTITY_MAX_ATTEMPTS = 3;
export const IDENTITY_MEDIA_RETENTION_DAYS = Number(process.env.IDENTITY_MEDIA_RETENTION_DAYS) || 30;
const OPEN: IdentityStatus[] = [IdentityStatus.PENDING, IdentityStatus.PROCESSING, IdentityStatus.MANUAL_REVIEW];

const GESTURES = ['con la mano derecha mostrando 3 dedos', 'con el pulgar arriba', 'tocándote la oreja izquierda', 'con la mano abierta junto a la cara'];

function ciBase(ci: string | null | undefined): string | undefined {
  return ci?.match(/\d+/)?.[0];
}

/** HMAC del número de CI (detecta la misma persona en varias cuentas sin guardar el número en claro). */
export function ciHashOf(ci: string): string {
  const secret = process.env.IDENTITY_HASH_SECRET || process.env.ENCRYPTION_SECRET || 'dev-only-secret';
  return createHmac('sha256', secret).update(ci.replace(/\D/g, '')).digest('hex');
}

function safeDecrypt(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return decrypt(value);
  } catch {
    return null;
  }
}

/** Vista pública (sin cifrados ni hashes). */
function view(v: Prisma.IdentityVerificationGetPayload<{}>) {
  const { ciNumberEnc, ciHash, ocrData, ...rest } = v;
  return { ...rest, hasCiFront: !!v.ciFrontUrl, hasCiBack: !!v.ciBackUrl, hasSelfie: !!v.selfieUrl };
}

/**
 * Verificación de identidad (rostro + carnet) para vendedores y repartidores.
 *
 * 1. `start`: el usuario declara su CI y acepta el consentimiento. MANUAL y
 *    HTTP usan un gesto en la selfie; DIDIT usa prueba de vida pasiva.
 * 2. Sube anverso, reverso y la selfie (contexto privado `identity`). Al subir
 *    el anverso se encola el OCR del número.
 * 3. `submit`: el proveedor configurado decide (o queda en revisión manual).
 * 4. El admin aprueba o rechaza las que quedan en MANUAL_REVIEW.
 * Un CI aprobado no puede volver a aprobarse en otra cuenta (índice único parcial).
 * Los vendedores aprobados antes de este módulo se migran como `isLegacy` y no
 * tienen que volver a verificarse.
 */
@Injectable()
export class IdentityService implements OnModuleInit {
  private readonly logger = new Logger(IdentityService.name);
  private readonly provider: IdentityProvider = identityProviderFromEnv();

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
    @InjectQueue('identity') private readonly queue: Queue,
  ) {}

  async onModuleInit() {
    this.logger.log(`Verificación de identidad: proveedor ${this.provider.name}`);
    this.backfillLegacySellers().catch((err) => this.logger.error('No se pudo migrar el KYC aprobado de los vendedores', err));
  }

  /** Vendedores con KYC aprobado antes de este módulo → verificación LEGACY aprobada. Idempotente. */
  async backfillLegacySellers(batch = 200) {
    let migrated = 0;
    for (;;) {
      const sellers = await this.prisma.sellerProfile.findMany({
        where: { kycStatus: 'APPROVED', user: { identityVerifications: { none: { purpose: IdentityPurpose.SELLER } } } },
        select: { userId: true, kycCiNumber: true, kycPhotoUrl: true },
        take: batch,
      });
      if (!sellers.length) break;
      for (const s of sellers) {
        let ci: string | null = null;
        try {
          ci = s.kycCiNumber ? decrypt(s.kycCiNumber) : null;
        } catch {
          ci = null;
        }
        await this.prisma.identityVerification.create({
          data: {
            userId: s.userId,
            purpose: IdentityPurpose.SELLER,
            provider: 'LEGACY',
            status: IdentityStatus.APPROVED,
            ciNumberEnc: s.kycCiNumber,
            ciHash: ci ? ciHashOf(ci) : null,
            ciFrontUrl: s.kycPhotoUrl,
            consentAt: new Date(),
            consentVersion: 'legacy',
            isLegacy: true,
            reviewedAt: new Date(),
          },
        }).catch((err) => this.logger.warn(`Migración KYC ${s.userId}: ${err.message}`));
        migrated++;
      }
      if (sellers.length < batch) break;
    }
    if (migrated) this.logger.log(`KYC aprobado migrado a verificación de identidad: ${migrated} vendedores`);
  }

  private async notify(userId: string, title: string, message: string) {
    try {
      await this.notifications.createNotification(userId, title, message, 'SYSTEM', '/identity');
    } catch (err) {
      this.logger.error(`No se pudo notificar a ${userId}: ${title}`, err as any);
    }
  }

  /** Verificaciones del usuario (la más reciente de cada propósito). */
  async mine(userId: string) {
    const rows = await this.prisma.identityVerification.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
    const latest = new Map<IdentityPurpose, (typeof rows)[number]>();
    for (const r of rows) if (!latest.has(r.purpose)) latest.set(r.purpose, r);
    return [...latest.values()].map(view);
  }

  /** ¿El usuario ya tiene su identidad aprobada (para cualquier propósito)? */
  async approvedFor(userId: string) {
    return this.prisma.identityVerification.findFirst({ where: { userId, status: IdentityStatus.APPROVED }, orderBy: { createdAt: 'desc' } });
  }

  async start(userId: string, purpose: IdentityPurpose, ciNumber: string, consent: boolean) {
    if (!consent) throw new BadRequestException('Debes aceptar el tratamiento de tus datos para verificar tu identidad');
    const ci = ciBase(ciNumber);
    if (!ci || ci.length < 5 || ci.length > 12) throw new BadRequestException('Número de carnet inválido');

    const approved = await this.prisma.identityVerification.findFirst({ where: { userId, purpose, status: IdentityStatus.APPROVED } });
    if (approved) return { ...view(approved), message: 'Tu identidad ya está verificada' };

    // Vendedor con KYC aprobado antes de este módulo: no se le vuelve a pedir nada
    if (purpose === IdentityPurpose.SELLER) {
      const seller = await this.prisma.sellerProfile.findUnique({ where: { userId }, select: { kycStatus: true } });
      if (seller?.kycStatus === 'APPROVED') {
        await this.backfillLegacySellers();
        const legacy = await this.prisma.identityVerification.findFirst({ where: { userId, purpose, status: IdentityStatus.APPROVED } });
        if (legacy) return { ...view(legacy), message: 'Tu identidad ya está verificada' };
      }
    }

    const hash = ciHashOf(ci);
    const taken = await this.prisma.identityVerification.findFirst({ where: { ciHash: hash, purpose, status: IdentityStatus.APPROVED, userId: { not: userId } } });
    if (taken) throw new ConflictException('Este carnet ya está verificado en otra cuenta');

    const open = await this.prisma.identityVerification.findFirst({ where: { userId, purpose, status: { in: OPEN } }, orderBy: { createdAt: 'desc' } });
    if (open) {
      if (open.status !== IdentityStatus.PENDING) return { ...view(open), message: 'Tu verificación está en revisión' };
      const updated = await this.prisma.identityVerification.update({ where: { id: open.id }, data: { ciNumberEnc: encryptDeterministic(ci), ciHash: hash } });
      return { ...view(updated), message: 'Continúa subiendo tus fotos' };
    }

    const rejected = await this.prisma.identityVerification.count({ where: { userId, purpose, status: IdentityStatus.REJECTED } });
    const v = await this.prisma.identityVerification.create({
      data: {
        userId,
        purpose,
        provider: this.provider.name,
        ciNumberEnc: encryptDeterministic(ci),
        ciHash: hash,
        livenessChallenge: this.provider.name === 'DIDIT' ? null : `Tómate la selfie ${GESTURES[randomInt(0, GESTURES.length)]} y sosteniendo un papel con el código ${randomInt(1000, 10000)}`,
        consentAt: new Date(),
        consentVersion: IDENTITY_CONSENT_VERSION,
        attempts: rejected,
      },
    });
    return { ...view(v), message: 'Sube el anverso y reverso de tu carnet y la selfie' };
  }

  private async ownOpen(userId: string, id: string) {
    const v = await this.prisma.identityVerification.findUnique({ where: { id } });
    if (!v || v.userId !== userId) throw new NotFoundException('Verificación no encontrada');
    if (v.status !== IdentityStatus.PENDING) throw new BadRequestException('Esta verificación ya fue enviada');
    return v;
  }

  async upload(userId: string, id: string, kind: IdentityDocKind, file: Express.Multer.File) {
    if (!file) throw new BadRequestException('El archivo es obligatorio');
    if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.mimetype)) throw new BadRequestException('La imagen debe ser JPG, PNG, WEBP o HEIC');
    const v = await this.ownOpen(userId, id);
    const field = kind === 'CI_FRONT' ? 'ciFrontUrl' : kind === 'CI_BACK' ? 'ciBackUrl' : 'selfieUrl';
    const previous = v[field];
    const url = await this.storage.uploadFile(file, 'identity');
    const updated = await this.prisma.identityVerification.update({ where: { id }, data: { [field]: url } });
    if (previous) await this.storage.deleteFile(previous).catch(() => undefined);
    if (kind === 'CI_FRONT' && v.ciNumberEnc) {
      await this.queue.add('ocr', { verificationId: id, imageBase64: file.buffer.toString('base64') }, { attempts: 2, removeOnComplete: true }).catch(() => undefined);
    }
    return view(updated);
  }

  /** Envía a verificar: el proveedor decide en segundo plano (o queda en revisión manual). */
  async submit(userId: string, id: string) {
    const v = await this.ownOpen(userId, id);
    if (!v.ciFrontUrl || !v.ciBackUrl || !v.selfieUrl) throw new BadRequestException('Faltan fotos: anverso, reverso y selfie');
    const updated = await this.prisma.identityVerification.update({ where: { id }, data: { status: IdentityStatus.PROCESSING, attempts: { increment: 1 } } });
    await this.queue.add('verify', { verificationId: id }, { attempts: 3, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: true });
    return { ...view(updated), message: 'Verificación enviada' };
  }

  // -------------------------------------------------------------- procesos

  /** OCR del anverso: ¿el número declarado aparece en la imagen? */
  async runOcr(verificationId: string, imageBuffer: Buffer) {
    const v = await this.prisma.identityVerification.findUnique({ where: { id: verificationId } });
    if (!v?.ciNumberEnc) return;
    const ci = decrypt(v.ciNumberEnc);
    let matched = false;
    let text = '';
    try {
      const Tesseract = await import('tesseract.js');
      const result = await Tesseract.recognize(imageBuffer, 'spa');
      text = result.data.text.replace(/\s+/g, '');
      matched = text.includes(ci);
    } catch (err) {
      this.logger.warn(`OCR falló en la verificación ${verificationId}: ${(err as Error).message}`);
    }
    await this.prisma.identityVerification.updateMany({
      where: { id: verificationId, providerRef: null, status: { in: [IdentityStatus.PENDING, IdentityStatus.PROCESSING] } },
      data: { ocrMatched: matched, ocrData: { source: 'tesseract', length: text.length } },
    });
  }

  /** Verificación con el proveedor y reglas del negocio. */
  async runVerification(verificationId: string) {
    const v = await this.prisma.identityVerification.findUnique({ where: { id: verificationId } });
    if (!v || v.status !== IdentityStatus.PROCESSING) return;
    const ci = v.ciNumberEnc ? decrypt(v.ciNumberEnc) : null;
    const result = await this.provider.check({
      verificationId,
      ciNumber: ci,
      ciFrontUrl: v.ciFrontUrl!,
      ciBackUrl: v.ciBackUrl,
      selfieUrl: v.selfieUrl!,
      livenessChallenge: v.livenessChallenge,
      loadImage: async (url) => (await this.storage.readFile(url)).buffer,
    });

    let decision = result.decision;
    let reason = result.reason;
    // El número leído debe coincidir con el declarado
    const declaredNumber = ciBase(ci);
    const readNumber = ciBase(result.ocr?.ciNumber);
    const ocrMatched = result.ocr?.ciNumber && declaredNumber ? readNumber === declaredNumber : undefined;
    if (decision === 'APPROVED' && this.provider.name === 'DIDIT' && (!readNumber || !declaredNumber)) {
      decision = 'MANUAL_REVIEW';
      reason = 'No se pudo leer el número del carnet';
    }
    if (decision === 'APPROVED' && ocrMatched === false) {
      decision = 'REJECTED';
      reason = 'El número del carnet no coincide con el declarado';
    }
    if (decision === 'APPROVED' && result.ocr?.expiryDate && new Date(result.ocr.expiryDate) < new Date()) {
      decision = 'REJECTED';
      reason = 'El carnet está vencido';
    }
    if (decision === 'APPROVED' && v.purpose === IdentityPurpose.RIDER && result.ocr?.birthDate && ageAt(new Date(result.ocr.birthDate)) < 18) {
      decision = 'REJECTED';
      reason = 'Los repartidores deben ser mayores de 18 años';
    }
    // Tras 3 intentos rechazados la decide un admin
    if (decision === 'REJECTED' && v.attempts >= IDENTITY_MAX_ATTEMPTS) {
      decision = 'MANUAL_REVIEW';
      reason = `${reason ?? 'Rechazada'} · ${IDENTITY_MAX_ATTEMPTS} intentos: revisión manual`;
    }

    await this.prisma.identityVerification.update({
      where: { id: verificationId },
      data: {
        faceMatchScore: result.faceMatchScore,
        livenessScore: result.livenessScore,
        providerRef: result.providerRef,
        ocrMatched: ocrMatched ?? (this.provider.name === 'DIDIT' ? false : undefined),
        ocrData: result.raw || result.ocr
          ? ({ ...result.ocr, ...result.raw } as Prisma.InputJsonObject)
          : v.ocrData ?? Prisma.DbNull,
      },
    });
    if (decision === 'MANUAL_REVIEW') {
      await this.prisma.identityVerification.updateMany({ where: { id: verificationId, status: IdentityStatus.PROCESSING }, data: { status: IdentityStatus.MANUAL_REVIEW, rejectionReason: reason } });
      return;
    }
    await this.finalize(verificationId, decision, reason, null);
  }

  async markVerificationUnavailable(id: string) {
    await this.prisma.identityVerification.updateMany({
      where: { id, status: IdentityStatus.PROCESSING },
      data: {
        status: IdentityStatus.MANUAL_REVIEW,
        rejectionReason: 'El verificador automático no respondió; lo revisa un admin',
      },
    });
  }

  /** Aprobación / rechazo (proveedor o admin). Sincroniza el KYC del vendedor. */
  private async finalize(id: string, decision: 'APPROVED' | 'REJECTED', reason: string | null, adminId: string | null) {
    const v = await this.prisma.identityVerification.findUnique({ where: { id } });
    if (!v) throw new NotFoundException('Verificación no encontrada');
    try {
      await this.prisma.$transaction(async (tx) => {
        const res = await tx.identityVerification.updateMany({
          where: { id, status: { in: [IdentityStatus.PROCESSING, IdentityStatus.MANUAL_REVIEW] } },
          data: { status: decision, rejectionReason: decision === 'REJECTED' ? reason ?? 'No se pudo verificar tu identidad' : null, reviewedById: adminId, reviewedAt: new Date() },
        });
        if (!res.count) throw new BadRequestException('La verificación ya fue resuelta');
        if (v.purpose === IdentityPurpose.SELLER) {
          await tx.sellerProfile.updateMany({
            where: { userId: v.userId },
            data: decision === 'APPROVED' ? { kycStatus: 'APPROVED', kycCiNumber: v.ciNumberEnc, kycPhotoUrl: v.ciFrontUrl } : { kycStatus: 'REJECTED' },
          });
        }
      });
    } catch (err: any) {
      if (err?.code === 'P2002') throw new ConflictException('Este carnet ya está verificado en otra cuenta');
      throw err;
    }
    await this.notify(
      v.userId,
      decision === 'APPROVED' ? 'Identidad verificada' : 'No pudimos verificar tu identidad',
      decision === 'APPROVED' ? 'Tu identidad fue verificada.' : `${reason ?? 'Revisa tus fotos e inténtalo de nuevo.'} Puedes volver a intentarlo.`,
    );
  }

  // ------------------------------------------------------------------ admin

  async listForReview(status: IdentityStatus = IdentityStatus.MANUAL_REVIEW, purpose?: IdentityPurpose, page = 1, limit = 20) {
    const where: Prisma.IdentityVerificationWhereInput = { status, ...(purpose ? { purpose } : {}) };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.identityVerification.count({ where }),
      this.prisma.identityVerification.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        skip: (page - 1) * limit,
        take: Math.min(limit, 100),
        include: { user: { select: { id: true, email: true, displayName: true, phone: true } } },
      }),
    ]);
    return { data: rows.map((r) => ({ ...view(r), user: r.user })), total, page, limit };
  }

  /** Detalle para revisar: imágenes, número declarado, OCR y puntajes. */
  async adminGet(id: string) {
    const v = await this.prisma.identityVerification.findUnique({ where: { id }, include: { user: { select: { id: true, email: true, displayName: true, phone: true } } } });
    if (!v) throw new NotFoundException('Verificación no encontrada');
    const duplicates = v.ciHash
      ? await this.prisma.identityVerification.findMany({ where: { ciHash: v.ciHash, userId: { not: v.userId } }, select: { id: true, userId: true, status: true, purpose: true } })
      : [];
    return {
      ...view(v),
      ciFrontUrl: v.ciFrontUrl,
      ciBackUrl: v.ciBackUrl,
      selfieUrl: v.selfieUrl,
      ciNumber: safeDecrypt(v.ciNumberEnc),
      ocrData: v.ocrData,
      user: v.user,
      sameCiInOtherAccounts: duplicates,
    };
  }

  async adminDecide(adminId: string, id: string, decision: 'APPROVED' | 'REJECTED', reason?: string) {
    if (decision === 'REJECTED' && !reason) throw new BadRequestException('Indica el motivo del rechazo');
    const v = await this.prisma.identityVerification.findUnique({ where: { id } });
    if (!v) throw new NotFoundException('Verificación no encontrada');
    if (v.status !== IdentityStatus.MANUAL_REVIEW && v.status !== IdentityStatus.PROCESSING) {
      throw new BadRequestException('Solo se deciden verificaciones en revisión');
    }
    await this.finalize(id, decision, reason ?? null, adminId);
    return this.adminGet(id);
  }

  /** Borra las imágenes de las verificaciones resueltas hace más de IDENTITY_MEDIA_RETENTION_DAYS. */
  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async purgeMedia() {
    const limit = new Date(Date.now() - IDENTITY_MEDIA_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const rows = await this.prisma.identityVerification.findMany({
      where: { status: { in: [IdentityStatus.APPROVED, IdentityStatus.REJECTED] }, reviewedAt: { lte: limit }, mediaPurgedAt: null, isLegacy: false },
      select: { id: true, ciFrontUrl: true, ciBackUrl: true, selfieUrl: true },
      take: 200,
    });
    for (const r of rows) {
      for (const url of [r.ciFrontUrl, r.ciBackUrl, r.selfieUrl]) if (url) await this.storage.deleteFile(url).catch(() => undefined);
      await this.prisma.identityVerification.update({ where: { id: r.id }, data: { ciFrontUrl: null, ciBackUrl: null, selfieUrl: null, mediaPurgedAt: new Date() } });
    }
    if (rows.length) this.logger.log(`Imágenes de identidad purgadas: ${rows.length} verificaciones`);
  }

  /** Para RiderApplications: exige identidad aprobada (cualquier propósito). */
  async assertApproved(userId: string) {
    const ok = await this.approvedFor(userId);
    if (!ok) throw new ForbiddenException('Primero verifica tu identidad (carnet + selfie)');
    return ok;
  }
}
