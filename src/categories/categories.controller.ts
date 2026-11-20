import { Controller, Get, Post, Patch, Delete, Body, Param, UseGuards, UseInterceptors } from '@nestjs/common';
import { CategoriesService } from './categories.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { CreateSubcategoryDto } from './dto/create-subcategory.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { UpdateSubcategoryDto } from './dto/update-subcategory.dto';
import { ApiTags, ApiOkResponse, ApiCreatedResponse } from '@nestjs/swagger';
import {
  ApiEndpoint,
  MeasurementFieldsDto,
  CategoryEntity,
  CategoryWithSubcategoriesDto,
  PublicCategoryWithSubcategoriesDto,
  SubcategoryEntity,
} from '../swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '@prisma/client';

import { CacheInterceptor, CacheKey, CacheTTL } from '@nestjs/cache-manager';

@ApiTags('Categories')
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Get()
  @UseInterceptors(CacheInterceptor)
  @CacheKey('categories_all')
  @CacheTTL(3600000) // 1 hora
  @ApiEndpoint({
    summary: 'Listar categorías con sus subcategorías',
    description: 'Solo devuelve categorías y subcategorías no eliminadas. Respuesta cacheada 1 hora (se invalida al crear/editar/eliminar).',
  })
  @ApiOkResponse({ type: [PublicCategoryWithSubcategoriesDto] })
  findAll() {
    return this.categoriesService.findAll();
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiEndpoint({
    summary: 'Crear categoría',
    description: 'Para la imagen: subirla antes con `POST /storage/upload` (context=categories) y mandar la URL.',
    auth: ['ADMIN'],
    validation: true,
    errors: { 409: 'La categoría ya existe' },
  })
  @ApiCreatedResponse({ type: CategoryEntity })
  createCategory(@Body() createCategoryDto: CreateCategoryDto) {
    return this.categoriesService.createCategory(createCategoryDto);
  }

  @Post(':id/subcategories')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiEndpoint({
    summary: 'Crear subcategoría dentro de una categoría',
    auth: ['ADMIN'],
    validation: true,
    errors: { 404: 'Categoría padre no encontrada', 409: 'La subcategoría ya existe en esta categoría' },
  })
  @ApiCreatedResponse({ type: SubcategoryEntity })
  createSubcategory(
    @Param('id') id: string,
    @Body() createSubcategoryDto: CreateSubcategoryDto,
  ) {
    return this.categoriesService.createSubcategory(id, createSubcategoryDto);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiEndpoint({
    summary: 'Editar categoría (nombre y/o imagen)',
    description: 'Si cambia imageUrl, la imagen anterior se borra del storage.',
    auth: ['ADMIN'],
    validation: true,
    errors: { 404: 'Categoría no encontrada', 409: 'La categoría ya existe' },
  })
  @ApiOkResponse({ type: CategoryEntity })
  updateCategory(@Param('id') id: string, @Body() updateCategoryDto: UpdateCategoryDto) {
    return this.categoriesService.updateCategory(id, updateCategoryDto);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiEndpoint({
    summary: 'Eliminar categoría (soft delete)',
    description: 'Bloqueado si tiene productos ACTIVE en sus subcategorías o tiendas asociadas. Devuelve la categoría con deletedAt seteado.',
    auth: ['ADMIN'],
    errors: {
      404: 'Categoría no encontrada',
      409: ['No se puede eliminar la categoría porque tiene productos activos.', 'No se puede eliminar la categoría porque hay tiendas asociadas a ella.'],
    },
  })
  @ApiOkResponse({ type: CategoryEntity })
  deleteCategory(@Param('id') id: string) {
    return this.categoriesService.deleteCategory(id);
  }

  @Get('subcategories/:id/measurement-fields')
  @ApiEndpoint({
    summary: 'Medidas de ropa que pide una subcategoría',
    description:
      '`required` = medidas obligatorias por talla (si la categoría requiere medidas), `allowed` = todas las aceptadas. ' +
      'Úsalo para armar el formulario de `measurements` al crear un producto.',
    errors: { 404: 'Subcategoría no encontrada' },
  })
  @ApiOkResponse({ type: MeasurementFieldsDto })
  getMeasurementFields(@Param('id') id: string) {
    return this.categoriesService.getMeasurementFields(id);
  }

  @Patch('subcategories/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiEndpoint({
    summary: 'Editar subcategoría (nombre, imagen y/o medidas requeridas)',
    auth: ['ADMIN'],
    validation: true,
    errors: { 404: 'Subcategoría no encontrada', 409: 'El nombre ya existe en esta categoría' },
  })
  @ApiOkResponse({ type: SubcategoryEntity })
  updateSubcategory(@Param('id') id: string, @Body() updateSubcategoryDto: UpdateSubcategoryDto) {
    return this.categoriesService.updateSubcategory(id, updateSubcategoryDto);
  }

  @Delete('subcategories/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiEndpoint({
    summary: 'Eliminar subcategoría (soft delete)',
    auth: ['ADMIN'],
    errors: {
      404: 'Subcategoría no encontrada',
      409: ['No se puede eliminar la subcategoría porque tiene productos activos.', 'No se puede eliminar la subcategoría porque hay tiendas asociadas a ella.'],
    },
  })
  @ApiOkResponse({ type: SubcategoryEntity })
  deleteSubcategory(@Param('id') id: string) {
    return this.categoriesService.deleteSubcategory(id);
  }
}
