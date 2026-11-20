import { Test, TestingModule } from '@nestjs/testing';
import { CategoriesController } from './categories.controller';
import { CategoriesService } from './categories.service';

describe('CategoriesController', () => {
  let controller: CategoriesController;
  let service: CategoriesService;

  const mockCategoriesService = {
    createCategory: jest.fn(),
    createSubcategory: jest.fn(),
    findAll: jest.fn(),
    updateCategory: jest.fn(),
    deleteCategory: jest.fn(),
    updateSubcategory: jest.fn(),
    deleteSubcategory: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [CategoriesController],
      providers: [
        {
          provide: CategoriesService,
          useValue: mockCategoriesService,
        },
      ],
    }).compile();

    controller = module.get<CategoriesController>(CategoriesController);
    service = module.get<CategoriesService>(CategoriesService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should call createCategory', async () => {
    const dto = { name: 'Test' };
    await controller.createCategory(dto);
    expect(service.createCategory).toHaveBeenCalledWith(dto);
  });

  it('should call updateCategory', async () => {
    const dto = { name: 'Test' };
    await controller.updateCategory('1', dto);
    expect(service.updateCategory).toHaveBeenCalledWith('1', dto);
  });

  it('should call deleteCategory', async () => {
    await controller.deleteCategory('1');
    expect(service.deleteCategory).toHaveBeenCalledWith('1');
  });

  it('should call createSubcategory', async () => {
    const dto = { name: 'SubTest' };
    await controller.createSubcategory('1', dto);
    expect(service.createSubcategory).toHaveBeenCalledWith('1', dto);
  });

  it('should call updateSubcategory', async () => {
    const dto = { name: 'SubTest' };
    await controller.updateSubcategory('1', dto);
    expect(service.updateSubcategory).toHaveBeenCalledWith('1', dto);
  });

  it('should call deleteSubcategory', async () => {
    await controller.deleteSubcategory('1');
    expect(service.deleteSubcategory).toHaveBeenCalledWith('1');
  });

  it('should call findAll', async () => {
    await controller.findAll();
    expect(service.findAll).toHaveBeenCalled();
  });
});
