import { Injectable, NestInterceptor, ExecutionContext, CallHandler } from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Nombre de la acción para la auditoría (BN5 del 30-10). Antes todo salía
 * como CREATE/UPDATE/DELETE según el método HTTP.
 * - Rutas de acción `/recurso/:id/<verbo>` → el verbo: CLAIM, PICKUP, RESOLVE, READY…
 * - `/auth/<acción>` → LOGIN, REGISTER, RESET_PASSWORD…
 * - Resto → CREATE / UPDATE / DELETE.
 */
export function auditActionName(method: string, routePath: string | undefined, url: string): string {
  const crud: Record<string, string> = { POST: 'CREATE', PUT: 'UPDATE', PATCH: 'UPDATE', DELETE: 'DELETE' };
  const path = (routePath || url.split('?')[0]).split('/').filter(Boolean);
  const last = path[path.length - 1];
  const prev = path[path.length - 2];
  const verb = (seg: string) => seg.replace(/[^a-zA-Z0-9]+/g, '_').replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
  if (path[0] === 'auth' && last && !last.startsWith(':') && path.length >= 2) return verb(path.slice(1).join('_'));
  if (last && !last.startsWith(':') && prev?.startsWith(':')) return verb(last);
  return crud[method] || method;
}

/** Rutas que no se auditan (alta frecuencia, sin cambio de negocio). */
const AUDIT_NOISE: RegExp[] = [
  /^\/?delivery\/location\/?$/,
  /\/read(-all)?\/?$/,
];
export function isAuditNoise(path: string): boolean {
  return AUDIT_NOISE.some((re) => re.test(path));
}

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<any>> {
    const request = context.switchToHttp().getRequest();
    const method = request.method;

    let oldData = null;

    if (['PUT', 'PATCH', 'DELETE'].includes(method)) {
      const url = request.url;
      const urlParts = url.split('?')[0].split('/').filter((p: string) => p.length > 0);
      let entityMatch = urlParts[0];
      if (entityMatch === 'admin' && urlParts.length > 1) {
        entityMatch = urlParts[1];
      }

      let entityId = request.params?.id || 
                     request.params?.sellerId || 
                     request.params?.userId || 
                     request.params?.orderId || 
                     request.params?.staffId || 
                     request.body?.transactionId;

      if (entityMatch && entityId) {
        const modelName = this.getModelName(entityMatch);
        if (modelName && (this.prisma as any)[modelName]) {
          try {
            oldData = await (this.prisma as any)[modelName].findUnique({ where: { id: entityId } });
          } catch (e) {
            // Ignorar errores si no encuentra el registro o el modelo no tiene id
          }
        }
      }
    }

    return next.handle().pipe(
      tap({
        next: (data) => this.logAudit(request, data, null, oldData),
        error: (error) => this.logAudit(request, null, error, oldData)
      })
    );
  }

  private getModelName(route: string): string | null {
    const map: Record<string, string> = {
      'users': 'user',
      'categories': 'category',
      'products': 'product',
      'orders': 'orderTicket',
      'stores': 'storeStaff',
      'support': 'supportTicket',
      'delivery': 'shipment',
      'featured': 'featuredPlacement',
    };
    return map[route.toLowerCase()] || null;
  }

  private logAudit(request: any, data: any, error: any, oldData: any) {
    const method = request.method;
    // Solo registrar mutaciones (POST, PUT, PATCH, DELETE)
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return;

    const url: string = request.url;
    const routePath: string | undefined = request.route?.path;
    // Ruido que no es un cambio de negocio: el GPS del repartidor (cada pocos
    // segundos) y marcar como leído. BN5 del 04-11: la fila «CREATE · Carlos
    // Mamani · DELIVERY» sin id era POST /delivery/location, no el PIN fallido.
    if (isAuditNoise(routePath || url.split('?')[0])) return;
    let action = auditActionName(method, routePath, url);

    // Solo lo que se completó (BN5): una acción rechazada (400/403/502…) no es un
    // cambio. Excepción: el login fallido, que sirve para detectar ataques.
    if (error) {
      if (action !== 'LOGIN') return;
      action = 'LOGIN_FAILED';
    }

    const body = request.body;
    // Login: no hay request.user (lo deja la sesión que se está creando)
    const user = request.user ?? (action === 'LOGIN' && data?.user?.id ? { userId: data.user.id } : null);

    const urlParts = url.split('?')[0].split('/').filter((p: string) => p.length > 0);
    let entityMatch = urlParts[0];
    let entity = entityMatch ? entityMatch.toUpperCase() : 'UNKNOWN';

    if (entity === 'ADMIN' && urlParts.length > 1) {
      entity = urlParts[1].toUpperCase();
    }

    let entityId = data?.id ||
                   request.params?.id ||
                   request.params?.sellerId ||
                   request.params?.userId ||
                   request.params?.orderId ||
                   request.params?.staffId ||
                   request.body?.transactionId ||
                   (action === 'LOGIN' ? data?.user?.id : undefined) ||
                   'UNKNOWN';

    // Sanitize sensitive data
    const sanitizedBody = body ? { ...body } : {};
    const SENSITIVE_KEYS = [
      'password', 'passwordHash', 'token', 'accessToken', 'ci', 'phone',
      'bankAccount', 'bankCode', 'accountNumber', 'bankName',
      'twoFactorSecret', 'currentPassword', 'newPassword',
    ];
    for (const key of SENSITIVE_KEYS) {
      if (sanitizedBody[key] !== undefined) sanitizedBody[key] = '***';
    }
    // Códigos de verificación / PIN numéricos (los códigos de zona como "SOP" se conservan)
    if (typeof sanitizedBody.code === 'string' && /^\d{4,8}$/.test(sanitizedBody.code)) sanitizedBody.code = '***';

    if (error) {
      sanitizedBody['_error'] = error.message || error.name || 'Unknown Error';
      sanitizedBody['_status'] = error.getStatus?.() ?? error.status ?? 500;
    }

    // Sanitize old data if present
    const sanitizedOldData = oldData ? { ...oldData } : null;
    if (sanitizedOldData) {
      for (const key of SENSITIVE_KEYS) {
        if (sanitizedOldData[key] !== undefined) sanitizedOldData[key] = '***';
      }
    }

    this.prisma.auditLog.create({
      data: {
        entity,
        entityId,
        action,
        changedBy: user?.userId || null,
        oldData: sanitizedOldData,
        newData: sanitizedBody,
      }
    }).catch(err => console.error('Error registrando auditoría', err));
  }
}
