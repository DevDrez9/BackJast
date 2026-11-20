import { applyDecorators } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { ApiErrorResponseDto } from './api-error.dto';

/**
 * Decorador de DOCUMENTACIÓN (no aplica guards ni cambia comportamiento).
 * Centraliza en un solo lugar: resumen, descripción, roles, rate limit y
 * todos los códigos de error que puede devolver un endpoint, con el mensaje
 * EXACTO que lanza el código (para que el frontend pueda mapearlos).
 */

const STATUS_TEXT: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  413: 'Payload Too Large',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

/** Mensajes de error por status HTTP. */
export type ErrorMessages = Partial<Record<number, string | string[]>>;

export interface ApiEndpointOptions {
  summary: string;
  description?: string;
  /**
   * - `false`/omitido: endpoint público.
   * - `true`: requiere JWT (cualquier rol).
   * - `['SELLER', ...]`: requiere JWT y al menos uno de esos roles.
   */
  auth?: boolean | string[];
  /** Agrega el 400 de validación de DTO (message: string[]). */
  validation?: boolean;
  /** Texto del rate limit propio del endpoint, p. ej. "5 solicitudes / minuto". */
  throttle?: string;
  /** Errores de negocio con su(s) mensaje(s) exacto(s). */
  errors?: ErrorMessages;
  /** Mensajes 401 propios (reemplazan los genéricos de JWT). */
  customAuthErrors?: string[];
  /** Texto de acceso personalizado (reemplaza el generado a partir de `auth`). */
  accessNote?: string;
}

/** 401 que puede devolver cualquier endpoint protegido con JwtAuthGuard. */
export const JWT_401_MESSAGES = [
  'Unauthorized',
  'Usuario bloqueado o inexistente',
  'Token temporal de 2FA no es válido para esta acción',
];

/** 403 que devuelve RolesGuard cuando el usuario no tiene el rol requerido. */
export const ROLES_403_MESSAGE = 'No tienes los roles necesarios para realizar esta acción';

const VALIDATION_EXAMPLE = {
  statusCode: 400,
  message: ['campo debe cumplir la validación X', 'property campoExtra should not exist'],
  error: 'Bad Request',
};

function errorResponse(status: number, messages: string[], extraExamples: Record<string, any> = {}) {
  const examples: Record<string, { summary: string; value: any }> = {};
  messages.forEach((m, i) => {
    const value: any = { statusCode: status, message: m };
    // Los 401 genéricos de passport y los 429/500 por defecto no traen `error`
    const bare =
      (status === 401 && m === 'Unauthorized') ||
      status === 429 ||
      (status === 500 && m === 'Internal server error');
    if (!bare && STATUS_TEXT[status]) value.error = STATUS_TEXT[status];
    examples[`e${i + 1}`] = { summary: m.length > 90 ? `${m.slice(0, 87)}...` : m, value };
  });
  Object.assign(examples, extraExamples);
  const lines = messages.map((m) => `• ${m}`);
  if (Object.keys(extraExamples).length) lines.push('• Error de validación de DTO (message: string[])');
  const description = lines.join('\n\n');
  return ApiResponse({ status, description, type: ApiErrorResponseDto, examples });
}

export function ApiEndpoint(options: ApiEndpointOptions) {
  const decorators: Array<ClassDecorator | MethodDecorator | PropertyDecorator> = [];

  const meta: string[] = [];
  if (options.accessNote) {
    meta.push(`**Acceso:** ${options.accessNote}`);
  } else if (!options.auth) {
    meta.push('**Acceso:** público (sin token).');
  } else if (options.auth === true) {
    meta.push('**Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).');
  } else {
    meta.push(
      `**Acceso:** requiere \`Authorization: Bearer <accessToken>\` y rol ${options.auth
        .map((r) => `\`${r}\``)
        .join(' o ')}.`,
    );
  }
  if (options.throttle) meta.push(`**Rate limit:** ${options.throttle} (además del global de 100 req/min por IP).`);

  decorators.push(
    ApiOperation({
      summary: options.summary,
      description: [options.description, meta.join('\n\n')].filter(Boolean).join('\n\n'),
    }),
  );

  // Mezcla de errores por status
  const merged = new Map<number, string[]>();
  const add = (status: number, msgs: string | string[]) => {
    const list = Array.isArray(msgs) ? msgs : [msgs];
    merged.set(status, [...(merged.get(status) || []), ...list]);
  };

  if (options.auth) {
    decorators.push(ApiBearerAuth());
    add(401, options.customAuthErrors ?? JWT_401_MESSAGES);
    if (Array.isArray(options.auth)) add(403, ROLES_403_MESSAGE);
  }
  for (const [code, msgs] of Object.entries(options.errors || {})) {
    if (msgs) add(Number(code), msgs);
  }
  if (options.throttle) add(429, 'ThrottlerException: Too Many Requests');

  if (options.validation && !merged.has(400)) {
    decorators.push(
      ApiResponse({
        status: 400,
        description: 'Error de validación del body/query (message es un array con cada regla incumplida).',
        type: ApiErrorResponseDto,
        examples: { validation: { summary: 'Validación de DTO', value: VALIDATION_EXAMPLE } },
      }),
    );
  }

  for (const [status, msgs] of [...merged.entries()].sort((a, b) => a[0] - b[0])) {
    const extra =
      status === 400 && options.validation
        ? { validation: { summary: 'Validación de DTO (message: string[])', value: VALIDATION_EXAMPLE } }
        : {};
    decorators.push(errorResponse(status, [...new Set(msgs)], extra));
  }

  return applyDecorators(...(decorators as any[]));
}
