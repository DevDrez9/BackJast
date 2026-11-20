import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

/**
 * Campos PRIVADOS que nunca salen en una consulta salvo que se pidan con
 * `omit: { campo: false }` (o `select`). El valor de compra/capital solo lo ve
 * el dueño de la tienda: así ningún endpoint público (catálogo, detalle,
 * carrito, favoritos, portada, chat, órdenes del comprador…) lo filtra por
 * accidente al hacer `include: { product: true }`.
 */
export const GLOBAL_OMIT = {
  product: { costPrice: true },
  orderTicket: { unitCost: true, costAmount: true },
} as const;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  public extendedClient;

  constructor() {
    const connectionString = process.env.DATABASE_URL || 'postgresql://localhost:5432/postgres';
    const pool = new Pool({ connectionString });
    const adapter = new PrismaPg(pool);

    super({ adapter, omit: GLOBAL_OMIT });

    // Configurar Prisma Client Extensions para Soft Delete y Auditoría
    this.extendedClient = this.$extends({
      query: {
        $allModels: {
          async delete({ model, args, query }) {
            // Reemplaza el DELETE real por un UPDATE a deletedAt
            return (this as any).update({
              ...args,
              data: { deletedAt: new Date() },
            });
          },
          async deleteMany({ model, args, query }) {
            return (this as any).updateMany({
              ...args,
              data: { deletedAt: new Date() },
            });
          },
          async findMany({ model, args, query }) {
            args.where = { deletedAt: null, ...args.where };
            return query(args);
          },
          async findUnique({ model, args, query }) {
            args.where = { deletedAt: null, ...args.where };
            return query(args);
          },
          async findFirst({ model, args, query }) {
            args.where = { deletedAt: null, ...args.where };
            return query(args);
          },
          async update({ model, args, query }) {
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
