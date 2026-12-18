import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';
import axios from 'axios';
import type { DocumentCheck, ScoredCheck } from './didit-identity-provider';

export const DIDIT_NOT_CONFIGURED = 'La verificación de identidad no está disponible por ahora. Intenta más tarde.';
export const DIDIT_UNAVAILABLE = 'No pudimos conectar con el verificador. Intenta de nuevo en unos minutos.';

export interface DiditDecision {
  session_id: string;
  status: string;
  vendor_data?: string | null;
  id_verifications?: DocumentCheck[] | null;
  liveness_checks?: ScoredCheck[] | null;
  face_matches?: ScoredCheck[] | null;
}

export class DiditSessionClient {
  private readonly apiKey = process.env.DIDIT_API_KEY?.trim();
  private readonly workflowId = process.env.DIDIT_WORKFLOW_ID?.trim();
  private readonly baseUrl = (process.env.DIDIT_BASE_URL?.trim() || 'https://verification.didit.me').replace(/\/+$/, '');

  assertConfigured() {
    if (!this.apiKey || !this.workflowId) {
      throw new ServiceUnavailableException({ statusCode: 503, code: 'DIDIT_NOT_CONFIGURED', message: DIDIT_NOT_CONFIGURED });
    }
  }

  private get options() {
    return { headers: { 'x-api-key': this.apiKey }, timeout: 15_000, maxRedirects: 0 };
  }

  async create(id: string, userId: string, purpose: string, ci?: string) {
    this.assertConfigured();
    try {
      const { data } = await axios.post<{ session_id: string; url: string }>(`${this.baseUrl}/v3/session/`, {
        workflow_id: this.workflowId,
        vendor_data: id,
        callback: process.env.DIDIT_CALLBACK_URL?.trim() || 'jast://open/identity/didit-return',
        callback_method: 'both',
        metadata: { userId, purpose },
        language: 'es',
        ...(ci ? { expected_details: { identification_number: ci, id_country: 'BOL' } } : {}),
      }, this.options);
      if (!data?.session_id || !data.url) throw new Error('Invalid session response');
      return data;
    } catch {
      throw diditUnavailable();
    }
  }

  async updateStatus(sessionId: string, status: 'Declined', comment: string) {
    this.assertConfigured();
    await axios.patch(`${this.baseUrl}/v3/session/${encodeURIComponent(sessionId)}/update-status/`, {
      new_status: status, comment,
    }, this.options);
  }

  async decision(sessionId: string) {
    this.assertConfigured();
    try {
      const { data } = await axios.get<DiditDecision>(`${this.baseUrl}/v3/session/${encodeURIComponent(sessionId)}/decision/`, this.options);
      if (data?.session_id !== sessionId || typeof data.status !== 'string') throw new Error('Invalid decision response');
      return data;
    } catch {
      throw diditUnavailable();
    }
  }
}

export function diditUnavailable() {
  return new BadGatewayException({ statusCode: 502, code: 'DIDIT_UNAVAILABLE', message: DIDIT_UNAVAILABLE });
}
