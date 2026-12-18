import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ProductsService } from './products.service';

describe('ProductsService.adminSetStatus (moderación)', () => {
  let prisma: any;
  let cache: any;
  let notifications: any;
  let service: ProductsService;
  const seller = (over: any = {}) => ({ id: 's1', userId: 'sellerUser', kycStatus: 'APPROVED', accountNumber: 'enc', deletedAt: null, plan: { activeProductsLimit: 20 }, ...over });
  const product = (over: any = {}) => ({ id: 'p1', title: 'Polera', status: 'ACTIVE', deletedAt: null, publishedAt: new Date(), seller: seller(), ...over });

  beforeEach(() => {
    prisma = {
      product: {
        findUnique: jest.fn().mockResolvedValue(product()),
        update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'p1', ...data })),
        count: jest.fn().mockResolvedValue(0),
      },
      cartItem: { deleteMany: jest.fn() },
    };
    prisma.$transaction = jest.fn((cb: any) => cb(prisma));
    cache = { del: jest.fn() };
    notifications = { createNotification: jest.fn() };
    service = new ProductsService(prisma, {} as any, cache, notifications);
  });

  it('BANNED: lo saca de los carritos, avisa a la tienda con el motivo', async () => {
    const res: any = await service.adminSetStatus('p1', 'BANNED', 'Fotos con <i>número</i> de contacto');
    expect(prisma.cartItem.deleteMany).toHaveBeenCalledWith({ where: { productId: 'p1' } });
    expect(res.status).toBe('BANNED');
    expect(res.moderationReason).toBe('Fotos con número de contacto');
    expect(notifications.createNotification).toHaveBeenCalledWith('sellerUser', 'Publicación dada de baja', expect.stringContaining('Fotos con número de contacto'), 'SYSTEM', '/products/p1');
    expect(cache.del).toHaveBeenCalledWith('/products/p1');
  });

  it('BANNED dos veces: 400; inexistente: 404', async () => {
    prisma.product.findUnique.mockResolvedValue(product({ status: 'BANNED' }));
    await expect(service.adminSetStatus('p1', 'BANNED', 'motivo x')).rejects.toThrow(BadRequestException);
    prisma.product.findUnique.mockResolvedValue(null);
    await expect(service.adminSetStatus('p1', 'BANNED', 'motivo x')).rejects.toThrow(NotFoundException);
  });

  it('ACTIVE solo desde BANNED', async () => {
    await expect(service.adminSetStatus('p1', 'ACTIVE', 'motivo x')).rejects.toThrow('Solo se puede restituir un producto bajado por la plataforma');
  });

  it('restituir con la tienda en regla: ACTIVE', async () => {
    prisma.product.findUnique.mockResolvedValue(product({ status: 'BANNED' }));
    const res: any = await service.adminSetStatus('p1', 'ACTIVE', 'Revisado, todo en orden');
    expect(res.status).toBe('ACTIVE');
  });

  it('restituir sin cupo en el plan o sin KYC obligatorio: queda PAUSED (no se salta el plan)', async () => {
    prisma.product.findUnique.mockResolvedValue(product({ status: 'BANNED', seller: seller({ plan: { activeProductsLimit: 2 } }) }));
    prisma.product.count.mockResolvedValue(2);
    let res: any = await service.adminSetStatus('p1', 'ACTIVE', 'Revisado');
    expect(res.status).toBe('PAUSED');
    prisma.product.findUnique.mockResolvedValue(product({ status: 'BANNED', seller: seller({ kycStatus: 'PENDING' }) }));
    prisma.appSetting = { findUnique: jest.fn().mockResolvedValueOnce({ value: false }).mockResolvedValueOnce({ value: true }) };
    res = await service.adminSetStatus('p1', 'ACTIVE', 'Revisado');
    expect(res.status).toBe('ACTIVE');
    res = await service.adminSetStatus('p1', 'ACTIVE', 'Revisado');
    expect(res.status).toBe('PAUSED');
    expect(notifications.createNotification).toHaveBeenLastCalledWith('sellerUser', 'Publicación restituida', expect.stringContaining('quedó pausado'), 'SYSTEM', '/products/p1');
  });
});
