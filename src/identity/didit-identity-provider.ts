import axios from 'axios';
import FormData from 'form-data';
import type { IdentityCheckInput, IdentityCheckResult, IdentityProvider } from './identity-provider';

const TIMEOUT = 60_000;
const NO_NUMBER = 'No se pudo leer el número del carnet';
const NO_MATCH = 'La selfie no coincide con la foto del carnet';
const NO_LIVENESS = 'No pudimos confirmar que la selfie sea en vivo; tómala de nuevo con buena luz';

interface Warning {
  risk: string;
  log_type: string;
  short_description?: string;
}

interface Check {
  status: string;
  warnings?: Warning[];
}

export interface DocumentCheck extends Check {
  document_number?: string | null;
  personal_number?: string | null;
  full_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  date_of_birth?: string | null;
  expiration_date?: string | null;
  portrait_image?: string | null;
  issuing_state?: string | null;
  document_type?: string | null;
}

export type ScoredCheck = Check & { score?: number | null };
type DiditResponse<K extends string, T extends Check> = { request_id: string } & Record<K, T>;

function threshold(value: string | undefined, fallback: number): number {
  const parsed = value?.trim() ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100 ? parsed : fallback;
}

export function score(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) return null;
  return value > 1 ? value / 100 : value;
}

export function rejectionReason(
  check: Check, kind: 'document' | 'liveness' | 'face', fallback = 'No pudimos verificar tu identidad con estas fotos',
): string {
  const warning = check.warnings?.find(({ log_type }) => log_type?.toLowerCase() === 'error');
  if (warning?.risk?.toUpperCase() === 'IDENTIFICATION_NUMBER_MISMATCH_WITH_PROVIDED') {
    return 'El número del carnet no coincide con el declarado';
  }
  const description = `${warning?.risk ?? ''} ${warning?.short_description ?? ''}`.replace(/_/g, ' ');
  if (kind === 'document' && /expir/i.test(description)) return 'El carnet está vencido';
  if (kind === 'document' && /print|screen|photocopy|paper copy/i.test(description)) {
    return 'La foto del carnet debe ser del documento original, no una copia ni una pantalla';
  }
  if (kind === 'face' && (!warning || /match|similarity|score|mismatch/i.test(description))) return NO_MATCH;
  if (kind === 'liveness' && (!warning || /attack|spoof|liveness|score/i.test(description))) return NO_LIVENESS;
  return warning?.short_description || fallback;
}

function summary(requestId: string, check: Check) {
  return {
    requestId: requestId ?? null,
    status: check.status,
    warningRisks: check.warnings?.map(({ risk }) => risk).filter(Boolean) ?? [],
  };
}

