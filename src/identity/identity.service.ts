import { isSellerIdentityRequired } from '../config/app-settings';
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
import { DiditDecision, DiditSessionClient, diditUnavailable } from './didit-session';
import { rejectionReason, score } from './didit-identity-provider';

export type IdentityDocKind = 'CI_FRONT' | 'CI_BACK' | 'SELFIE';
export const IDENTITY_CONSENT_VERSION = process.env.IDENTITY_CONSENT_VERSION || '2026-10';
export const IDENTITY_MAX_ATTEMPTS = 3;
export const IDENTITY_MEDIA_RETENTION_DAYS = Number(process.env.IDENTITY_MEDIA_RETENTION_DAYS) || 30;
const OPEN: IdentityStatus[] = [IdentityStatus.PENDING, IdentityStatus.PROCESSING, IdentityStatus.MANUAL_REVIEW];
const DIDIT_SESSION_OPEN: IdentityStatus[] = [IdentityStatus.PENDING, IdentityStatus.PROCESSING];
export const DUPLICATE_CI = 'Este carnet ya está registrado en otra cuenta de Jast. Inicia sesión con esa cuenta';
export const ATTEMPTS_EXHAUSTED = 'Alcanzaste el máximo de 3 intentos de verificación. Escríbenos a soporte para revisarlo.';
export const USE_DIDIT = 'La verificación de vendedores se hace con Didit. Actualiza la app.';
const HOSTED_SELLER = { purpose: IdentityPurpose.SELLER, provider: 'DIDIT', ciFrontUrl: null, ciBackUrl: null, selfieUrl: null };
type Verification = Prisma.IdentityVerificationGetPayload<{}>;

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
  const { ciNumberEnc, ciHash, ocrData, ciFrontUrl, ciBackUrl, selfieUrl, ...rest } = v;
  return { ...rest, hasCiFront: !!ciFrontUrl, hasCiBack: !!ciBackUrl, hasSelfie: !!selfieUrl };
}

/**
 * Verificación de identidad (rostro + carnet) para vendedores y repartidores.
 *
 * Los vendedores completan una sesión alojada en Didit. Los repartidores suben
 * fotos y envían la verificación al proveedor configurado. Un admin puede decidir
 * las verificaciones en MANUAL_REVIEW. Los vendedores con KYC aprobado antes
 * de este módulo conservan su aprobación como `isLegacy`.
 */
@Injectable()
export class IdentityService implements OnModuleInit {
  private readonly logger = new Logger(IdentityService.name);
  private readonly provider: IdentityProvider = identityProviderFromEnv();
  private readonly didit = new DiditSessionClient();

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

