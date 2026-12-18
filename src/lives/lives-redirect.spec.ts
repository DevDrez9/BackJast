import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { LivesController } from './lives.controller';
import { LivesService } from './lives.service';
import { GiftsService } from './gifts.service';
import { GiftPayoutsService } from './gift-payouts.service';
import { LiveProgrammingService } from './live-programming.service';

describe('GET /lives/:id', () => {
  const id = '12345678-1234-4234-8234-123456789abc';
  let app: INestApplication;
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [LivesController],
      providers: [
        { provide: LivesService, useValue: { detail: async () => ({ id }) } },
        ...[GiftsService, GiftPayoutsService, LiveProgrammingService].map(provide => ({ provide, useValue: {} })),
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(() => app.close());

  it.each([
    ['text/html', 'Mozilla/5.0'],
    ['text/html,application/xhtml+xml,*/*;q=0.8', 'Mozilla/5.0'],
    ['*/*', 'WhatsApp/2.0'],
  ])('redirects %s from %s', (accept, agent) =>
    request(app.getHttpServer()).get('/lives/' + id)
      .set('Accept', accept).set('User-Agent', agent).expect(302).expect('Location', '/l/' + id));

  it.each(['application/json', 'text/html;q=0.5, application/json', '*/*'])('returns JSON for Dio with %s', accept =>
    request(app.getHttpServer()).get('/lives/' + id)
      .set('Accept', accept).set('User-Agent', 'Dart/3 (dart:io)').expect(200, { id }));

  it('validates UUID before redirecting', () =>
    request(app.getHttpServer()).get('/lives/invalid').set('Accept', 'text/html').expect(400));
});
