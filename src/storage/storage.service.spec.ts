import { Test, TestingModule } from '@nestjs/testing';
import { StorageService } from './storage.service';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { of, throwError } from 'rxjs';
import { validate } from 'class-validator';
import { UploadContextDto } from './dto/upload-context.dto';

describe('StorageService', () => {
  let service: StorageService;
  const http = { post: jest.fn(), get: jest.fn(), delete: jest.fn() };
  const headers = { 'x-api-key': 'mock-val' };
  const ref = 'private://identity/front.webp';
  const signed = { url: 'https://cdn.example/uploads/identity/front.webp?signature=abc', expiresAt: '2026-11-24T21:00:00Z' };
  const originalPublicUrl = process.env.STORAGE_PUBLIC_URL;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StorageService,
        { provide: ConfigService, useValue: { get: (key: string) => key === 'STORAGE_SERVICE_URL' ? 'http://storage' : 'mock-val' } },
        { provide: HttpService, useValue: http },
      ],
    }).compile();

    service = module.get<StorageService>(StorageService);
  });

  afterEach(() => {
    if (originalPublicUrl === undefined) delete process.env.STORAGE_PUBLIC_URL;
    else process.env.STORAGE_PUBLIC_URL = originalPublicUrl;
  });

  it('signs a file ID with an explicit TTL', async () => {
    http.post.mockReturnValue(of({ data: signed }));
    await expect(service.signedUrl('identity/front.webp', 60)).resolves.toEqual(signed);
    expect(http.post).toHaveBeenCalledWith('http://storage/storage/signed-url', { fileId: 'identity/front.webp', expiresInSec: 60 }, { headers });
  });

  it('signs admin media on each read and preserves legacy URLs and nulls', async () => {
    http.post.mockReturnValueOnce(of({ data: signed })).mockReturnValueOnce(of({ data: { ...signed, url: 'https://cdn.example/fresh' } }));
    await expect(service.adminMediaUrl(ref)).resolves.toBe(signed.url);
    await expect(service.adminMediaUrl(ref)).resolves.toBe('https://cdn.example/fresh');
    await expect(service.adminMediaUrl('https://cdn.example/legacy.webp')).resolves.toBe('https://cdn.example/legacy.webp');
    await expect(service.adminMediaUrl(null)).resolves.toBeNull();
    expect(http.post).toHaveBeenCalledTimes(2);
    expect(http.post).toHaveBeenCalledWith('http://storage/storage/signed-url', { url: ref, expiresInSec: 600 }, { headers });
  });

  it('downloads private media using the signed URL without the service key', async () => {
    http.post.mockReturnValue(of({ data: signed }));
    const buffer = Buffer.from('image');
    http.get.mockReturnValue(of({ data: buffer, headers: { 'content-type': 'image/webp' } }));
    await expect(service.readFile(ref)).resolves.toEqual({ buffer, mimetype: 'image/webp' });
    expect(http.post).toHaveBeenCalledWith('http://storage/storage/signed-url', { url: ref }, { headers });
    expect(http.get).toHaveBeenCalledWith(signed.url, {
      responseType: 'arraybuffer', timeout: 60_000, maxContentLength: 10 * 1024 * 1024,
    });
  });

  it('fails the read if signing fails', async () => {
    http.post.mockReturnValue(throwError(() => new Error('Unauthorized')));
    await expect(service.readFile(ref)).rejects.toMatchObject({ status: 503 });
    expect(http.get).not.toHaveBeenCalled();
  });

  it('keeps legacy local and public HTTP downloads working', async () => {
    http.get.mockReturnValue(of({ data: Buffer.from('image'), headers: {} }));
    await service.readFile('http://cdn.example/uploads/products/one.webp');
    expect(http.get).toHaveBeenLastCalledWith('http://storage/uploads/products/one.webp', expect.objectContaining({ headers, maxRedirects: 0 }));
    await service.readFile('https://cdn.example/products/one.webp');
    expect(http.get).toHaveBeenLastCalledWith('https://cdn.example/products/one.webp', expect.not.objectContaining({ headers }));
    expect(http.post).not.toHaveBeenCalled();
  });

  it.each([
    [ref, 'identity/front.webp'],
    ['http://storage/uploads/products/one.webp', 'products/one.webp'],
    ['https://cdn.example/media/products/my%20photo.webp?version=2', 'products/my photo.webp'],
    ['https://cdn.example/media/uploads/products/one.webp', 'products/one.webp'],
  ])('deletes %s using its file ID', async (url, fileId) => {
    process.env.STORAGE_PUBLIC_URL = 'https://cdn.example/media/';
    http.delete.mockReturnValue(of({}));
    await service.deleteFile(url);
    expect(http.delete).toHaveBeenCalledWith('http://storage/storage/delete', { headers, data: { fileId } });
  });

  it.each(['private://', 'invalid', 'https://other.example/media/products/one.webp', 'https://cdn.example/media-other/products/one.webp'])('skips unknown or empty deletion targets (%s)', async (url) => {
    process.env.STORAGE_PUBLIC_URL = 'https://cdn.example/media/';
    await service.deleteFile(url);
    expect(http.delete).not.toHaveBeenCalled();
  });

  it('preserves a private upload response even with a public base configured', async () => {
    process.env.STORAGE_PUBLIC_URL = 'https://cdn.example';
    const url = 'private://identity/uploads/front.webp';
    const file = { originalname: 'front.webp', mimetype: 'image/webp', buffer: Buffer.from('image') } as Express.Multer.File;
    http.post.mockReturnValueOnce(of({ data: { url } })).mockReturnValueOnce(of({ data: [{ url }] }));
    await expect(service.uploadFile(file, 'identity')).resolves.toBe(url);
    await expect(service.uploadMultipleFiles([file], 'identity')).resolves.toEqual([url]);
  });

  it.each(['kyc', 'identity', 'documents'])('rejects private context %s on generic uploads', async (context) => {
    await expect(validate(Object.assign(new UploadContextDto(), { context }))).resolves.toEqual([
      expect.objectContaining({ property: 'context', constraints: expect.objectContaining({ isIn: expect.any(String) }) }),
    ]);
  });
});
