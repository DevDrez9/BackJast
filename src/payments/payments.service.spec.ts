import { Test, TestingModule } from '@nestjs/testing';
import { PaymentsService } from './payments.service';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { of, throwError } from 'rxjs';
import { PaymentProviderException, PAYMENT_PROVIDER_ERROR } from './payment-provider.exception';

describe('PaymentsService', () => {
  let service: PaymentsService;
  let httpService: any;
  let prismaService: any;

  beforeEach(async () => {
    httpService = {
      post: jest.fn(),
    };
    prismaService = {
      sellerProfile: { findUnique: jest.fn() },
      paymentLog: { findMany: jest.fn() },
    };
    const configService = {
      get: jest.fn((key: string) => {
        if (key === 'PAYMENT_GATEWAY_URL') return 'http://mock-gateway';
        if (key === 'PAYMENT_GATEWAY_API_KEY') return 'mock-key';
        return null;
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaymentsService,
        { provide: HttpService, useValue: httpService },
        { provide: ConfigService, useValue: configService },
        { provide: PrismaService, useValue: prismaService },
      ],
    }).compile();

    service = module.get<PaymentsService>(PaymentsService);
  });

  it.each([['checkout', 5], ['coins', 10], ['featured', 10], ['subscription', 10]] as const)(
    'aplica el TTL por defecto para %s en la pasarela',
    async (purpose, expirationMinutes) => {
      httpService.post.mockReturnValue(of({ data: { estado: 'EXITO', datos: {} } }));
      await service.generateQr(100, 'intent', 'Pago', purpose);
      expect(httpService.post).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ expirationMinutes }), expect.any(Object));
    },
  );

  it('aplica el TTL de AppSetting cuando está configurado', async () => {
    prismaService.appSetting = { findUnique: jest.fn().mockResolvedValue({ value: { featured: 23 } }) };
    httpService.post.mockReturnValue(of({ data: { estado: 'EXITO', datos: {} } }));
    await service.generateQr(100, 'intent', 'Pago', 'featured');
    expect(httpService.post).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ expirationMinutes: 23 }), expect.any(Object));
  });

  it('should generate QR successfully', async () => {
    httpService.post.mockReturnValue(of({ data: { estado: 'EXITO', datos: { qr: 'mock-qr' } } }));
    const result = await service.generateQr(100, 'txn-1', 'desc');
    expect(result.qr).toBe('mock-qr');
  });

  it('estado ERROR de la pasarela → 502 PAYMENT_PROVIDER_ERROR', async () => {
    httpService.post.mockReturnValue(of({ data: { estado: 'ERROR', mensaje: 'Invalid amount' } }));
    await expect(service.generateQr(-10, 'txn-1', 'desc')).rejects.toThrow(PaymentProviderException);
  });

  it('caída de red al generar el QR → 502 PAYMENT_PROVIDER_ERROR', async () => {
    httpService.post.mockReturnValue(throwError(() => new Error('Network error')));
    await expect(service.generateQr(10, 'txn-1', 'desc')).rejects.toThrow(PaymentProviderException);
  });

  it('API key inválida (HTTP 401): 502 con mensaje neutro, sin el detalle interno para el comprador', async () => {
    httpService.post.mockReturnValue(
      throwError(() => Object.assign(new Error('Request failed with status code 401'), { response: { status: 401, data: { estado: 'ERROR', mensaje: 'API Key invalida o inactiva' } } })),
    );
    const err: any = await service.generateQr(10, 'txn-1', 'desc').catch((e) => e);
    expect(err).toBeInstanceOf(PaymentProviderException);
    expect(err.getStatus()).toBe(502);
    expect(err.getResponse()).toEqual(expect.objectContaining({ code: PAYMENT_PROVIDER_ERROR, operation: 'QR' }));
    expect(JSON.stringify(err.getResponse())).not.toContain('API Key');
    expect(err.providerMessage).toBe('API Key invalida o inactiva');
    expect(err.providerStatus).toBe(401);
  });

  it('reembolso rechazado: 502 con el detalle de la pasarela (lo ve el admin)', async () => {
    httpService.post.mockReturnValue(of({ data: { estado: 'ERROR', mensaje: 'Transaccion ya reembolsada' } }));
    const err: any = await service.createRefund('txn-1', 100, 'note').catch((e) => e);
    expect(err).toBeInstanceOf(PaymentProviderException);
    expect(err.getResponse()).toEqual(expect.objectContaining({ code: PAYMENT_PROVIDER_ERROR, operation: 'REFUND', detail: 'Transaccion ya reembolsada' }));
  });

  it('payout con error de red → PaymentProviderException (el escrow lo marca GATEWAY_ERROR)', async () => {
    httpService.post.mockReturnValue(throwError(() => new Error('timeout')));
    await expect(service.createPayout(50, 'k', 'acc', 'bank', 'Ben', 'Doc', 'n')).rejects.toThrow(PaymentProviderException);
  });

  it('should create payout successfully', async () => {
    httpService.post.mockReturnValue(of({ data: { estado: 'EXITO', datos: { ref: 'payout-ref' } } }));
    const result = await service.createPayout(50, 'payout-1', 'acc-1', 'code-1', 'Ben', 'Doc', 'note');
    expect(result.ref).toBe('payout-ref');
  });

  it('should create refund successfully', async () => {
    httpService.post.mockReturnValue(of({ data: { estado: 'EXITO', respuesta: { status: 'REFUNDED' } } }));
    const result = await service.createRefund('txn-1', 100, 'note');
    expect(result.status).toBe('REFUNDED');
  });
});

