import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import * as crypto from 'crypto';

describe('Payments Flow (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    // Definimos el secreto para las pruebas
    process.env.WEBHOOK_SECRET = 'test-secret';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    // Habilitar rawBody para las firmas
    (app as any).set('rawBody', true);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('POST /orders/webhook/payment', () => {
    const payload = {
      eventType: 'QR_PAYMENT_COMPLETED',
      transactionId: 'ORD-TEST-123',
      status: 'EXITO',
      bankReference: 'REF12345',
    };

    it('should reject if X-Signature header is missing', () => {
      return request(app.getHttpServer())
        .post('/orders/webhook/payment')
        .send(payload)
        .expect(401);
    });

    it('should reject if X-Signature header is invalid', () => {
      return request(app.getHttpServer())
        .post('/orders/webhook/payment')
        .set('x-signature', 'invalid-signature')
        .send(payload)
        .expect(401);
    });

    it('should accept if X-Signature header is valid', () => {
      // Necesitamos serializar tal como lo haría express
      const rawPayload = JSON.stringify(payload);
      const signature = crypto.createHmac('sha256', process.env.WEBHOOK_SECRET!)
                              .update(rawPayload)
                              .digest('base64');

      return request(app.getHttpServer())
        .post('/orders/webhook/payment')
        .set('content-type', 'application/json')
        .set('x-signature', signature)
        .send(payload)
        .expect(200);
    });
  });
});