function appendImage(form: FormData, field: string, bytes: Buffer, url: string) {
  const extension = url.split(/[?#]/, 1)[0].match(/\.(jpe?g|png|webp|heic|heif)$/i)?.[0] ?? '.jpg';
  form.append(field, bytes, { filename: `${field}${extension.toLowerCase()}` });
}

export class DiditIdentityProvider implements IdentityProvider {
  readonly name = 'DIDIT';
  private readonly baseUrl: string;
  private readonly faceThreshold: number;
  private readonly livenessThreshold: number;

  constructor(private readonly apiKey: string, env: NodeJS.ProcessEnv = process.env) {
    this.baseUrl = (env.DIDIT_BASE_URL?.trim() || 'https://verification.didit.me').replace(/\/+$/, '');
    this.faceThreshold = threshold(env.DIDIT_FACE_MATCH_THRESHOLD, 60);
    this.livenessThreshold = threshold(env.DIDIT_LIVENESS_THRESHOLD, 50);
  }

  async check(input: IdentityCheckInput): Promise<IdentityCheckResult> {
    if (!input.loadImage) throw new Error('DIDIT requiere acceso a las imágenes');
    const front = await input.loadImage(input.ciFrontUrl);
    const idForm = this.form(input.verificationId);
    appendImage(idForm, 'front_image', front, input.ciFrontUrl);
    if (input.ciBackUrl) appendImage(idForm, 'back_image', await input.loadImage(input.ciBackUrl), input.ciBackUrl);
    idForm.append('save_api_request', 'true');

    const id = await this.post<DiditResponse<'id_verification', DocumentCheck>>('id-verification', idForm);
    const result: IdentityCheckResult = {
      decision: 'REJECTED',
      reason: 'No pudimos leer tu carnet. Toma la foto completa, enfocada y sin reflejos',
      faceMatchScore: null,
      livenessScore: null,
      providerRef: null,
      ocr: null,
    };
    if (!id) return result;

    const doc = id.id_verification;
    const status = doc.status.toLowerCase();
    const raw: Record<string, unknown> = {
      idVerification: summary(id.request_id, doc),
      issuing_state: doc.issuing_state ?? null,
      document_type: doc.document_type ?? null,
    };
    result.raw = raw;
    result.providerRef = id.request_id ?? null;
    result.ocr = {
      ciNumber: doc.document_number ?? doc.personal_number ?? null,
      fullName: doc.full_name ?? ([doc.first_name, doc.last_name].filter(Boolean).join(' ') || null),
      birthDate: doc.date_of_birth ?? null,
      expiryDate: doc.expiration_date ?? null,
    };
    if (status === 'declined') return { ...result, reason: rejectionReason(doc, 'document') };

    const selfie = await input.loadImage(input.selfieUrl);
    const liveForm = this.form(input.verificationId);
    appendImage(liveForm, 'user_image', selfie, input.selfieUrl);
    liveForm.append('face_liveness_score_decline_threshold', String(this.livenessThreshold));
    const live = (await this.post<DiditResponse<'liveness', ScoredCheck>>('passive-liveness', liveForm))!;
    raw.liveness = summary(live.request_id, live.liveness);
    result.livenessScore = score(live.liveness.score);
    const liveStatus = live.liveness.status.toLowerCase();
    if (liveStatus === 'declined') return { ...result, reason: rejectionReason(live.liveness, 'liveness') };

    const faceForm = this.form(input.verificationId);
    appendImage(faceForm, 'user_image', selfie, input.selfieUrl);
    if (doc.portrait_image) {
      const portrait = await this.downloadPortrait(doc.portrait_image);
      const extension = portrait.mimetype.match(/^image\/(png|webp|tiff)\b/i)?.[1] ?? 'jpg';
      faceForm.append('ref_image', portrait.buffer, { filename: `portrait.${extension}`, contentType: portrait.mimetype });
    } else {
      appendImage(faceForm, 'ref_image', front, input.ciFrontUrl);
    }
    faceForm.append('face_match_score_decline_threshold', String(this.faceThreshold));
    const face = (await this.post<DiditResponse<'face_match', ScoredCheck>>('face-match', faceForm))!;
    raw.faceMatch = summary(face.request_id, face.face_match);
    result.faceMatchScore = score(face.face_match.score);
    const faceStatus = face.face_match.status.toLowerCase();
    if (faceStatus === 'declined') return { ...result, reason: rejectionReason(face.face_match, 'face') };
    if (![status, liveStatus, faceStatus].every((value) => value === 'approved')) {
      return { ...result, decision: 'MANUAL_REVIEW', reason: 'La verificación requiere revisión manual' };
    }
    if (!doc.document_number?.trim()) return { ...result, decision: 'MANUAL_REVIEW', reason: NO_NUMBER };
    return { ...result, decision: 'APPROVED', reason: null };
  }

  private form(verificationId: string): FormData {
    const form = new FormData();
    form.append('vendor_data', verificationId);
    return form;
  }

  private async downloadPortrait(url: string) {
    try {
      const { data, headers } = await axios.get<ArrayBuffer>(url, {
        responseType: 'arraybuffer',
        timeout: TIMEOUT,
        maxContentLength: 10 * 1024 * 1024,
      });
      return { buffer: Buffer.from(data), mimetype: String(headers?.['content-type'] || 'image/jpeg') };
    } catch {
      throw new Error('No se pudo descargar el retrato de Didit');
    }
  }

  private async post<T>(endpoint: string, form: FormData): Promise<T | null> {
    try {
      const { data } = await axios.post<T>(`${this.baseUrl}/v3/${endpoint}/`, form, {
        headers: { ...form.getHeaders(), 'x-api-key': this.apiKey },
        timeout: TIMEOUT,
        maxRedirects: 0,
      });
      return data;
    } catch (error) {
      const response = (error as { response?: { status?: number; data?: { error?: string } } })?.response;
      if (endpoint === 'id-verification' && response?.status === 400 &&
          response.data?.error === 'COULD_NOT_RECOGNIZE_DOCUMENT') return null;
      // Axios conserva los encabezados y los archivos en el error original.
      throw new Error(`Didit ${endpoint}: ${response?.status ?? 'error de conexión'}`);
    }
  }
}
