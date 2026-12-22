import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { positiveIntegerEnv } from '../common/config/positive-integer-env';

/**
 * Campos PRIVADOS que nunca salen en una consulta salvo que se pidan con
 * `omit: { campo: false }` (o `select`). El valor de compra/capital solo lo ve
 * el dueño de la tienda: así ningún endpoint público (catálogo, detalle,
 * carrito, favoritos, portada, chat, órdenes del comprador…) lo filtra por
 * accidente al hacer `include: { product: true }`.
 */
export const GLOBAL_OMIT = {
  sellerProfile: { liveBlockedWords: true, publicLat: true, publicLng: true, publicAddress: true },
  chatSession: { buyerArchivedAt: true, sellerArchivedAt: true },
  product: { costPrice: true },
  orderTicket: { unitCost: true, costAmount: true, sourceSaleOfferId: true },
} as const;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  public extendedClient;

  constructor() {
    const connectionString = process.env.DATABASE_URL || 'postgresql://localhost:5432/postgres';
    const pool = new Pool({
      connectionString,
      max: positiveIntegerEnv(process.env.DB_POOL_MAX, 20),
      idleTimeoutMillis: positiveIntegerEnv(process.env.DB_POOL_IDLE_TIMEOUT_MS, 30_000),
      connectionTimeoutMillis: positiveIntegerEnv(
        process.env.DB_POOL_CONNECTION_TIMEOUT_MS,
        5_000,
      ),
    });
    const adapter = new PrismaPg(pool);

    super({ adapter, omit: GLOBAL_OMIT });

    // Configurar Prisma Client Extensions para Soft Delete y Auditoría
    this.extendedClient = this.$extends({
      query: {
        $allModels: {
          async delete({ args }) {
            // Reemplaza el DELETE real por un UPDATE a deletedAt
            return (this as any).update({
              ...args,
              data: { deletedAt: new Date() },
            });
          },
          async deleteMany({ args }) {
            return (this as any).updateMany({
              ...args,
              data: { deletedAt: new Date() },
            });
          },
          async findMany({ args, query }) {
            args.where = { deletedAt: null, ...args.where };
            return query(args);
          },
          async findUnique({ args, query }) {
            args.where = { deletedAt: null, ...args.where };
            return query(args);
          },
          async findFirst({ args, query }) {
            args.where = { deletedAt: null, ...args.where };
            return query(args);
          },
          async update({ args, query }) {
            // Interceptor para AuditLogs (ejemplo simplificado)
            // En un caso real necesitarás inyectar el ID del usuario actual (Request Scoped o AsyncLocalStorage)
            const result = await query(args);
            
            // Aquí puedes registrar el AuditLog si lo deseas usando un micro-batching o directamente
            // No bloqueamos la ejecución principal
            
            return result;
          },
        },
      },
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
