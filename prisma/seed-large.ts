/**
 * Seed de CARGA: llena la base con un volumen grande y coherente de datos para
 * pruebas (front, reportes, paginación, búsqueda, rutas, escrow, chat…).
 *
 *   npm run db:seed:large                    (corre primero el seed base y luego este)
 *   npx ts-node --transpile-only prisma/seed-large.ts   (solo este; el seed base ya debe haber corrido)
 *
 * Opciones por línea de comandos (después de `--` en npm):
 *   npm run db:seed:large -- --reset            regenera desde cero
 *   npm run db:seed:large -- --reset --scale=3  regenera con 3× volumen
 *   npm run db:seed:large -- --only-reset       solo borra los datos de carga
 *
 * Variables (todas opcionales, equivalen a los flags):
 *   SEED_LARGE_SCALE=1            multiplicador de volumen (0.2 = rápido, 1 ≈ 3 500 checkouts, 3 = muy grande)
 *   SEED_LARGE_RESET=true         borra los datos de carga anteriores y los vuelve a crear
 *   SEED_LARGE_ONLY_RESET=true    solo borra los datos de carga (no crea nada)
 *   SEED_LARGE_BANK_ACCOUNTS=true las tiendas de carga reciben número de cuenta (ver «Pagos» abajo)
 *   SEED_LARGE_ALLOW_REMOTE=true  permite correrlo contra una base que no es local
 *   SEED_LARGE_RANDOM_SEED=42     semilla del generador (mismo valor = mismos datos)
 *   SEED_TEST_PASSWORD            contraseña de todas las cuentas (por defecto "Jota12345!")
 *
 * Todo lo que crea queda ligado a usuarios con correo @carga.jota.test, así se
 * puede borrar sin tocar las cuentas de prueba (@jota.test) ni datos reales.
 * Las zonas, depósitos, categorías y tarifas nuevas se crean con upsert y se
 * conservan (son configuración).
 *
 * Pagos: por defecto las tiendas de carga NO tienen número de cuenta, así el
 * cron del escrow nunca llama a la pasarela con cuentas inventadas (la orden
 * queda como «payout fallido: NO_BANK_ACCOUNT»). Con SEED_LARGE_BANK_ACCOUNTS=true
 * sí se cargan cuentas de prueba: úsalo solo con una pasarela sandbox.
 *
 * Login: por CELULAR (+59179900001…) con la contraseña de arriba. Al terminar
 * imprime una tabla con cuentas de ejemplo de cada rol.
 */
import 'dotenv/config';
import {
  PrismaClient,
  Prisma,
  BolivianDepartment,
  Role,
  DeliveryStatus,
  PaymentStatus,
  DeliveryType,
  IntentStatus,
  RiderType,
  MessageKind,
  ChatStage,
  CustodyEventType,
  HandoffMethod,
  RunType,
  RunStatus,
  StopType,
  StopStatus,
} from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import * as bcrypt from 'bcrypt';
import { createHmac, randomUUID } from 'crypto';
import { encryptDeterministic } from '../src/utils/encryption.util';
import { canonicalCity, zoneKey } from '../src/delivery/zones';
import { syncCatalogAfterDataLoad } from '../src/search/catalog-sync';
import { photoFor, picsum, productPhotos } from './seed-images';
import { dedupeZoneColors, freeZoneColor } from './seed-zone-colors';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

// Flags de línea de comandos → variables
for (const arg of process.argv.slice(2)) {
  const [k, v] = arg.replace(/^--/, '').split('=');
  if (k === 'reset') process.env.SEED_LARGE_RESET = 'true';
  else if (k === 'only-reset') process.env.SEED_LARGE_ONLY_RESET = 'true';
  else if (k === 'scale') process.env.SEED_LARGE_SCALE = v;
  else if (k === 'bank-accounts') process.env.SEED_LARGE_BANK_ACCOUNTS = 'true';
  else if (k === 'allow-remote') process.env.SEED_LARGE_ALLOW_REMOTE = 'true';
}

const D = BolivianDepartment;
const DOMAIN = 'carga.jota.test';
const RUN_TAG = 'seed-large';
/** Nombre de los turnos de carga (se borran con --reset) */
const SHIFT_PREFIX = 'Carga · ';
const SCALE = Math.max(0.05, Number(process.env.SEED_LARGE_SCALE) || 1);
const PASSWORD = process.env.SEED_TEST_PASSWORD || 'Jota12345!';
const WITH_BANK = process.env.SEED_LARGE_BANK_ACCOUNTS === 'true';
const NOW = Date.now();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// ============================================================ aleatorio reproducible
let rngState = Number(process.env.SEED_LARGE_RANDOM_SEED) || 20261023;
function rand() {
  rngState |= 0;
  rngState = (rngState + 0x6d2b79f5) | 0;
  let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)];
const chance = (p: number) => rand() < p;
const n = (base: number) => Math.max(1, Math.round(base * SCALE));
function weighted<T>(items: Array<[T, number]>): T {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [v, w] of items) if ((r -= w) <= 0) return v;
  return items[items.length - 1][0];
}
function sample<T>(arr: readonly T[], k: number): T[] {
  const copy = [...arr];
  const out: T[] = [];
  while (out.length < k && copy.length) out.push(copy.splice(Math.floor(rand() * copy.length), 1)[0]);
  return out;
}
const money = (v: number) => (Math.round(v * 100) / 100).toFixed(2);
const at = (ms: number) => new Date(ms);
const jitter = (lat: number, r = 0.01) => Number((lat + (rand() - 0.5) * 2 * r).toFixed(6));
const pad = (v: number, l = 3) => String(v).padStart(l, '0');
// Fotos acordes a lo que muestran (antes eran paisajes de picsum para todo).
// SEED_IMAGE_PROVIDER=picsum vuelve a las fotos genéricas.
const PIC_KEYWORDS: Array<[RegExp, string]> = [
  [/^banner-/, 'storefront'],
  [/^(recibo|comprobante)-/, 'receipt'],
  [/^(prueba|evidencia)-/, 'parcel'],
  [/^ci-/, 'document'],
  [/^(selfie|avatar)-/, 'portrait'],
];
const pic = (seed: string, w = 800, h = 800) => {
  if (process.env.SEED_IMAGE_PROVIDER === 'picsum') return picsum(seed, w, h);
  if (seed.startsWith('qr-')) return `https://api.qrserver.com/v1/create-qr-code/?size=${w}x${h}&data=${encodeURIComponent(seed)}`;
  const named = /^(cat|sub)-(.+)$/.exec(seed);
  const keyword = named ? IMG_KEYWORDS[named[2]] ?? CATEGORY_KEYWORDS[named[2]] ?? 'shopping' : PIC_KEYWORDS.find(([re]) => re.test(seed))?.[1] ?? 'product';
  // BK5 del 04-11: LoremFlickr no carga; ver prisma/seed-images.ts
  return photoFor(keyword, seed, named?.[2] ?? (seed.startsWith('banner-') ? seed.slice(7) : undefined), w, h);
};
// Fotos de producto acordes al rubro (LoremFlickr: fotos reales por palabra clave,
// `lock` fija la foto). SEED_IMAGE_PROVIDER=picsum vuelve a las fotos genéricas.
const IMG_KEYWORDS: Record<string, string> = {
  Poleras: 'tshirt', Camisas: 'shirt', 'Chamarras y abrigos': 'jacket', 'Pantalones y jeans': 'jeans', Shorts: 'shorts', Vestidos: 'dress', Faldas: 'skirt',
  Zapatillas: 'sneakers', Botas: 'boots', Sandalias: 'sandals',
  Celulares: 'smartphone', Audífonos: 'headphones', 'Accesorios de celular': 'charger', Computación: 'laptop', Smartwatches: 'smartwatch',
  Cocina: 'kitchenware', Decoración: 'vase', Muebles: 'furniture', 'Ropa de cama': 'bedding',
  Maquillaje: 'makeup', 'Cuidado de la piel': 'skincare', Perfumes: 'perfume',
  Fitness: 'dumbbell', Ciclismo: 'bicycle', Fútbol: 'football',
  Didácticos: 'toys', Peluches: 'teddybear', 'Juegos de mesa': 'boardgame',
  Perros: 'dog', Gatos: 'cat',
  'Bolsos y mochilas': 'backpack', Relojes: 'wristwatch', Joyería: 'jewelry',
};
const CATEGORY_KEYWORDS: Record<string, string> = {
  Ropa: 'clothes', Calzado: 'shoes', Tecnología: 'technology', Electrónica: 'electronics', Hogar: 'livingroom',
  Belleza: 'cosmetics', Deportes: 'sport', Juguetes: 'toys', Mascotas: 'pets', Accesorios: 'accessories',
};
const lockOf = (seed: string) => {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 100000;
};
// Fotos reales del rubro (o una imagen lisa con el título si el rubro no tiene fotos acordes)
const productPics = (subName: string, seed: string, count: number, title: string) =>
  productPhotos(IMG_KEYWORDS[subName] ?? 'product', seed, count, title);
// Logo con las iniciales de la tienda (en lugar de un paisaje)
const logoPic = (name: string) => `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&size=300&background=random&bold=true&format=png`;
const ciHashOf = (ci: string) =>
  createHmac('sha256', process.env.IDENTITY_HASH_SECRET || process.env.ENCRYPTION_SECRET || 'dev-only-secret').update(ci.replace(/\D/g, '')).digest('hex');
