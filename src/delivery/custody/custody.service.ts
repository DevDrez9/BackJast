import { Injectable } from '@nestjs/common';
import { CustodyEventType, HandoffMethod, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export interface CustodyInput {
  type: CustodyEventType;
  shipmentId: string;
  orderId?: string | null;
  actorUserId?: string | null;
  warehouseId?: string | null;
  runId?: string | null;
  method: HandoffMethod;
  lat?: number | null;
  lng?: number | null;
  note?: string | null;
}

type Db = Pick<Prisma.TransactionClient, 'custodyEvent'>;

/** Historial de traspasos de cada paquete (quién lo tuvo, dónde y cómo se confirmó). */
@Injectable()
export class CustodyService {
  constructor(private readonly prisma: PrismaService) {}

  record(input: CustodyInput, db: Db = this.prisma) {
    return db.custodyEvent.create({
      data: {
        type: input.type,
        shipmentId: input.shipmentId,
        orderId: input.orderId ?? null,
        actorUserId: input.actorUserId ?? null,
        warehouseId: input.warehouseId ?? null,
        runId: input.runId ?? null,
        method: input.method,
        lat: input.lat ?? null,
        lng: input.lng ?? null,
        note: input.note ?? null,
      },
    });
  }

  /** Línea de tiempo de un envío (más antiguo primero). */
  timeline(shipmentId: string) {
    return this.prisma.custodyEvent.findMany({
      where: { shipmentId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        type: true,
        orderId: true,
        method: true,
        runId: true,
        createdAt: true,
        warehouse: { select: { id: true, code: true, name: true } },
      },
    });
  }
}
