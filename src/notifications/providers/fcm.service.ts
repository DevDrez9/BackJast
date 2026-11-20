import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { createSign } from 'crypto';

export interface PushMessage {
  title: string;
  body: string;
  /** Datos para el deep link en la app (todos string). */
  data?: Record<string, string>;
}

export type PushResult = 'SENT' | 'INVALID_TOKEN' | 'FAILED';

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

/**
 * Firebase Cloud Messaging por la API HTTP v1 (sin SDK): firma un JWT con la
 * cuenta de servicio, lo cambia por un access token de Google (se reutiliza
 * ~55 min) y envía a cada token del dispositivo.
 *
 * Configuración (cualquiera de las dos):
 * - FCM_SERVICE_ACCOUNT_JSON: el JSON de la cuenta de servicio (texto o base64).
 * - FCM_PROJECT_ID + FCM_CLIENT_EMAIL + FCM_PRIVATE_KEY (con \n escapados).
 * Sin configuración el push queda desactivado (las notificaciones in-app y el
 * email siguen funcionando).
 */
@Injectable()
export class FcmService {
  private readonly logger = new Logger(FcmService.name);
  private account: ServiceAccount | null | undefined;
  private token: { value: string; expiresAt: number } | null = null;
  private warned = false;

  private loadAccount(): ServiceAccount | null {
    if (this.account !== undefined) return this.account;
    try {
      const raw = process.env.FCM_SERVICE_ACCOUNT_JSON?.trim();
      if (raw) {
        const json = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
        const parsed = JSON.parse(json);
        this.account = { project_id: parsed.project_id, client_email: parsed.client_email, private_key: parsed.private_key };
      } else if (process.env.FCM_PROJECT_ID && process.env.FCM_CLIENT_EMAIL && process.env.FCM_PRIVATE_KEY) {
        this.account = {
          project_id: process.env.FCM_PROJECT_ID,
          client_email: process.env.FCM_CLIENT_EMAIL,
          private_key: process.env.FCM_PRIVATE_KEY.replace(/\\n/g, '\n'),
        };
      } else {
        this.account = null;
      }
    } catch (err) {
      this.logger.error('FCM_SERVICE_ACCOUNT_JSON inválido: push desactivado', err as any);
      this.account = null;
    }
    return this.account;
  }

  get enabled(): boolean {
    return !!this.loadAccount();
  }

  private async accessToken(acc: ServiceAccount): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const now = Math.floor(Date.now() / 1000);
    const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({
      iss: acc.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })}`;
    const signature = createSign('RSA-SHA256').update(unsigned).sign(acc.private_key).toString('base64url');
    const { data } = await axios.post(
      'https://oauth2.googleapis.com/token',
      new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }).toString(),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 10_000 },
    );
    this.token = { value: data.access_token, expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000 };
    return this.token.value;
  }

  async send(deviceToken: string, msg: PushMessage): Promise<PushResult> {
    const acc = this.loadAccount();
    if (!acc) {
      if (!this.warned) {
        this.logger.warn('Push desactivado: falta FCM_SERVICE_ACCOUNT_JSON (o FCM_PROJECT_ID/FCM_CLIENT_EMAIL/FCM_PRIVATE_KEY)');
        this.warned = true;
      }
      return 'FAILED';
    }
    try {
      const token = await this.accessToken(acc);
      await axios.post(
        `https://fcm.googleapis.com/v1/projects/${acc.project_id}/messages:send`,
        {
          message: {
            token: deviceToken,
            notification: { title: msg.title, body: msg.body },
            data: msg.data ?? {},
            android: { priority: 'high' },
            apns: { headers: { 'apns-priority': '10' } },
          },
        },
        { headers: { Authorization: `Bearer ${token}` }, timeout: 10_000 },
      );
      return 'SENT';
    } catch (err: any) {
      const status = err?.response?.status;
      const code = err?.response?.data?.error?.details?.[0]?.errorCode ?? err?.response?.data?.error?.status;
      if (status === 404 || code === 'UNREGISTERED' || code === 'INVALID_ARGUMENT') return 'INVALID_TOKEN';
      if (status === 401) this.token = null;
      throw err; // reintento por la cola
    }
  }
}
