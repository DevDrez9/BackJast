import { HttpException, HttpStatus } from '@nestjs/common';

/** Código estable para que el front distinga "la pasarela falló" de un error del usuario. */
export const PAYMENT_PROVIDER_ERROR = 'PAYMENT_PROVIDER_ERROR';

export type PaymentProviderOperation = 'QR' | 'PAYOUT' | 'REFUND';

const DEFAULT_MESSAGES: Record<PaymentProviderOperation, string> = {
  QR: 'El cobro no está disponible en este momento. Intenta de nuevo en unos minutos.',
  PAYOUT: 'La pasarela de pagos no pudo procesar el pago a la tienda. Intenta de nuevo en unos minutos.',
  REFUND: 'La pasarela de pagos no pudo procesar la devolución. Revisa la pasarela e intenta de nuevo; el ticket sigue abierto.',
};

/**
 * La pasarela de pagos respondió con error (credenciales, caída, timeout o
 * rechazo). Responde 502 con `code: PAYMENT_PROVIDER_ERROR` y un mensaje
 * neutro: el comprador no ve detalles internos de la pasarela. `detail`
 * (mensaje de la pasarela) solo va en operaciones del admin/sistema
 * (reembolso, payout), nunca al generar el QR del comprador.
 */
export class PaymentProviderException extends HttpException {
  constructor(
    public readonly operation: PaymentProviderOperation,
    public readonly providerMessage?: string,
    public readonly providerStatus?: number,
    public readonly rejected = false,
  ) {
    super(
      {
        statusCode: HttpStatus.BAD_GATEWAY,
        error: 'Bad Gateway',
        code: PAYMENT_PROVIDER_ERROR,
        operation,
        message: DEFAULT_MESSAGES[operation],
        ...(operation !== 'QR' && providerMessage ? { detail: providerMessage } : {}),
      },
      HttpStatus.BAD_GATEWAY,
    );
  }
}
