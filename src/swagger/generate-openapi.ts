/**
 * Genera docs/openapi.json y docs/openapi.yaml SIN levantar la app
 * (no necesita Postgres, Redis ni la pasarela): usa el modo `preview` de
 * Nest, que construye el grafo de módulos sin instanciar providers.
 *
 * Uso:  npm run build && npm run docs:openapi
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { AppModule } from '../app.module';
import { buildSwaggerDocument } from './swagger.config';

async function generate() {
  const app = await NestFactory.create(AppModule, { preview: true, logger: false, abortOnError: false });
  const document = buildSwaggerDocument(app);
  const outDir = join(process.cwd(), 'docs');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'openapi.json'), JSON.stringify(document, null, 2));
  try {
    // js-yaml viene como dependencia de @nestjs/swagger
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const yaml = require('js-yaml');
    writeFileSync(join(outDir, 'openapi.yaml'), yaml.dump(document, { noRefs: true, lineWidth: 120 }));
  } catch {
    // YAML es opcional
  }
  const paths = Object.keys(document.paths).length;
  const ops = Object.values(document.paths).reduce((n, p: any) => n + Object.keys(p).length, 0);
  console.log(`OpenAPI generado en docs/ — ${paths} rutas, ${ops} operaciones`);
  await app.close().catch(() => undefined);
  process.exit(0);
}

generate().catch((err) => {
  console.error(err);
  process.exit(1);
});
