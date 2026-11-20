/**
 * Reindexa MeiliSearch desde Postgres y limpia la caché HTTP de Redis.
 * Úsalo después de cargar datos a mano (SQL, restaurar un backup…).
 *
 *   npm run search:reindex        reindexa + limpia caché
 *   npm run cache:flush           solo limpia la caché (categorías, listados, portada)
 *
 * Con el backend levantado también existe POST /products/reindex (admin).
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { flushApiCache, syncCatalogAfterDataLoad } from '../src/search/catalog-sync';

async function main() {
  if (process.argv.includes('--cache-only')) {
    await flushApiCache();
    return;
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  try {
    await syncCatalogAfterDataLoad(prisma);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
