/**
 * Ejecuta archivos .sql contra DATABASE_URL (del .env) sin necesitar psql.
 *
 *   npm run db:sql -- prisma/sql/2026-10-14-zonas-horarios-beneficios.sql
 *   npm run db:sql -- prisma/sql/a.sql prisma/sql/b.sql   (en orden)
 *
 * Cada archivo se manda completo (puede tener BEGIN/COMMIT y bloques DO $$).
 * Si un archivo falla, se detiene y no corre los siguientes.
 */
require('dotenv/config');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

async function main() {
  const files = process.argv.slice(2);
  if (!files.length) {
    console.error('Uso: npm run db:sql -- <archivo.sql> [otro.sql ...]');
    process.exit(1);
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('Falta DATABASE_URL (en el .env o en el entorno)');
    process.exit(1);
  }
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    for (const f of files) {
      const file = path.resolve(f);
      const sql = fs.readFileSync(file, 'utf8');
      process.stdout.write(`→ ${path.basename(file)} ... `);
      try {
        await client.query(sql);
        console.log('OK');
      } catch (err) {
        console.log('ERROR');
        // Si quedó una transacción abierta, se revierte
        await client.query('ROLLBACK').catch(() => undefined);
        console.error(`   ${err.message}${err.position ? ` (posición ${err.position})` : ''}`);
        process.exitCode = 1;
        return;
      }
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