describe('PaymentsService · PAYMENT_PROVIDER=fake', () => {
  const build = (env: Record<string, string>) => {
    const httpService = { post: jest.fn() };
    const config = { get: jest.fn((k: string) => env[k] ?? null) };
    return { service: new PaymentsService(httpService as any, config as any, {} as any), httpService };
  };

  afterEach(() => jest.useRealTimers());

  it('genera un QR PNG de prueba sin llamar a la pasarela y vence en 5 min', async () => {
    const { service, httpService } = build({ PAYMENT_PROVIDER: 'fake' });
    const before = Date.now();
    const qr = await service.generateQr(266, 'intent-1', 'Pago');
    expect(httpService.post).not.toHaveBeenCalled();
    expect(qr.qrImageBase64).toMatch(/^data:image\/png;base64,/);
    const exp = new Date(qr.expirationDate).getTime();
    expect(exp - before).toBeGreaterThanOrEqual(5 * 60_000);
    expect(exp - Date.now()).toBeLessThanOrEqual(5 * 60_000);
  }, 20_000);

  it('el reembolso responde OK sin llamar a la pasarela', async () => {
    const { service, httpService } = build({ PAYMENT_PROVIDER: 'fake' });
    await expect(service.createRefund('intent-1', 100, 'nota', 'k')).resolves.toMatchObject({ estado: 'EXITO', fake: true });
    expect(httpService.post).not.toHaveBeenCalled();
  });

  it('el payout se acepta solo con el mismo contrato del webhook', async () => {
    jest.useFakeTimers();
    const { service, httpService } = build({ PAYMENT_PROVIDER: 'fake' });
    const sink = jest.fn().mockResolvedValue(undefined);
    service.registerFakeWebhookSink(sink);
    await service.createPayout(97, 'payout-o1', '123', '1001', 'Tienda', '0', 'nota');
    expect(httpService.post).not.toHaveBeenCalled();
    expect(sink).not.toHaveBeenCalled();
    jest.advanceTimersByTime(3000);
    expect(sink).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'PAYOUT_ACCEPTED', transactionId: 'payout-o1', status: 'EXITO' }));
  });

  it('FAKE_PAYOUT_RESULT=reject simula el rechazo del banco', async () => {
    jest.useFakeTimers();
    const { service } = build({ PAYMENT_PROVIDER: 'fake', FAKE_PAYOUT_RESULT: 'reject', FAKE_PAYOUT_DELAY_MS: '10' });
    const sink = jest.fn().mockResolvedValue(undefined);
    service.registerFakeWebhookSink(sink);
    await service.createPayout(97, 'payout-o1-r2', '123', '1001', 'Tienda', '0', 'nota');
    jest.advanceTimersByTime(10);
    expect(sink).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'PAYOUT_REJECTED', transactionId: 'payout-o1-r2' }));
  });

  it('no arranca con NODE_ENV=production', () => {
    expect(() => build({ PAYMENT_PROVIDER: 'fake', NODE_ENV: 'production' })).toThrow(/no está permitido/);
  });

  it('sin PAYMENT_PROVIDER usa la pasarela real', async () => {
    const { service, httpService } = build({ PAYMENT_GATEWAY_URL: 'http://gw' });
    expect(service.fakeMode).toBe(false);
    httpService.post.mockReturnValue(require('rxjs').of({ data: { estado: 'EXITO', datos: { qrImageBase64: 'x' } } }));
    await service.generateQr(10, 't', 'd');
    expect(httpService.post).toHaveBeenCalled();
  });
});
