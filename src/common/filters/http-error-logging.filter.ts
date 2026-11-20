import { ArgumentsHost, Catch, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request } from 'express';

/**
 * Deja en la consola cada respuesta de error HTTP con su causa:
 *
 *   WARN  [HTTP] POST /auth/login → 401 Credenciales inválidas (user anónimo)
 *   ERROR [HTTP] POST /cart/checkout → 502 El cobro no está disponible… (user 3f1c2a9e)
 *
 * Antes solo salían los 500 (BaseExceptionFilter no registra HttpException),
 * así que los 400/401/403/404/409 de una prueba no dejaban rastro. La
 * respuesta al cliente no cambia: se delega en BaseExceptionFilter.
 * LOG_HTTP_ERRORS=false lo apaga.
 */
@Catch()
export class HttpErrorLoggingFilter extends BaseExceptionFilter {
  private readonly logger = new Logger('HTTP');
  private readonly enabled = process.env.LOG_HTTP_ERRORS !== 'false';

  catch(exception: unknown, host: ArgumentsHost) {
    if (this.enabled && host.getType() === 'http') {
      try {
        this.log(exception, host.switchToHttp().getRequest<Request>());
      } catch {
        // el log nunca debe romper la respuesta
      }
    }
    super.catch(exception, host);
  }

  private log(exception: unknown, req: Request) {
    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    // Los 500 que no son HttpException ya los registra BaseExceptionFilter con su stack
    if (!(exception instanceof HttpException)) return;

    const user = (req as any).user?.userId ?? (req as any).user?.sub;
    const line = `${req.method} ${(req.originalUrl ?? req.url).split('?')[0]} → ${status} ${describe(exception)} (user ${user ? String(user).slice(0, 8) : 'anónimo'})`;
    if (status >= 500) this.logger.error(line);
    else this.logger.warn(line);
  }
}

function describe(exception: HttpException): string {
  const res = exception.getResponse() as any;
  const message = typeof res === 'string' ? res : Array.isArray(res?.message) ? res.message.join('; ') : res?.message ?? exception.message;
  const code = typeof res === 'object' && res?.code ? ` [${res.code}]` : '';
  return `${String(message).slice(0, 300)}${code}`;
}
