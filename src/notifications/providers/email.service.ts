import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';

/**
 * Rechazo definitivo de Resend (4xx salvo 429: remitente sin verificar,
 * destinatario inválido, etc.). Reintentarlo no cambia nada, así que la cola
 * no lo reintenta.
 */
export class PermanentEmailError extends Error {
  constructor(message: string, public readonly statusCode?: number) {
    super(message);
    this.name = 'PermanentEmailError';
  }
}

/**
 * Dominios reservados que nunca reciben correo (RFC 2606/6761): las cuentas
 * del seed usan @jota.test y @carga.jota.test. Mandarles correo solo genera
 * rebotes que dañan la reputación del dominio remitente.
 */
const UNDELIVERABLE_DOMAIN = /@(?:[^@]+\.)?(?:test|example|invalid|localhost|local)$|@example\.(?:com|net|org)$/i;

export function isUndeliverableAddress(to: string): boolean {
  return UNDELIVERABLE_DOMAIN.test(to.trim());
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private resend: Resend | null = null;

  constructor(private readonly configService: ConfigService) {
    const apiKey = this.configService.get<string>('RESEND_API_KEY');
    if (apiKey) {
      this.resend = new Resend(apiKey);
    } else {
      this.logger.warn('RESEND_API_KEY is not configured. Emails will not be sent.');
    }
  }

  /**
   * Solo fuera de producción: EMAIL_LOG_CONTENT=true escribe el texto del
   * correo en el log del servidor (códigos de verificación incluidos) para
   * probar sin un dominio verificado en Resend. Con NODE_ENV=production se ignora.
   */
  private get logContent(): boolean {
    return process.env.EMAIL_LOG_CONTENT === 'true' && process.env.NODE_ENV !== 'production';
  }

  async sendEmail(to: string, subject: string, text: string, html?: string) {
    if (this.logContent) {
      this.logger.warn(`[EMAIL_LOG_CONTENT] Para: ${to} | Asunto: ${subject}\n${text}`);
    }
    if (isUndeliverableAddress(to)) {
      this.logger.debug(`Correo a ${to} omitido: dominio de prueba que no recibe correo ("${subject}")`);
      return;
    }
    if (!this.resend) {
      this.logger.warn(`Mock: Correo simulado a ${to} con asunto: "${subject}" (Resend no configurado)`);
      return;
    }

    const from = this.configService.get<string>('EMAIL_FROM') || 'noreply@yourdomain.com';
    let result: { error?: { message?: string; name?: string; statusCode?: number } | null } | undefined;
    try {
      result = (await this.resend.emails.send({
        from,
        to,
        subject,
        text,
        html: html || text, // Fallback to text if html is not provided
      })) as any;
    } catch (error) {
      this.logger.error(`Error enviando correo a ${to}:`, error);
      throw error;
    }
    // Resend no lanza: devuelve { error } (p. ej. dominio de EMAIL_FROM sin verificar).
    // 4xx (salvo 429) es definitivo: no se reintenta. El resto (429, 5xx) sí.
    if (result?.error) {
      const status = result.error.statusCode;
      const msg = `Resend rechazó el correo a ${to} desde ${from}${status ? ` (${status})` : ''}: ${result.error.message ?? result.error.name ?? 'error desconocido'}`;
      this.logger.error(msg);
      if (status && status >= 400 && status < 500 && status !== 429) throw new PermanentEmailError(msg, status);
      throw new Error(msg);
    }
    this.logger.log(`Correo enviado exitosamente a ${to}`);
  }
}
