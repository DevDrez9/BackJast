import { LiveStockEventsService } from './live-stock-events.service';

describe('LiveStockEventsService', () => {
  const items = [{ liveId: 'live-1', productId: 'product-1' }];

  function setup() {
    const client = { configured: true, request: jest.fn().mockResolvedValue({}) };
    const prisma = {
      live: { findUnique: jest.fn().mockResolvedValue({ roomId: 'room-1', status: 'LIVE' }) },
      product: { findUnique: jest.fn().mockResolvedValue({ stockAvailable: 0, stockReserved: 2 }) },
    };
    return { client, service: new LiveStockEventsService(prisma as never, client as never) };
  }

  it('publica stock y unidades reservadas una sola vez por producto y sala', async () => {
    const { client, service } = setup();
    await service.publish([...items, ...items]);
    expect(client.request).toHaveBeenCalledTimes(1);
    expect(client.request).toHaveBeenCalledWith('POST', '/v1/rooms/room-1/events', {
      event: 'live.product.stock',
      at: expect.any(String),
      payload: { ...items[0], stockAvailable: 0, reserved: 2 },
    });
  });

  it('absorbe el fallo del microservicio', async () => {
    const { client, service } = setup();
    client.request.mockRejectedValueOnce(new Error('timeout'));
    await expect(service.publish(items)).resolves.toBeUndefined();
  });
});
