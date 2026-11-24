import type { RawBodyRequest } from '@nestjs/common';
import type { Queue } from 'bull';
import { createHmac } from 'crypto';
import type { Request } from 'express';
import { DiditWebhookController } from './didit-webhook.controller';

describe('DiditWebhookController', () => {
  const add = jest.fn();
  const controller = new DiditWebhookController({ add } as unknown as Queue);
  const secret = 'webhook-test-secret';
  const rawBody = Buffer.from('{ "vendor_data": "v1", "session_id": "s1", "status": "Approved" }');
  const request = { rawBody, body: JSON.parse(rawBody.toString()) } as RawBodyRequest<Request>;
  const timestamp = () => String(Math.floor(Date.now() / 1000));
  const sign = (value: string | Buffer) => createHmac('sha256', secret).update(value).digest('hex');
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = process.env;
    process.env = { ...originalEnv, DIDIT_WEBHOOK_SECRET: secret };
    add.mockClear();
  });

  afterEach(() => { process.env = originalEnv; });

  it('acepta la firma del cuerpo original y encola la consulta de decisión', async () => {
    await expect(controller.webhook(request, timestamp(), sign(rawBody), undefined)).resolves.toEqual({ ok: true });
    expect(add).toHaveBeenCalledWith('didit-webhook', { sessionId: 's1', vendorData: 'v1' }, expect.any(Object));
  });

  it('acepta la firma V2 con objetos anidados, Unicode, enteros y claves numéricas ordenadas', async () => {
    const raw = Buffer.from('{"session_id":"s1","metadata":{"z":[{"nombre":"María","10":2.0,"2":1}],"a":true}}');
    const req = { rawBody: raw, body: JSON.parse(raw.toString()) } as RawBodyRequest<Request>;
    const canonical = '{"metadata":{"a":true,"z":[{"10":2,"2":1,"nombre":"María"}]},"session_id":"s1"}';
    await expect(controller.webhook(req, timestamp(), 'invalid', sign(canonical))).resolves.toEqual({ ok: true });
  });

  it('rechaza firmas inválidas', async () => {
    await expect(controller.webhook(request, timestamp(), '00'.repeat(32), 'invalid')).rejects.toMatchObject({ status: 401 });
    expect(add).not.toHaveBeenCalled();
  });

  it('rechaza una firma válida con timestamp vencido', async () => {
    await expect(controller.webhook(request, String(Number(timestamp()) - 301), sign(rawBody), undefined))
      .rejects.toMatchObject({ status: 401 });
    expect(add).not.toHaveBeenCalled();
  });
});
