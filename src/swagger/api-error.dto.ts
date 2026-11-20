import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Forma estándar de TODOS los errores HTTP del backend (formato por defecto
 * de NestJS — no hay un ExceptionFilter global personalizado).
 *
 * - `message` es un string en errores de negocio, y un ARRAY de strings
 *   cuando falla la validación de un DTO (ValidationPipe global).
 * - `error` es el texto del status HTTP. No viene en algunos errores
 *   genéricos (p. ej. 401 sin token, 429 del throttler, 500 inesperado).
 */
export class ApiErrorResponseDto {
  @ApiProperty({ example: 400, description: 'Código HTTP (igual al status de la respuesta)' })
  statusCode: number;

  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    example: 'Mensaje de error legible en español',
    description: 'String en errores de negocio; array de strings en errores de validación de DTO',
  })
  message: string | string[];

  @ApiPropertyOptional({ example: 'Bad Request', description: 'Texto del status HTTP' })
  error?: string;
}
