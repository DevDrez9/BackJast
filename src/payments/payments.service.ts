import { DEFAULT_QR_TTL, positiveNumber, readSetting, settingKeys } from '../config/app-settings';
import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import * as QRCode from 'qrcode';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { lastValueFrom } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentProviderException, PaymentProviderOperation } from './payment-provider.exception';

/** Mismo contrato que el webhook real (WebhookPaymentDto). */
export interface FakeWebhookEvent {
  eventType: string;
  transactionId: string;
  bankReference: string;
  status: string;
  amount: number;
  details?: Record<string, any>;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly gatewayUrl: string;
  private readonly apiKey: string;
  /**
   * PAYMENT_PROVIDER=fake (solo desarrollo/staging): no se llama a la pasarela.
   * El QR es de prueba, el pago se confirma con POST /dev/payments/:id/confirm,
   * los reembolsos responden OK y los payouts se aceptan solos (FAKE_PAYOUT_RESULT).
   */
  readonly fakeMode: boolean;
  private fakeWebhookSink?: (event: FakeWebhookEvent) => Promise<unknown>;

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.gatewayUrl = this.configService.get<string>('PAYMENT_GATEWAY_URL') || 'http://localhost:8081/api/v1/gateway';
    this.apiKey = this.configService.get<string>('PAYMENT_GATEWAY_API_KEY') || '';
    this.fakeMode = (this.configService.get<string>('PAYMENT_PROVIDER') || '').trim().toLowerCase() === 'fake';
    if (this.fakeMode) {
      if (this.configService.get<string>('NODE_ENV') === 'production') {
        throw new Error('PAYMENT_PROVIDER=fake no está permitido con NODE_ENV=production');
      }
      this.logger.warn('PAGOS SIMULADOS (PAYMENT_PROVIDER=fake): no se cobra ni se devuelve dinero real');
    }
  }

  /** Lo registra el módulo de desarrollo para disparar el mismo flujo que el webhook real. */
  registerFakeWebhookSink(sink: (event: FakeWebhookEvent) => Promise<unknown>) {
    this.fakeWebhookSink = sink;
  }

  private async fakeQr(amount: number, transactionId: string, expirationMinutes: number) {
    return {
      transactionId,
      qrImageBase64: await QRCode.toDataURL(`JAST-PAGO-SIMULADO|${transactionId}|${amount.toFixed(2)}`, { margin: 1, width: 320 }),
      expirationDate: new Date(Date.now() + expirationMinutes * 60_000).toISOString(),
      fake: true,
    };
  }

  /** Simula la respuesta asíncrona de la pasarela a un payout (PAYOUT_ACCEPTED/REJECTED). */
  private scheduleFakePayoutResult(idempotencyKey: string, amount: number) {
    const result = (this.configService.get<string>('FAKE_PAYOUT_RESULT') || 'accept').toLowerCase();
    if (result === 'off' || !this.fakeWebhookSink) return;
    const delay = Number(this.configService.get<string>('FAKE_PAYOUT_DELAY_MS')) || 3000;
    const sink = this.fakeWebhookSink;
    setTimeout(() => {
      sink({
        eventType: result === 'reject' ? 'PAYOUT_REJECTED' : 'PAYOUT_ACCEPTED',
        transactionId: idempotencyKey,
        bankReference: `SIM-${Date.now()}`,
        status: result === 'reject' ? 'RECHAZADO' : 'EXITO',
        amount,
        details: { fake: true, ...(result === 'reject' && { code: 'SIMULATED', reason: 'Payout rechazado (simulado)' }) },
      }).catch((err) => this.logger.error(`Payout simulado ${idempotencyKey}: ${err?.message ?? err}`));
    }, delay).unref?.();
  }

  private get headers() {
    return {
      'Content-Type': 'application/json',
      'X-API-KEY': this.apiKey,
    };
  }

  /**
   * POST a la pasarela. Cualquier fallo (HTTP 4xx/5xx, red, timeout o
   * `estado: 'ERROR'`) se registra con su causa real y se lanza como
   * PaymentProviderException (502, code PAYMENT_PROVIDER_ERROR).
   */
  private async callGateway<T>(operation: PaymentProviderOperation, path: string, body: Record<string, unknown>, pick: (data: any) => T): Promise<T> {
    let response;
    try {
      response = await lastValueFrom(this.httpService.post(`${this.gatewayUrl}${path}`, body, { headers: this.headers }));
    } catch (error: any) {
      const status: number | undefined = error?.response?.status;
      const data = error?.response?.data;
      const providerMessage: string = data?.mensaje ?? data?.message ?? error?.message ?? 'Error desconocido';
      this.logger.error(
        `Pasarela de pagos [${operation} ${path}] respondió ${status ?? 'sin respuesta (red/timeout)'}: ${providerMessage}`,
        data ? JSON.stringify(data) : undefined,
      );
      throw new PaymentProviderException(operation, providerMessage, status);
    }
    if (response?.data?.estado === 'ERROR') {
      const providerMessage: string = response.data.mensaje ?? 'La pasarela rechazó la operación';
      this.logger.error(`Pasarela de pagos [${operation} ${path}] devolvió estado ERROR: ${providerMessage}`);
      throw new PaymentProviderException(operation, providerMessage, response.status, true);
    }
    return pick(response?.data);
  }

  async generateQr(amount: number, transactionId: string, description: string, purpose: keyof typeof DEFAULT_QR_TTL = 'checkout') {
    const settings = await readSetting(this.prisma, settingKeys.qrTtlMinutes) as Partial<Record<keyof typeof DEFAULT_QR_TTL, unknown>> | null;
    const expirationMinutes = positiveNumber(settings?.[purpose], DEFAULT_QR_TTL[purpose]);
    if (this.fakeMode) return this.fakeQr(amount, transactionId, expirationMinutes);
    return this.callGateway('QR', '/qr/generate', { amount, idempotencyKey: transactionId, description, expirationMinutes }, (d) => d.datos);
  }

  async createPayout(amount: number, idempotencyKey: string, destinationAccount: string, destinationBankCode: string, beneficiaryName: string, beneficiaryDocId: string, note: string) {
    if (this.fakeMode) {
      this.logger.warn(`Payout SIMULADO ${idempotencyKey}: ${amount} Bs a ${beneficiaryName}`);
      this.scheduleFakePayoutResult(idempotencyKey, amount);
      return { idempotencyKey, amount, fake: true };
    }
    return this.callGateway(
      'PAYOUT',
      '/payout/create',
      { amount, idempotencyKey, destinationAccount, destinationBankCode, beneficiaryName, beneficiaryDocId, note },
      (d) => d.datos,
    );
  }

  async createRefund(transactionId: string, amount: number, note: string, idempotencyKey?: string) {
    if (this.fakeMode) {
      this.logger.warn(`Reembolso SIMULADO de ${amount} Bs sobre ${transactionId}`);
      return { estado: 'EXITO', transactionId, amount, idempotencyKey, fake: true };
    }
    return this.callGateway(
      'REFUND',
      '/refund/create',
      { transactionId, amount, note, ...(idempotencyKey && { idempotencyKey }) },
      (d) => d.respuesta,
    );
  }

  async getSellerPayouts(userId: string) {
    const seller = await this.prisma.sellerProfile.findUnique({
      where: { userId }
    });

    if (!seller) {
      throw new BadRequestException('Perfil de vendedor no encontrado');
    }

    return this.prisma.paymentLog.findMany({
      where: {
        order: {
          product: {
            sellerId: seller.id
          }
        },
        eventType: { in: ['PAYOUT_INITIATED', 'PAYOUT_COMPLETED', 'PAYOUT_FAILED'] }
      },
      orderBy: { createdAt: 'desc' },
      include: { order: { select: { id: true, totalAmount: true } } }
    });
  }
}
