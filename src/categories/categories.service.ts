import { PUBLIC_CATEGORY_SELECT, PUBLIC_SUBCATEGORY_SELECT } from './category-select';
import { Injectable, ConflictException, NotFoundException, Inject, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { Cache } from 'cache-manager';
import { CreateCategoryDto } from './dto/create-category.dto';
import { CreateSubcategoryDto } from './dto/create-subcategory.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { UpdateSubcategoryDto } from './dto/update-subcategory.dto';

import { StorageService } from '../storage/storage.service';
import { isProductMeasurementsRequired } from '../config/app-settings';
import { COMMON_MEASUREMENT_FIELDS, DEFAULT_REQUIRED_FIELDS, measurementsRequired } from '../products/validators/measurements.validator';

@Injectable()
export class CategoriesService {
  private readonly logger = new Logger(CategoriesService.name);

  constructor(
    private prisma: PrismaService,
    @Inject('CACHE_MANAGER') private cacheManager: Cache,
    private storageService: StorageService
  ) {}

  async createCategory(dto: CreateCategoryDto) {
    const existing = await this.prisma.category.findUnique({ where: { name: dto.name } });
    if (existing) throw new ConflictException('La categoría ya existe');
    
    const category = await this.prisma.category.create({
      data: { name: dto.name, imageUrl: dto.imageUrl, requiresMeasurements: dto.requiresMeasurements ?? false },
    });
    await this.cacheManager.del('categories_all');
    return category;
  }

  async createSubcategory(categoryId: string, dto: CreateSubcategoryDto) {
    try {
      const subcategory = await this.prisma.subcategory.create({
        data: {
          name: dto.name,
          imageUrl: dto.imageUrl,
          measurementFields: dto.measurementFields ?? [],
          categoryId,
        }
      });
      await this.cacheManager.del('categories_all');
      return subcategory;
    } catch (error) {
      if (error.code === 'P2002') {
        throw new ConflictException('La subcategoría ya existe en esta categoría');
      }
      if (error.code === 'P2003') {
        throw new NotFoundException('Categoría padre no encontrada');
      }
      throw error;
    }
  }

  /** Catálogo público: sin fechas internas (createdAt/updatedAt/deletedAt). */
  async findAll() {
    return this.prisma.category.findMany({
      where: { deletedAt: null },
      select: {
        ...PUBLIC_CATEGORY_SELECT,
        subcategories: {
          where: { deletedAt: null },
          select: PUBLIC_SUBCATEGORY_SELECT,
        },
      },
    });
  }

  async updateCategory(id: string, dto: UpdateCategoryDto) {
    const existing = await this.prisma.category.findUnique({ where: { id, deletedAt: null } });
    if (!existing) throw new NotFoundException('Categoría no encontrada');
    
    try {
      const updated = await this.prisma.category.update({
        where: { id },
        data: dto
      });
      
      if (dto.imageUrl && existing.imageUrl && dto.imageUrl !== existing.imageUrl) {
        this.storageService.deleteFile(existing.imageUrl).catch(e => this.logger.error(`Error deleting orphaned image: ${e.message}`));
      }

      await this.cacheManager.del('categories_all');
      return updated;
    } catch (error) {
      if (error.code === 'P2002') throw new ConflictException('La categoría ya existe');
      throw error;
    }
  }

  async deleteCategory(id: string) {
    const existing = await this.prisma.category.findUnique({ where: { id, deletedAt: null } });
    if (!existing) throw new NotFoundException('Categoría no encontrada');
    
    // Al borrar categoría, verificar productos activos. (Acción 7)
    const activeProducts = await this.prisma.product.findFirst({
      where: {
        subcategory: { categoryId: id },
        status: 'ACTIVE',
        deletedAt: null
      }
    });

    if (activeProducts) {
      throw new ConflictException('No se puede eliminar la categoría porque tiene productos activos.');
    }

    const activeSellers = await this.prisma.sellerProfile.findFirst({
      where: {
        OR: [{ storeCategoryId: id }, { categoryLinks: { some: { categoryId: id } } }],
        deletedAt: null
      }
    });

    if (activeSellers) {
      throw new ConflictException('No se puede eliminar la categoría porque hay tiendas asociadas a ella.');
    }

    const deleted = await this.prisma.category.update({
      where: { id },
      data: { deletedAt: new Date() }
    });
    
    if (existing.imageUrl) {
      this.storageService.deleteFile(existing.imageUrl).catch(e => this.logger.error(`Error deleting orphaned image: ${e.message}`));
    }

    await this.cacheManager.del('categories_all');
    return deleted;
  }

  async updateSubcategory(id: string, dto: UpdateSubcategoryDto) {
    const existing = await this.prisma.subcategory.findUnique({ where: { id, deletedAt: null } });
    if (!existing) throw new NotFoundException('Subcategoría no encontrada');
    
    try {
      const updated = await this.prisma.subcategory.update({
        where: { id },
        data: dto
      });
      
      if (dto.imageUrl && existing.imageUrl && dto.imageUrl !== existing.imageUrl) {
        this.storageService.deleteFile(existing.imageUrl).catch(e => this.logger.error(`Error deleting orphaned image: ${e.message}`));
      }

      await this.cacheManager.del('categories_all');
      return updated;
    } catch (error) {
      if (error.code === 'P2002') throw new ConflictException('El nombre ya existe en esta categoría');
      if (error.code === 'P2003') throw new NotFoundException('Categoría padre no encontrada');
      throw error;
    }
  }

  async deleteSubcategory(id: string) {
    const existing = await this.prisma.subcategory.findUnique({ where: { id, deletedAt: null } });
    if (!existing) throw new NotFoundException('Subcategoría no encontrada');
    
    // Acción 7
    const activeProducts = await this.prisma.product.findFirst({
      where: {
        subcategoryId: id,
        status: 'ACTIVE',
        deletedAt: null
      }
    });

    if (activeProducts) {
      throw new ConflictException('No se puede eliminar la subcategoría porque tiene productos activos.');
    }

    const activeSellers = await this.prisma.sellerProfile.findFirst({
      where: {
        storeSubcategoryId: id,
        deletedAt: null
      }
    });

    if (activeSellers) {
      throw new ConflictException('No se puede eliminar la subcategoría porque hay tiendas asociadas a ella.');
    }

    const deleted = await this.prisma.subcategory.update({
      where: { id },
      data: { deletedAt: new Date() }
    });
    
    if (existing.imageUrl) {
      this.storageService.deleteFile(existing.imageUrl).catch(e => this.logger.error(`Error deleting orphaned image: ${e.message}`));
    }

    await this.cacheManager.del('categories_all');
    return deleted;
  }

  /** Medidas que el formulario de producto debe pedir para una subcategoría. */
  async getMeasurementFields(subcategoryId: string) {
    const sub = await this.prisma.subcategory.findUnique({ where: { id: subcategoryId }, include: { category: true } });
    if (!sub || sub.deletedAt) throw new NotFoundException('Subcategoría no encontrada');
    // Especificaciones de talla obligatorias: prendas (subcategoría con medidas) o categoría que las exige
    const mandatory = (await isProductMeasurementsRequired(this.prisma)) && measurementsRequired({
      subcategoryFields: sub.measurementFields,
      productCategoryRequires: sub.category.requiresMeasurements,
    });
    const required = mandatory ? (sub.measurementFields.length ? sub.measurementFields : DEFAULT_REQUIRED_FIELDS) : [];
    return {
      subcategoryId: sub.id,
      categoryId: sub.categoryId,
      requiresMeasurements: mandatory,
      unit: 'cm',
      required,
      allowed: [...new Set([...COMMON_MEASUREMENT_FIELDS, ...sub.measurementFields])],
    };
  }
}
