import { Test, TestingModule } from '@nestjs/testing';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { UnauthorizedException } from '@nestjs/common';
import * as crypto from 'crypto';

describe('OrdersController', () => {
  let controller: OrdersController;
  let service: any;

  beforeEach(async () => {
    service = {
      createOrder: jest.fn(),
      handleWebhook: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [OrdersController],
      providers: [{ provide: OrdersService, useValue: service }],
    }).compile();

    controller = module.get<OrdersController>(OrdersController);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create an order', async () => {
    service.createOrder.mockResolvedValue({ id: 'ORD-1' });
    const result: any = await controller.createOrder({ userId: 'user1' }, { productId: 'p1', quantity: 1, addressId: 'addr1' });
    expect(result.id).toBe('ORD-1');
    expect(service.createOrder).toHaveBeenCalledWith('user1', expect.any(Object));
  });

  it('should reject webhook if missing signature', async () => {
    process.env.WEBHOOK_SECRET = 'secret';
    await expect(controller.handlePaymentWebhook({} as any, '', undefined as any)).rejects.toThrow(UnauthorizedException);
  });

  it('should accept valid webhook signature', async () => {
    process.env.WEBHOOK_SECRET = 'secret';
    const payload = { eventType: 'QR_PAYMENT_COMPLETED', amount: 100 };
    const payloadString = JSON.stringify(payload);
    const signature = crypto.createHmac('sha256', 'secret').update(payloadString).digest('base64');

    service.handleWebhook.mockResolvedValue(undefined);

    const reqMock = { rawBody: Buffer.from(payloadString) };

    const result: any = await controller.handlePaymentWebhook(payload as any, signature, reqMock as any);
    expect(result).toEqual({ received: true });
    expect(service.handleWebhook).toHaveBeenCalledWith(payload);
  });

  describe('Logistics Endpoints', () => {
    it('should mark an order ready for pickup', async () => {
      service.markReady = jest.fn().mockResolvedValue({ shipmentReadyForPickup: true });
      const result: any = await controller.markReady('ORD-1', { userId: 'seller1' });
      expect(result.shipmentReadyForPickup).toBe(true);
      expect(service.markReady).toHaveBeenCalledWith('ORD-1', 'seller1');
    });

    it('should return the delivery code to the buyer', async () => {
      service.getDeliveryCode = jest.fn().mockResolvedValue({ code: '123456' });
      const result: any = await controller.getDeliveryCode('ORD-1', { userId: 'buyer1' });
      expect(result.code).toBe('123456');
      expect(service.getDeliveryCode).toHaveBeenCalledWith('ORD-1', 'buyer1');
    });

    it('should confirm receipt', async () => {
      service.confirmReceipt = jest.fn().mockResolvedValue({ id: 'ORD-1', deliveryStatus: 'DELIVERED' });
      const result: any = await controller.confirmReceipt('ORD-1', { userId: 'buyer1' });
      expect(result.deliveryStatus).toBe('DELIVERED');
      expect(service.confirmReceipt).toHaveBeenCalledWith('ORD-1', 'buyer1');
    });

    it('should open a dispute', async () => {
      service.disputeOrder = jest.fn().mockResolvedValue({ orderId: 'ORD-1', status: 'DISPUTED' });
      const result: any = await controller.disputeOrder('ORD-1', { reason: 'Fake item' }, { userId: 'buyer1' });
      expect(result.status).toBe('DISPUTED');
      expect(service.disputeOrder).toHaveBeenCalledWith('ORD-1', 'buyer1', 'Fake item');
    });

    it('should cancel an unpaid order', async () => {
      service.cancelUnpaidOrder = jest.fn().mockResolvedValue({ id: 'ORD-1', paymentStatus: 'REFUNDED' });
      const result: any = await controller.cancelOrder('ORD-1', { userId: 'buyer1' });
      expect(result.paymentStatus).toBe('REFUNDED');
      expect(service.cancelUnpaidOrder).toHaveBeenCalledWith('ORD-1', 'buyer1');
    });

    it('should get order by id', async () => {
      service.getOrderById = jest.fn().mockResolvedValue({ id: 'ORD-1' });
      const result: any = await controller.getOrderById('ORD-1', { userId: 'u1' });
      expect(result.id).toBe('ORD-1');
      expect(service.getOrderById).toHaveBeenCalledWith('ORD-1', 'u1');
    });
  });
});
