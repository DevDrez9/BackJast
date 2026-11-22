import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LivesClientService } from './lives-client.service';

class MicroliveStockClient extends LivesClientService {
  override get baseUrl() {
    return (process.env.MICROLIVE_BASE_URL || super.baseUrl).replace(/\/+$/, '');
  }
}

@Injectable()
export class LiveStockEventsService {
  private readonly logger = new Logger(LiveStockEventsService.name);

  constructor(private readonly prisma: PrismaService, private readonly client: LivesClientService) {}

  private readonly microlive = new MicroliveStockClient();

  async publish(items: { liveId: string; productId: string }[]) {
    const client = process.env.MICROLIVE_BASE_URL ? this.microlive : this.client;
    const unique = new Map(items.map((item) => [item.liveId + ':' + item.productId, item]));
    await Promise.all([...unique.values()].map(async ({ liveId, productId }) => {
      try {
        if (!client.configured) return;
        const [live, product] = await Promise.all([
          this.prisma.live.findUnique({ where: { id: liveId }, select: { roomId: true, status: true } }),
          this.prisma.product.findUnique({ where: { id: productId }, select: { stockAvailable: true, stockReserved: true } }),
        ]);
        if (live?.status !== 'LIVE' || !live.roomId || !product) return;
        await client.request('POST', '/v1/rooms/' + encodeURIComponent(live.roomId) + '/events', {
          event: 'live.product.stock',
          at: new Date().toISOString(),
          payload: { liveId, productId, stockAvailable: product.stockAvailable, reserved: product.stockReserved },
        });
      } catch (error) {
        this.logger.warn('No se pudo publicar el stock de ' + productId + ' en el live ' + liveId, error);
      }
    }));
  }
}
