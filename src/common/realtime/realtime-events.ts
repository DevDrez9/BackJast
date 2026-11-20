import { Logger } from '@nestjs/common';
import type { RealtimeHub } from './realtime-hub.service';

/**
 * Eventos Socket.IO de seguimiento (complementan el polling de GET /orders/:id):
 *
 * - `paymentConfirmed` → sala del comprador (o de la tienda en un destacado):
 *   `{ paymentIntentId, purpose, status, orderIds, paidAt }`.
 * - `shipmentUpdated` → sala del comprador y de cada tienda del envío:
 *   `{ shipmentId, paymentIntentId, status, orderIds, updatedAt }`.
 *
 * Son best-effort: si el socket no está conectado el cliente sigue con polling.
 */
type PrismaLike = {
  shipment: { findUnique: (args: any) => Promise<any> };
  paymentIntent: { findUnique: (args: any) => Promise<any> };
};

const logger = new Logger('RealtimeEvents');

export async function emitShipmentUpdated(prisma: PrismaLike, hub: RealtimeHub | undefined | null, shipmentId: string) {
  if (!hub) return;
  try {
    const s = await prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: {
        id: true,
        status: true,
        paymentIntentId: true,
        updatedAt: true,
        buyer: { select: { userId: true } },
        orders: { select: { id: true, deliveryStatus: true, product: { select: { sellerId: true } } } },
      },
    });
    if (!s) return;
    const payload = {
      shipmentId: s.id,
      paymentIntentId: s.paymentIntentId,
      status: s.status,
      orders: s.orders.map((o: any) => ({ id: o.id, deliveryStatus: o.deliveryStatus })),
      orderIds: s.orders.map((o: any) => o.id),
      updatedAt: s.updatedAt,
    };
    hub.emitToUser(s.buyer?.userId, 'shipmentUpdated', payload);
    for (const sellerId of new Set<string>(s.orders.map((o: any) => o.product.sellerId))) {
      hub.emitToStore(sellerId, 'shipmentUpdated', payload);
    }
  } catch (err) {
    logger.warn(`No se pudo emitir shipmentUpdated de ${shipmentId}: ${(err as Error).message}`);
  }
}

export async function emitPaymentConfirmed(prisma: PrismaLike, hub: RealtimeHub | undefined | null, intentId: string) {
  if (!hub) return;
  try {
    const i = await prisma.paymentIntent.findUnique({
      where: { id: intentId },
      select: {
        id: true,
        purpose: true,
        status: true,
        paidAt: true,
        buyer: { select: { userId: true } },
        seller: { select: { userId: true } },
        orders: { select: { id: true, product: { select: { sellerId: true } } } },
      },
    });
    if (!i) return;
    const payload = {
      paymentIntentId: i.id,
      purpose: i.purpose,
      status: i.status,
      paidAt: i.paidAt,
      orderIds: i.orders.map((o: any) => o.id),
    };
    hub.emitToUser(i.buyer?.userId ?? i.seller?.userId, 'paymentConfirmed', payload);
    for (const sellerId of new Set<string>(i.orders.map((o: any) => o.product.sellerId))) {
      hub.emitToStore(sellerId, 'newPaidOrder', payload);
    }
  } catch (err) {
    logger.warn(`No se pudo emitir paymentConfirmed de ${intentId}: ${(err as Error).message}`);
  }
}
