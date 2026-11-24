import { Test, TestingModule } from '@nestjs/testing';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';
import { SearchHistoryService } from '../search/search-history.service';

describe('ProductsController', () => {
  let controller: ProductsController;
  let service: ProductsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ProductsController],
      providers: [
        { provide: SearchHistoryService, useValue: { record: jest.fn() } },
        {
          provide: ProductsService,
          useValue: {
            searchProducts: jest.fn(),
            getProductById: jest.fn(),
            createProduct: jest.fn(),
            updateProduct: jest.fn(),
            deleteProduct: jest.fn(),
            reindexAllProducts: jest.fn(),
            setFeatured: jest.fn(),
          },
        },
      ],
    }).compile();

    controller = module.get<ProductsController>(ProductsController);
    service = module.get<ProductsService>(ProductsService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should call searchProducts on service', () => {
    controller.searchProducts({});
    expect(service.searchProducts).toHaveBeenCalledWith({});
  });

  it('should call getProductById on service', () => {
    controller.getProductById('1');
    expect(service.getProductById).toHaveBeenCalledWith('1', undefined);
  });

  it('should call createProduct on service', () => {
    controller.createProduct({ userId: 'u1' }, {} as any);
    expect(service.createProduct).toHaveBeenCalledWith('u1', {});
  });

  it('should call updateProduct on service', () => {
    controller.updateProduct('p1', { userId: 'u1' }, {} as any);
    expect(service.updateProduct).toHaveBeenCalledWith('u1', 'p1', {});
  });

  it('should call deleteProduct on service', () => {
    controller.deleteProduct('p1', { userId: 'u1' });
    expect(service.deleteProduct).toHaveBeenCalledWith('u1', 'p1');
  });

  it('should call reindexAllProducts on service', () => {
    controller.reindexAllProducts();
    expect(service.reindexAllProducts).toHaveBeenCalled();
  });
});
