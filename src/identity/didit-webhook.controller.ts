import { InjectQueue } from '@nestjs/bull';
import { Controller, Headers, HttpCode, Post, Req, UnauthorizedException } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Queue } from 'bull';
import { createHmac, timingSafeEqual } from 'crypto';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { ApiEndpoint } from '../swagger/api-endpoint.decorator';

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`).join(',')}}`;
  }
  if (typeof value === 'number' && Number.isInteger(value)) return BigInt(value).toString();
  return JSON.stringify(value);
}

function matches(secret: string, signature: string | undefined, data: Buffer | string | undefined) {
  if (!signature || !/^[\da-f]{64}$/i.test(signature) || data === undefined) return false;
  const expected = createHmac('sha256', secret).update(data).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

@ApiTags('Identidad (rostro + carnet)')
@Controller('identity/didit')
export class DiditWebhookController {
  constructor(@InjectQueue('identity') private readonly queue: Queue) {}

  @Post('webhook')
  @Public()
  @HttpCode(200)
  @ApiOkResponse({ schema: { example: { ok: true } } })
  @ApiEndpoint({ summary: 'Recibir eventos de Didit', errors: { 401: 'Firma de Didit inválida' } })
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-timestamp') timestamp: string | undefined,
    @Headers('x-signature') signature: string | undefined,
    @Headers('x-signature-v2') signatureV2: string | undefined,
  ) {
    const secret = process.env.DIDIT_WEBHOOK_SECRET;
    if (!secret || !timestamp || !/^\d+$/.test(timestamp) || Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300 ||
        !(matches(secret, signature, req.rawBody) ||
          (signatureV2 && req.body !== undefined && matches(secret, signatureV2, canonicalJson(req.body))))) {
      throw new UnauthorizedException('Firma de Didit inválida');
    }

    const sessionId = req.body?.session_id;
    const vendorData = req.body?.vendor_data;
    if (typeof sessionId === 'string' && sessionId) {
      await this.queue.add('didit-webhook', { sessionId, vendorData: typeof vendorData === 'string' ? vendorData : undefined }, {
        attempts: 3, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: true, removeOnFail: 100,
      });
    }
    return { ok: true };
  }
}
