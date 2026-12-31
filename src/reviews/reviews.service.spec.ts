import { Test, TestingModule } from '@nestjs/testing';
import { ReviewsService } from './reviews.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';

describe('ReviewsService', () => {
  let service: ReviewsService;
  let prisma: any;
  let notifications: any;

  beforeEach(async () => {
    prisma = {
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
      buyerProfile: { findUnique: jest.fn() },
      orderTicket: { findUnique: jest.fn() },
      review: {
        findUnique: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        aggregate: jest.fn(),
        update: jest.fn(),
      },
      sellerProfile: { findUnique: jest.fn() },
      product: { findUnique: jest.fn() },
    };
    notifications = { createNotification: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReviewsService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();

    service = module.get<ReviewsService>(ReviewsService);
  });

  describe('createReview', () => {
    const dto = { rating: 5, comment: 'Excelente atención. Mi número es 7000-0002 o https://wa.me/59170000002' };

    it('rechaza si el usuario no tiene perfil de comprador', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue(null);

      await expect(service.createReview('order1', 'user1', dto)).rejects.toThrow(BadRequestException);
    });

    it('rechaza si la orden no existe', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.orderTicket.findUnique.mockResolvedValue(null);

      await expect(service.createReview('order1', 'user1', dto)).rejects.toThrow(NotFoundException);
    });

    it('rechaza si el usuario no es el comprador de la orden', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.orderTicket.findUnique.mockResolvedValue({
        id: 'order1',
        buyerId: 'otro-buyer',
        paymentStatus: 'RELEASED_TO_SELLER',
        product: { sellerId: 'seller1' },
      });

      await expect(service.createReview('order1', 'user1', dto)).rejects.toThrow(BadRequestException);
    });

    it('rechaza si el pago todavía no se liberó al vendedor', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.orderTicket.findUnique.mockResolvedValue({
        id: 'order1',
        buyerId: 'buyer1',
        paymentStatus: 'HELD_IN_ESCROW',
        product: { sellerId: 'seller1' },
      });

      await expect(service.createReview('order1', 'user1', dto)).rejects.toThrow(BadRequestException);
    });

    it('rechaza si ya existe una reseña para esa orden', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.orderTicket.findUnique.mockResolvedValue({
        id: 'order1',
        buyerId: 'buyer1',
        paymentStatus: 'RELEASED_TO_SELLER',
        product: { sellerId: 'seller1' },
      });
      prisma.review.findUnique.mockResolvedValue({ id: 'existing-review' });

      await expect(service.createReview('order1', 'user1', dto)).rejects.toThrow(BadRequestException);
      expect(prisma.review.create).not.toHaveBeenCalled();
    });

    it('rechaza un comentario con contenido no permitido (lenguaje ofensivo / enlaces / correo)', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.orderTicket.findUnique.mockResolvedValue({
        id: 'order1',
        buyerId: 'buyer1',
        paymentStatus: 'RELEASED_TO_SELLER',
        product: { sellerId: 'seller1' },
      });
      prisma.review.findUnique.mockResolvedValue(null);

      await expect(
        service.createReview('order1', 'user1', { rating: 5, comment: 'escríbeme al wa.me/59171234567 o t.me/tienda' }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.review.create).not.toHaveBeenCalled();
    });

    it('sanea tags HTML del comentario antes de guardarlo (defensa contra XSS almacenado)', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.orderTicket.findUnique.mockResolvedValue({
        id: 'order1',
        buyerId: 'buyer1',
        paymentStatus: 'RELEASED_TO_SELLER',
        product: { sellerId: 'seller1' },
      });
      prisma.review.findUnique.mockResolvedValue(null);
      prisma.review.create.mockResolvedValue({ id: 'review1' });
      prisma.sellerProfile.findUnique.mockResolvedValue(null);

      await service.createReview('order1', 'user1', { rating: 5, comment: '<script>alert(1)</script>Buen producto' });

      expect(prisma.review.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ comment: 'alert(1)Buen producto' }) }),
      );
    });

    it('crea la reseña y notifica al vendedor cuando todo es válido', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.orderTicket.findUnique.mockResolvedValue({
        id: 'order1',
        buyerId: 'buyer1',
        paymentStatus: 'RELEASED_TO_SELLER',
        product: { sellerId: 'seller1' },
      });
      prisma.review.findUnique.mockResolvedValue(null);
      prisma.review.create.mockResolvedValue({ id: 'review1', rating: 5, comment: dto.comment });
      prisma.sellerProfile.findUnique.mockResolvedValue({ userId: 'sellerUser1' });

      const result = await service.createReview('order1', 'user1', dto);

      expect(prisma.review.create).toHaveBeenCalledWith({
        data: { orderId: 'order1', buyerId: 'buyer1', sellerId: 'seller1', rating: 5, comment: dto.comment },
      });
      expect(notifications.createNotification).toHaveBeenCalledWith(
        'sellerUser1',
        expect.any(String),
        expect.stringContaining('order1'),
        'ORDER',
        '/orders/order1',
      );
      expect(result).toEqual({ id: 'review1', rating: 5, comment: dto.comment });
    });

    it('no falla si el vendedor no se encuentra (no notifica pero igual crea la reseña)', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.orderTicket.findUnique.mockResolvedValue({
        id: 'order1',
        buyerId: 'buyer1',
        paymentStatus: 'RELEASED_TO_SELLER',
        product: { sellerId: 'seller1' },
      });
      prisma.review.findUnique.mockResolvedValue(null);
      prisma.review.create.mockResolvedValue({ id: 'review1' });
      prisma.sellerProfile.findUnique.mockResolvedValue(null);

      await service.createReview('order1', 'user1', dto);

      expect(notifications.createNotification).not.toHaveBeenCalled();
    });
  });

  describe('getProductReviews', () => {
    it('rechaza si el producto no existe', async () => {
      prisma.product.findUnique.mockResolvedValue(null);

      await expect(service.getProductReviews('prod1')).rejects.toThrow(NotFoundException);
    });

    it('devuelve items + rating promedio, excluyendo reseñas ocultas', async () => {
      prisma.product.findUnique.mockResolvedValue({ id: 'prod1', sellerId: 'seller1' });
      prisma.sellerProfile.findUnique.mockResolvedValue({ id: 'seller1' });
      prisma.review.findMany.mockResolvedValue([
        { id: 'r1', rating: 5, buyer: { user: { email: 'daniela.rojas@gmail.com', displayName: null, profilePictureUrl: null } } },
      ]);
      prisma.review.aggregate.mockResolvedValue({ _avg: { rating: 4.5 }, _count: 3 });

      const result = await service.getProductReviews('prod1', 1, 20);

      expect(prisma.review.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { deletedAt: null, OR:[{order:{productId:'prod1'}},{chatSession:{productId:'prod1'}}] } }),
      );
      expect(prisma.review.aggregate).toHaveBeenCalledWith(
        expect.objectContaining({ where: { deletedAt: null, OR:[{order:{productId:'prod1'}},{chatSession:{productId:'prod1'}}] } }),
      );
      expect(result).toEqual(
        expect.objectContaining({
          // El autor se muestra con su nombre visible y foto, nunca con el correo
          items: [{ id: 'r1', rating: 5, buyer: { user: { displayName: 'Daniela Rojas', profilePictureUrl: null } } }],
          averageRating: 4.5,
          totalReviews: 3,
        }),
      );
    });

    it('limita "limit" a un máximo de 50 y usa 0 como promedio cuando no hay reseñas', async () => {
      prisma.product.findUnique.mockResolvedValue({ id: 'prod1', sellerId: 'seller1' });
      prisma.sellerProfile.findUnique.mockResolvedValue({ id: 'seller1' });
      prisma.review.findMany.mockResolvedValue([]);
      prisma.review.aggregate.mockResolvedValue({ _avg: { rating: null }, _count: 0 });

      const result = await service.getProductReviews('prod1', 1, 500);

      expect(prisma.review.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 50 }));
      expect(result.averageRating).toBe(0);
    });
  });

  it('oculta las reseñas públicas de una tienda pausada', async () => {
    prisma.product.findUnique.mockResolvedValue({ id: 'prod1', sellerId: 'seller1' });
    prisma.sellerProfile.findUnique.mockResolvedValue({ id: 'seller1', plan: { canSell: false } });
    await expect(service.getProductReviews('prod1')).rejects.toMatchObject({ status: 404, response: { code: 'STORE_PAUSED' } });
    await expect(service.getSellerReviews('seller1')).rejects.toMatchObject({ status: 404, response: { code: 'STORE_PAUSED' } });
    expect(prisma.review.findMany).not.toHaveBeenCalled();
  });

  describe('getSellerReviews', () => {
    it('rechaza si el vendedor no existe', async () => {
      prisma.sellerProfile.findUnique.mockResolvedValue(null);

      await expect(service.getSellerReviews('seller1')).rejects.toThrow(NotFoundException);
    });

    it('devuelve items + rating promedio del vendedor', async () => {
      prisma.sellerProfile.findUnique.mockResolvedValue({ id: 'seller1' });
      prisma.review.findMany.mockResolvedValue([{ id: 'r1' }]);
      prisma.review.aggregate.mockResolvedValue({ _avg: { rating: 5 }, _count: 1 });

      const result = await service.getSellerReviews('seller1');

      expect(prisma.review.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { deletedAt: null, sellerId: 'seller1' } }),
      );
      expect(result.totalReviews).toBe(1);
    });
  });

  describe('getMyReviews', () => {
    it('rechaza si el usuario no tiene perfil de comprador', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue(null);

      await expect(service.getMyReviews('user1')).rejects.toThrow(BadRequestException);
    });

    it('devuelve solo las reseñas activas del comprador', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.review.findMany.mockResolvedValue([
        { id: 'r1', order: { id: 'o1', size: 'M', product: { id: 'p1', title: 'Polera', imageUrls: [] } }, seller: { id: 's1', storeName: 'Tienda', logoUrl: null } },
      ]);

      const result = await service.getMyReviews('user1');

      expect(prisma.review.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { buyerId: 'buyer1', deletedAt: null }, orderBy: { createdAt: 'desc' } }),
      );
      // Cada reseña trae el producto reseñado y la talla comprada
      expect(result).toEqual([
        { id: 'r1', product: { id: 'p1', title: 'Polera', imageUrls: [] }, size: 'M', seller: { id: 's1', storeName: 'Tienda', logoUrl: null } },
      ]);
    });
  });

  describe('adminHideReview', () => {
    it('rechaza si la reseña no existe', async () => {
      prisma.review.findUnique.mockResolvedValue(null);

      await expect(service.adminHideReview('review1')).rejects.toThrow(NotFoundException);
    });

    it('rechaza si la reseña ya estaba oculta', async () => {
      prisma.review.findUnique.mockResolvedValue({ id: 'review1', deletedAt: new Date() });

      await expect(service.adminHideReview('review1')).rejects.toThrow(BadRequestException);
    });

    it('oculta la reseña seteando deletedAt manualmente (no depende del cliente extendido)', async () => {
      prisma.review.findUnique.mockResolvedValue({ id: 'review1', deletedAt: null });
      prisma.review.update.mockResolvedValue({ id: 'review1', deletedAt: new Date() });

      await service.adminHideReview('review1');

      expect(prisma.review.update).toHaveBeenCalledWith({
        where: { id: 'review1' },
        data: { deletedAt: expect.any(Date) },
      });
    });
  });

  describe('updateReview', () => {
    it('rechaza si la reseña no existe', async () => {
      prisma.review.findUnique.mockResolvedValue(null);

      await expect(service.updateReview('review1', 'user1', { rating: 4 })).rejects.toThrow(NotFoundException);
    });

    it('rechaza si la reseña ya está eliminada', async () => {
      prisma.review.findUnique.mockResolvedValue({ id: 'review1', deletedAt: new Date(), buyer: { userId: 'user1' } });

      await expect(service.updateReview('review1', 'user1', { rating: 4 })).rejects.toThrow(BadRequestException);
    });

    it('rechaza si el usuario no es el autor de la reseña', async () => {
      prisma.review.findUnique.mockResolvedValue({ id: 'review1', deletedAt: null, buyer: { userId: 'otro-user' } });

      await expect(service.updateReview('review1', 'user1', { rating: 4 })).rejects.toThrow(ForbiddenException);
    });

    it('rechaza si no se envía ningún cambio', async () => {
      prisma.review.findUnique.mockResolvedValue({ id: 'review1', deletedAt: null, buyer: { userId: 'user1' } });

      await expect(service.updateReview('review1', 'user1', {})).rejects.toThrow(BadRequestException);
      expect(prisma.review.update).not.toHaveBeenCalled();
    });

    it('rechaza un comentario con contenido no permitido', async () => {
      prisma.review.findUnique.mockResolvedValue({ id: 'review1', deletedAt: null, buyer: { userId: 'user1' } });

      await expect(
        service.updateReview('review1', 'user1', { comment: 'escríbeme al wa.me/59171234567 o t.me/tienda' }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.review.update).not.toHaveBeenCalled();
    });

    it('actualiza solo el rating cuando es lo único enviado', async () => {
      prisma.review.findUnique.mockResolvedValue({ id: 'review1', deletedAt: null, buyer: { userId: 'user1' } });
      prisma.review.update.mockResolvedValue({ id: 'review1', rating: 3 });

      await service.updateReview('review1', 'user1', { rating: 3 });

      expect(prisma.review.update).toHaveBeenCalledWith({ where: { id: 'review1' }, data: { rating: 3 } });
    });

    it('sanea y actualiza el comentario cuando es válido', async () => {
      prisma.review.findUnique.mockResolvedValue({ id: 'review1', deletedAt: null, buyer: { userId: 'user1' } });
      prisma.review.update.mockResolvedValue({ id: 'review1' });

      await service.updateReview('review1', 'user1', { comment: '<b>Muy bueno</b>' });

      expect(prisma.review.update).toHaveBeenCalledWith({ where: { id: 'review1' }, data: { comment: 'Muy bueno' } });
    });
  });

  describe('removeOwnReview', () => {
    it('rechaza si la reseña no existe', async () => {
      prisma.review.findUnique.mockResolvedValue(null);

      await expect(service.removeOwnReview('review1', 'user1')).rejects.toThrow(NotFoundException);
    });

    it('rechaza si ya estaba eliminada', async () => {
      prisma.review.findUnique.mockResolvedValue({ id: 'review1', deletedAt: new Date(), buyer: { userId: 'user1' } });

      await expect(service.removeOwnReview('review1', 'user1')).rejects.toThrow(BadRequestException);
    });

    it('rechaza si el usuario no es el autor de la reseña', async () => {
      prisma.review.findUnique.mockResolvedValue({ id: 'review1', deletedAt: null, buyer: { userId: 'otro-user' } });

      await expect(service.removeOwnReview('review1', 'user1')).rejects.toThrow(ForbiddenException);
    });

    it('elimina (soft delete) la reseña propia', async () => {
      prisma.review.findUnique.mockResolvedValue({ id: 'review1', deletedAt: null, buyer: { userId: 'user1' } });
      prisma.review.update.mockResolvedValue({ id: 'review1', deletedAt: new Date() });

      await service.removeOwnReview('review1', 'user1');

      expect(prisma.review.update).toHaveBeenCalledWith({
        where: { id: 'review1' },
        data: { deletedAt: expect.any(Date) },
      });
    });
  });

  describe('replyToReview', () => {
    it('rechaza si la reseña no existe', async () => {
      prisma.review.findUnique.mockResolvedValue(null);

      await expect(service.replyToReview('review1', 'sellerUser1', { reply: 'Gracias!' })).rejects.toThrow(NotFoundException);
    });

    it('rechaza si la reseña ya está eliminada', async () => {
      prisma.review.findUnique.mockResolvedValue({ id: 'review1', deletedAt: new Date(), seller: { userId: 'sellerUser1' } });

      await expect(service.replyToReview('review1', 'sellerUser1', { reply: 'Gracias!' })).rejects.toThrow(BadRequestException);
    });

    it('rechaza si el usuario no es el vendedor reseñado', async () => {
      prisma.review.findUnique.mockResolvedValue({ id: 'review1', deletedAt: null, seller: { userId: 'otro-seller' } });

      await expect(service.replyToReview('review1', 'sellerUser1', { reply: 'Gracias!' })).rejects.toThrow(ForbiddenException);
    });

    it('rechaza si ya había una respuesta previa', async () => {
      prisma.review.findUnique.mockResolvedValue({
        id: 'review1', deletedAt: null, seller: { userId: 'sellerUser1' }, sellerReply: 'Ya respondí',
      });

      await expect(service.replyToReview('review1', 'sellerUser1', { reply: 'Otra vez' })).rejects.toThrow(BadRequestException);
      expect(prisma.review.update).not.toHaveBeenCalled();
    });

    it('rechaza una respuesta con contenido no permitido', async () => {
      prisma.review.findUnique.mockResolvedValue({ id: 'review1', deletedAt: null, seller: { userId: 'sellerUser1' }, sellerReply: null });

      await expect(
        service.replyToReview('review1', 'sellerUser1', { reply: 'escríbeme al wa.me/59171234567 o t.me/tienda' }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.review.update).not.toHaveBeenCalled();
    });

    it('guarda la respuesta saneada y la marca de tiempo', async () => {
      prisma.review.findUnique.mockResolvedValue({ id: 'review1', deletedAt: null, seller: { userId: 'sellerUser1' }, sellerReply: null });
      prisma.review.update.mockResolvedValue({ id: 'review1', sellerReply: 'Gracias por tu compra' });

      await service.replyToReview('review1', 'sellerUser1', { reply: '<b>Gracias por tu compra</b>' });

      expect(prisma.review.update).toHaveBeenCalledWith({
        where: { id: 'review1' },
        data: { sellerReply: 'Gracias por tu compra', sellerRepliedAt: expect.any(Date) },
      });
    });
  });
});
