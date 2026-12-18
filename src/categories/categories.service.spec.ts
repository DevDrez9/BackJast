import { Test, TestingModule } from '@nestjs/testing';
import { CategoriesService } from './categories.service';
import { PrismaService } from '../prisma/prisma.service';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { StorageService } from '../storage/storage.service';

describe('CategoriesService', () => {
  let service: CategoriesService;
  let prismaService: PrismaService;
  let storageService: any;
  let cacheManager: any;

  it.each([false, true])('getMeasurementFields con ajuste %s conserva los campos permitidos', async (enabled) => {
    const fields = ['largo', 'largo_espalda'];
    Object.assign(prismaService, { appSetting: { findUnique: jest.fn().mockResolvedValue({ value: enabled }) } });
    (prismaService.subcategory.findUnique as jest.Mock).mockResolvedValue({
      id: 'sub1', categoryId: 'cat1', measurementFields: fields, category: { requiresMeasurements: true },
    });
    expect(await service.getMeasurementFields('sub1')).toMatchObject({
      requiresMeasurements: enabled,
      required: enabled ? fields : [],
      allowed: expect.arrayContaining([...fields, 'ancho']),
    });
  });

  beforeEach(async () => {
    storageService = { deleteFile: jest.fn().mockResolvedValue(true) };
    cacheManager = { del: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CategoriesService,
        {
          provide: PrismaService,
          useValue: {
            category: { findUnique: jest.fn(), create: jest.fn(), findMany: jest.fn(), update: jest.fn() },
            subcategory: { create: jest.fn(), update: jest.fn(), findUnique: jest.fn() },
            product: { findFirst: jest.fn() },
            sellerProfile: { findFirst: jest.fn() },
          },
        },
        { provide: 'CACHE_MANAGER', useValue: cacheManager },
        { provide: StorageService, useValue: storageService },
      ],
    }).compile();

    service = module.get<CategoriesService>(CategoriesService);
    prismaService = module.get<PrismaService>(PrismaService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('createCategory', () => {
    it('should throw ConflictException if category exists', async () => {
      jest.spyOn(prismaService.category, 'findUnique').mockResolvedValue({ id: '1', name: 'Test' } as any);
      await expect(service.createCategory({ name: 'Test' })).rejects.toThrow(ConflictException);
    });

    it('should create category successfully', async () => {
      jest.spyOn(prismaService.category, 'findUnique').mockResolvedValue(null);
      jest.spyOn(prismaService.category, 'create').mockResolvedValue({ id: '1', name: 'Test' } as any);
      const res = await service.createCategory({ name: 'Test' });
      expect(res).toEqual({ id: '1', name: 'Test' });
    });
  });

  describe('updateCategory', () => {
    it('should throw NotFoundException if category not found', async () => {
      jest.spyOn(prismaService.category, 'findUnique').mockResolvedValue(null);
      await expect(service.updateCategory('1', { name: 'Test' })).rejects.toThrow(NotFoundException);
    });

    it('should update category', async () => {
      jest.spyOn(prismaService.category, 'findUnique').mockResolvedValue({ id: '1' } as any);
      jest.spyOn(prismaService.category, 'update').mockResolvedValue({ id: '1', name: 'Test' } as any);
      const res = await service.updateCategory('1', { name: 'Test' });
      expect(res).toEqual({ id: '1', name: 'Test' });
    });

    it('should throw ConflictException if category exists (P2002)', async () => {
      jest.spyOn(prismaService.category, 'findUnique').mockResolvedValue({ id: '1' } as any);
      jest.spyOn(prismaService.category, 'update').mockRejectedValue({ code: 'P2002' });
      await expect(service.updateCategory('1', { name: 'Test' })).rejects.toThrow(ConflictException);
    });
  });

  describe('deleteCategory', () => {
    it('should throw NotFoundException if category not found', async () => {
      jest.spyOn(prismaService.category, 'findUnique').mockResolvedValue(null);
      await expect(service.deleteCategory('1')).rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException if active products exist', async () => {
      jest.spyOn(prismaService.category, 'findUnique').mockResolvedValue({ id: '1' } as any);
      jest.spyOn(prismaService.product, 'findFirst').mockResolvedValue({ id: 'prod1' } as any);
      await expect(service.deleteCategory('1')).rejects.toThrow(ConflictException);
    });

    it('should soft delete category', async () => {
      jest.spyOn(prismaService.category, 'findUnique').mockResolvedValue({ id: '1' } as any);
      jest.spyOn(prismaService.product, 'findFirst').mockResolvedValue(null);
      jest.spyOn(prismaService.category, 'update').mockResolvedValue({ id: '1', deletedAt: new Date() } as any);
      const res = await service.deleteCategory('1');
      expect(res.deletedAt).toBeDefined();
    });
  });

  describe('updateSubcategory', () => {
    it('should throw NotFoundException if subcategory not found', async () => {
      jest.spyOn(prismaService.subcategory, 'findUnique').mockResolvedValue(null);
      await expect(service.updateSubcategory('1', { name: 'Test' })).rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException if subcategory already exists (P2002)', async () => {
      jest.spyOn(prismaService.subcategory, 'findUnique').mockResolvedValue({ id: '1' } as any);
      jest.spyOn(prismaService.subcategory, 'update').mockRejectedValue({ code: 'P2002' });
      await expect(service.updateSubcategory('1', { name: 'Test' })).rejects.toThrow(ConflictException);
    });

    it('should throw NotFoundException if category padre does not exist (P2003)', async () => {
      jest.spyOn(prismaService.subcategory, 'findUnique').mockResolvedValue({ id: '1' } as any);
      jest.spyOn(prismaService.subcategory, 'update').mockRejectedValue({ code: 'P2003' });
      await expect(service.updateSubcategory('1', { name: 'Test' })).rejects.toThrow(NotFoundException);
    });

    it('should update subcategory', async () => {
      jest.spyOn(prismaService.subcategory, 'findUnique').mockResolvedValue({ id: '1' } as any);
      jest.spyOn(prismaService.subcategory, 'update').mockResolvedValue({ id: '1', name: 'Test' } as any);
      const res = await service.updateSubcategory('1', { name: 'Test' });
      expect(res).toEqual({ id: '1', name: 'Test' });
    });
  });

  describe('deleteSubcategory', () => {
    it('should throw NotFoundException if subcategory not found', async () => {
      jest.spyOn(prismaService.subcategory, 'findUnique').mockResolvedValue(null);
      await expect(service.deleteSubcategory('1')).rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException if active products exist', async () => {
      jest.spyOn(prismaService.subcategory, 'findUnique').mockResolvedValue({ id: '1' } as any);
      jest.spyOn(prismaService.product, 'findFirst').mockResolvedValue({ id: 'prod1' } as any);
      await expect(service.deleteSubcategory('1')).rejects.toThrow(ConflictException);
    });

    it('should soft delete subcategory', async () => {
      jest.spyOn(prismaService.subcategory, 'findUnique').mockResolvedValue({ id: '1' } as any);
      jest.spyOn(prismaService.product, 'findFirst').mockResolvedValue(null);
      jest.spyOn(prismaService.subcategory, 'update').mockResolvedValue({ id: '1', deletedAt: new Date() } as any);
      const res = await service.deleteSubcategory('1');
      expect(res.deletedAt).toBeDefined();
    });
  });

  describe('createSubcategory', () => {
    it('should throw ConflictException if subcategory already exists (P2002)', async () => {
      jest.spyOn(prismaService.subcategory, 'create').mockRejectedValue({ code: 'P2002' });
      await expect(service.createSubcategory('cat1', { name: 'SubTest' })).rejects.toThrow(ConflictException);
    });

    it('should throw NotFoundException if category does not exist (P2003)', async () => {
      jest.spyOn(prismaService.subcategory, 'create').mockRejectedValue({ code: 'P2003' });
      await expect(service.createSubcategory('cat1', { name: 'SubTest' })).rejects.toThrow(NotFoundException);
    });

    it('should create subcategory successfully', async () => {
      jest.spyOn(prismaService.subcategory, 'create').mockResolvedValue({ id: 'sub1', name: 'SubTest', categoryId: 'cat1' } as any);
      const res = await service.createSubcategory('cat1', { name: 'SubTest' });
      expect(res).toEqual({ id: 'sub1', name: 'SubTest', categoryId: 'cat1' });
    });
  });

  describe('findAll', () => {
    it('should return categories with subcategories', async () => {
      jest.spyOn(prismaService.category, 'findMany').mockResolvedValue([{ id: '1', name: 'Cat1' }] as any);
      const res = await service.findAll();
      expect(res).toEqual([{ id: '1', name: 'Cat1' }]);
    });
  });
});