/** Inicio del día (hora de Bolivia, UTC-4) de un instante, como Date UTC 00:00 para columnas @db.Date. */
function boDate(ms: number) {
  const d = new Date(ms - 4 * HOUR);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

// ============================================================ geografía
type CityDef = { dep: BolivianDepartment; city: string; lat: number; lng: number; weight: number; zones: Array<[string, string]> };
const CITIES: CityDef[] = [
  { dep: D.LA_PAZ, city: 'La Paz', lat: -16.5, lng: -68.13, weight: 28, zones: [['CEN', 'Centro'], ['SOP', 'Sopocachi'], ['SUR', 'Zona Sur'], ['MIR', 'Miraflores'], ['VFA', 'Villa Fátima'], ['OBR', 'Obrajes']] },
  { dep: D.LA_PAZ, city: 'El Alto', lat: -16.51, lng: -68.19, weight: 12, zones: [['SAT', 'Ciudad Satélite'], ['CEJ', 'La Ceja'], ['VAD', 'Villa Adela'], ['RSE', 'Río Seco']] },
  { dep: D.SANTA_CRUZ, city: 'Santa Cruz', lat: -17.78, lng: -63.18, weight: 27, zones: [['CEN', 'Centro (casco viejo)'], ['EQP', 'Equipetrol'], ['PLN', 'Plan 3000'], ['URB', 'Urbarí'], ['NOR', 'Zona Norte'], ['VPM', 'Villa 1ro de Mayo']] },
  { dep: D.COCHABAMBA, city: 'Cochabamba', lat: -17.39, lng: -66.16, weight: 18, zones: [['CEN', 'Centro'], ['QQU', 'Queru Queru'], ['CCA', 'Cala Cala'], ['SUR', 'Zona Sur'], ['SAC', 'Sacaba']] },
  { dep: D.CHUQUISACA, city: 'Sucre', lat: -19.04, lng: -65.26, weight: 6, zones: [['CEN', 'Centro'], ['REC', 'La Recoleta']] },
  { dep: D.TARIJA, city: 'Tarija', lat: -21.53, lng: -64.73, weight: 5, zones: [['CEN', 'Centro'], ['SRQ', 'San Roque']] },
  { dep: D.ORURO, city: 'Oruro', lat: -17.97, lng: -67.11, weight: 4, zones: [['CEN', 'Centro'], ['NOR', 'Zona Norte']] },
];
const WAREHOUSES: Array<{ code: string; name: string; dep: BolivianDepartment; city: string; lat: number; lng: number; address: string }> = [
  { code: 'LPZ', name: 'Depósito La Paz - El Alto', dep: D.LA_PAZ, city: 'La Paz', lat: -16.5096, lng: -68.1254, address: 'Av. 6 de Agosto (dirección de ejemplo)' },
  { code: 'SCZ', name: 'Depósito Santa Cruz', dep: D.SANTA_CRUZ, city: 'Santa Cruz', lat: -17.76, lng: -63.18, address: 'Av. Cristo Redentor (ejemplo)' },
  { code: 'CBB', name: 'Depósito Cochabamba', dep: D.COCHABAMBA, city: 'Cochabamba', lat: -17.385, lng: -66.157, address: 'Av. Blanco Galindo (ejemplo)' },
  { code: 'SRE', name: 'Depósito Sucre', dep: D.CHUQUISACA, city: 'Sucre', lat: -19.045, lng: -65.259, address: 'Av. Hernando Siles (ejemplo)' },
  { code: 'TJA', name: 'Depósito Tarija', dep: D.TARIJA, city: 'Tarija', lat: -21.534, lng: -64.731, address: 'Av. Las Américas (ejemplo)' },
  { code: 'ORU', name: 'Depósito Oruro', dep: D.ORURO, city: 'Oruro', lat: -17.968, lng: -67.113, address: 'Av. 6 de Agosto (ejemplo)' },
];
const RATES: Array<[BolivianDepartment, string, number, number | null]> = [
  [D.SANTA_CRUZ, 'Santa Cruz', 15, 25],
  [D.COCHABAMBA, 'Cochabamba', 14, 22],
  [D.CHUQUISACA, 'Sucre', 10, null],
  [D.TARIJA, 'Tarija', 10, null],
  [D.ORURO, 'Oruro', 10, null],
];

// ============================================================ catálogo
type SubDef = { name: string; fields?: string[]; items: string[]; price: [number, number] };
type CatDef = { name: string; measurements?: boolean; subs: SubDef[]; storeWords: string[] };
const ROPA_SIZES = ['XS', 'S', 'M', 'L', 'XL'];
const CATALOG: CatDef[] = [
  {
    name: 'Ropa', measurements: true, storeWords: ['Moda', 'Boutique', 'Estilo', 'Closet', 'Textiles', 'Urban Wear'],
    subs: [
      { name: 'Poleras', fields: ['largo', 'ancho_pecho', 'hombros', 'largo_manga'], items: ['Polera oversize', 'Polera básica', 'Polera estampada', 'Polera manga larga', 'Polera cuello V'], price: [45, 160] },
      { name: 'Camisas', fields: ['largo', 'ancho_pecho', 'hombros', 'largo_manga', 'contorno_cuello'], items: ['Camisa de lino', 'Camisa a cuadros', 'Camisa formal', 'Camisa jean'], price: [90, 260] },
      { name: 'Chamarras y abrigos', fields: ['largo', 'ancho_pecho', 'hombros', 'largo_manga'], items: ['Chamarra de cuero sintético', 'Chamarra inflable', 'Abrigo de lana', 'Rompevientos', 'Chamarra de alpaca'], price: [180, 650] },
      { name: 'Pantalones y jeans', fields: ['largo', 'cintura', 'cadera', 'tiro', 'entrepierna', 'ancho_basta'], items: ['Jean recto', 'Jean skinny', 'Pantalón cargo', 'Pantalón de vestir', 'Jogger'], price: [120, 320] },
      { name: 'Shorts', fields: ['largo', 'cintura', 'cadera', 'tiro'], items: ['Short de jean', 'Short deportivo', 'Bermuda'], price: [60, 150] },
      { name: 'Vestidos', fields: ['largo', 'busto', 'cintura', 'cadera'], items: ['Vestido floral', 'Vestido de fiesta', 'Vestido casual', 'Vestido largo'], price: [150, 480] },
      { name: 'Faldas', fields: ['largo', 'cintura', 'cadera'], items: ['Falda plisada', 'Falda de jean', 'Falda midi'], price: [80, 220] },
    ],
  },
  {
    name: 'Calzado', measurements: true, storeWords: ['Calzados', 'Pasos', 'Zapatería', 'Sneakers'],
    subs: [
      { name: 'Zapatillas', fields: ['largo_pie'], items: ['Zapatillas urbanas', 'Zapatillas running', 'Zapatillas de lona', 'Zapatillas de cuero'], price: [180, 750] },
      { name: 'Botas', fields: ['largo_pie'], items: ['Botas de trekking', 'Botines de cuero', 'Botas de lluvia'], price: [220, 690] },
      { name: 'Sandalias', fields: ['largo_pie'], items: ['Sandalias de cuero', 'Ojotas', 'Sandalias plataforma'], price: [60, 260] },
    ],
  },
  {
    name: 'Electrónica', storeWords: ['Tecno', 'Digital', 'Gadgets', 'Electro', 'Smart Store'],
    subs: [
      { name: 'Celulares', items: ['Celular 128GB 6.5"', 'Celular 256GB cámara triple', 'Celular básico dual SIM', 'Celular gama media 5G'], price: [650, 6500] },
      { name: 'Audífonos', items: ['Audífonos inalámbricos', 'Audífonos over-ear', 'Auriculares deportivos', 'Audífonos gamer con micrófono'], price: [60, 900] },
      { name: 'Accesorios de celular', items: ['Cargador rápido 30W', 'Funda antigolpes', 'Power bank 20000mAh', 'Cable USB-C 2m', 'Mica de vidrio templado'], price: [15, 260] },
      { name: 'Computación', items: ['Mouse inalámbrico', 'Teclado mecánico', 'Monitor 24"', 'Laptop 15.6" 16GB', 'Disco SSD 1TB', 'Webcam Full HD'], price: [70, 7800] },
      { name: 'Smartwatches', items: ['Reloj inteligente deportivo', 'Banda fitness', 'Smartwatch con GPS'], price: [150, 2200] },
    ],
  },
  {
    name: 'Hogar', storeWords: ['Casa', 'Hogar', 'Deco', 'Rincón'],
    subs: [
      { name: 'Cocina', items: ['Juego de ollas', 'Licuadora 1.5L', 'Sartén antiadherente', 'Set de cuchillos', 'Hervidor eléctrico', 'Termo de acero'], price: [40, 950] },
      { name: 'Decoración', items: ['Lámpara de mesa', 'Cuadro decorativo', 'Espejo redondo', 'Cojín bordado', 'Tapiz andino'], price: [35, 480] },
      { name: 'Muebles', items: ['Silla de escritorio', 'Mesa de noche', 'Estante de madera', 'Banco de pino'], price: [180, 1900] },
      { name: 'Ropa de cama', items: ['Juego de sábanas 2 plazas', 'Frazada de alpaca', 'Edredón', 'Almohada viscoelástica'], price: [70, 690] },
    ],
  },
  {
    name: 'Belleza', storeWords: ['Beauty', 'Glow', 'Belleza', 'Cosmética'],
    subs: [
      { name: 'Maquillaje', items: ['Base líquida', 'Paleta de sombras', 'Labial mate', 'Máscara de pestañas', 'Corrector'], price: [25, 260] },
      { name: 'Cuidado de la piel', items: ['Crema hidratante', 'Protector solar FPS 50', 'Sérum vitamina C', 'Limpiador facial'], price: [35, 320] },
      { name: 'Perfumes', items: ['Perfume floral 100ml', 'Colonia fresca 50ml', 'Body splash'], price: [60, 850] },
    ],
  },
  {
    name: 'Deportes', storeWords: ['Sport', 'Deportes', 'Fit', 'Activa'],
    subs: [
      { name: 'Fitness', items: ['Mancuernas 5kg', 'Colchoneta de yoga', 'Banda elástica', 'Cuerda para saltar', 'Kettlebell 8kg'], price: [25, 520] },
      { name: 'Ciclismo', items: ['Casco de ciclismo', 'Luces LED para bici', 'Candado en U', 'Guantes de ciclismo'], price: [35, 480] },
      { name: 'Fútbol', items: ['Pelota de fútbol N°5', 'Canilleras', 'Camiseta de entrenamiento', 'Guantes de arquero'], price: [40, 380] },
    ],
  },
  {
    name: 'Juguetes', storeWords: ['Juguetería', 'Kids', 'Diversión'],
    subs: [
      { name: 'Didácticos', items: ['Rompecabezas 500 piezas', 'Bloques de construcción', 'Juego de memoria', 'Ábaco de madera'], price: [30, 320] },
      { name: 'Peluches', items: ['Peluche de llama', 'Oso de peluche grande', 'Peluche de alpaca'], price: [35, 260] },
      { name: 'Juegos de mesa', items: ['Juego de mesa familiar', 'Ajedrez de madera', 'Cartas UNO', 'Dominó'], price: [25, 280] },
    ],
  },
  {
    name: 'Mascotas', storeWords: ['Pet', 'Mascotas', 'Huellitas'],
    subs: [
      { name: 'Perros', items: ['Correa retráctil', 'Cama para perro', 'Juguete mordedor', 'Plato doble acero'], price: [25, 380] },
      { name: 'Gatos', items: ['Rascador para gato', 'Arenero', 'Juguete con plumas', 'Fuente de agua'], price: [20, 450] },
    ],
  },
  {
    name: 'Accesorios de moda', storeWords: ['Accesorios', 'Bijou', 'Detalles'],
    subs: [
      { name: 'Bolsos y mochilas', items: ['Mochila urbana', 'Bolso de cuero', 'Riñonera', 'Aguayo bolso'], price: [60, 520] },
      { name: 'Relojes', items: ['Reloj analógico', 'Reloj digital', 'Reloj de acero'], price: [80, 1200] },
      { name: 'Joyería', items: ['Aretes de plata', 'Collar de plata 950', 'Pulsera tejida', 'Anillo ajustable'], price: [25, 650] },
    ],
  },
];
const COLORS_TXT = ['negro', 'blanco', 'azul', 'rojo', 'verde', 'gris', 'beige', 'café', 'rosado', 'mostaza', 'vino'];
const STORE_SUFFIX = ['Andina', 'Illimani', 'del Sur', 'Express', 'Prime', 'Central', 'Oriente', 'Valle', 'Altiplano', 'Bolivia', 'Plus', 'Total', 'Mix', 'Nova', 'Pura', 'Kantuta', 'Tunari', 'Sajama'];

// ============================================================ personas
const FIRST = ['Daniela', 'Marco', 'Lucía', 'Carlos', 'Andrea', 'Jorge', 'Valeria', 'Luis', 'Camila', 'José', 'Mariana', 'Diego', 'Gabriela', 'Fernando', 'Paola', 'Miguel', 'Carla', 'Rodrigo', 'Natalia', 'Sergio', 'Ximena', 'Álvaro', 'Fabiola', 'Hugo', 'Sofía', 'Ricardo', 'Paula', 'Mauricio', 'Verónica', 'Wilson', 'Lorena', 'Javier', 'Roxana', 'Iván', 'Patricia', 'Edwin', 'Claudia', 'Ronald', 'Silvia', 'Grover'];
const LAST = ['Quispe', 'Mamani', 'Rojas', 'Flores', 'Condori', 'Gutiérrez', 'Choque', 'Vargas', 'Suárez', 'Áñez', 'Rodríguez', 'Fernández', 'Pérez', 'Torrez', 'Apaza', 'Limachi', 'Céspedes', 'Montaño', 'Arce', 'Villca', 'Guzmán', 'Salazar', 'Zeballos', 'Ortiz', 'Chávez', 'Mendoza', 'Aguilar', 'Ticona', 'Huanca', 'Justiniano'];
const personName = () => `${pick(FIRST)} ${pick(LAST)}`;
let phoneSeq = 0;
const takenPhones = new Set<string>();
function nextPhone() {
  let p: string;
  do p = `+591799${pad(++phoneSeq, 5)}`; // +59179900001 … (formato válido de celular boliviano)
  while (takenPhones.has(p));
  return p;
}

// ============================================================ tipos internos
type Zone = { id: string; area: string; code: string; dep: BolivianDepartment; city: string; lat: number; lng: number };
type UserRow = Prisma.UserCreateManyInput & { id: string };
type Store = {
  id: string; userId: string; name: string; dep: BolivianDepartment; city: string; area: string; zone: Zone; lat: number; lng: number;
  catIdx: number; commission: number; planCode: string; autoReply: boolean; staffUserIds: string[]; approved: boolean; createdAt: number;
};
type Product = {
  id: string; sellerId: string; store: Store; title: string; price: number; cost: number | null; subcategoryId: string; categoryId: string;
  sizes: string[]; status: 'ACTIVE' | 'PAUSED' | 'BANNED'; deleted: boolean; publishedAt: number | null; offer?: { id: string; type: 'PERCENTAGE' | 'FIXED_AMOUNT'; value: number; startsAt: number; endsAt: number | null; status: string };
};
type Buyer = { id: string; userId: string; name: string; phone: string; addresses: Array<{ id: string; zone: Zone; lat: number; lng: number; reference: string | null; from: string | null; to: string | null; isDefault: boolean }> };
type Rider = { id: string; userId: string; area: string; dep: BolivianDepartment; city: string; type: RiderType };

// buffers de inserción
const rows: Record<string, any[]> = {};
const push = (model: string, row: any) => (rows[model] ??= []).push(row);

async function flush(model: string, delegate: { createMany: (a: any) => Promise<any> }) {
  const list = rows[model] ?? [];
  for (let i = 0; i < list.length; i += 1000) await delegate.createMany({ data: list.slice(i, i + 1000) });
  if (list.length) console.log(`  ${model.padEnd(22)} ${list.length}`);
  rows[model] = [];
}

// ============================================================ seguridad
function assertSafeTarget() {
  const url = process.env.DATABASE_URL ?? '';
  let host = '';
  let db = '';
  try {
    const u = new URL(url);
    host = u.hostname;
    db = u.pathname.replace('/', '');
  } catch {
    throw new Error('DATABASE_URL inválida');
  }
  const local = /^(localhost|127\.|::1|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|host\.docker\.internal$|postgres$|db$)/.test(host);
  console.log(`Base destino: ${host}/${db} · escala ${SCALE}`);
  if (!local && process.env.SEED_LARGE_ALLOW_REMOTE !== 'true') {
    throw new Error(`La base ${host} no es local. Si de verdad es una base de pruebas, agrega --allow-remote`);
  }
}

// ============================================================ limpieza
async function cleanup() {
  console.log('Borrando datos de carga anteriores…');
  await prisma.$transaction(
    async (tx) => {
      const q = (sql: string) => tx.$executeRawUnsafe(sql);
      await q(`CREATE TEMP TABLE _u ON COMMIT DROP AS SELECT id FROM "User" WHERE email LIKE '%@${DOMAIN}'`);
      await q(`CREATE TEMP TABLE _s ON COMMIT DROP AS SELECT id FROM "SellerProfile" WHERE "userId" IN (SELECT id FROM _u)`);
      await q(`CREATE TEMP TABLE _b ON COMMIT DROP AS SELECT id FROM "BuyerProfile" WHERE "userId" IN (SELECT id FROM _u)`);
      await q(`CREATE TEMP TABLE _d ON COMMIT DROP AS SELECT id FROM "DeliveryProfile" WHERE "userId" IN (SELECT id FROM _u)`);
      await q(`CREATE TEMP TABLE _p ON COMMIT DROP AS SELECT id FROM "Product" WHERE "sellerId" IN (SELECT id FROM _s)`);
      await q(`CREATE TEMP TABLE _o ON COMMIT DROP AS SELECT id FROM "OrderTicket" WHERE "buyerId" IN (SELECT id FROM _b) OR "productId" IN (SELECT id FROM _p)`);
      await q(`CREATE TEMP TABLE _sh ON COMMIT DROP AS SELECT id FROM "Shipment" WHERE "buyerId" IN (SELECT id FROM _b)`);
      await q(`CREATE TEMP TABLE _i ON COMMIT DROP AS SELECT id FROM "PaymentIntent" WHERE "buyerId" IN (SELECT id FROM _b) OR "sellerId" IN (SELECT id FROM _s)`);
      await q(`CREATE TEMP TABLE _c ON COMMIT DROP AS SELECT id FROM "ChatSession" WHERE "buyerId" IN (SELECT id FROM _b) OR "sellerId" IN (SELECT id FROM _s) OR "productId" IN (SELECT id FROM _p)`);
      await q(`CREATE TEMP TABLE _r ON COMMIT DROP AS SELECT id FROM "DeliveryRun" WHERE "optimizationRef" = '${RUN_TAG}' OR "riderId" IN (SELECT id FROM _d)`);
      const steps = [
        `DELETE FROM "Message" WHERE "chatSessionId" IN (SELECT id FROM _c) OR "senderId" IN (SELECT id FROM _u)`,
        `DELETE FROM "ChatSession" WHERE id IN (SELECT id FROM _c)`,
        `DELETE FROM "Review" WHERE "buyerId" IN (SELECT id FROM _b) OR "sellerId" IN (SELECT id FROM _s) OR "orderId" IN (SELECT id FROM _o)`,
        `DELETE FROM "StaffResponseStat" WHERE "sellerId" IN (SELECT id FROM _s) OR "staffUserId" IN (SELECT id FROM _u)`,
        `DELETE FROM "CustodyEvent" WHERE "shipmentId" IN (SELECT id FROM _sh) OR "orderId" IN (SELECT id FROM _o)`,
        `DELETE FROM "HandoffToken" WHERE "shipmentId" IN (SELECT id FROM _sh)`,
        `DELETE FROM "RiderTrackPoint" WHERE "riderId" IN (SELECT id FROM _d) OR "runId" IN (SELECT id FROM _r)`,
        `DELETE FROM "PaymentLog" WHERE "orderId" IN (SELECT id FROM _o) OR "paymentIntentId" IN (SELECT id FROM _i) OR "shipmentId" IN (SELECT id FROM _sh) OR "sellerId" IN (SELECT id FROM _s)`,
        `DELETE FROM "SupportTicket" WHERE "creatorId" IN (SELECT id FROM _u) OR "relatedEntityId" IN (SELECT id FROM _o) OR "relatedEntityId" IN (SELECT id FROM _i)`,
        `DELETE FROM "Notification" WHERE "userId" IN (SELECT id FROM _u)`,
        `DELETE FROM "FeaturedPlacement" WHERE "sellerId" IN (SELECT id FROM _s)`,
        `DELETE FROM "FeaturedCredit" WHERE "sellerId" IN (SELECT id FROM _s)`,
        `DELETE FROM "OrderTicket" WHERE id IN (SELECT id FROM _o)`,
        `DELETE FROM "RunStop" WHERE "runId" IN (SELECT id FROM _r) OR "shipmentId" IN (SELECT id FROM _sh)`,
        `DELETE FROM "DeliveryRun" WHERE id IN (SELECT id FROM _r)`,
        `UPDATE "RunStop" SET "sellerId" = NULL WHERE "sellerId" IN (SELECT id FROM _s)`,
        `DELETE FROM "Shipment" WHERE id IN (SELECT id FROM _sh)`,
        `DELETE FROM "PaymentIntent" WHERE id IN (SELECT id FROM _i)`,
        `DELETE FROM "SellerSubscription" WHERE "sellerId" IN (SELECT id FROM _s)`,
        `DELETE FROM "Offer" WHERE "sellerId" IN (SELECT id FROM _s)`,
        `DELETE FROM "CartItem" WHERE "productId" IN (SELECT id FROM _p) OR "cartId" IN (SELECT id FROM "Cart" WHERE "buyerId" IN (SELECT id FROM _b))`,
        `DELETE FROM "Cart" WHERE "buyerId" IN (SELECT id FROM _b)`,
        `DELETE FROM "Favorite" WHERE "userId" IN (SELECT id FROM _u) OR "productId" IN (SELECT id FROM _p)`,
        `DELETE FROM "ViewDaily" WHERE "targetId" IN (SELECT id FROM _p) OR "targetId" IN (SELECT id FROM _s)`,
        `DELETE FROM "StoreStaff" WHERE "sellerId" IN (SELECT id FROM _s) OR "userId" IN (SELECT id FROM _u)`,
        `DELETE FROM "ProductVariant" WHERE "productId" IN (SELECT id FROM _p)`,
        `DELETE FROM "Product" WHERE id IN (SELECT id FROM _p)`,
        `DELETE FROM "BuyerAddress" WHERE "buyerId" IN (SELECT id FROM _b)`,
        `DELETE FROM "IdentityVerification" WHERE "userId" IN (SELECT id FROM _u)`,
        `DELETE FROM "RiderApplication" WHERE "userId" IN (SELECT id FROM _u)`,
        `DELETE FROM "WarehouseStaff" WHERE "userId" IN (SELECT id FROM _u)`,
        `DELETE FROM "UserDevice" WHERE "userId" IN (SELECT id FROM _u)`,
        `DELETE FROM "ContactChangeRequest" WHERE "userId" IN (SELECT id FROM _u)`,
        `DELETE FROM "PasswordResetCode" WHERE "userId" IN (SELECT id FROM _u)`,
        `DELETE FROM "AuditLog" WHERE "changedBy" IN (SELECT id FROM _u)`,
        `DELETE FROM "SellerProfile" WHERE id IN (SELECT id FROM _s)`,
        `DELETE FROM "BuyerProfile" WHERE id IN (SELECT id FROM _b)`,
        `DELETE FROM "DeliveryShiftRider" WHERE "deliveryProfileId" IN (SELECT id FROM _d)`,
        `DELETE FROM "DeliveryShift" WHERE "name" LIKE '${SHIFT_PREFIX}%'`,
        `DELETE FROM "DeliveryProfile" WHERE id IN (SELECT id FROM _d)`,
        `DELETE FROM "User" WHERE id IN (SELECT id FROM _u)`,
      ];
      for (const s of steps) await q(s);
    },
    { timeout: 10 * 60_000, maxWait: 60_000 },
  );
  console.log('  listo');
}

// ============================================================ configuración base
async function upsertConfig() {
  const plans = await prisma.subscriptionPlan.findMany({ include: { options: { where: { isActive: true } } } });
  const byCode = new Map(plans.map((p) => [p.code, p]));
  for (const code of ['SIN_SUSCRIPCION', 'TIENDA']) {
    if (!byCode.has(code)) throw new Error(`Falta el plan ${code}: corre primero el seed base (npx prisma db seed)`);
  }

  // Zonas
  const zones: Zone[] = [];
  for (const c of CITIES) {
    const city = canonicalCity(c.city);
    const area = zoneKey(c.dep, city);
    for (let i = 0; i < c.zones.length; i++) {
      const [code, name] = c.zones[i];
      // Si el admin ya creó la zona (mismo código o mismo nombre en el área) se reutiliza
      // Color que no use otra zona de la ciudad (BT9 del 05-11)
      const z =
        (await prisma.deliveryZone.findFirst({ where: { area, OR: [{ code }, { name }] } })) ??
        (await prisma.deliveryZone.create({
          data: { department: c.dep, city, area, name, code, sortOrder: i, color: freeZoneColor((await prisma.deliveryZone.findMany({ where: { area }, select: { color: true } })).map((x) => x.color)) },
        }));
      zones.push({ id: z.id, area, code, dep: c.dep, city, lat: jitter(c.lat, 0.02), lng: jitter(c.lng, 0.02) });
    }
  }
  await dedupeZoneColors(prisma);
  // Depósitos
  const warehouses = new Map<string, { id: string; code: string; lat: number; lng: number }>();
  for (const w of WAREHOUSES) {
    const city = canonicalCity(w.city);
    const zone = zoneKey(w.dep, city);
    // Un depósito activo por zona: si ya hay uno (de otro código) se usa ese
    const row =
      (await prisma.warehouse.findFirst({ where: { zone, isActive: true }, orderBy: { createdAt: 'asc' } })) ??
      (await prisma.warehouse.upsert({
        where: { code: w.code },
        update: {},
        create: { code: w.code, name: w.name, department: w.dep, city, zone, address: w.address, lat: w.lat, lng: w.lng, phone: '70000100' },
      }));
    if (!warehouses.has(row.zone)) warehouses.set(row.zone, { id: row.id, code: row.code, lat: Number(row.lat), lng: Number(row.lng) });
  }
  // Tarifas de delivery por ciudad
  const norm = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  for (const [dep, city, fee, priorityFee] of RATES) {
    const sameDep = await prisma.deliveryRate.findMany({ where: { department: dep } });
    if (!sameDep.some((r) => r.city && norm(canonicalCity(r.city)) === norm(city))) await prisma.deliveryRate.create({ data: { department: dep, city, fee, priorityFee } });
  }
  const rates = await prisma.deliveryRate.findMany({ where: { isActive: true } });
  const intercity = await prisma.intercityRate.findMany({ where: { isActive: true } });

  // Categorías
  const categories: Array<{ id: string; def: CatDef; subs: Array<{ id: string; def: SubDef }> }> = [];
  for (const cat of CATALOG) {
    const c = await prisma.category.upsert({
      where: { name: cat.name },
      update: {},
      create: { name: cat.name, requiresMeasurements: !!cat.measurements, imageUrl: pic(`cat-${cat.name}`, 600, 400) },
    });
    if (!c.imageUrl) await prisma.category.update({ where: { id: c.id }, data: { imageUrl: pic(`cat-${cat.name}`, 600, 400) } });
    const subs: Array<{ id: string; def: SubDef }> = [];
    for (const s of cat.subs) {
      const sc = await prisma.subcategory.upsert({
        where: { categoryId_name: { categoryId: c.id, name: s.name } },
        update: {},
        create: { name: s.name, categoryId: c.id, measurementFields: s.fields ?? [], imageUrl: pic(`sub-${s.name}`, 400, 400) },
      });
      subs.push({ id: sc.id, def: { ...s, fields: sc.measurementFields.length ? sc.measurementFields : s.fields } });
    }
    categories.push({ id: c.id, def: cat, subs });
  }

  const featuredRates = await prisma.featuredRate.findMany({ where: { department: null, isActive: true } });
  return { plans: byCode, zones, warehouses, rates, intercity, categories, featuredRates };
}

function rateFor(rates: Array<{ department: BolivianDepartment | null; city: string | null; fee: Prisma.Decimal; priorityFee: Prisma.Decimal | null }>, dep: BolivianDepartment, city: string) {
  const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  return (
    rates.find((r) => r.department === dep && r.city && norm(canonicalCity(r.city)) === norm(city)) ??
    rates.find((r) => r.department === dep && !r.city) ??
    rates.find((r) => !r.department && !r.city)!
  );
}

// ============================================================ principal
async function main() {
  assertSafeTarget();
  const already = await prisma.user.count({ where: { email: { endsWith: `@${DOMAIN}` } } });
  if (already && process.env.SEED_LARGE_RESET !== 'true' && process.env.SEED_LARGE_ONLY_RESET !== 'true') {
    console.log(`Ya hay ${already} usuarios de carga (@${DOMAIN}). Para regenerarlos: npm run db:seed:large -- --reset`);
    // Igual se reindexa y se limpia la caché: deja la búsqueda y las categorías al día
    await syncCatalogAfterDataLoad(prisma);
    return;
  }
  if (already) await cleanup();
  if (process.env.SEED_LARGE_ONLY_RESET === 'true') {
    await syncCatalogAfterDataLoad(prisma);
    return;
  }

  const t0 = Date.now();
  const cfg = await upsertConfig();
  for (const u of await prisma.user.findMany({ where: { phone: { startsWith: '+591799' } }, select: { phone: true } })) takenPhones.add(u.phone);
  const passwordHash = await bcrypt.hash(PASSWORD, await bcrypt.genSalt());
  const zonesByArea = new Map<string, Zone[]>();
  for (const z of cfg.zones) (zonesByArea.get(z.area) ?? zonesByArea.set(z.area, []).get(z.area)!).push(z);
  const cityWeights = CITIES.map((c) => [c, c.weight] as [CityDef, number]);
  const zoneInCity = (c: CityDef) => {
    const city = canonicalCity(c.city);
    const area = zoneKey(c.dep, city);
    const inCity = cfg.zones.filter((z) => z.area === area && z.city === city);
    return pick(inCity.length ? inCity : zonesByArea.get(area)!);
  };
  const planOpt = (code: string, period: 'NONE' | 'MONTHLY' | 'ANNUAL') => {
    const p = cfg.plans.get(code)!;
    return p.options.find((o) => o.billingPeriod === period) ?? p.options[0];
  };

  // ------------------------------------------------------------ usuarios
  console.log('Generando datos…');
  const users: UserRow[] = [];
  const newUser = (prefix: string, i: number, roles: Role[], name: string, createdAt: number, extra: Partial<UserRow> = {}): UserRow => {
    const u: UserRow = {
      id: randomUUID(),
      email: `${prefix}${pad(i)}@${DOMAIN}`,
      phone: nextPhone(),
      passwordHash,
      displayName: name,
      roles,
      status: 'ACTIVE',
      profilePictureUrl: chance(0.6) ? logoPic(name) : null,
      createdAt: at(createdAt),
      ...extra,
    };
    users.push(u);
    return u;
  };

  const admin = newUser('admin', 1, [Role.ADMIN, Role.SUPPORT], 'Admin Carga', NOW - 400 * DAY);
  const agents = Array.from({ length: 4 }, (_, i) => newUser('soporte', i + 1, [Role.SUPPORT], `Soporte ${personName()}`, NOW - int(100, 380) * DAY));

  // ------------------------------------------------------------ tiendas
  const stores: Store[] = [];
  const storeNames = new Set<string>();
  const STORE_COUNT = n(45);
  for (let i = 1; i <= STORE_COUNT; i++) {
    const c = weighted(cityWeights);
    const catIdx = int(0, CATALOG.length - 1);
    const cat = CATALOG[catIdx];
    let name = `${pick(cat.storeWords)} ${pick(STORE_SUFFIX)}`;
    while (storeNames.has(name)) name = `${pick(cat.storeWords)} ${pick(STORE_SUFFIX)} ${int(2, 99)}`;
    storeNames.add(name);
    const createdAt = NOW - int(30, 420) * DAY;
    const owner = newUser('tienda', i, [Role.BUYER, Role.SELLER], personName(), createdAt);
    const zone = zoneInCity(c);
    // Lanzamiento (19-11): plan único TIENDA (60 Bs/mes, sin comisión); 10 % sin suscripción (la prueba se les venció: no venden)
    const planCode = weighted([['TIENDA', 90], ['SIN_SUSCRIPCION', 10]]);
    const period = planCode === 'TIENDA' ? 'MONTHLY' : 'NONE';
    const opt = planOpt(planCode, period);
    const approved = i <= 3 || chance(0.92);
    stores.push({
      id: randomUUID(), userId: owner.id, name, dep: c.dep, city: canonicalCity(c.city), area: zone.area, zone,
      lat: jitter(zone.lat, 0.008), lng: jitter(zone.lng, 0.008), catIdx, commission: Number(opt.commissionPercentage),
      planCode, autoReply: chance(0.7), staffUserIds: [], approved, createdAt,
    });
    (stores[stores.length - 1] as any).period = period;
    (stores[stores.length - 1] as any).optId = opt.id;
    (stores[stores.length - 1] as any).price = Number(opt.price);
  }
  // Encargados (máx. 4 activos por tienda)
  let staffIdx = 0;
  for (const s of stores) {
    const k = weighted([[0, 45], [1, 35], [2, 15], [3, 5]]);
    for (let j = 0; j < k; j++) {
      const u = newUser('encargado', ++staffIdx, [Role.STORE_MANAGER], personName(), s.createdAt + int(1, 20) * DAY);
      s.staffUserIds.push(u.id);
      push('storeStaff', { id: randomUUID(), sellerId: s.id, userId: u.id, isActive: chance(0.92), canPrepareOrders: chance(0.7), createdAt: at(s.createdAt + DAY) });
    }
  }

  // ------------------------------------------------------------ compradores
  const buyers: Buyer[] = [];
  const BUYER_COUNT = n(350);
  for (let i = 1; i <= BUYER_COUNT; i++) {
    const c = weighted(cityWeights);
    const name = personName();
    const status = weighted([['ACTIVE', 96], ['SUSPENDED', 2], ['PENDING_VERIFICATION', 1.5], ['BANNED', 0.5]] as Array<[any, number]>);
    const u = newUser('comprador', i, [Role.BUYER], name, NOW - int(1, 400) * DAY, { status, strikes: status === 'ACTIVE' ? 0 : int(1, 3) });
    const b: Buyer = { id: randomUUID(), userId: u.id, name, phone: u.phone.replace('+591', ''), addresses: [] };
    const k = weighted([[1, 60], [2, 30], [3, 10]]);
    for (let j = 0; j < k; j++) {
      const zc = j === 2 ? weighted(cityWeights) : c; // a veces una tercera dirección en otra ciudad
      const zone = zoneInCity(zc);
      const fromTo = chance(0.35) ? pick([['08:00', '12:00'], ['14:00', '19:00'], ['15:00', '18:00'], ['09:00', '18:00']]) : [null, null];
      b.addresses.push({
        id: randomUUID(), zone, lat: jitter(zone.lat, 0.01), lng: jitter(zone.lng, 0.01),
        reference: chance(0.7) ? pick(['Edificio azul, piso 3', 'Portón negro', 'Frente a la farmacia', 'Casa esquina, timbre 2', 'Al lado del mercado', 'Condominio, torre B']) : null,
        from: fromTo[0], to: fromTo[1], isDefault: j === 0,
      });
    }
    buyers.push(b);
  }
  // Las tiendas también compran (rol BUYER): perfil de comprador vacío
  const ownerBuyers = new Map<string, string>();
  for (const s of stores) ownerBuyers.set(s.userId, randomUUID());

  // ------------------------------------------------------------ repartidores, depósitos, postulantes
  const riders: Rider[] = [];
  let riderIdx = 0;
  for (const c of CITIES) {
    const city = canonicalCity(c.city);
    const area = zoneKey(c.dep, city);
    const big = c.weight >= 12;
    const plan: Array<[RiderType, number]> = [[RiderType.STANDARD, big ? n(4) : 1], [RiderType.PRIORITY, rateFor(cfg.rates, c.dep, city).priorityFee != null ? (big ? n(2) : 1) : 0]];
    for (const [type, count] of plan) {
      for (let j = 0; j < count; j++) {
        const u = newUser('repartidor', ++riderIdx, [Role.DELIVERY], personName(), NOW - int(20, 300) * DAY);
        riders.push({ id: randomUUID(), userId: u.id, area, dep: c.dep, city, type });
      }
    }
  }
  const operators: Array<{ userId: string; warehouseId: string }> = [];
  let opIdx = 0;
  for (const [, w] of cfg.warehouses) {
    for (let j = 0; j < (['LPZ', 'SCZ', 'CBB'].includes(w.code) ? 2 : 1); j++) {
      const u = newUser('deposito', ++opIdx, [Role.WAREHOUSE_OPERATOR], `Operador ${w.code} ${personName()}`, NOW - int(20, 200) * DAY);
      operators.push({ userId: u.id, warehouseId: w.id });
    }
  }
  const applicants = Array.from({ length: n(10) }, (_, i) => newUser('postulante', i + 1, [Role.BUYER], personName(), NOW - int(1, 20) * DAY));

  // ------------------------------------------------------------ perfiles
  let ciSeq = 4_000_000;
  const nextCi = () => String((ciSeq += int(1, 4)));
  const sellerCi = new Map<string, string>();
  for (const s of stores) {
    const ci = nextCi();
    sellerCi.set(s.id, ci);
    const cat = cfg.categories[s.catIdx];
    push('sellerProfile', {
      id: s.id, userId: s.userId, storeName: s.name, logoUrl: logoPic(s.name), bannerUrl: pic(`banner-${s.name}`, 1200, 400),
      description: `${s.name}: ${cat.def.name.toLowerCase()} en ${s.city}. Envíos a todo el país con Jast.`,
      storeCategoryId: cat.id, storeSubcategoryId: cat.subs[0].id, department: s.dep, city: s.city,
      kycStatus: s.approved ? 'APPROVED' : pick(['PENDING', 'MANUAL_REVIEW', 'REJECTED']), kycCiNumber: encryptDeterministic(ci),
      bankName: 'Banco de Prueba', bankAccount: encryptDeterministic(`1999${pad(stores.indexOf(s) + 1, 4)}`),
      bankCode: WITH_BANK ? encryptDeterministic('1001') : null, accountNumber: WITH_BANK ? encryptDeterministic(`1999${pad(stores.indexOf(s) + 1, 4)}`) : null,
      pickupZoneId: s.zone.id, pickupReference: pick(['Puerta verde, timbre 2', 'Galería, local 14', 'Planta baja, vitrina', 'Frente a la plaza', 'Mercado, puesto 32']),
      pickupLat: s.lat, pickupLng: s.lng, pickupPhone: `7${int(1000000, 9999999)}`, pickupHours: pick(['Lun a Sáb 9:00–19:00', 'Lun a Vie 10:00–18:00', 'Todos los días 9:00–20:00']),
      autoReplyEnabled: s.autoReply, autoReplyTemplate: s.autoReply && chance(0.5) ? `¡Hola! Gracias por escribir a ${s.name}. Te respondemos en minutos.` : null,
      planId: cfg.plans.get(s.planCode)!.id, createdAt: at(s.createdAt),
    });
    push('buyerProfile', { id: ownerBuyers.get(s.userId), userId: s.userId, createdAt: at(s.createdAt) });
  }
  for (const b of buyers) {
    push('buyerProfile', { id: b.id, userId: b.userId, preferredDepartment: b.addresses[0].zone.dep, preferredCity: b.addresses[0].zone.city });
    for (const a of b.addresses) {
      push('buyerAddress', {
        id: a.id, buyerId: b.id, label: a.isDefault ? 'Casa' : pick(['Oficina', 'Trabajo', 'Casa de mis papás', 'Depa']), department: a.zone.dep, city: a.zone.city,
        zoneId: a.zone.id, reference: a.reference, lat: a.lat, lng: a.lng, phone: b.phone, receptionFrom: a.from, receptionTo: a.to, isDefault: a.isDefault,
      });
    }
  }
  for (const r of riders) {
    push('deliveryProfile', {
      id: r.id, userId: r.userId, isVerified: true, isActive: chance(0.93), department: r.dep, city: r.city, riderType: r.type,
      vehicleType: r.type === 'PRIORITY' ? 'Moto' : pick(['Moto', 'Moto', 'Auto', 'Bicicleta']), licensePlate: `${4000 + riders.indexOf(r)}${pick(['ABC', 'KLM', 'XYZ', 'CRG'])}`, // única por repartidor
    });
    const ivId = randomUUID();
    const ci = nextCi();
    push('identityVerification', identity(ivId, r.userId, 'RIDER', 'APPROVED', ci, admin.id));
    push('riderApplication', {
      id: randomUUID(), userId: r.userId, status: 'APPROVED', riderType: r.type, department: r.dep, city: r.city, vehicleType: 'Moto', licensePlate: '1234CAR',
      emergencyContactName: personName(), emergencyContactPhone: `7${int(1000000, 9999999)}`, identityVerificationId: ivId, reviewedById: admin.id,
      reviewedAt: at(NOW - int(15, 200) * DAY), submittedAt: at(NOW - int(200, 260) * DAY),
    });
  }
  // Turnos de cada ciudad con depósito (en producción los arma el admin): motos
  // prioritarias todos los días 08–21; recojo lun–sáb 09–13 y entregas 14–19
  for (const [area] of cfg.warehouses) {
    const def = WAREHOUSES.find((w) => zoneKey(w.dep, canonicalCity(w.city)) === area);
    if (!def) continue;
    const city = canonicalCity(def.city);
    const shift = (label: string, type: 'PICKUP' | 'DELIVERY' | 'PRIORITY', weekdays: number[], startTime: string, endTime: string, list: Rider[]) => {
      const id = randomUUID();
      push('deliveryShift', { id, name: `${SHIFT_PREFIX}${label} ${city}`, type, department: def.dep, city, area, zoneId: null, weekdays, startTime, endTime, isActive: true });
      for (const r of list) push('deliveryShiftRider', { id: randomUUID(), shiftId: id, deliveryProfileId: r.id });
    };
    const of = (type: RiderType) => riders.filter((r) => r.area === area && r.type === type);
    shift('Motos prioritarias', 'PRIORITY', [1, 2, 3, 4, 5, 6, 7], '08:00', '21:00', of('PRIORITY'));
    shift('Recojo', 'PICKUP', [1, 2, 3, 4, 5, 6], '09:00', '13:00', of('STANDARD'));
    shift('Entregas', 'DELIVERY', [1, 2, 3, 4, 5, 6], '14:00', '19:00', of('STANDARD'));
  }
  for (const a of applicants) {
    const c = weighted(cityWeights);
    const status = weighted([['SUBMITTED', 5], ['NEEDS_CHANGES', 2], ['REJECTED', 1], ['DRAFT', 2]] as Array<[any, number]>);
    const ivId = randomUUID();
    push('identityVerification', identity(ivId, a.id, 'RIDER', status === 'SUBMITTED' ? 'MANUAL_REVIEW' : status === 'REJECTED' ? 'REJECTED' : 'PENDING', nextCi(), status === 'REJECTED' ? admin.id : null));
    push('riderApplication', {
      id: randomUUID(), userId: a.id, status, riderType: chance(0.3) ? 'PRIORITY' : 'STANDARD', department: c.dep, city: canonicalCity(c.city), vehicleType: pick(['Moto', 'Auto', 'Bicicleta']),
      licensePlate: chance(0.8) ? `${int(1000, 9999)}POS` : null, emergencyContactName: personName(), emergencyContactPhone: `7${int(1000000, 9999999)}`, identityVerificationId: ivId,
      rejectionReason: status === 'REJECTED' ? 'La foto del carnet no es legible' : status === 'NEEDS_CHANGES' ? 'Falta la placa del vehículo' : null,
      submittedAt: status === 'DRAFT' ? null : at(NOW - int(1, 10) * DAY),
    });
    push('buyerProfile', { id: randomUUID(), userId: a.id });
  }
  for (const s of stores) {
    push('identityVerification', identity(randomUUID(), s.userId, 'SELLER', s.approved ? 'APPROVED' : 'MANUAL_REVIEW', sellerCi.get(s.id)!, s.approved ? admin.id : null));
  }
  for (const o of operators) push('warehouseStaff', { id: randomUUID(), warehouseId: o.warehouseId, userId: o.userId });

  // ------------------------------------------------------------ suscripciones
  const trialOpt = planOpt('TIENDA', 'MONTHLY');
  const trialSub = (s: Store, status: string, start: number, end: number, extra: object) =>
    push('sellerSubscription', {
      id: randomUUID(), sellerId: s.id, planId: trialOpt.planId, planOptionId: trialOpt.id, status, billingPeriod: 'MONTHLY', priceSnapshot: 0, commissionSnapshot: 0,
      currentPeriodStart: at(start), currentPeriodEnd: at(end), autoRenew: true, note: 'Prueba gratis de lanzamiento', createdAt: at(start), ...extra,
    });
  for (const s of stores) {
    const st = s as any;
    if (s.planCode === 'SIN_SUSCRIPCION') {
      // Se le venció la prueba de 3 meses sin pagar: no vende
      const start = NOW - int(95, 120) * DAY;
      trialSub(s, 'EXPIRED', start, start + 90 * DAY, { graceEndsAt: null });
      continue;
    }
    const statusRoll = weighted([['TRIAL', 70], ['PAID', 24], ['GRACE', 6]]);
    if (statusRoll === 'TRIAL') {
      const start = NOW - int(1, 80) * DAY;
      trialSub(s, 'ACTIVE', start, start + 90 * DAY, {});
    } else if (statusRoll === 'GRACE') {
      // Terminó la prueba y todavía no paga la primera mensualidad
      const end = NOW - int(1, 3) * DAY;
      trialSub(s, 'GRACE', end - 90 * DAY, end, { graceEndsAt: at(end + 5 * DAY) });
    } else {
      const start = NOW - int(1, 27) * DAY;
      subscription(s, { id: trialOpt.id, price: trialOpt.price, commissionPercentage: 0, planId: trialOpt.planId }, 'MONTHLY', 'ACTIVE', start, start + 30 * DAY, {});
    }
    void st;
  }
  function subscription(s: Store, opt: { id: string; price: any; commissionPercentage: any; planId: string }, period: string, status: string, start: number, end: number, extra: object) {
    const subId = randomUUID();
    const intentId = randomUUID();
    const paidAt = start - int(5, 60) * MIN;
    push('paymentIntent', {
      id: intentId, purpose: 'SUBSCRIPTION', sellerId: s.id, itemsAmount: opt.price, totalAmount: opt.price, status: 'PAID', qrCodeUrl: pic(`qr-${intentId}`, 400, 400),
      qrExpiresAt: at(paidAt + 30 * MIN), providerRef: `GW-SUB-${intentId.slice(0, 8)}`, paidAt: at(paidAt), subscriptionId: subId, createdAt: at(paidAt - 3 * MIN),
    });
    push('paymentLog', { id: randomUUID(), paymentIntentId: intentId, sellerId: s.id, subscriptionPlanId: opt.planId, eventType: 'PAYMENT_RECEIVED', amount: opt.price, providerRef: `GW-SUB-${intentId.slice(0, 8)}`, idempotencyKey: `${RUN_TAG}-sub-${intentId}`, createdAt: at(paidAt) });
    push('sellerSubscription', {
      id: subId, sellerId: s.id, planId: opt.planId, planOptionId: opt.id, status, billingPeriod: period, priceSnapshot: opt.price, commissionSnapshot: opt.commissionPercentage,
      currentPeriodStart: at(start), currentPeriodEnd: at(end), autoRenew: chance(0.7), createdAt: at(paidAt - 3 * MIN), ...extra,
    });
  }

  // ------------------------------------------------------------ productos
  const products: Product[] = [];
  const productsByStore = new Map<string, Product[]>();
  for (const s of stores) {
    const list: Product[] = [];
    const count = s.approved ? int(12, 45) : int(0, 4);
    const cat = cfg.categories[s.catIdx];
    for (let j = 0; j < count; j++) {
      // Siempre del rubro de la tienda (antes 15 % salía de otra categoría: «Celular» en una tienda de mascotas)
      const c = cat;
      const sub = pick(c.subs);
      const color = pick(COLORS_TXT);
      const title = `${pick(sub.def.items)} ${color}${chance(0.3) ? ` ${pick(['premium', 'edición 2026', 'original', 'artesanal', 'importado', 'nuevo'])}` : ''}`;
      const price = Math.round(int(sub.def.price[0], sub.def.price[1]) / 5) * 5 - (chance(0.4) ? 0.1 : 0);
      const sizes = sub.def.fields?.length ? (sub.def.fields[0] === 'largo_pie' ? sample(['36', '37', '38', '39', '40', '41', '42', '43'], int(3, 6)).sort() : sample(ROPA_SIZES, int(2, 5)).sort((a, b) => ROPA_SIZES.indexOf(a) - ROPA_SIZES.indexOf(b))) : [];
      const status = weighted([['ACTIVE', 90], ['PAUSED', 7], ['BANNED', 3]] as Array<['ACTIVE' | 'PAUSED' | 'BANNED', number]>);
      const createdAt = s.createdAt + int(0, Math.max(1, Math.floor((NOW - s.createdAt) / DAY) - 1)) * DAY;
      const p: Product = {
        id: randomUUID(), sellerId: s.id, store: s, title, price, cost: chance(0.7) ? Math.round(price * (0.45 + rand() * 0.3) * 100) / 100 : null,
        subcategoryId: sub.id, categoryId: c.id, sizes, status, deleted: chance(0.02), publishedAt: status === 'BANNED' && chance(0.3) ? null : createdAt,
      };
      const measurements = sizes.length ? measurementsFor(sub.def.fields!, sizes) : null;
      push('product', {
        id: p.id, title, description: `${title}. ${pick(['Excelente calidad.', 'Stock limitado.', 'Ideal para regalo.', 'Hecho en Bolivia.', 'Garantía de 3 meses.', 'Envío en 24 h.'])}`,
        price: money(price), costPrice: p.cost != null ? money(p.cost) : null, stockAvailable: chance(0.05) ? 0 : int(3, 120),
        imageUrls: productPics(sub.def.name, `prod-${p.id}`, int(1, 4), title), measurements: measurements ?? Prisma.DbNull,
        publishedAt: p.publishedAt ? at(p.publishedAt) : null, viewCount: 0, department: s.dep, city: s.city, status, sellerId: s.id, subcategoryId: sub.id,
        createdAt: at(createdAt), deletedAt: p.deleted ? at(NOW - int(1, 20) * DAY) : null,
      });
      if (c.def.name === 'Electrónica' && chance(0.25)) {
        for (const vc of sample(COLORS_TXT, int(2, 3))) push('productVariant', { id: randomUUID(), productId: p.id, sku: `SKU-${p.id.slice(0, 8)}-${vc}`.toUpperCase(), color: vc, stockAvailable: int(0, 30) });
      }
      // Ofertas
      if (status === 'ACTIVE' && !p.deleted && chance(0.16)) {
        const st = weighted([['ACTIVE', 60], ['EXPIRED', 25], ['SOLD_OUT', 8], ['CANCELLED', 7]]);
        const type = chance(0.7) ? 'PERCENTAGE' : 'FIXED_AMOUNT';
        const value = type === 'PERCENTAGE' ? pick([10, 15, 20, 25, 30, 40]) : Math.max(5, Math.round(price * 0.15));
        const startsAt = st === 'ACTIVE' ? NOW - int(0, 10) * DAY : NOW - int(20, 60) * DAY;
        const endsAt = st === 'ACTIVE' ? (chance(0.7) ? NOW + int(2, 20) * DAY : null) : startsAt + int(5, 15) * DAY;
        p.offer = { id: randomUUID(), type, value, startsAt, endsAt, status: st };
        const limit = st === 'SOLD_OUT' ? int(5, 20) : chance(0.4) ? int(10, 50) : null;
        push('offer', {
          id: p.offer.id, productId: p.id, sellerId: s.id, discountType: type, discountValue: money(value), startsAt: at(startsAt), endsAt: endsAt ? at(endsAt) : null,
          salesLimit: limit, unitsSold: st === 'SOLD_OUT' ? limit : limit ? int(0, limit - 1) : int(0, 15), status: st,
        });
      }
      products.push(p);
      list.push(p);
    }
    productsByStore.set(s.id, list);
  }
  const sellable = (p: Product) => p.status === 'ACTIVE' && !p.deleted && p.publishedAt != null;
  const sellableByArea = new Map<string, Store[]>();
  for (const s of stores) if (s.approved && productsByStore.get(s.id)!.some(sellable)) (sellableByArea.get(s.area) ?? sellableByArea.set(s.area, []).get(s.area)!).push(s);
  const areasWithStores = [...sellableByArea.keys()];

  // ------------------------------------------------------------ checkouts, órdenes y envíos
  const chatKeys = new Set<string>();
  const stockReserved = new Map<string, number>();
  const sales = new Map<string, number>(); // ventas concretadas por tienda
  const productSales = new Map<string, number>();
  const shipmentsForRuns: Array<{ id: string; wh?: { id: string }; originStore: Store[]; zone: Zone; lat: number; lng: number; status: DeliveryStatus; type: DeliveryType; pickedUpAt?: number; dispatchedAt?: number; deliveredAt?: number; failed: boolean; pickupRider?: Rider; dropRider?: Rider; orderIds: string[]; storeOrders: Map<string, string[]>; isIntercity: boolean; destWh?: { id: string } }> = [];
  const disputeOrders: Array<{ orderId: string; buyer: Buyer; amount: number; resolved: boolean; refund: boolean; createdAt: number; deliveryFee: number }> = [];
  const releasedOrders: Array<{ orderId: string; buyer: Buyer; store: Store; deliveredAt: number }> = [];
  const lateClaims: Array<{ intentId: string; buyer: Buyer; createdAt: number; amount: number }> = [];
  const orderChats: Array<{ buyer: Buyer; store: Store; product: Product; orderId: string; createdAt: number; disputed: boolean }> = [];
  const notifs: Array<[string, string, string, string, string | null, number]> = [];
  const custody = (type: CustodyEventType, shipmentId: string, ts: number, method: HandoffMethod, extra: object = {}) =>
    push('custodyEvent', { id: randomUUID(), type, shipmentId, method, createdAt: at(ts), ...extra });
  const ridersIn = (area: string, type: RiderType) => riders.filter((r) => r.area === area && r.type === type);
  const shelf = (wh: { code?: string } | undefined) => `${(wh as any)?.code ?? 'DEP'}-${pick(['A', 'B', 'C', 'D'])}${int(1, 9)}-${pad(int(1, 40), 2)}`;
  const whCode = new Map([...cfg.warehouses.values()].map((w) => [w.id, w.code]));

  const CHECKOUTS = n(3500);
  for (let k = 0; k < CHECKOUTS; k++) {
    const buyer = pick(buyers);
    const addr = chance(0.8) ? buyer.addresses[0] : pick(buyer.addresses);
    // Edad del checkout: más densidad en lo reciente
    const ageMs = k < CHECKOUTS * 0.06 ? int(5, 120) * MIN : k < CHECKOUTS * 0.3 ? int(2, 7 * 24) * HOUR : Math.floor(Math.pow(rand(), 1.4) * 180 * DAY) + 7 * DAY;
    let created = NOW - ageMs;
    // Origen: misma área del comprador (local) o, 15 %, otra ciudad (interciudad)
    const localArea = sellableByArea.has(addr.zone.area) && !chance(0.15) ? addr.zone.area : pick(areasWithStores);
    const areaStores = sellableByArea.get(localArea)!.filter((s) => s.createdAt < created);
    if (!areaStores.length) continue;
    const isIntercity = localArea !== addr.zone.area;
    const originStores = sample(areaStores, chance(0.22) ? 2 : 1);
    const origin = originStores[0];
    const rate = rateFor(cfg.rates, origin.dep, origin.city);
    const type: DeliveryType = !isIntercity && rate.priorityFee != null && chance(0.2) ? 'PRIORITY' : 'STANDARD';
    const deliveryFee = Number(type === 'PRIORITY' ? rate.priorityFee : rate.fee);
    const ic = isIntercity ? cfg.intercity.find((r) => r.originDepartment === origin.dep && r.destDepartment === addr.zone.dep) : undefined;
    if (isIntercity && !ic) continue;
    const intercityFee = ic ? Number(ic.shippingFee) + Number(ic.extraDeliveryFee) : 0;
    const estimatedDays = ic?.estimatedDays ?? 0;

    // Ítems
    const items: Array<{ p: Product; qty: number; size: string | null; unit: number; offerId: string | null }> = [];
    for (const s of originStores) {
      const pool = productsByStore.get(s.id)!.filter((p) => sellable(p) && p.publishedAt! < created);
      for (const p of sample(pool, weighted([[1, 60], [2, 28], [3, 12]]))) {
        const off = p.offer && p.offer.status === 'ACTIVE' && p.offer.startsAt < created && (!p.offer.endsAt || p.offer.endsAt > created) ? p.offer : undefined;
        const unit = off ? Math.max(1, off.type === 'PERCENTAGE' ? p.price * (1 - off.value / 100) : p.price - off.value) : p.price;
        items.push({ p, qty: weighted([[1, 80], [2, 15], [3, 5]]), size: p.sizes.length ? pick(p.sizes) : null, unit: Math.round(unit * 100) / 100, offerId: off?.id ?? null });
      }
    }
    if (!items.length) continue;
    const itemsAmount = items.reduce((s, it) => s + it.unit * it.qty, 0);
    const serviceFee = new Set(items.map((i) => i.p.id)).size; // 1 Bs por producto distinto
    const total = itemsAmount + deliveryFee + intercityFee + serviceFee;

    // Resultado según la edad
    const hours = ageMs / HOUR;
    type Outcome = 'AWAITING_PAYMENT' | 'EXPIRED' | 'CANCELLED' | DeliveryStatus | 'DELIVERED_HELD' | 'RELEASED' | 'PAYOUT_FAILED' | 'DISPUTED' | 'REFUNDED' | 'DISPUTE_RELEASED';
    let outcome: Outcome;
    if (hours < 2) outcome = weighted([['AWAITING_PAYMENT', 45], ['AWAITING_STORE', 40], ['READY_FOR_PICKUP', 10], ['CANCELLED', 5]] as Array<[Outcome, number]>);
    else if (hours < 7 * 24) {
      const stages: Array<[Outcome, number]> =
        type === 'PRIORITY'
          ? [['AWAITING_STORE', 8], ['READY_FOR_PICKUP', 8], ['ASSIGNED', 7], ['PICKED_UP', 5], ['IN_TRANSIT', 7], ['DELIVERED_HELD', 30], ['RELEASED', 20], ['FAILED_DELIVERY', 3], ['DISPUTED', 4], ['EXPIRED', 8]]
          : isIntercity
            ? [['AWAITING_STORE', 8], ['READY_FOR_PICKUP', 8], ['AT_WAREHOUSE', 10], ['WITH_CARRIER', 12], ['AT_DEST_CITY', 10], ['IN_TRANSIT', 8], ['DELIVERED_HELD', 20], ['RELEASED', 10], ['FAILED_DELIVERY', 3], ['DISPUTED', 3], ['EXPIRED', 8]]
            : [['AWAITING_STORE', 10], ['READY_FOR_PICKUP', 10], ['AT_WAREHOUSE', 14], ['IN_TRANSIT', 10], ['DELIVERED_HELD', 25], ['RELEASED', 15], ['FAILED_DELIVERY', 4], ['DISPUTED', 4], ['EXPIRED', 8]];
      outcome = weighted(stages);
      // las etapas tempranas no pueden ser muy viejas
      if (['AWAITING_STORE', 'READY_FOR_PICKUP', 'ASSIGNED', 'PICKED_UP', 'AT_WAREHOUSE'].includes(outcome) && hours > 60) created = NOW - int(2, 48) * HOUR;
    } else {
      outcome = weighted([['RELEASED', 76], ['EXPIRED', 6], ['CANCELLED', 3], ['REFUNDED', 4], ['DISPUTE_RELEASED', 2], ['RETURNED_TO_STORE', 2], ['PAYOUT_FAILED', 4], ['DISPUTED', 3]] as Array<[Outcome, number]>);
    }
    // N3 del 19-11: un prioritario «listo» sin moto entra en la cola y, al
    // arrancar el back, el cron se lo da a la primera moto libre (la que el seed
    // deja libre para probar). En el seed quedan «preparando en tienda».
    if (type === 'PRIORITY' && outcome === 'READY_FOR_PICKUP') outcome = 'AWAITING_STORE';
    if (outcome === 'AWAITING_PAYMENT') created = NOW - int(2, 25) * MIN;
    // Pagadas y todavía en camino: como mucho 3 días, para que el job de
    // auto-disputa (14 días local, interciudad días de ruta + 7) no las tome
    // apenas se carga el seed (BN4 del 30-10: 48 disputas de golpe)
    if (!['AWAITING_PAYMENT', 'EXPIRED', 'CANCELLED', 'DELIVERED_HELD', 'RELEASED', 'PAYOUT_FAILED', 'DISPUTED', 'REFUNDED', 'DISPUTE_RELEASED', 'FAILED_DELIVERY', 'RETURNED_TO_STORE'].includes(outcome) && NOW - created > 72 * HOUR) {
      created = NOW - int(6, 72) * HOUR;
    }

    const intentId = randomUUID();
    const shipmentId = randomUUID();
    const paid = !['AWAITING_PAYMENT', 'EXPIRED', 'CANCELLED'].includes(outcome);
    const paidAt = Math.min(created + int(1, 15) * MIN, NOW - 30_000);
    const deliveredStates = ['DELIVERED_HELD', 'RELEASED', 'PAYOUT_FAILED', 'DISPUTED', 'REFUNDED', 'DISPUTE_RELEASED'];
    const returned = outcome === 'REFUNDED' && chance(0.3);
    const delivered = deliveredStates.includes(outcome) && !returned && !(outcome === 'DISPUTED' && hours < 7 * 24 && chance(0.25));
    const shipStatus: DeliveryStatus = delivered
      ? 'DELIVERED'
      : outcome === 'AWAITING_PAYMENT' || outcome === 'EXPIRED' || outcome === 'CANCELLED'
        ? 'AWAITING_STORE'
        : returned
          ? 'RETURNED_TO_STORE'
          : outcome === 'DISPUTED'
            ? 'FAILED_DELIVERY'
            : (outcome as DeliveryStatus);

    // Línea de tiempo del envío
    const span = Math.max(30 * MIN, Math.min((NOW - created) * 0.9, (isIntercity ? 4 + estimatedDays : type === 'PRIORITY' ? 0.25 : 2) * DAY));
    const step = (f: number) => Math.min(NOW - MIN, paidAt + span * f);
    const t: Record<string, number> = {};
    const reached = (s: DeliveryStatus) => stageIdx(shipStatus) >= stageIdx(s);
    const prio = type === 'PRIORITY';
    if (paid) {
      t.ready = step(0.12);
      if (prio) {
        if (reached('ASSIGNED')) t.assigned = step(0.16);
        if (reached('PICKED_UP')) t.pickedUp = step(0.25);
        if (reached('IN_TRANSIT')) t.dispatched = step(0.3);
      } else {
        if (reached('AT_WAREHOUSE')) { t.pickedUp = step(0.2); t.atWh = step(0.25); }
        if (isIntercity && reached('WITH_CARRIER')) t.carrier = step(0.35);
        if (isIntercity && reached('AT_DEST_CITY')) t.arrived = step(0.6);
        if (reached('IN_TRANSIT')) t.dispatched = step(isIntercity ? 0.7 : 0.5);
      }
      // Lo que está en camino salió hoy
      if (shipStatus === 'IN_TRANSIT') t.dispatched = Math.min(NOW - 5 * MIN, Math.max((t.arrived ?? t.atWh ?? t.pickedUp ?? paidAt) + 10 * MIN, NOW - int(10, 180) * MIN));
      if (shipStatus === 'DELIVERED') t.delivered = outcome === 'DELIVERED_HELD' ? Math.min(NOW - MIN, Math.max(t.dispatched + 20 * MIN, NOW - int(1, 20) * HOUR)) : step(0.8);
      if (shipStatus === 'FAILED_DELIVERY' || shipStatus === 'RETURNED_TO_STORE') t.failed = step(0.8);
      if (t.delivered && t.dispatched && t.delivered < t.dispatched) t.dispatched = t.delivered - 40 * MIN;
    }
    const originWh = !prio ? cfg.warehouses.get(origin.area) : undefined;
    const destWh = isIntercity ? cfg.warehouses.get(addr.zone.area) : undefined;
    // Los prioritarios que siguen en curso no van a la primera moto de cada
    // ciudad: así queda una libre para probar el despacho automático (BT1 del 05-11)
    const motos = ridersIn(origin.area, 'PRIORITY');
    const enCurso = ['ASSIGNED', 'PICKED_UP', 'IN_TRANSIT'].includes(shipStatus);
    const prioRider = prio && t.assigned ? pick(enCurso && motos.length > 1 ? motos.slice(1) : motos) : undefined;
    const pickupRider = prio ? prioRider : t.pickedUp ? pick(ridersIn(origin.area, 'STANDARD')) : undefined;
    const dropRider = prio ? prioRider : t.dispatched ? pick(ridersIn(addr.zone.area, 'STANDARD')) : undefined;

    const intentRow: any = {
      id: intentId, purpose: 'CHECKOUT', buyerId: buyer.id, itemsAmount: money(itemsAmount), deliveryAmount: money(deliveryFee + intercityFee), serviceFeeAmount: money(serviceFee),
      totalAmount: money(total), status: outcome === 'AWAITING_PAYMENT' ? 'AWAITING_PAYMENT' : outcome === 'EXPIRED' ? 'EXPIRED' : outcome === 'CANCELLED' ? 'CANCELLED' : 'PAID',
      qrCodeUrl: pic(`qr-${intentId}`, 400, 400), qrExpiresAt: at(outcome === 'AWAITING_PAYMENT' ? NOW + int(10, 25) * MIN : created + 30 * MIN),
      providerRef: paid ? `GW-${intentId.slice(0, 10).toUpperCase()}` : null, paidAt: paid ? at(paidAt) : null, createdAt: at(created),
    };
    push('paymentIntent', intentRow);
    if (shipStatus === 'RETURNED_TO_STORE') {
      intentRow.status = 'REFUNDED';
      intentRow.refundedAmount = money(itemsAmount);
    }
    if (paid) {
      push('paymentLog', { id: randomUUID(), paymentIntentId: intentId, eventType: 'PAYMENT_RECEIVED', amount: money(total), providerRef: `GW-${intentId.slice(0, 10).toUpperCase()}`, idempotencyKey: `${RUN_TAG}-pay-${intentId}`, rawPayload: { source: RUN_TAG }, createdAt: at(paidAt) });
      push('paymentLog', { id: randomUUID(), paymentIntentId: intentId, shipmentId, eventType: 'DELIVERY_FEE_COLLECTED', amount: money(deliveryFee + intercityFee), idempotencyKey: `delivery-fee-${shipmentId}`, createdAt: at(paidAt) });
    }
    if (outcome === 'EXPIRED' && chance(0.25)) lateClaims.push({ intentId, buyer, createdAt: created + 40 * MIN, amount: total });

    push('shipment', {
      id: shipmentId, paymentIntentId: intentId, buyerId: buyer.id, status: shipStatus, isIntercity, deliveryType: type,
      originDepartment: origin.dep, originCity: origin.city, destDepartment: addr.zone.dep, destCity: addr.zone.city, originZone: origin.area, destZone: addr.zone.area,
      originWarehouseId: originWh?.id ?? null, destWarehouseId: destWh?.id ?? null, estimatedDispatchDate: !prio && paid ? boDate(t.ready ?? created) : null,
      dropoffZoneId: addr.zone.id, dropoffReference: addr.reference, dropoffLat: addr.lat, dropoffLng: addr.lng, dropoffPhone: buyer.phone, receptionFrom: addr.from, receptionTo: addr.to,
      pickupDeliveryId: pickupRider?.id ?? null, dropoffDeliveryId: dropRider?.id ?? null,
      carrierName: isIntercity && t.carrier ? pick(['Trans Copacabana', 'Bolivia Cargo', 'Flota El Dorado', 'Encomiendas Trans Illimani']) : null,
      carrierTrackingCode: isIntercity && t.carrier ? `ENC-${int(100000, 999999)}` : null, carrierReceiptUrl: isIntercity && t.carrier ? pic(`recibo-${shipmentId}`, 600, 900) : null,
      deliveryFee: money(deliveryFee), intercityFee: money(intercityFee), estimatedDays,
      deliveryCodeEnc: paid ? encryptDeterministic(String(int(100000, 999999))) : null, codeAttempts: shipStatus === 'FAILED_DELIVERY' && chance(0.3) ? int(1, 3) : 0,
      assignedAt: t.assigned ? at(t.assigned) : t.pickedUp ? at(t.pickedUp - 30 * MIN) : null, pickedUpAt: t.pickedUp ? at(t.pickedUp) : null,
      dispatchedAt: t.dispatched ? at(t.dispatched) : t.carrier ? at(t.carrier) : null, arrivedAt: t.arrived ? at(t.arrived) : null, deliveredAt: t.delivered ? at(t.delivered) : null,
      failedReason: t.failed ? pick(['El comprador no estaba en el domicilio', 'Dirección no encontrada', 'El comprador no contestó el celular', 'Rechazó el paquete']) : null,
      proofPhotoUrl: t.delivered ? pic(`prueba-${shipmentId}`, 600, 800) : null,
      deliveryFeeRefunded: outcome === 'REFUNDED' && shipStatus !== 'DELIVERED' && chance(0.5),
      createdAt: at(created),
    });

    // Custodia
    if (paid) {
      if (t.atWh) custody('WAREHOUSE_RECEIVED', shipmentId, t.atWh, 'QR', { warehouseId: originWh?.id, actorUserId: operators.find((o) => o.warehouseId === originWh?.id)?.userId });
      if (t.carrier) custody('DISPATCHED_TO_CARRIER', shipmentId, t.carrier, 'MANUAL', { warehouseId: originWh?.id, note: 'Entregado a la flota' });
      if (t.arrived) custody('DEST_WAREHOUSE_RECEIVED', shipmentId, t.arrived, 'QR', { warehouseId: destWh?.id });
      if (t.dispatched && !prio) custody('LOADED_FOR_DELIVERY', shipmentId, t.dispatched, 'QR', { warehouseId: (isIntercity ? destWh : originWh)?.id, actorUserId: dropRider?.userId });
      if (t.delivered) custody('DELIVERED', shipmentId, t.delivered, chance(0.6) ? 'QR' : 'PIN', { actorUserId: dropRider?.userId, lat: addr.lat, lng: addr.lng });
      if (t.failed) custody('DELIVERY_FAILED', shipmentId, t.failed, 'MANUAL', { actorUserId: dropRider?.userId, note: 'Intento fallido' });
      if (shipStatus === 'RETURNED_TO_STORE') custody('RETURNED_TO_WAREHOUSE', shipmentId, t.failed + 6 * HOUR, 'MANUAL', { warehouseId: originWh?.id });
    }

    // Órdenes
    const orderIds: string[] = [];
    const storeOrders = new Map<string, string[]>();
    const seenProduct = new Set<string>();
    items.forEach((it, idx) => {
      const orderId = randomUUID();
      orderIds.push(orderId);
      (storeOrders.get(it.p.sellerId) ?? storeOrders.set(it.p.sellerId, []).get(it.p.sellerId)!).push(orderId);
      const first = !seenProduct.has(it.p.id);
      seenProduct.add(it.p.id);
      let payStatus: PaymentStatus;
      let deadline: number | null = null;
      let failure: { code: string; reason: string; at: number; attempt: number } | null = null;
      // Envío fallido en disputa: TODAS sus órdenes quedan en disputa con su ticket
      // (antes solo la primera y las demás quedaban retenidas sin entrega → auto-disputa al cargar el seed)
      const disputeHere = (idx === 0 || (outcome === 'DISPUTED' && !delivered)) && ['DISPUTED', 'REFUNDED', 'DISPUTE_RELEASED'].includes(outcome);
      if (!paid) payStatus = outcome === 'AWAITING_PAYMENT' ? 'AWAITING_QR' : 'REFUNDED';
      else if (shipStatus === 'RETURNED_TO_STORE') payStatus = 'REFUNDED';
      else if (disputeHere) payStatus = outcome === 'DISPUTED' ? 'DISPUTED' : outcome === 'REFUNDED' ? 'REFUNDED' : 'RELEASED_TO_SELLER';
      else if (t.delivered) {
        deadline = t.delivered + 24 * HOUR;
        if (outcome === 'DELIVERED_HELD') {
          payStatus = 'HELD_IN_ESCROW';
          deadline = Math.max(deadline, NOW + int(30, 300) * MIN);
        }
        else if (outcome === 'PAYOUT_FAILED') {
          payStatus = 'HELD_IN_ESCROW';
          const code = WITH_BANK ? weighted([['NO_BANK_ACCOUNT', 2], ['REJECTED', 2], ['GATEWAY_ERROR', 1]]) : weighted([['NO_BANK_ACCOUNT', 3], ['REJECTED', 1], ['GATEWAY_ERROR', 1]]);
          failure = {
            code,
            reason: code === 'NO_BANK_ACCOUNT' ? `El vendedor ${it.p.sellerId} no tiene cuenta bancaria configurada` : code === 'REJECTED' ? 'Cuenta destino inválida (rechazado por el banco)' : 'Timeout de la pasarela tras 5 intentos',
            at: deadline + int(10, 120) * MIN,
            attempt: code === 'REJECTED' && chance(0.3) ? 2 : 1,
          };
        } else if (deadline > NOW - HOUR) {
          // Recién entregada: sigue retenida y se libera en unas horas (nunca con el plazo ya vencido)
          payStatus = 'HELD_IN_ESCROW';
          deadline = Math.max(deadline, NOW + int(30, 300) * MIN);
        } else payStatus = 'RELEASED_TO_SELLER';
      } else payStatus = 'HELD_IN_ESCROW';
      if (outcome === 'DISPUTED' && !disputeHere && !t.delivered) payStatus = 'HELD_IN_ESCROW';

      const readyBy = paid ? pick([it.p.store.userId, ...it.p.store.staffUserIds]) : null;
      const totalAmount = it.unit * it.qty;
      push('orderTicket', {
        id: orderId, totalAmount: money(totalAmount), quantity: it.qty, size: it.size, commissionPercentage: money(it.p.store.commission),
        unitCost: it.p.cost != null ? money(it.p.cost) : null, costAmount: it.p.cost != null ? money(it.p.cost * it.qty) : null, serviceFeeAmount: first ? '1.00' : '0.00',
        warehouseId: shipStatus === 'AT_WAREHOUSE' ? originWh?.id ?? null : shipStatus === 'AT_DEST_CITY' ? destWh?.id ?? null : null,
        shelfCode: shipStatus === 'AT_WAREHOUSE' || shipStatus === 'AT_DEST_CITY' ? shelf({ code: whCode.get((shipStatus === 'AT_DEST_CITY' ? destWh : originWh)?.id ?? '') }) : null,
        receivedAtWarehouseAt: t.atWh ? at(t.atWh) : null, labelVersion: chance(0.03) ? 2 : 1,
        rewardCountedAt: payStatus === 'RELEASED_TO_SELLER' && deadline ? at(deadline + HOUR) : null,
        deliveryStatus: shipStatus, paymentStatus: payStatus, confirmationDeadline: deadline ? at(deadline) : null,
        payoutAttempt: failure?.attempt ?? 1, payoutFailedAt: failure ? at(failure.at) : null, payoutFailureCode: failure?.code ?? null, payoutFailureReason: failure?.reason ?? null,
        readyAt: t.ready && shipStatus !== 'AWAITING_STORE' ? at(t.ready) : null, readyById: t.ready && shipStatus !== 'AWAITING_STORE' ? readyBy : null,
        pickedUpAt: t.pickedUp ? at(t.pickedUp) : null, paymentIntentId: intentId, shipmentId, buyerId: buyer.id, productId: it.p.id, offerId: it.offerId, createdAt: at(created),
      });
      if (!paid && outcome === 'AWAITING_PAYMENT') stockReserved.set(it.p.id, (stockReserved.get(it.p.id) ?? 0) + it.qty);
      if (t.pickedUp) custody('STORE_PICKUP', shipmentId, t.pickedUp, 'QR', { orderId, lat: it.p.store.lat, lng: it.p.store.lng, actorUserId: pickupRider?.userId });

      const net = totalAmount - (totalAmount * it.p.store.commission) / 100;
      if (payStatus === 'RELEASED_TO_SELLER' && deadline) {
        const key = `payout-${orderId}`;
        push('paymentLog', { id: randomUUID(), orderId, eventType: 'PAYOUT_INITIATED', amount: money(net), idempotencyKey: key, createdAt: at(deadline + 10 * MIN) });
        push('paymentLog', { id: randomUUID(), orderId, eventType: 'PAYOUT_COMPLETED', amount: money(net), providerRef: `BNK-${int(1000000, 9999999)}`, idempotencyKey: `webhook-${key}-${deadline}`, createdAt: at(deadline + 40 * MIN) });
        sales.set(it.p.sellerId, (sales.get(it.p.sellerId) ?? 0) + 1);
        releasedOrders.push({ orderId, buyer, store: it.p.store, deliveredAt: t.delivered });
      }
      if (failure && failure.code !== 'NO_BANK_ACCOUNT') {
        push('paymentLog', { id: randomUUID(), orderId, eventType: 'PAYOUT_FAILED', amount: money(net), idempotencyKey: `${RUN_TAG}-payout-failed-${orderId}`, rawPayload: { code: failure.code }, createdAt: at(failure.at) });
      }
      if (paid) productSales.set(it.p.id, (productSales.get(it.p.id) ?? 0) + it.qty);
      if (disputeHere) disputeOrders.push({ orderId, buyer, amount: totalAmount, resolved: outcome !== 'DISPUTED', refund: outcome === 'REFUNDED', createdAt: (t.delivered ?? t.failed ?? paidAt) + int(2, 20) * HOUR, deliveryFee: deliveryFee + intercityFee });
      if (paid && chance(0.45)) orderChats.push({ buyer, store: it.p.store, product: it.p, orderId, createdAt: created - int(10, 600) * MIN, disputed: disputeHere && outcome === 'DISPUTED' });

      // Notificaciones (solo últimos 30 días)
      if (created > NOW - 30 * DAY && paid) {
        const old = created < NOW - 3 * DAY;
        notifs.push([it.p.store.userId, prio ? 'Pedido prioritario pagado' : 'Nuevo pedido pagado', `El pedido de "${it.p.title}" fue pagado. Prepáralo para que el repartidor lo recoja.`, 'ORDER', `/orders/${orderId}`, paidAt]);
        if (old) (notifs[notifs.length - 1] as any).read = true;
      }
    });
    if (paid && created > NOW - 30 * DAY) {
      const b = buyer.userId;
      notifs.push([b, 'Pago confirmado', 'Recibimos tu pago. La tienda ya está preparando tu pedido.', 'PAYMENT', `/orders/${orderIds[0]}`, paidAt]);
      if (t.dispatched) notifs.push([b, 'Tu pedido va en camino', 'El repartidor salió con tu pedido. Ten a mano tu PIN de entrega.', 'DELIVERY', `/orders/${orderIds[0]}`, t.dispatched]);
      if (t.delivered) notifs.push([b, 'Pedido entregado', 'Tu pedido fue entregado. Tienes 24 h para reportar cualquier problema.', 'DELIVERY', `/orders/${orderIds[0]}`, t.delivered]);
      if (t.failed) notifs.push([b, 'No pudimos entregar tu pedido', 'El repartidor no pudo entregar tu pedido. Te contactaremos para reprogramar.', 'DELIVERY', `/orders/${orderIds[0]}`, t.failed]);
      if (dropRider && t.dispatched) notifs.push([dropRider.userId, 'Nuevo envío asignado', 'Tienes un envío para entregar hoy.', 'DELIVERY', `/delivery/shipments/${shipmentId}`, t.dispatched - 10 * MIN]);
    }
    if (outcome === 'AWAITING_PAYMENT') notifs.push([buyer.userId, 'Completa tu pago', 'Tu QR de pago vence en unos minutos.', 'PAYMENT', `/orders/${orderIds[0]}`, created + MIN]);

    if (paid && created > NOW - 8 * DAY) {
      shipmentsForRuns.push({
        id: shipmentId, wh: originWh, originStore: originStores, zone: addr.zone, lat: addr.lat, lng: addr.lng, status: shipStatus, type,
        pickedUpAt: t.pickedUp, dispatchedAt: t.dispatched, deliveredAt: t.delivered, failed: !!t.failed, pickupRider, dropRider, orderIds, storeOrders, isIntercity, destWh,
      });
    }
  }

  // Stock reservado por los QR pendientes
  // (se aplica después de insertar los productos)

  // ------------------------------------------------------------ rutas (últimos 8 días)
  const orderStop = new Map<string, string>();
  const runRows: any[] = [];
  const groupBy = <T, K>(arr: T[], key: (t: T) => K) => {
    const m = new Map<K, T[]>();
    for (const a of arr) (m.get(key(a)) ?? m.set(key(a), []).get(key(a))!).push(a);
    return m;
  };
  const today = boDate(NOW).getTime();
  // Recojo estándar
  const pickups = shipmentsForRuns.filter((s) => s.type === 'STANDARD' && s.pickedUpAt && s.wh);
  for (const [k, list] of groupBy(pickups, (s) => `${s.wh!.id}|${boDate(s.pickedUpAt!).getTime()}|${s.pickupRider?.id}`)) {
    const [whId, day] = k.split('|');
    const runId = randomUUID();
    const rider = list[0].pickupRider!;
    const start = Math.min(...list.map((s) => s.pickedUpAt!)) - 30 * MIN;
    const status: RunStatus = 'COMPLETED';
    const wh = [...cfg.warehouses.values()].find((w) => w.id === whId)!;
    runRows.push(run(runId, 'PICKUP', status, whId, rider, null, Number(day), start, list.length));
    let seq = 0;
    const storesInRun = new Map<string, { store: Store; orders: string[]; ts: number }>();
    for (const s of list) for (const st of s.originStore) {
      const e = storesInRun.get(st.id) ?? { store: st, orders: [], ts: s.pickedUpAt! };
      e.orders.push(...(s.storeOrders.get(st.id) ?? []));
      storesInRun.set(st.id, e);
    }
    for (const e of storesInRun.values()) {
      const stopId = randomUUID();
      const done = status === 'COMPLETED' || chance(0.6);
      push('runStop', { id: stopId, runId, sequence: ++seq, type: 'STORE_PICKUP', status: done ? 'DONE' : 'PENDING', sellerId: e.store.id, lat: e.store.lat, lng: e.store.lng, zoneId: e.store.zone.id, etaAt: at(e.ts - 5 * MIN), legDurationS: int(300, 1500), legDistanceM: int(800, 7000), arrivedAt: done ? at(e.ts - 3 * MIN) : null, completedAt: done ? at(e.ts) : null });
      for (const o of e.orders) orderStop.set(o, stopId);
    }
    push('runStop', { id: randomUUID(), runId, sequence: ++seq, type: 'WAREHOUSE', status: status === 'COMPLETED' ? 'DONE' : 'PENDING', warehouseId: whId, lat: wh.lat, lng: wh.lng, etaAt: at(start + 3 * HOUR), completedAt: status === 'COMPLETED' ? at(Math.min(NOW - MIN, start + 3 * HOUR)) : null });
  }
  // Recojo planificado para hoy (listos sin recoger, sin repartidor)
  const ready = shipmentsForRuns.filter((s) => s.type === 'STANDARD' && s.status === 'READY_FOR_PICKUP' && s.wh);
  for (const [whId, list] of groupBy(ready, (s) => s.wh!.id)) {
    const runId = randomUUID();
    runRows.push(run(runId, 'PICKUP', 'PLANNED', whId, undefined, null, today, NOW + 2 * HOUR, list.length));
    let seq = 0;
    const seen = new Set<string>();
    for (const s of list) for (const st of s.originStore) {
      if (seen.has(st.id)) continue;
      seen.add(st.id);
      const stopId = randomUUID();
      push('runStop', { id: stopId, runId, sequence: ++seq, type: 'STORE_PICKUP', status: 'PENDING', sellerId: st.id, lat: st.lat, lng: st.lng, zoneId: st.zone.id, etaAt: at(NOW + (2 + seq * 0.3) * HOUR) });
      for (const s2 of list) for (const o of s2.storeOrders.get(st.id) ?? []) orderStop.set(o, stopId);
    }
  }
  // Reparto estándar
  const drops = shipmentsForRuns.filter((s) => s.type === 'STANDARD' && s.dispatchedAt && s.dropRider);
  for (const [k, list] of groupBy(drops, (s) => `${(s.isIntercity ? s.destWh : s.wh)?.id}|${boDate(s.dispatchedAt!).getTime()}|${s.dropRider!.id}`)) {
    const [whId, day] = k.split('|');
    if (whId === 'undefined') continue;
    const isToday = Number(day) === today;
    const runId = randomUUID();
    const start = Math.min(...list.map((s) => s.dispatchedAt!));
    const pending = list.some((s) => s.status === 'IN_TRANSIT');
    const status: RunStatus = pending && isToday ? 'IN_PROGRESS' : 'COMPLETED';
    runRows.push(run(runId, 'DELIVERY', status, whId, list[0].dropRider, list[0].zone.id, Number(day), start, list.length));
    list.forEach((s, i) => {
      const st: StopStatus = s.status === 'DELIVERED' ? 'DONE' : s.failed ? 'FAILED' : 'PENDING';
      const doneAt = Math.min(NOW - MIN, s.deliveredAt ?? start + (i + 1) * 25 * MIN);
      push('runStop', {
        id: randomUUID(), runId, sequence: i + 1, type: 'BUYER_DROPOFF', status: st, shipmentId: s.id, lat: s.lat, lng: s.lng, zoneId: s.zone.id, etaAt: at(start + (i + 1) * 25 * MIN),
        legDurationS: int(300, 1800), legDistanceM: int(900, 9000), arrivedAt: st !== 'PENDING' ? at(doneAt - 4 * MIN) : null,
        completedAt: st !== 'PENDING' ? at(doneAt) : null, failReason: st === 'FAILED' ? 'Comprador ausente' : null,
        nearNotifiedAt: st !== 'PENDING' ? at(doneAt - 10 * MIN) : null, arrivedNotifiedAt: st !== 'PENDING' ? at(doneAt - 4 * MIN) : null,
      });
    });
  }
  // Prioritarios: una ruta por envío
  for (const s of shipmentsForRuns.filter((x) => x.type === 'PRIORITY' && x.pickupRider)) {
    const runId = randomUUID();
    const st = s.originStore[0];
    const done = s.status === 'DELIVERED' || s.failed;
    const status: RunStatus = done ? 'COMPLETED' : s.status === 'ASSIGNED' ? 'ASSIGNED' : 'IN_PROGRESS';
    const start = (s.pickedUpAt ?? NOW - 20 * MIN) - 15 * MIN;
    runRows.push(run(runId, 'PRIORITY', status, null, s.pickupRider, s.zone.id, boDate(start).getTime(), start, 1));
    push('runStop', { id: randomUUID(), runId, sequence: 1, type: 'STORE_PICKUP', status: s.pickedUpAt ? 'DONE' : 'PENDING', sellerId: st.id, lat: st.lat, lng: st.lng, zoneId: st.zone.id, completedAt: s.pickedUpAt ? at(s.pickedUpAt) : null });
    push('runStop', { id: randomUUID(), runId, sequence: 2, type: 'BUYER_DROPOFF', status: s.status === 'DELIVERED' ? 'DONE' : s.failed ? 'FAILED' : 'PENDING', shipmentId: s.id, lat: s.lat, lng: s.lng, zoneId: s.zone.id, completedAt: s.deliveredAt ? at(s.deliveredAt) : null });
  }
  function run(id: string, type: RunType, status: RunStatus, warehouseId: string | null, rider: Rider | undefined, zoneId: string | null, serviceDay: number, start: number, stops: number) {
    const dur = stops * int(900, 1500);
    if (status === 'IN_PROGRESS' && rider) {
      // Rastro GPS del repartidor
      const base = cfg.zones.find((z) => z.area === rider.area)!;
      for (let i = 0; i < 24; i++) push('riderTrackPoint', { id: randomUUID(), riderId: rider.id, runId: id, lat: jitter(base.lat, 0.02), lng: jitter(base.lng, 0.02), accuracy: 5 + rand() * 20, speed: rand() * 12, heading: rand() * 360, recordedAt: at(Math.min(NOW, start + i * 30_000 * 4)) });
    }
    return {
      id, type, status, warehouseId, riderId: rider?.id ?? null, zoneId, serviceDate: new Date(serviceDay), provider: 'LOCAL', optimizationRef: RUN_TAG,
      distanceM: stops * int(1500, 4000), durationS: dur, plannedStartAt: at(start), estimatedEndAt: at(start + dur * 1000 + stops * 5 * MIN),
      createdById: admin.id, assignedAt: rider ? at(start - 20 * MIN) : null, startedAt: status === 'IN_PROGRESS' || status === 'COMPLETED' ? at(start) : null,
      completedAt: status === 'COMPLETED' ? at(Math.min(NOW - MIN, start + dur * 1000 + stops * 5 * MIN)) : null, createdAt: at(start - HOUR),
    };
  }
  for (const r of runRows) push('deliveryRun', r);
  for (const o of rows.orderTicket ?? []) if (orderStop.has(o.id)) o.pickupStopId = orderStop.get(o.id);

  // ------------------------------------------------------------ chat
  const sessions: any[] = [];
  const messages: any[] = [];
  const staffStats = new Map<string, { staffUserId: string; sellerId: string; hourBucket: number; replies: number; answeredChats: number; totalResponseSec: number }>();
  const FLAGGED = ['Pásame tu número y hablamos por WhatsApp 7', 'Te deposito directo a tu cuenta, ¿me pasas el número?', 'Mejor coordinemos por fuera de la app'];
  function chat(buyer: Buyer, store: Store, product: Product, start: number, stage: ChatStage, orderId: string | null) {
    const key = `${buyer.id}|${store.id}|${product.id}`;
    if (chatKeys.has(key)) return;
    chatKeys.add(key);
    const id = randomUUID();
    let ts = Math.max(start, store.createdAt + HOUR);
    const msgs: any[] = [];
    const add = (kind: MessageKind, content: string, sender: string | null, extra: object = {}) => msgs.push({ id: randomUUID(), chatSessionId: id, kind, content, senderId: sender, createdAt: at(Math.min(ts, NOW - 1000)), ...extra });
    const staffUsers = [store.userId, ...store.staffUserIds];
    let assigned: string | null = null;
    add('BUYER', pick([`Hola, ¿tienen "${product.title}" disponible?`, `Buenas, ¿hacen envío a ${buyer.addresses[0].zone.city}?`, '¿Cuál es el precio final con envío?', product.sizes.length ? `¿Tienen talla ${pick(product.sizes)}?` : '¿Es original?']), buyer.userId);
    if (store.autoReply) { ts += 2000; add('AUTO_REPLY', `¡Hola! Gracias por escribir a ${store.name}. En breve te atendemos.`, null); }
    const rounds = int(1, 5);
    let lastWasBuyer = true;
    let queueStart = ts;
    for (let r = 0; r < rounds; r++) {
      if (chance(0.88) || r < rounds - 1) {
        const wait = int(30, 3600);
        ts = queueStart + wait * 1000;
        if (ts > NOW) break;
        const responder = assigned ?? pick(staffUsers);
        assigned = assigned ?? (responder !== store.userId ? responder : null);
        add(responder === store.userId ? 'SELLER' : 'STAFF', pick(['Sí, tenemos disponible 😊', 'Claro, enviamos a todo el país con Jast.', 'El envío se calcula al pagar, sale en 24 h.', 'Sí, es original con garantía.', 'Te lo dejamos listo hoy mismo.']), responder, { responseTimeSec: wait });
        const bucket = Math.floor(ts / HOUR) * HOUR;
        const sk = `${responder}|${bucket}`;
        const st = staffStats.get(sk) ?? { staffUserId: responder, sellerId: store.id, hourBucket: bucket, replies: 0, answeredChats: 0, totalResponseSec: 0 };
        st.replies++; st.answeredChats++; st.totalResponseSec += wait;
        staffStats.set(sk, st);
        lastWasBuyer = false;
      }
      if (r < rounds - 1 || chance(0.3)) {
        ts += int(60, 5400) * 1000;
        if (ts > NOW) break;
        const flagged = chance(0.04);
        add('BUYER', flagged ? `${pick(FLAGGED)}${int(1000000, 9999999)}` : pick(['Perfecto, gracias', '¿Me lo pueden enviar hoy?', 'Ok, ya hice el pedido', '¿Aceptan QR?', 'Genial 👍', '¿Cuánto tarda a mi zona?']), buyer.userId, { flaggedByFilter: flagged });
        queueStart = ts;
        lastWasBuyer = true;
      }
    }
    if (orderId) { ts += MIN; add('SYSTEM', stage === 'CERRADO_DISPUTA' ? 'Se abrió un reclamo sobre esta compra. Soporte Jast revisará el caso.' : 'Compra confirmada. ¡Gracias por tu compra!', null); }
    const last = msgs[msgs.length - 1].createdAt.getTime();
    const lastBuyer = [...msgs].reverse().find((m) => m.kind === 'BUYER');
    sessions.push({
      id, stage, messageCount: msgs.length, assignedStaffId: assigned, firstUnansweredAt: lastWasBuyer && !orderId ? at(queueStart) : null,
      lastBuyerMessageAt: lastBuyer?.createdAt ?? null, buyerLastReadAt: at(last), storeLastReadAt: lastWasBuyer && chance(0.6) ? null : at(last),
      buyerId: buyer.id, sellerId: store.id, productId: product.id, orderId, createdAt: msgs[0].createdAt, updatedAt: at(last),
    });
    messages.push(...msgs);
  }
  for (const c of orderChats) chat(c.buyer, c.store, c.product, c.createdAt, c.disputed ? 'CERRADO_DISPUTA' : 'VENTA_CONCLUIDA', c.orderId);
  const preSale = n(900);
  for (let i = 0; i < preSale; i++) {
    const p = pick(products.filter(sellable));
    const b = pick(buyers);
    chat(b, p.store, p, NOW - Math.floor(Math.pow(rand(), 2) * 60 * DAY), weighted([['CONSULTA_NUEVA', 60], ['POR_CONCRETAR', 40]] as Array<[ChatStage, number]>), null);
  }
  for (const s of sessions) push('chatSession', s);
  for (const m of messages) push('message', m);
  for (const s of staffStats.values()) push('staffResponseStat', { id: randomUUID(), ...s, hourBucket: at(s.hourBucket) });
  const sessionById = new Map(sessions.map((x) => [x.id, x]));
  const storeById = new Map(stores.map((x) => [x.id, x]));
  for (const m of messages.filter((m) => m.kind === 'BUYER' && m.createdAt.getTime() > NOW - 7 * DAY && chance(0.4))) {
    const s = sessionById.get(m.chatSessionId);
    const store = storeById.get(s.sellerId)!;
    notifs.push([store.userId, 'Nuevo mensaje', m.content.slice(0, 80), 'CHAT', `/chat/${s.id}`, m.createdAt.getTime()]);
  }

  // ------------------------------------------------------------ reseñas
  const COMMENTS: Record<number, string[]> = {
    5: ['Excelente, llegó rapidísimo', 'Muy buena calidad, recomendado', 'Todo perfecto, volveré a comprar', 'Tal cual la foto 👌', 'Atención de primera'],
    4: ['Buen producto, el envío tardó un poco', 'Bien, aunque la talla es un poco chica', 'Conforme con la compra', 'Buena calidad por el precio'],
    3: ['Regular, esperaba más', 'Cumple, nada extraordinario', 'El color es distinto al de la foto'],
    2: ['Llegó con detalles', 'La calidad no es la que muestran', 'Tardó demasiado'],
    1: ['No lo recomiendo', 'Llegó dañado y no responden', 'Muy mala experiencia'],
  };
  const reviewIds: string[] = [];
  for (const r of releasedOrders) {
    if (!chance(0.55)) continue;
    const rating = weighted([[5, 46], [4, 30], [3, 11], [2, 7], [1, 6]]);
    const id = randomUUID();
    reviewIds.push(id);
    const created = r.deliveredAt + int(2, 72) * HOUR;
    const replied = chance(rating <= 3 ? 0.6 : 0.25);
    push('review', {
      id, rating, comment: chance(0.8) ? pick(COMMENTS[rating]) : null, orderId: r.orderId, buyerId: r.buyer.id, sellerId: r.store.id, createdAt: at(Math.min(created, NOW - MIN)),
      sellerReply: replied ? pick(['¡Gracias por tu compra!', 'Lamentamos el inconveniente, escríbenos para solucionarlo.', 'Gracias, te esperamos pronto.']) : null,
      sellerRepliedAt: replied ? at(Math.min(created + int(1, 48) * HOUR, NOW - MIN)) : null, deletedAt: chance(0.01) ? at(NOW - DAY) : null,
    });
  }

  // ------------------------------------------------------------ soporte
  const agentOf = () => pick(agents).id;
  for (const d of disputeOrders) {
    const createdAt = Math.min(d.createdAt, NOW - MIN);
    const status = d.resolved ? pick(['RESOLVED', 'CLOSED']) : pick(['OPEN', 'IN_PROGRESS']);
    const action = !d.resolved ? null : d.refund ? (chance(0.7) ? 'REFUND_BUYER' : 'PARTIAL_REFUND') : 'RELEASE_TO_SELLER';
    const refunded = action === 'REFUND_BUYER' ? d.amount : action === 'PARTIAL_REFUND' ? Math.round(d.amount * 0.4 * 100) / 100 : null;
    push('supportTicket', {
      id: randomUUID(), creatorId: d.buyer.userId, supportAgentId: status === 'OPEN' ? null : agentOf(), entityType: 'ORDER', relatedEntityId: d.orderId,
      reason: pick(['El producto llegó dañado', 'No es lo que pedí', 'Nunca recibí el pedido', 'La talla no corresponde', 'Falta una pieza']),
      status, imageUrls: chance(0.6) ? [pic(`evidencia-${d.orderId}`, 800, 600)] : [], resolutionAction: action,
      resolutionNote: action ? (action === 'RELEASE_TO_SELLER' ? 'Las fotos no muestran daño; se libera el pago a la tienda.' : 'Se confirmó el problema con las fotos del comprador.') : null,
      refundedAmount: refunded != null ? money(refunded) : null, resolvedAt: d.resolved ? at(Math.min(createdAt + int(4, 72) * HOUR, NOW - MIN)) : null, createdAt: at(createdAt),
    });
    if (refunded != null) push('paymentLog', { id: randomUUID(), orderId: d.orderId, eventType: action === 'REFUND_BUYER' ? 'REFUND_COMPLETED' : 'PARTIAL_REFUND_COMPLETED', amount: money(refunded), idempotencyKey: `${RUN_TAG}-refund-${d.orderId}`, createdAt: at(Math.min(createdAt + 80 * HOUR, NOW - MIN)) });
    notifs.push([d.buyer.userId, d.resolved ? 'Tu reclamo fue resuelto' : 'Recibimos tu reclamo', d.resolved ? 'Revisa la resolución en Mis tickets.' : 'Soporte revisará tu caso en menos de 48 h.', 'SUPPORT', '/support/my-tickets', createdAt]);
  }
  // Ajuste de intents con reembolso
  const orderById = new Map((rows.orderTicket ?? []).map((o) => [o.id, o]));
  const intentById = new Map((rows.paymentIntent ?? []).map((i) => [i.id, i]));
  for (const tkt of rows.supportTicket ?? []) {
    if (!tkt.refundedAmount) continue;
    const o = orderById.get(tkt.relatedEntityId);
    const i = intentById.get(o.paymentIntentId);
    i.refundedAmount = money(Number(i.refundedAmount ?? 0) + Number(tkt.refundedAmount));
    i.status = Number(i.refundedAmount) >= Number(i.itemsAmount) ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    if (tkt.resolutionAction === 'PARTIAL_REFUND') o.paymentStatus = 'RELEASED_TO_SELLER';
  }
  for (const c of lateClaims) {
    const resolved = chance(0.5);
    push('supportTicket', {
      id: randomUUID(), creatorId: c.buyer.userId, supportAgentId: resolved ? agentOf() : null, entityType: 'PAYMENT', relatedEntityId: c.intentId,
      reason: 'Pagué el QR pero la compra figura vencida', status: resolved ? 'RESOLVED' : 'OPEN', reference: `REF${int(10000000, 99999999)}`,
      receiptUrl: pic(`comprobante-${c.intentId}`, 600, 1000), note: 'Adjunto el comprobante del banco', resolutionAction: resolved ? 'DISMISS' : null,
      resolutionNote: resolved ? 'No se encontró el pago en la pasarela. Si el débito figura en tu banco, se revertirá en 72 h.' : null, resolvedAt: resolved ? at(Math.min(NOW - MIN, c.createdAt + 20 * HOUR)) : null, createdAt: at(Math.min(NOW - 2 * MIN, c.createdAt)),
    });
  }
  const GENERAL: Array<[string, string]> = [['ACCOUNT', 'No puedo cambiar mi número de celular'], ['ACCOUNT', 'Quiero cerrar mi cuenta'], ['PAYOUT', 'No me llegó el pago de mis ventas'], ['PAYOUT', '¿Cuándo se libera el dinero de una venta?'], ['RIDER', 'El repartidor fue muy amable, quiero felicitarlo'], ['RIDER', 'El repartidor no llegó a la hora'], ['OTHER', '¿Cómo destaco mi tienda?'], ['OTHER', 'Sugerencia: agregar pago con tarjeta']];
  const someUsers = [...buyers.map((b) => b.userId), ...stores.map((s) => s.userId)];
  for (let i = 0; i < n(60); i++) {
    const [topic, reason] = pick(GENERAL);
    const creator = topic === 'PAYOUT' ? pick(stores).userId : pick(someUsers);
    const createdAt = NOW - int(1, 90 * 24) * HOUR;
    const status = weighted([['OPEN', 30], ['IN_PROGRESS', 20], ['RESOLVED', 35], ['CLOSED', 15]]);
    push('supportTicket', { id: randomUUID(), creatorId: creator, supportAgentId: status === 'OPEN' ? null : agentOf(), entityType: 'GENERAL', relatedEntityId: creator, topic, reason, status, resolutionNote: ['RESOLVED', 'CLOSED'].includes(status) ? 'Atendido por soporte.' : null, resolvedAt: ['RESOLVED', 'CLOSED'].includes(status) ? at(Math.min(NOW - MIN, createdAt + int(1, 48) * HOUR)) : null, createdAt: at(createdAt) });
  }
  for (let i = 0; i < n(25); i++) {
    const p = pick(products);
    push('supportTicket', { id: randomUUID(), creatorId: pick(buyers).userId, supportAgentId: chance(0.5) ? agentOf() : null, entityType: 'PRODUCT', relatedEntityId: p.id, reason: pick(['Producto falsificado', 'Publicación engañosa', 'Precio abusivo', 'Producto prohibido']), status: p.status === 'BANNED' ? 'RESOLVED' : pick(['OPEN', 'IN_PROGRESS']), createdAt: at(NOW - int(1, 40) * DAY) });
  }
  for (const rid of sample(reviewIds, Math.min(reviewIds.length, n(15)))) {
    const rv = (rows.review ?? []).find((r) => r.id === rid)!;
    const store = stores.find((s) => s.id === rv.sellerId)!;
    push('supportTicket', { id: randomUUID(), creatorId: store.userId, supportAgentId: chance(0.5) ? agentOf() : null, entityType: 'REVIEW', relatedEntityId: rid, reason: 'La reseña es falsa / ofensiva', status: pick(['OPEN', 'RESOLVED']), createdAt: at(NOW - int(1, 30) * DAY) });
  }
  for (const s of stores.filter((x) => !x.approved).slice(0, n(6))) {
    push('supportTicket', { id: randomUUID(), creatorId: s.userId, entityType: 'KYC_APPEAL', relatedEntityId: s.id, reason: 'Mi verificación fue rechazada pero mis datos son correctos', status: 'OPEN', createdAt: at(NOW - int(1, 10) * DAY) });
  }

  // ------------------------------------------------------------ carritos y favoritos
  for (const b of buyers) {
    if (chance(0.4)) {
      const cartId = randomUUID();
      push('cart', { id: cartId, buyerId: b.id });
      for (const p of sample(products.filter(sellable), int(1, 5))) push('cartItem', { id: randomUUID(), cartId, productId: p.id, quantity: weighted([[1, 80], [2, 15], [3, 5]]), size: p.sizes.length ? pick(p.sizes) : null });
    }
    for (const p of sample(products.filter((x) => !x.deleted), weighted([[0, 30], [2, 30], [5, 25], [12, 15]]))) push('favorite', { id: randomUUID(), userId: b.userId, productId: p.id, createdAt: at(NOW - int(0, 90) * DAY) });
  }

  // ------------------------------------------------------------ vistas (últimos 30 días)
  const productViews = new Map<string, number>();
  const storeViews = new Map<string, number>();
  const popular = sample(products.filter(sellable), Math.min(products.length, n(400)));
  for (const p of popular) {
    const base = int(1, 40);
    for (let d = 0; d < 30; d++) {
      if (!chance(0.7)) continue;
      const v = Math.max(1, Math.round(base * (0.4 + rand()) * (1 + (productSales.get(p.id) ?? 0) / 10)));
      push('viewDaily', { id: randomUUID(), targetType: 'PRODUCT', targetId: p.id, day: boDate(NOW - d * DAY), views: v });
      productViews.set(p.id, (productViews.get(p.id) ?? 0) + v);
    }
  }
  for (const s of stores) {
    const base = int(5, 80);
    for (let d = 0; d < 30; d++) {
      const v = Math.max(1, Math.round(base * (0.4 + rand())));
      push('viewDaily', { id: randomUUID(), targetType: 'STORE', targetId: s.id, day: boDate(NOW - d * DAY), views: v });
      storeViews.set(s.id, (storeViews.get(s.id) ?? 0) + v);
    }
  }
  for (const p of rows.product ?? []) p.viewCount = (productViews.get(p.id) ?? 0) + int(0, 300);
  for (const s of rows.sellerProfile ?? []) s.viewCount = (storeViews.get(s.id) ?? 0) + int(100, 3000);
  for (const p of rows.product ?? []) if (stockReserved.has(p.id)) { p.stockReserved = stockReserved.get(p.id); p.stockAvailable = Math.max(p.stockAvailable, p.stockReserved + 2); }

  // ------------------------------------------------------------ beneficios y destacados
  for (const s of stores) {
    const plan = cfg.plans.get(s.planCode)!;
    const every = plan.featuredEverySales;
    const count = sales.get(s.id) ?? 0;
    const sp = (rows.sellerProfile ?? []).find((x) => x.id === s.id)!;
    if (!every) continue;
    sp.rewardSalesProgress = count % every;
    for (let k = 0; k < Math.floor(count / every); k++) push('featuredCredit', { id: randomUUID(), sellerId: s.id, days: plan.featuredRewardDays, status: k === 0 ? 'AVAILABLE' : 'USED', planId: plan.id, salesTarget: every, usedAt: k === 0 ? null : at(NOW - int(5, 60) * DAY) });
    if (count < every && count >= every * 0.8) sp.rewardSalesProgress = count; // cerca del premio
  }
  const usedCredits = (rows.featuredCredit ?? []).filter((c) => c.status === 'USED');
  const productRate = cfg.featuredRates.find((r) => r.target === 'PRODUCT');
  const storeRate = cfg.featuredRates.find((r) => r.target === 'STORE');
  const activeSellable = products.filter(sellable);
  const placements = async (rate: typeof productRate, target: 'PRODUCT' | 'STORE') => {
    if (!rate) return;
    const used = await prisma.featuredPlacement.count({ where: { rateId: rate.id, status: { in: ['AWAITING_PAYMENT', 'SCHEDULED', 'ACTIVE'] }, endsAt: { gt: at(NOW) } } });
    const free = rate.maxSlots == null ? 12 : Math.max(0, rate.maxSlots - used - 2); // deja 2 cupos libres para probar a mano
    const active = Math.ceil(free * 0.75);
    const plan: Array<['ACTIVE' | 'SCHEDULED' | 'EXPIRED' | 'CANCELLED', number]> = [['ACTIVE', active], ['SCHEDULED', free - active], ['EXPIRED', n(70)], ['CANCELLED', n(6)]];
    for (const [status, count] of plan) {
      for (let i = 0; i < count; i++) {
        const p = pick(activeSellable);
        const sellerId = p.sellerId;
        const days = int(rate.minDays, Math.min(rate.maxDays, 14));
        const startsAt = status === 'ACTIVE' ? NOW - int(0, days - 1) * DAY - HOUR : status === 'SCHEDULED' ? NOW + int(1, 5) * DAY : NOW - int(days + 1, 150) * DAY;
        const endsAt = status === 'ACTIVE' && startsAt + days * DAY <= NOW ? NOW + DAY : startsAt + days * DAY;
        const credit = target === 'PRODUCT' && status === 'EXPIRED' ? usedCredits.find((c) => c.sellerId === sellerId && !c._used) : undefined;
        if (credit) credit._used = true;
        const amount = credit ? 0 : Number(rate.pricePerDay) * days;
        const intentId = credit ? null : randomUUID();
        if (intentId) {
          const paidAt = Math.min(startsAt, NOW) - int(1, 48) * HOUR;
          push('paymentIntent', { id: intentId, purpose: 'FEATURED', sellerId, itemsAmount: money(amount), totalAmount: money(amount), status: status === 'CANCELLED' ? 'EXPIRED' : 'PAID', qrCodeUrl: pic(`qr-${intentId}`, 400, 400), qrExpiresAt: at(paidAt + 30 * MIN), providerRef: status === 'CANCELLED' ? null : `GW-FT-${intentId.slice(0, 8)}`, paidAt: status === 'CANCELLED' ? null : at(paidAt), createdAt: at(paidAt - 5 * MIN) });
          if (status !== 'CANCELLED') push('paymentLog', { id: randomUUID(), paymentIntentId: intentId, sellerId, eventType: 'PAYMENT_RECEIVED', amount: money(amount), idempotencyKey: `${RUN_TAG}-ft-${intentId}`, createdAt: at(paidAt) });
        }
        push('featuredPlacement', {
          id: randomUUID(), sellerId, target, productId: target === 'PRODUCT' ? p.id : null, rateId: rate.id, paymentIntentId: intentId, creditId: credit?.id ?? null,
          pricePerDay: credit ? '0.00' : money(Number(rate.pricePerDay)), days, amount: money(amount), startsAt: at(startsAt), endsAt: at(endsAt), status,
          expiryNotifiedAt: status === 'EXPIRED' ? at(endsAt) : null, createdAt: at(Math.min(startsAt, NOW) - 2 * DAY),
        });
      }
    }
  };
  await placements(productRate, 'PRODUCT');
  await placements(storeRate, 'STORE');
  for (const c of rows.featuredCredit ?? []) delete c._used;

  // ------------------------------------------------------------ nivel del comprador
  const spent = new Map<string, number>();
  for (const o of rows.orderTicket ?? []) if (['HELD_IN_ESCROW', 'RELEASED_TO_SELLER', 'DISPUTED'].includes(o.paymentStatus) && o.createdAt.getTime() > NOW - 30 * DAY) spent.set(o.buyerId, (spent.get(o.buyerId) ?? 0) + Number(o.totalAmount));
  for (const b of rows.buyerProfile ?? []) {
    const v = spent.get(b.id) ?? 0;
    b.monthlySpentAmount = money(v);
    b.tierLevel = v >= 3000 ? 'PREMIUM' : v >= 1200 ? 'DESTACADO' : v >= 400 ? 'ACTIVO' : 'FRECUENTE';
  }

  // ------------------------------------------------------------ notificaciones y auditoría
  for (const nt of notifs) {
    const [userId, title, message, type, link, ts] = nt;
    push('notification', { id: randomUUID(), userId, title, message, type, link, isRead: (nt as any).read ? true : ts < NOW - 2 * DAY ? chance(0.85) : chance(0.2), createdAt: at(Math.min(ts, NOW - MIN)) });
  }
  for (const s of stores.slice(0, n(20))) push('auditLog', { id: randomUUID(), entity: 'SellerProfile', entityId: s.id, action: 'UPDATE', changedBy: admin.id, oldData: { kycStatus: 'MANUAL_REVIEW' }, newData: { kycStatus: s.approved ? 'APPROVED' : 'REJECTED', source: RUN_TAG }, createdAt: at(s.createdAt + DAY) });

  // ============================================================ inserción
  console.log(`Insertando (${((Date.now() - t0) / 1000).toFixed(1)} s generando)…`);
  rows.user = users;
  const insertOrder = [
    'user', 'sellerProfile', 'buyerProfile', 'deliveryProfile', 'deliveryShift', 'deliveryShiftRider', 'storeStaff', 'warehouseStaff', 'identityVerification', 'riderApplication', 'buyerAddress',
    'product', 'productVariant', 'offer', 'sellerSubscription', 'paymentIntent', 'shipment', 'deliveryRun', 'runStop', 'orderTicket', 'paymentLog', 'custodyEvent',
    'riderTrackPoint', 'chatSession', 'message', 'staffResponseStat', 'review', 'supportTicket', 'cart', 'cartItem', 'favorite', 'viewDaily', 'featuredCredit',
    'featuredPlacement', 'notification', 'auditLog',
  ];
  for (const m of insertOrder) await flush(m, (prisma as any)[m]);

  // Búsqueda (Meili) y caché HTTP (Redis) al día con lo recién insertado
  await syncCatalogAfterDataLoad(prisma);
  printSummary(stores, buyers, riders, operators, agents, admin, applicants, users, t0);
}

// Orden de las etapas (para saber qué marcas de tiempo tiene un envío)
const STAGE_ORDER: DeliveryStatus[] = ['AWAITING_STORE', 'READY_FOR_PICKUP', 'ASSIGNED', 'PICKED_UP', 'AT_WAREHOUSE', 'WITH_CARRIER', 'AT_DEST_CITY', 'IN_TRANSIT', 'FAILED_DELIVERY', 'DELIVERED', 'RETURNED_TO_STORE'];
function stageIdx(s: DeliveryStatus) {
  if (s === 'RETURNED_TO_STORE') return STAGE_ORDER.indexOf('FAILED_DELIVERY');
  return STAGE_ORDER.indexOf(s);
}

function identity(id: string, userId: string, purpose: 'SELLER' | 'RIDER', status: string, ci: string, reviewer: string | null) {
  const decided = status === 'APPROVED' || status === 'REJECTED';
  return {
    id, userId, purpose, provider: 'MANUAL', status, ciNumberEnc: encryptDeterministic(ci), ciHash: ciHashOf(ci),
    ciFrontUrl: decided ? null : pic(`ci-front-${id}`, 800, 500), ciBackUrl: decided ? null : pic(`ci-back-${id}`, 800, 500), selfieUrl: decided ? null : pic(`selfie-${id}`, 600, 800),
    livenessChallenge: 'con el pulgar arriba', ocrMatched: decided ? status === 'APPROVED' : null, attempts: 1, rejectionReason: status === 'REJECTED' ? 'La foto del carnet no es legible' : null,
    reviewedById: reviewer, reviewedAt: decided ? at(NOW - int(10, 200) * DAY) : null, consentAt: at(NOW - int(10, 260) * DAY), consentVersion: '2026-10', mediaPurgedAt: decided ? at(NOW - int(1, 9) * DAY) : null,
  };
}

function measurementsFor(fields: string[], sizes: string[]) {
  const base: Record<string, number> = { largo: 68, ancho_pecho: 50, hombros: 44, largo_manga: 21, contorno_cuello: 38, cintura: 72, cadera: 94, tiro: 26, entrepierna: 76, ancho_basta: 18, busto: 86, largo_pie: 23 };
  const out: Record<string, Record<string, number>> = {};
  sizes.forEach((sz) => {
    const step = fields[0] === 'largo_pie' ? Number(sz) - 36 : ROPA_SIZES.indexOf(sz);
    out[sz] = Object.fromEntries(fields.map((f) => [f, Math.round(((base[f] ?? 50) + step * (f === 'largo_pie' ? 0.65 : f === 'largo' ? 2 : 3)) * 10) / 10]));
  });
  return { unit: 'cm', sizes: out, notes: 'Medidas tomadas con la prenda extendida.' };
}

function printSummary(stores: Store[], buyers: Buyer[], riders: Rider[], operators: Array<{ userId: string }>, agents: UserRow[], admin: UserRow, applicants: UserRow[], users: UserRow[], t0: number) {
  const phone = (id: string) => users.find((u) => u.id === id)!;
  const line = (rol: string, u: UserRow, extra = '') => console.log(`  ${rol.padEnd(26)} ${u.phone}  ${u.email}${extra ? `  (${extra})` : ''}`);
  console.log(`\nSeed de carga completado en ${((Date.now() - t0) / 1000).toFixed(1)} s. Contraseña de todas las cuentas: ${process.env.SEED_TEST_PASSWORD ? 'SEED_TEST_PASSWORD' : PASSWORD}`);
  console.log('Cuentas de ejemplo (login por celular):');
  line('Admin + soporte', admin);
  line('Soporte', agents[0]);
  for (const s of stores.slice(0, 3)) line(`Tienda ${s.planCode}`, phone(s.userId), `${s.name}, ${s.city}`);
  const withStaff = stores.find((s) => s.staffUserIds.length);
  if (withStaff) line('Encargado de tienda', phone(withStaff.staffUserIds[0]), withStaff.name);
  line('Comprador', phone(buyers[0].userId));
  line('Comprador', phone(buyers[1].userId));
  const pr = riders.find((r) => r.type === 'PRIORITY');
  const sr = riders.find((r) => r.type === 'STANDARD');
  if (pr) line('Repartidor PRIORITARIO', phone(pr.userId), pr.city);
  if (sr) line('Repartidor ESTÁNDAR', phone(sr.userId), sr.city);
  line('Operador de depósito', phone(operators[0].userId));
  if (applicants[0]) line('Postulante a repartidor', applicants[0]);
  console.log(`Todas siguen el patrón <rol><NNN>@${DOMAIN}: tienda001…, comprador001…, encargado001…, repartidor001…, deposito001…, soporte001…, postulante001…`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