  private async notify(userId: string, purpose: IdentityPurpose, title: string, message: string) {
    try {
      if (purpose === IdentityPurpose.SELLER && !(await isSellerIdentityRequired(this.prisma))) return;
      const link = purpose === IdentityPurpose.RIDER ? '/identity?purpose=RIDER' : '/identity';
      await this.notifications.createNotification(userId, title, message, 'SYSTEM', link);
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

  private async requireSellerVerification() {
    if (!(await isSellerIdentityRequired(this.prisma))) {
      throw new ConflictException({
        statusCode: 409, code: 'IDENTITY_NOT_REQUIRED',
        message: 'La verificación de identidad no es necesaria por ahora',
      });
    }
  }

  async startDiditSession(userId: string, purpose: IdentityPurpose, ciNumber: string | undefined, consent: boolean) {
    if (purpose !== IdentityPurpose.SELLER) throw new BadRequestException('El propósito debe ser SELLER');
    await this.requireSellerVerification();
    this.didit.assertConfigured();
    if (!consent) throw new BadRequestException('Debes aceptar el tratamiento de tus datos para verificar tu identidad');
    const ci = ciBase(ciNumber);
    if (ciNumber !== undefined && !/^\d{5,12}(-?[A-Za-z0-9]{1,3})?$/.test(ciNumber)) {
      throw new BadRequestException('Número de carnet inválido');
    }

    const approvedWhere = { userId, purpose, status: IdentityStatus.APPROVED };
    let approved = await this.prisma.identityVerification.findFirst({ where: approvedWhere });
    if (!approved) {
      const seller = await this.prisma.sellerProfile.findUnique({ where: { userId }, select: { kycStatus: true } });
      if (seller?.kycStatus === 'APPROVED') {
        await this.backfillLegacySellers();
        approved = await this.prisma.identityVerification.findFirst({ where: approvedWhere });
      }
    }
    if (approved) return { ...view(approved), message: 'Tu identidad ya está verificada', sessionUrl: null };

    const hash = ci ? ciHashOf(ci) : null;

    const verification = await this.prisma.$transaction(async (tx) => {
      // Las solicitudes concurrentes comparten un vendor_data antes de llamar a Didit.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('didit-session'), hashtext(${userId}))`;
      const existing = await tx.identityVerification.findFirst({ where: approvedWhere });
      if (existing) return existing;
      const review = await tx.identityVerification.findFirst({
        where: { userId, purpose, status: IdentityStatus.MANUAL_REVIEW }, orderBy: { createdAt: 'desc' },
      });
      if (review) return review;
      const where = { ...HOSTED_SELLER, userId, status: { in: DIDIT_SESSION_OPEN } };
      const open = await tx.identityVerification.findFirst({
        where: { ...where, providerRef: { not: null } }, orderBy: { createdAt: 'desc' },
      }) ?? await tx.identityVerification.findFirst({
        where: { ...where, providerRef: null }, orderBy: { createdAt: 'desc' },
      });
      const attempts = open ? open.attempts : await tx.identityVerification.count({ where: { userId, purpose, status: IdentityStatus.REJECTED } });
      if (!open && attempts >= IDENTITY_MAX_ATTEMPTS) {
        throw new ForbiddenException({ statusCode: 403, code: 'IDENTITY_MAX_ATTEMPTS', message: ATTEMPTS_EXHAUSTED });
      }
      if (hash && await tx.identityVerification.findFirst({
        where: { ciHash: hash, status: IdentityStatus.APPROVED, userId: { not: userId } },
      })) throw new ConflictException(DUPLICATE_CI);
      if (open) return open;
      return tx.identityVerification.create({
        data: {
          userId, purpose, provider: 'DIDIT', status: IdentityStatus.PENDING, livenessChallenge: null,
          ciNumberEnc: ci ? encryptDeterministic(ci) : null, ciHash: hash,
          attempts, consentAt: new Date(), consentVersion: IDENTITY_CONSENT_VERSION,
        },
      });
    });
    if (verification.status === IdentityStatus.APPROVED) {
      return { ...view(verification), message: 'Tu identidad ya está verificada', sessionUrl: null };
    }
    if (verification.status === IdentityStatus.MANUAL_REVIEW) {
      return { ...view(verification), message: 'Tu verificación está en revisión; te avisaremos por notificación', sessionUrl: null };
    }
    const session = await this.didit.create(verification.id, userId, purpose, ciBase(safeDecrypt(verification.ciNumberEnc)));
    await this.prisma.identityVerification.updateMany({
      where: { id: verification.id, status: { in: DIDIT_SESSION_OPEN }, providerRef: verification.providerRef ?? null },
      data: { providerRef: session.session_id },
    });
    const current = await this.prisma.identityVerification.findUniqueOrThrow({ where: { id: verification.id } });
    if (current.status === IdentityStatus.APPROVED) {
      return { ...view(current), message: 'Tu identidad ya está verificada', sessionUrl: null };
    }
    if (current.providerRef !== session.session_id) throw diditUnavailable();
    return { ...view(current), message: 'Continúa la verificación en Didit', sessionUrl: session.url };
  }

  async syncDidit(userId: string, id: string) {
    const verification = await this.ownedVerification(userId, id);
    if (verification.provider !== 'DIDIT' || verification.purpose !== IdentityPurpose.SELLER ||
        !verification.providerRef || !OPEN.includes(verification.status)) return view(verification);
    if (!(await isSellerIdentityRequired(this.prisma))) return view(verification);
    await this.applyDiditDecision(verification, await this.didit.decision(verification.providerRef));
    return view(await this.prisma.identityVerification.findUniqueOrThrow({ where: { id } }));
  }

  async processDiditWebhook(sessionId: string, vendorData?: string) {
    const where = { ...HOSTED_SELLER, providerRef: sessionId, status: { in: OPEN } };
    const verification = (vendorData && await this.prisma.identityVerification.findFirst({
      where: { ...where, id: vendorData },
    })) || await this.prisma.identityVerification.findFirst({ where });
    if (verification) await this.applyDiditDecision(verification, await this.didit.decision(sessionId));
  }

  private async applyDiditDecision(v: Verification, decision: DiditDecision) {
    if (decision.vendor_data && decision.vendor_data !== v.id) throw diditUnavailable();
    const doc = decision.id_verifications?.[0];
    const checks = [
      ...(decision.id_verifications ?? []).map((check) => ({ check, kind: 'document' as const })),
      ...(decision.liveness_checks ?? []).map((check) => ({ check, kind: 'liveness' as const })),
      ...(decision.face_matches ?? []).map((check) => ({ check, kind: 'face' as const })),
    ];
    const ciNumber = doc?.document_number ?? doc?.personal_number ?? null;
    const read = ciBase(ciNumber);
    const declared = ciBase(safeDecrypt(v.ciNumberEnc));
    const expiryDate = doc?.expiration_date ?? null;
    const fields: Prisma.IdentityVerificationUpdateManyMutationInput = {
      faceMatchScore: score(decision.face_matches?.[0]?.score),
      livenessScore: score(decision.liveness_checks?.[0]?.score),
      ocrMatched: declared ? declared === read : null,
      ocrData: {
        ciNumber, fullName: doc?.full_name ?? ([doc?.first_name, doc?.last_name].filter(Boolean).join(' ') || null),
        birthDate: doc?.date_of_birth ?? null, expiryDate,
        issuingState: doc?.issuing_state ?? null, documentType: doc?.document_type ?? null,
        diditStatus: decision.status, warningRisks: checks.flatMap(({ check }) => check.warnings ?? []).map(({ risk }) => risk).filter(Boolean),
      },
    };
    const status = decision.status.trim().toLowerCase();
    let reason: string | null = null;
    const where = { id: v.id, providerRef: decision.session_id, status: { in: OPEN } };
    switch (status) {
      case 'not started':
      case 'in progress':
      case 'resubmitted':
        await this.prisma.identityVerification.updateMany({
          where, data: { ...fields, status: IdentityStatus.PENDING, rejectionReason: null },
        });
        return;
      case 'in review':
      case 'declined': {
        if (read && await this.prisma.identityVerification.findFirst({
          where: { ciHash: ciHashOf(read), status: IdentityStatus.APPROVED, userId: { not: v.userId } },
        })) {
          reason = DUPLICATE_CI;
          break;
        }
        const warnings = checks.flatMap(({ check, kind }) => (check.warnings ?? [])
          .filter(({ log_type }) => log_type?.toLowerCase() !== 'information')
          .map(warning => ({ check, kind, warning })));
        const fallback = 'No pudimos verificar tu identidad con claridad';
        const first = warnings.find(({ warning }) => warning.log_type?.toLowerCase() === 'error') ?? warnings[0];
        reason = warnings.some(({ warning }) => warning.risk?.toUpperCase() === 'IDENTIFICATION_NUMBER_MISMATCH_WITH_PROVIDED')
          ? 'El número de carnet que escribiste no coincide con el de tu carnet'
          : first ? rejectionReason(first.check, first.kind, fallback, first.warning) : fallback;
        break;
      }
      case 'expired':
      case 'abandoned':
        reason = 'La verificación expiró o quedó sin terminar. Vuelve a intentarlo.';
        break;
      case 'kyc expired':
        reason = 'Tu carnet está vencido';
        break;
      case 'approved':
        if (v.ciNumberEnc && (!declared || declared !== read)) reason = 'El número del carnet no coincide con el declarado';
        else if (expiryDate && expiryDate.slice(0, 10) < new Date().toISOString().slice(0, 10)) reason = 'El carnet está vencido';
        else if (!read) reason = 'No se pudo leer el número del carnet';
        else {
          fields.ciNumberEnc = v.ciNumberEnc ?? encryptDeterministic(read);
          fields.ciHash = ciHashOf(read);
        }
        break;
      default:
        await this.prisma.identityVerification.updateMany({ where, data: fields });
        return;
    }
    if (reason && reason !== DUPLICATE_CI && ['in review', 'declined', 'approved'].includes(status)) {
      const attempt = v.attempts + 1;
      const max = IDENTITY_MAX_ATTEMPTS;
      const motive = reason.trim().replace(/\.+$/, '');
      if (attempt >= max) {
        const message = `${motive}. Usaste los ${max} intentos; nuestro equipo revisará tu verificación y te avisaremos`;
        const updated = await this.prisma.identityVerification.updateMany({
          where: { ...where, OR: [
            { status: { not: IdentityStatus.MANUAL_REVIEW } }, { rejectionReason: null }, { rejectionReason: { not: message } },
          ] },
          data: { ...fields, status: IdentityStatus.MANUAL_REVIEW, rejectionReason: message },
        });
        if (updated.count) await this.notify(v.userId, v.purpose, 'Verificación en revisión', `${message}.`);
        return;
      }
      reason = `${motive}. Vuelve a intentarlo (te quedan ${max - attempt} de ${max} intentos)`;
    }
    try {
      const updated = await this.finalize(v.id, reason ? 'REJECTED' : 'APPROVED', reason, null, {
        fields, sessionId: decision.session_id,
      });
      if (updated && status === 'in review' && reason) {
        try {
          await this.didit.updateStatus(decision.session_id, 'Declined', reason);
        } catch {
          this.logger.warn(`No se pudo marcar como Declined la sesión Didit de la verificación ${v.id}`);
        }
      }
    } catch (error) {
      if (reason || !(error instanceof ConflictException)) throw error;
      await this.finalize(v.id, 'REJECTED', DUPLICATE_CI, null, { fields, sessionId: decision.session_id });
    }
  }

  async start(userId: string, purpose: IdentityPurpose, ciNumber: string, consent: boolean) {
    await this.assertManualPurpose(purpose);
    if (!consent) throw new BadRequestException('Debes aceptar el tratamiento de tus datos para verificar tu identidad');
    const ci = ciBase(ciNumber);
    if (!ci || ci.length < 5 || ci.length > 12) throw new BadRequestException('Número de carnet inválido');

    const approved = await this.prisma.identityVerification.findFirst({ where: { userId, purpose, status: IdentityStatus.APPROVED } });
    if (approved) return { ...view(approved), message: 'Tu identidad ya está verificada' };

    const hash = ciHashOf(ci);
    const taken = await this.prisma.identityVerification.findFirst({ where: { ciHash: hash, purpose, status: IdentityStatus.APPROVED, userId: { not: userId } } });
    if (taken) throw new ConflictException(DUPLICATE_CI);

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

  private async assertManualPurpose(purpose: IdentityPurpose) {
    if (purpose === IdentityPurpose.SELLER) {
      await this.requireSellerVerification();
      throw new BadRequestException({ statusCode: 400, code: 'USE_DIDIT', message: USE_DIDIT });
    }
  }

  private async ownedVerification(userId: string, id: string) {
    const v = await this.prisma.identityVerification.findUnique({ where: { id } });
    if (!v || v.userId !== userId) throw new NotFoundException('Verificación no encontrada');
    return v;
  }

  private assertPending(v: Verification) {
    if (v.status !== IdentityStatus.PENDING) throw new BadRequestException('Esta verificación ya fue enviada');
  }

  async upload(userId: string, id: string, kind: string, file: Express.Multer.File) {
    const v = await this.ownedVerification(userId, id);
    await this.assertManualPurpose(v.purpose);
    if (kind !== 'CI_FRONT' && kind !== 'CI_BACK' && kind !== 'SELFIE') throw new BadRequestException('Tipo de foto inválido (CI_FRONT, CI_BACK o SELFIE)');
    if (!file) throw new BadRequestException('El archivo es obligatorio');
    if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.mimetype)) throw new BadRequestException('La imagen debe ser JPG, PNG, WEBP o HEIC');
    this.assertPending(v);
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
    const v = await this.ownedVerification(userId, id);
    await this.assertManualPurpose(v.purpose);
    this.assertPending(v);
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
      resolveImageUrl: async (url) => url.startsWith('private://') ? (await this.storage.signedUrl(url)).url : url,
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
  private async finalize(
    id: string, decision: 'APPROVED' | 'REJECTED', reason: string | null, adminId: string | null,
    didit?: { fields: Prisma.IdentityVerificationUpdateManyMutationInput; sessionId: string },
  ) {
    const v = await this.prisma.identityVerification.findUnique({ where: { id } });
    if (!v) throw new NotFoundException('Verificación no encontrada');
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const ciHash = didit?.fields.ciHash;
        if (decision === 'APPROVED' && typeof ciHash === 'string') {
          // Serializa las aprobaciones alojadas con el mismo CI hasta guardar el resultado.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('didit-ci'), hashtext(${ciHash}))`;
          const duplicate = await tx.identityVerification.findFirst({
            where: { ciHash, status: IdentityStatus.APPROVED, userId: { not: v.userId } },
          });
          if (duplicate) throw new ConflictException(DUPLICATE_CI);
        }
        const res = await tx.identityVerification.updateMany({
          where: {
            id, status: { in: didit ? OPEN : [IdentityStatus.PROCESSING, IdentityStatus.MANUAL_REVIEW] },
            ...(didit ? { providerRef: didit.sessionId } : {}),
          },
          data: { ...didit?.fields, status: decision, rejectionReason: decision === 'REJECTED' ? reason ?? 'No se pudo verificar tu identidad' : null, reviewedById: adminId, reviewedAt: new Date() },
        });
        if (!res.count && didit) return false;
        if (!res.count) throw new BadRequestException('La verificación ya fue resuelta');
        if (v.purpose === IdentityPurpose.SELLER) {
          await tx.sellerProfile.updateMany({
            where: { userId: v.userId, ...(didit && decision === 'REJECTED' ? { kycStatus: { not: 'APPROVED' } } : {}) },
            data: decision === 'APPROVED' ? {
              kycStatus: 'APPROVED',
              kycCiNumber: typeof didit?.fields.ciNumberEnc === 'string' ? didit.fields.ciNumberEnc : v.ciNumberEnc,
              kycPhotoUrl: v.ciFrontUrl,
            } : { kycStatus: 'REJECTED' },
          });
        }
        return true;
      });
      if (!updated) return false;
    } catch (err: any) {
      if (err?.code === 'P2002') throw new ConflictException(DUPLICATE_CI);
      throw err;
    }
    if (decision === 'APPROVED') {
      await this.notify(v.userId, v.purpose, 'Identidad verificada', 'Tu identidad fue verificada.');
    } else {
      const motive = (reason ?? 'Revisa tus fotos e inténtalo de nuevo').trim().replace(/\.+$/, '');
      const message = /intento/i.test(motive) || motive === DUPLICATE_CI
        ? `${motive}.` : `${motive}. Puedes volver a intentarlo.`;
      await this.notify(v.userId, v.purpose, 'No pudimos verificar tu identidad', message);
    }
    return true;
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
  async adminGet(id: string, includeMedia = true) {
    const v = await this.prisma.identityVerification.findUnique({ where: { id }, include: { user: { select: { id: true, email: true, displayName: true, phone: true } } } });
    if (!v) throw new NotFoundException('Verificación no encontrada');
    const duplicates = v.ciHash
      ? await this.prisma.identityVerification.findMany({ where: { ciHash: v.ciHash, userId: { not: v.userId } }, select: { id: true, userId: true, status: true, purpose: true } })
      : [];
    const [ciFrontUrl, ciBackUrl, selfieUrl] = includeMedia
      ? await Promise.all([v.ciFrontUrl, v.ciBackUrl, v.selfieUrl].map((ref) => this.storage.adminMediaUrl(ref)))
      : [null, null, null];
    return {
      ...view(v),
      ciFrontUrl,
      ciBackUrl,
      selfieUrl,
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
