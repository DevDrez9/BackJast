import { Test, TestingModule } from '@nestjs/testing';
import { OffersService } from './offers.service';
import { PrismaService } from '../prisma/prisma.service';
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

describe('OffersService', () => {
  let service: OffersService;
  let prisma: any;

  beforeEach(async () => {
    const prismaMock = {
      offer: { create: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
      sellerProfile: { findUnique: jest.fn() },
      product: { findUnique: jest.fn() },
      $transaction: jest.fn().mockImplementation(async (cb: any) => cb(prismaMock))
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OffersService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();

    service = module.get<OffersService>(OffersService);
    prisma = module.get<PrismaService>(PrismaService);
  });

  describe('computeEffectivePrice', () => {
    it('should compute percentage discount correctly', () => {
      const price = service.computeEffectivePrice({ price: new Prisma.Decimal(100) }, { discountType: 'PERCENTAGE', discountValue: new Prisma.Decimal(20) });
      expect(price).toBe(80);
    });

    it('should compute fixed amount discount correctly', () => {
      const price = service.computeEffectivePrice({ price: new Prisma.Decimal(100) }, { discountType: 'FIXED_AMOUNT', discountValue: new Prisma.Decimal(30) });
      expect(price).toBe(70);
    });
  });

  describe('registerOfferSale', () => {
    it('should fail if salesLimit is exceeded', async () => {
      prisma.offer.findUnique.mockResolvedValue({ id: 'off1', status: 'ACTIVE', salesLimit: 5, unitsSold: 5 });
      await expect(service.registerOfferSale('off1', 1)).rejects.toThrow(BadRequestException);
    });

    it('should mark SOLD_OUT if exactly at limit', async () => {
      prisma.offer.findUnique.mockResolvedValue({ id: 'off1', status: 'ACTIVE', salesLimit: 5, unitsSold: 4 });
      await service.registerOfferSale('off1', 1);
      expect(prisma.offer.update).toHaveBeenCalledWith({ where: { id: 'off1' }, data: { unitsSold: 5, status: 'SOLD_OUT' } });
    });
  });
});
