import { Logger, UsePipes, ValidationPipe } from '@nestjs/common';
import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import type { Socket } from 'socket.io';
import { RedisService } from '../../common/redis/redis.service';
import { LocationPointDto, TrackShipmentDto } from './tracking.dto';
import { TrackingService, shipmentRoom } from './tracking.service';

/**
 * Eventos de rastreo sobre el mismo servidor Socket.IO del chat (la conexión
 * la autentica ChatGateway y deja el usuario en `client.data`).
 *
 * Cliente → servidor:
 * - `riderLocation` { lat, lng, accuracy?, heading?, speed?, ts? } (repartidor, cada 5-10 s)
 * - `trackShipment` { shipmentId } → se une a la sala del envío y recibe `trackingSnapshot`
 * - `untrackShipment` { shipmentId }
 * Servidor → cliente: `riderLocationUpdated`, `riderNear`, `riderArrived`,
 * `deliveryProgress`, `shipmentUpdated`.
 */
@WebSocketGateway({
  cors: {
    origin: process.env.FRONTEND_URL ? process.env.FRONTEND_URL.split(',') : 'http://localhost:3000',
    credentials: true,
  },
})
export class TrackingGateway {
  private readonly logger = new Logger(TrackingGateway.name);

  constructor(
    private readonly tracking: TrackingService,
    private readonly redis: RedisService,
  ) {}

  private user(client: Socket): { id: string; roles: string[] } | null {
    const id = client.data?.userId ?? client.data?.user?.sub;
    return id ? { id, roles: client.data?.user?.roles ?? [] } : null;
  }

  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  @SubscribeMessage('riderLocation')
  async onLocation(@ConnectedSocket() client: Socket, @MessageBody() dto: LocationPointDto) {
    const u = this.user(client);
    if (!u) return { ok: false, error: 'No autenticado' };
    // Límite global (todas las instancias): 1 posición cada 2 s por repartidor
    if (!(await this.redis.acquire(`rider:ingest:${u.id}`, 2000))) return { ok: true, throttled: true };
    try {
      const res = await this.tracking.ingest(u.id, [dto]);
      return { ok: true, ...res };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  @SubscribeMessage('trackShipment')
  async onTrack(@ConnectedSocket() client: Socket, @MessageBody() dto: TrackShipmentDto) {
    const u = this.user(client);
    if (!u) return { ok: false, error: 'No autenticado' };
    try {
      const snapshot = await this.tracking.shipmentTracking(u.id, u.roles, dto.shipmentId);
      await client.join(shipmentRoom(dto.shipmentId));
      client.emit('trackingSnapshot', snapshot);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  @SubscribeMessage('untrackShipment')
  async onUntrack(@ConnectedSocket() client: Socket, @MessageBody() dto: TrackShipmentDto) {
    await client.leave(shipmentRoom(dto.shipmentId));
    return { ok: true };
  }
}
