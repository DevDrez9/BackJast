import { Test, TestingModule } from '@nestjs/testing';
import { ReviewsController } from './reviews.controller';
import { ReviewsService } from './reviews.service';

describe('ReviewsController', () => {
  let controller: ReviewsController;
  let service: ReviewsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ReviewsController],
      providers: [
        {
          provide: ReviewsService,
          useValue: {
            createReview: jest.fn(),
            getProductReviews: jest.fn(),
            getSellerReviews: jest.fn(),
            getMyReviews: jest.fn(),
            updateReview: jest.fn(),
            removeOwnReview: jest.fn(),
            replyToReview: jest.fn(),
            adminHideReview: jest.fn(),
          },
        },
      ],
    }).compile();

    controller = module.get<ReviewsController>(ReviewsController);
    service = module.get<ReviewsService>(ReviewsService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should call createReview on service', () => {
    controller.createReview('order1', { userId: 'user1' }, { rating: 5 } as any);
    expect(service.createReview).toHaveBeenCalledWith('order1', 'user1', { rating: 5 });
  });

  it('should call getProductReviews on service with pagination por defecto', () => {
    controller.getProductReviews('prod1', undefined, undefined);
    expect(service.getProductReviews).toHaveBeenCalledWith('prod1', 1, 20, undefined);
  });

  it('should call getProductReviews on service parseando la paginación dada', () => {
    controller.getProductReviews('prod1', '2', '10');
    expect(service.getProductReviews).toHaveBeenCalledWith('prod1', 2, 10, undefined);
  });

  it('should call getSellerReviews on service', () => {
    controller.getSellerReviews('seller1', '1', '20');
    expect(service.getSellerReviews).toHaveBeenCalledWith('seller1', 1, 20, undefined);
  });

  it('should call getMyReviews on service', () => {
    controller.getMyReviews({ userId: 'user1' });
    expect(service.getMyReviews).toHaveBeenCalledWith('user1');
  });

  it('should call updateReview on service', () => {
    controller.updateReview('review1', { userId: 'user1' }, { rating: 4 } as any);
    expect(service.updateReview).toHaveBeenCalledWith('review1', 'user1', { rating: 4 });
  });

  it('should call removeOwnReview on service', () => {
    controller.removeMyReview('review1', { userId: 'user1' });
    expect(service.removeOwnReview).toHaveBeenCalledWith('review1', 'user1');
  });

  it('should call replyToReview on service', () => {
    controller.replyToReview('review1', { userId: 'sellerUser1' }, { reply: 'Gracias!' } as any);
    expect(service.replyToReview).toHaveBeenCalledWith('review1', 'sellerUser1', { reply: 'Gracias!' });
  });

  it('should call adminHideReview on service', () => {
    controller.hideReview('review1');
    expect(service.adminHideReview).toHaveBeenCalledWith('review1');
  });
});
