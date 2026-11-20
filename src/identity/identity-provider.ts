import { Logger } from '@nestjs/common';
import axios from 'axios';

/** Datos que se mandan al proveedor para verificar rostro + carnet. */
export interface IdentityCheckInput {
  verificationId: string;
  ciNumber: string | null;
  ciFrontUrl: string;
  ciBackUrl: string | null;
  selfieUrl: string;
  livenessChallenge: string | null;
}

export interface IdentityCheckResult {
  /** null = el proveedor no decide (queda en revisión manual) */
  decision: 'APPROVED' | 'REJECTED' | 'MANUAL_REVIEW';
  faceMatchScore: number | null;
  livenessScore: number | null;
  /** Datos leídos del carnet (número, nombre, nacimiento, vencimiento) */
  ocr: { ciNumber?: string | null; fullName?: string | null; birthDate?: string | null; expiryDate?: string | null } | null;
  reason: string | null;
  providerRef: string | null;
}

/**
 * Proveedor de verificación de identidad. Se elige con IDENTITY_PROVIDER:
 * - `MANUAL` (por defecto): el back solo lee el número del carnet (OCR) y deja
 *   la verificación en revisión del admin, que compara la selfie con el carnet
 *   y revisa el gesto de prueba de vida.
 * - `HTTP`: un proveedor externo (KYC) detrás de IDENTITY_PROVIDER_URL con
 *   IDENTITY_PROVIDER_API_KEY. Recibe las URLs de las imágenes y responde
 *   `{ faceMatchScore, livenessScore, ocr: { ciNumber, birthDate, expiryDate, fullName }, reference }`.
 *   Las decisiones se toman con IDENTITY_FACE_MATCH_MIN / IDENTITY_LIVENESS_MIN.
 */
export interface IdentityProvider {
  readonly name: string;
  check(input: IdentityCheckInput): Promise<IdentityCheckResult>;
}

export class ManualIdentityProvider implements IdentityProvider {
  readonly name = 'MANUAL';
  async check(): Promise<IdentityCheckResult> {
    return { decision: 'MANUAL_REVIEW', faceMatchScore: null, livenessScore: null, ocr: null, reason: 'Revisión manual del admin', providerRef: null };
  }
}

export const FACE_MATCH_MIN = Number(process.env.IDENTITY_FACE_MATCH_MIN) || 0.9;
export const LIVENESS_MIN = Number(process.env.IDENTITY_LIVENESS_MIN) || 0.9;
/** Zona gris: entre estos mínimos y (mínimo - margen) va a revisión manual. */
export const GRAY_MARGIN = Number(process.env.IDENTITY_GRAY_MARGIN) || 0.1;

/** Edad en años a una fecha (para exigir mayoría de edad a repartidores). */
export function ageAt(birthDate: Date, now = new Date()): number {
  let age = now.getUTCFullYear() - birthDate.getUTCFullYear();
  const m = now.getUTCMonth() - birthDate.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < birthDate.getUTCDate())) age--;
  return age;
}

/** Decisión con umbrales (pura). */
export function decide(face: number | null, liveness: number | null): 'APPROVED' | 'REJECTED' | 'MANUAL_REVIEW' {
  if (face == null || liveness == null) return 'MANUAL_REVIEW';
  if (face >= FACE_MATCH_MIN && liveness >= LIVENESS_MIN) return 'APPROVED';
  if (face < FACE_MATCH_MIN - GRAY_MARGIN || liveness < LIVENESS_MIN - GRAY_MARGIN) return 'REJECTED';
  return 'MANUAL_REVIEW';
}

export class HttpIdentityProvider implements IdentityProvider {
  readonly name = 'HTTP';
  private readonly logger = new Logger(HttpIdentityProvider.name);

  constructor(
    private readonly url: string,
    private readonly apiKey: string,
  ) {}

  async check(input: IdentityCheckInput): Promise<IdentityCheckResult> {
    const { data } = await axios.post(
      this.url,
      {
        reference: input.verificationId,
        documentNumber: input.ciNumber,
        documentFrontUrl: input.ciFrontUrl,
        documentBackUrl: input.ciBackUrl,
        selfieUrl: input.selfieUrl,
        livenessChallenge: input.livenessChallenge,
      },
      { headers: { Authorization: `Bearer ${this.apiKey}` }, timeout: 60_000 },
    );
    const face = typeof data?.faceMatchScore === 'number' ? data.faceMatchScore : null;
    const liveness = typeof data?.livenessScore === 'number' ? data.livenessScore : null;
    return {
      decision: decide(face, liveness),
      faceMatchScore: face,
      livenessScore: liveness,
      ocr: data?.ocr ?? null,
      reason: data?.reason ?? null,
      providerRef: data?.reference ?? data?.id ?? null,
    };
  }
}

export function identityProviderFromEnv(env: NodeJS.ProcessEnv = process.env): IdentityProvider {
  if ((env.IDENTITY_PROVIDER ?? 'MANUAL').toUpperCase() === 'HTTP' && env.IDENTITY_PROVIDER_URL) {
    return new HttpIdentityProvider(env.IDENTITY_PROVIDER_URL, env.IDENTITY_PROVIDER_API_KEY ?? '');
  }
  return new ManualIdentityProvider();
}
