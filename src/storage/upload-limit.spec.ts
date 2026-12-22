import { Test } from '@nestjs/testing';
import request from 'supertest';
import { StorageController } from './storage.controller';
import { StorageService } from './storage.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';

it('acepta diez archivos en el multipart y rechaza el undécimo', async () => {
  const uploadMultipleFiles = jest.fn(async (files: Express.Multer.File[]) => files.map((f) => f.originalname));
  const module = await Test.createTestingModule({
    controllers: [StorageController],
    providers: [{ provide: StorageService, useValue: { uploadMultipleFiles } }],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue({ canActivate: () => true })
    .compile();
  const app = module.createNestApplication();
  await app.init();
  try {
    const send = (n: number) => {
      const req = request(app.getHttpServer()).post('/storage/upload-multiple').field('context', 'products');
      for (let i = 0; i < n; i++) req.attach('files', Buffer.from('a'), i + '.jpg');
      return req;
    };
    const res = await send(10).expect(201);
    expect(res.body.urls).toEqual(Array.from({ length: 10 }, (_, i) => i + '.jpg'));
    await send(11).expect(400);
    expect(uploadMultipleFiles).toHaveBeenCalledTimes(1);
  } finally {
    await app.close();
  }
});
