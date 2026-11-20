import { StorageService } from './storage.service';

describe('StorageService.toPublicUrl', () => {
  const env = { ...process.env };
  afterEach(() => (process.env = { ...env }));
  const svc = new StorageService({} as any, { get: () => undefined } as any);

  it('sin STORAGE_PUBLIC_URL devuelve la URL tal cual', () => {
    delete process.env.STORAGE_PUBLIC_URL;
    expect(svc.toPublicUrl('http://localhost:3003/uploads/products/a.webp')).toBe('http://localhost:3003/uploads/products/a.webp');
  });

  it('con STORAGE_PUBLIC_URL reescribe la dirección interna a la pública', () => {
    process.env.STORAGE_PUBLIC_URL = 'https://archivos.jota.bo/';
    expect(svc.toPublicUrl('http://localhost:3003/uploads/products/a.webp')).toBe('https://archivos.jota.bo/uploads/products/a.webp');
    expect(svc.toPublicUrl('https://otro/sin-uploads.png')).toBe('https://otro/sin-uploads.png');
  });
});
