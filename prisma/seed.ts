/**
 * Datos iniciales para la base regenerada (delivery de plataforma).
 *
 *   npx prisma db seed            (usa prisma7.config.ts → migrations.seed)
 *
 * Es idempotente: se puede correr varias veces. Los montos son EJEMPLOS:
 * ajústalos desde el panel de admin (/admin/delivery/rates, /admin/delivery/intercity-rates,
 * /admin/featured/rates) o editando este archivo.
 *
 * Admin opcional: define SEED_ADMIN_EMAIL, SEED_ADMIN_PHONE y SEED_ADMIN_PASSWORD.
 *
 * Cuentas de prueba para staging (SEED_TEST_ACCOUNTS=true, nunca en producción):
 * comprador con direcciones, tienda con recojo + encargado + productos con tallas,
 * tienda en otra ciudad (interciudad), repartidores por zona y admin. Contraseña:
 * SEED_TEST_PASSWORD (por defecto "Jota12345!"). Ver docs/staging.md.
 * Incluye depósitos de ejemplo (LPZ, SCZ), operador deposito@jota.test y un
 * repartidor PRIORITY (repartidor.lpz) + STANDARD (repartidor.elalto).
 */
import 'dotenv/config';
import { PrismaClient, BolivianDepartment, Role, FeaturedTarget, BillingPeriod, RiderType } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import * as bcrypt from 'bcrypt';
import { encryptDeterministic } from '../src/utils/encryption.util';
import { canonicalCity, zoneKey } from '../src/delivery/zones';
import { syncCatalogAfterDataLoad } from '../src/search/catalog-sync';
import { isSeedPhoto, itemPhotos, placeholderImage } from './seed-images';
import { dedupeZoneColors } from './seed-zone-colors';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

const D = BolivianDepartment;

/** priorityFee: tarifa del delivery prioritario (null = sin prioritario en esa tarifa). */
async function upsertDeliveryRate(department: BolivianDepartment | null, city: string | null, fee: number, priorityFee: number | null = null) {
  const existing = await prisma.deliveryRate.findFirst({ where: { department, city } });
  if (existing) return prisma.deliveryRate.update({ where: { id: existing.id }, data: { fee, priorityFee, isActive: true } });
  return prisma.deliveryRate.create({ data: { department, city, fee, priorityFee } });
}

async function upsertFeaturedRate(target: FeaturedTarget, pricePerDay: number, maxSlots: number | null) {
  const existing = await prisma.featuredRate.findFirst({ where: { target, department: null } });
  const data = { target, department: null, pricePerDay, maxSlots, minDays: 1, maxDays: 30, isActive: true };
  if (existing) return prisma.featuredRate.update({ where: { id: existing.id }, data });
  return prisma.featuredRate.create({ data });
}

async function main() {
  // ---------------------------------------------------------------- planes
  // Lanzamiento (19-11): plan único TIENDA (60 Bs/mes, sin comisión, sin
  // límites, sin anual) + SIN_SUSCRIPCION por defecto (no vende). Los planes
  // viejos quedan ocultos (los usa el seed de carga para datos históricos).
  type Opt = [BillingPeriod, number, number]; // período, precio Bs, comisión %
  type Benefits = { hasEarningsReport?: boolean; hasLivesWithoutVerification?: boolean; featuredEverySales?: number | null; featuredRewardDays?: number };
  const plans: Array<{ code: string; name: string; isDefault?: boolean; isPublic?: boolean; isActive?: boolean; canSell: boolean; sales: number | null; products: number | null; sort: number; options: Opt[]; benefits?: Benefits }> = [
    { code: 'SIN_SUSCRIPCION', name: 'Sin suscripción', isDefault: true, isPublic: false, canSell: false, sales: null, products: null, sort: 99, options: [['NONE', 0, 0]] },
    {
      code: 'TIENDA', name: 'Plan Tienda', canSell: true, sales: null, products: null, sort: 0, options: [['MONTHLY', 60, 0]],
      benefits: { hasEarningsReport: true, hasLivesWithoutVerification: true, featuredEverySales: 100, featuredRewardDays: 7 },
    },
    // Planes viejos (ocultos, sin comisión): solo para el seed de carga
    { code: 'PARTICULAR', name: 'Particular', isPublic: false, isActive: false, canSell: false, sales: null, products: null, sort: 10, options: [['NONE', 0, 0]] },
    { code: 'SEGUNDA_MANO', name: 'Segunda mano', isPublic: false, isActive: false, canSell: false, sales: null, products: null, sort: 11, options: [['MONTHLY', 49, 0], ['ANNUAL', 490, 0]] },
    { code: 'OFICIAL', name: 'Tienda oficial', isPublic: false, isActive: false, canSell: false, sales: null, products: null, sort: 12, options: [['MONTHLY', 199, 0], ['ANNUAL', 1990, 0]] },
  ];
  for (const p of plans) {
    const flags = { isDefault: !!p.isDefault, isPublic: p.isPublic ?? true, isActive: p.isActive ?? true, canSell: p.canSell, salesLimitPerPeriod: p.sales, activeProductsLimit: p.products };
    const plan = await prisma.subscriptionPlan.upsert({
      where: { code: p.code },
      update: flags,
      create: { code: p.code, name: p.name, sortOrder: p.sort, ...flags, ...(p.benefits ?? {}) },
    });
    if (p.benefits?.featuredEverySales && plan.featuredEverySales === null) {
      await prisma.subscriptionPlan.update({ where: { id: plan.id }, data: p.benefits });
    }
    for (const [billingPeriod, price, commissionPercentage] of p.options) {
      const exists = await prisma.planOption.findFirst({ where: { planId: plan.id, billingPeriod, isActive: true } });
      if (!exists) await prisma.planOption.create({ data: { planId: plan.id, billingPeriod, price, commissionPercentage } });
      else if (Number(exists.commissionPercentage) !== commissionPercentage || Number(exists.price) !== price) {
        await prisma.planOption.update({ where: { id: exists.id }, data: { price, commissionPercentage } });
      }
    }
  }
  const sinSuscripcion = await prisma.subscriptionPlan.findUniqueOrThrow({ where: { code: 'SIN_SUSCRIPCION' } });
  await prisma.subscriptionPlan.updateMany({ where: { code: { not: 'SIN_SUSCRIPCION' } }, data: { fallbackPlanId: sinSuscripcion.id, isDefault: false } });

  // ------------------------------------------------------- depósito (ejemplo)
  // Coordenadas de ejemplo: ajústalas en PATCH /admin/warehouses/:id
  await prisma.warehouse.upsert({
    where: { code: 'LPZ' },
    update: {},
    create: {
      code: 'LPZ',
      name: 'Depósito La Paz - El Alto',
      department: D.LA_PAZ,
      city: 'La Paz',
      zone: zoneKey(D.LA_PAZ, 'La Paz'),
      address: 'Av. 6 de Agosto (dirección de ejemplo)',
      lat: -16.5096,
      lng: -68.1254,
    },
  });

  // ------------------------------------------------- categorías (ropa con medidas)
  const ropa = await prisma.category.upsert({
    where: { name: 'Ropa' },
    update: { requiresMeasurements: true },
    create: { name: 'Ropa', requiresMeasurements: true },
  });
  const ropaSubs: Array<[string, string[]]> = [
    ['Poleras', ['largo', 'ancho_pecho', 'hombros', 'largo_manga']],
    ['Camisas', ['largo', 'ancho_pecho', 'hombros', 'largo_manga', 'contorno_cuello']],
    ['Chamarras y abrigos', ['largo', 'ancho_pecho', 'hombros', 'largo_manga']],
    ['Pantalones y jeans', ['largo', 'cintura', 'cadera', 'tiro', 'entrepierna', 'ancho_basta']],
    ['Shorts', ['largo', 'cintura', 'cadera', 'tiro']],
    ['Vestidos', ['largo', 'busto', 'cintura', 'cadera']],
    ['Faldas', ['largo', 'cintura', 'cadera']],
  ];
  for (const [name, measurementFields] of ropaSubs) {
    await prisma.subcategory.upsert({
      where: { categoryId_name: { categoryId: ropa.id, name } },
      update: { measurementFields },
      create: { name, categoryId: ropa.id, measurementFields },
    });
  }
  const calzado = await prisma.category.upsert({
    where: { name: 'Calzado' },
    update: { requiresMeasurements: true },
    create: { name: 'Calzado', requiresMeasurements: true },
  });
  await prisma.subcategory.upsert({
    where: { categoryId_name: { categoryId: calzado.id, name: 'Zapatillas' } },
    update: { measurementFields: ['largo_pie'] },
    create: { name: 'Zapatillas', categoryId: calzado.id, measurementFields: ['largo_pie'] },
  });

  // ------------------------------------------- tarifas fijas de delivery (Bs)
  // 19-11 (lanzamiento): domicilio 15 Bs y prioritario 30 Bs solo en La Paz,
  // Cochabamba y Santa Cruz. La tarifa general queda sin prioritario.
  await upsertDeliveryRate(null, null, 15, null);
  for (const dep of [D.LA_PAZ, D.COCHABAMBA, D.SANTA_CRUZ]) await upsertDeliveryRate(dep, null, 15, 30);
  await upsertDeliveryRate(D.LA_PAZ, 'El Alto', 15, 30);

  // ---------------------- recargo interciudad (envío + delivery extra en destino)
  const hubs = [D.LA_PAZ, D.COCHABAMBA, D.SANTA_CRUZ, D.ORURO, D.CHUQUISACA, D.POTOSI, D.TARIJA];
  for (const origin of hubs) {
    for (const dest of hubs) {
      if (origin === dest) continue;
      await prisma.intercityRate.upsert({
        where: { originDepartment_destDepartment: { originDepartment: origin, destDepartment: dest } },
        update: {},
        create: { originDepartment: origin, destDepartment: dest, shippingFee: 25, extraDeliveryFee: 10, estimatedDays: 2 },
      });
    }
  }

  // -------------------------------------------- tarifas de destacado (Bs/día)
  await upsertFeaturedRate(FeaturedTarget.PRODUCT, 10, 12);
  await upsertFeaturedRate(FeaturedTarget.STORE, 20, 8);

  // ------------------------------------------------------------ admin opcional
  const { SEED_ADMIN_EMAIL, SEED_ADMIN_PHONE, SEED_ADMIN_PASSWORD } = process.env;
  if (SEED_ADMIN_EMAIL && SEED_ADMIN_PHONE && SEED_ADMIN_PASSWORD) {
    const passwordHash = await bcrypt.hash(SEED_ADMIN_PASSWORD, await bcrypt.genSalt());
    await prisma.user.upsert({
      where: { email: SEED_ADMIN_EMAIL.toLowerCase() },
      update: {},
      create: { email: SEED_ADMIN_EMAIL.toLowerCase(), phone: SEED_ADMIN_PHONE, passwordHash, roles: [Role.ADMIN] },
    });
  }

  if (process.env.SEED_TEST_ACCOUNTS === 'true') {
    if (process.env.NODE_ENV === 'production') {
      console.warn('SEED_TEST_ACCOUNTS ignorado: NODE_ENV=production');
    } else {
      await seedTestAccounts();
    }
  }

  console.log('Seed completado');
}

// ============================================================== staging

const TEST_PASSWORD = process.env.SEED_TEST_PASSWORD || 'Jota12345!';

async function testUser(email: string, phone: string, displayName: string, roles: Role[]) {
  const passwordHash = await bcrypt.hash(TEST_PASSWORD, await bcrypt.genSalt());
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    const merged = [...new Set([...existing.roles, ...roles])];
    return prisma.user.update({ where: { id: existing.id }, data: { roles: merged, displayName, status: 'ACTIVE' } });
  }
  return prisma.user.create({
    data: { email, phone, passwordHash, displayName, roles, buyerProfile: roles.includes(Role.BUYER) ? { create: {} } : undefined },
  });
}

async function testStore(
  userId: string,
  data: { storeName: string; department: BolivianDepartment; city: string; pickupZoneId: string; categoryId: string; subcategoryId: string; lat: number; lng: number },
) {
  const plan = await prisma.subscriptionPlan.findUniqueOrThrow({ where: { code: 'SIN_SUSCRIPCION' } });
  const profile = {
    storeName: data.storeName,
    description: 'Tienda de demostración para probar la app.',
    logoUrl: avatarUrl(data.storeName),
    bannerUrl: placeholderImage(data.storeName, 1200, 400),
    department: data.department,
    city: data.city,
    kycStatus: 'APPROVED' as const,
    bankName: 'Banco de Prueba',
    bankAccount: encryptDeterministic('10000001'),
    bankCode: encryptDeterministic('1001'),
    accountNumber: encryptDeterministic('10000001'),
    pickupZoneId: data.pickupZoneId,
    pickupReference: 'Puerta verde, timbre 2',
    pickupPhone: '70000010',
    pickupLat: data.lat,
    pickupLng: data.lng,
    pickupHours: 'Lun a Sáb 9:00–19:00',
    autoReplyEnabled: true,
    storeCategoryId: data.categoryId,
    storeSubcategoryId: data.subcategoryId,
    planId: plan.id,
  };
  const seller = await prisma.sellerProfile.upsert({ where: { userId }, update: profile, create: { userId, ...profile } });
  // Staging: 3 meses gratis del plan TIENDA (como cualquier tienda nueva del lanzamiento)
  const hasSub = await prisma.sellerSubscription.findFirst({ where: { sellerId: seller.id, status: { in: ['ACTIVE', 'GRACE'] } } });
  if (!hasSub) {
    const tienda = await prisma.planOption.findFirstOrThrow({ where: { plan: { code: 'TIENDA' }, billingPeriod: 'MONTHLY', isActive: true } });
    const start = new Date();
    const end = new Date(start);
    end.setMonth(end.getMonth() + 3);
    await prisma.sellerSubscription.create({
      data: {
        sellerId: seller.id,
        planId: tienda.planId,
        planOptionId: tienda.id,
        billingPeriod: 'MONTHLY',
        priceSnapshot: 0,
        commissionSnapshot: 0,
        status: 'ACTIVE',
        currentPeriodStart: start,
        currentPeriodEnd: end,
        autoRenew: true,
        note: 'Prueba gratis de lanzamiento',
      },
    });
    await prisma.sellerProfile.update({ where: { id: seller.id }, data: { planId: tienda.planId } });
  } else if (hasSub.planId !== seller.planId) {
    // BB1: el upsert de arriba vuelve a poner el plan por defecto; la tienda
    // debe quedar con el plan de su suscripción vigente (si no, «Mi plan» dice
    // Tienda oficial y /users/me dice Particular).
    await prisma.sellerProfile.update({ where: { id: seller.id }, data: { planId: hasSub.planId } });
  }
  return seller;
}

async function testProduct(
  sellerId: string,
  subcategoryId: string,
  department: BolivianDepartment,
  city: string,
  title: string,
  price: number,
  measurements: object | null,
  _imageKeyword = 'clothes',
) {
  const existing = await prisma.product.findFirst({ where: { sellerId, title } });
  const data = {
    title,
    description: `${title}. Producto de demostración para probar la app.`,
    price,
    // La app exige al menos una foto para editar un producto (B7 del 19-11: la foto es la del producto, no la del rubro)
    imageUrls: itemPhotos(title, title, 3),
    measurements: measurements ?? undefined,
    department,
    city,
    status: 'ACTIVE' as const,
    publishedAt: new Date(),
    sellerId,
    subcategoryId,
  };
  // B5 del 19-11: el stock (50) se pone SOLO al crear. Antes cada `prisma db seed`
  // lo volvía a 50 y parecía que las ventas no lo descontaban.
  if (existing) {
    return prisma.product.update({
      where: { id: existing.id },
      data: { ...data, imageUrls: existing.imageUrls.some((u) => !isSeedPhoto(u)) ? existing.imageUrls : data.imageUrls, publishedAt: existing.publishedAt ?? new Date() },
    });
  }
  return prisma.product.create({ data: { ...data, stockAvailable: 50 } });
}

const avatarUrl = (name: string) => `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&size=300&background=random&bold=true&format=png`;

async function testRider(email: string, phone: string, displayName: string, department: BolivianDepartment, city: string, riderType: RiderType, licensePlate: string) {
  const user = await testUser(email, phone, displayName, [Role.DELIVERY]);
  // Cada repartidor con su placa (BT9 del 05-11: Carlos y Jorge tenían la misma 1234TST)
  await prisma.deliveryProfile.upsert({
    where: { userId: user.id },
    update: { isVerified: true, isActive: true, department, city, riderType, licensePlate },
    create: { userId: user.id, isVerified: true, isActive: true, department, city, vehicleType: 'Moto', licensePlate, riderType },
  });
  return user;
}

/**
 * Fotos de los seeds que no corresponden al producto (B7 del 19-11: «Paleta de
 * sombras» con un esmalte, «Arenero» con comida de gato, «Falda de jean verde»
 * con un vestido rojo) o que no cargan (LoremFlickr, B5 del 04-11). Se vuelven
 * a elegir por el título del producto (seed-images.itemPhotos). Solo toca
 * productos cuyas fotos son TODAS de seeds: las que subió una tienda no se tocan. Idempotente.
 */
async function fixSeedPhotos() {
  const rows = await prisma.product.findMany({ where: { deletedAt: null }, select: { id: true, title: true, imageUrls: true } });
  let fixed = 0;
  for (const r of rows) {
    if (!r.imageUrls.length || !r.imageUrls.every(isSeedPhoto)) continue;
    const urls = itemPhotos(r.title, `prod-${r.id}`, Math.max(1, Math.min(3, r.imageUrls.length)));
    if (urls.join('|') === r.imageUrls.join('|')) continue;
    await prisma.product.update({ where: { id: r.id }, data: { imageUrls: urls } });
    fixed++;
  }
  if (fixed) console.log(`Fotos de seed corregidas (acordes al producto) en ${fixed} producto(s)`);
}

/** Turno idempotente por nombre + ciudad; deja exactamente esos repartidores. */
async function seedShift(
  name: string,
  type: 'PICKUP' | 'DELIVERY' | 'PRIORITY',
  department: BolivianDepartment,
  city: string,
  zoneId: string | null,
  weekdays: number[],
  startTime: string,
  endTime: string,
  riderIds: string[],
  repeatEveryMinutes: number | null = null,
) {
  const area = zoneKey(department, city);
  const data = { type, department, city, area, zoneId, weekdays, startTime, endTime, repeatEveryMinutes, isActive: true };
  const existing = await prisma.deliveryShift.findFirst({ where: { name, area, deletedAt: null } });
  const shift = existing ? await prisma.deliveryShift.update({ where: { id: existing.id }, data }) : await prisma.deliveryShift.create({ data: { ...data, name } });
  await prisma.deliveryShiftRider.deleteMany({ where: { shiftId: shift.id, deliveryProfileId: { notIn: riderIds } } });
  for (const id of riderIds) {
    await prisma.deliveryShiftRider.upsert({
      where: { shiftId_deliveryProfileId: { shiftId: shift.id, deliveryProfileId: id } },
      update: {},
      create: { shiftId: shift.id, deliveryProfileId: id },
    });
  }
}

async function seedTestAccounts() {
  const ropa = await prisma.category.findUniqueOrThrow({ where: { name: 'Ropa' } });
  const poleras = await prisma.subcategory.findUniqueOrThrow({ where: { categoryId_name: { categoryId: ropa.id, name: 'Poleras' } } });
  const pantalones = await prisma.subcategory.findUniqueOrThrow({ where: { categoryId_name: { categoryId: ropa.id, name: 'Pantalones y jeans' } } });

  // Admin
  await testUser('admin@jota.test', '+59170000001', 'Admin Jast', [Role.ADMIN, Role.SUPPORT]);

  // Zonas de reparto de ejemplo (en producción las escribe el admin con sus colores)
  const zones: Record<string, { id: string }> = {};
  const zoneSeed: Array<[string, BolivianDepartment, string, string, string, string]> = [
    // clave, departamento, ciudad, nombre, código, color
    ['CEN_LPZ', D.LA_PAZ, 'La Paz', 'Centro', 'CEN', '#E53935'],
    ['SOP', D.LA_PAZ, 'La Paz', 'Sopocachi', 'SOP', '#1E88E5'],
    ['SUR', D.LA_PAZ, 'La Paz', 'Zona Sur', 'SUR', '#43A047'],
    ['MIR', D.LA_PAZ, 'La Paz', 'Miraflores', 'MIR', '#FB8C00'],
    ['SAT', D.LA_PAZ, 'El Alto', 'Ciudad Satélite', 'SAT', '#8E24AA'],
    ['CEN_SCZ', D.SANTA_CRUZ, 'Santa Cruz', 'Centro (casco viejo)', 'CEN', '#E53935'],
    ['EQP', D.SANTA_CRUZ, 'Santa Cruz', 'Equipetrol', 'EQP', '#1E88E5'],
  ];
  for (const [key, department, rawCity, name, code, color] of zoneSeed) {
    const city = canonicalCity(rawCity);
    const area = zoneKey(department, city);
    zones[key] = await prisma.deliveryZone.upsert({
      where: { area_code: { area, code } },
      update: {},
      create: { department, city, area, name, code, color },
    });
  }

  // Comprador con dirección en La Paz (local) y en Santa Cruz (interciudad): zona + pin + horario de recepción
  const buyer = await testUser('comprador@jota.test', '+59170000002', 'Daniela Rojas', [Role.BUYER]);
  const buyerProfile = await prisma.buyerProfile.upsert({ where: { userId: buyer.id }, update: {}, create: { userId: buyer.id } });
  const addresses = [
    { label: 'Casa', department: D.LA_PAZ, city: 'La Paz', zoneId: zones.SOP.id, lat: -16.5103, lng: -68.1267, reference: 'Edificio azul, piso 3', receptionFrom: '15:00', receptionTo: '19:00', isDefault: true },
    { label: 'Oficina', department: D.SANTA_CRUZ, city: 'Santa Cruz', zoneId: zones.EQP.id, lat: -17.7700, lng: -63.1960, reference: null, receptionFrom: null, receptionTo: null, isDefault: false },
  ];
  for (const a of addresses) {
    const exists = await prisma.buyerAddress.findFirst({ where: { buyerId: buyerProfile.id, label: a.label, deletedAt: null } });
    if (!exists) await prisma.buyerAddress.create({ data: { ...a, buyerId: buyerProfile.id, phone: '70000002' } });
    else if (!exists.zoneId) await prisma.buyerAddress.update({ where: { id: exists.id }, data: { ...a } });
  }

  // Tienda en La Paz con recojo, encargado y productos con tallas
  const owner = await testUser('tienda@jota.test', '+59170000003', 'Marco Quispe', [Role.BUYER, Role.SELLER]);
  const store = await testStore(owner.id, {
    storeName: 'Tienda Demo Jast',
    department: D.LA_PAZ,
    city: 'La Paz',
    pickupZoneId: zones.CEN_LPZ.id,
    lat: -16.4957,
    lng: -68.1336,
    categoryId: ropa.id,
    subcategoryId: poleras.id,
  });
  const polera = await testProduct(store.id, poleras.id, D.LA_PAZ, 'La Paz', 'Polera oversize negra', 120, {
    unit: 'cm',
    sizes: {
      S: { largo: 68, ancho_pecho: 52, hombros: 50, largo_manga: 22 },
      M: { largo: 70, ancho_pecho: 55, hombros: 52, largo_manga: 23 },
      L: { largo: 73, ancho_pecho: 58, hombros: 54, largo_manga: 24 },
    },
  }, 'tshirt');
  const jean = await testProduct(store.id, pantalones.id, D.LA_PAZ, 'La Paz', 'Jean recto azul', 250, {
    unit: 'cm',
    sizes: {
      '30': { largo: 100, cintura: 76, cadera: 96, tiro: 27, entrepierna: 78, ancho_basta: 19 },
      '32': { largo: 102, cintura: 81, cadera: 100, tiro: 28, entrepierna: 79, ancho_basta: 20 },
    },
  }, 'jeans');

  const manager = await testUser('encargado@jota.test', '+59170000004', 'Lucía Mamani', [Role.STORE_MANAGER]);
  await prisma.storeStaff.upsert({
    where: { userId: manager.id },
    update: { sellerId: store.id, isActive: true, canPrepareOrders: true },
    create: { userId: manager.id, sellerId: store.id, isActive: true, canPrepareOrders: true },
  });

  // Tienda en Santa Cruz (para probar envíos interciudad desde La Paz)
  const owner2 = await testUser('tienda.scz@jota.test', '+59170000005', 'Carla Suárez', [Role.BUYER, Role.SELLER]);
  const store2 = await testStore(owner2.id, {
    storeName: 'Tienda Oriente Demo',
    department: D.SANTA_CRUZ,
    city: 'Santa Cruz de la Sierra',
    pickupZoneId: zones.CEN_SCZ.id,
    lat: -17.7833,
    lng: -63.1821,
    categoryId: ropa.id,
    subcategoryId: poleras.id,
  });
  await testProduct(store2.id, poleras.id, D.SANTA_CRUZ, 'Santa Cruz de la Sierra', 'Polera manga corta blanca', 90, {
    unit: 'cm',
    sizes: { M: { largo: 70, ancho_pecho: 52, hombros: 46, largo_manga: 20 }, L: { largo: 72, ancho_pecho: 55, hombros: 48, largo_manga: 21 } },
  }, 'tshirt');

  // Repartidores por zona (solo el admin crea repartidores: personal propio o asociados)
  const carlos = await testRider('repartidor.lpz@jota.test', '+59170000006', 'Carlos Mamani', D.LA_PAZ, 'La Paz', 'PRIORITY', '2481KLM');
  const jorge = await testRider('repartidor.elalto@jota.test', '+59170000007', 'Jorge Condori', D.LA_PAZ, 'El Alto', 'STANDARD', '3719LPZ');
  const luis = await testRider('repartidor.scz@jota.test', '+59170000008', 'Luis Áñez', D.SANTA_CRUZ, 'Santa Cruz de la Sierra', 'STANDARD', '5102SCZ');

  // Operador del depósito de La Paz
  const operator = await testUser('deposito@jota.test', '+59170000009', 'Operador Depósito', [Role.WAREHOUSE_OPERATOR]);
  const lpz = await prisma.warehouse.findUniqueOrThrow({ where: { code: 'LPZ' } });
  await prisma.warehouseStaff.upsert({ where: { userId: operator.id }, update: { warehouseId: lpz.id, isActive: true }, create: { userId: operator.id, warehouseId: lpz.id } });
  // Depósito de Santa Cruz (recibe los envíos interciudad de prueba)
  await prisma.warehouse.upsert({
    where: { code: 'SCZ' },
    update: {},
    create: { code: 'SCZ', name: 'Depósito Santa Cruz', department: D.SANTA_CRUZ, city: 'Santa Cruz de la Sierra', zone: zoneKey(D.SANTA_CRUZ, 'Santa Cruz de la Sierra'), address: 'Av. Cristo Redentor (ejemplo)', lat: -17.7600, lng: -63.1800 },
  });

  // Tarifa local de Santa Cruz (además de la general)
  await upsertDeliveryRate(D.SANTA_CRUZ, 'Santa Cruz de la Sierra', 15, 30);

  // Depósito de Cochabamba (19-11: La Paz, Cochabamba y Santa Cruz tienen delivery)
  await prisma.warehouse.upsert({
    where: { code: 'CBB' },
    update: {},
    create: { code: 'CBB', name: 'Depósito Cochabamba', department: D.COCHABAMBA, city: 'Cochabamba', zone: zoneKey(D.COCHABAMBA, 'Cochabamba'), address: 'Av. Ayacucho (ejemplo)', lat: -17.3935, lng: -66.157 },
  });

  // Flota por ciudad (19-11): 1 vehículo recoge en las tiendas TODO EL DÍA y
  // lleva al depósito (turno PICKUP que se repite cada hora), 2 vehículos
  // reparten del depósito a los domicilios (turno DELIVERY: una ruta por
  // repartidor como mínimo) y las motos prioritarias van aparte (tienda →
  // comprador directo, PriorityDispatchService).
  const more = {
    lpzD1: await testRider('reparto1.lpz@jota.test', '+59170000020', 'Pedro Huanca', D.LA_PAZ, 'La Paz', 'STANDARD', '4410LPZ'),
    lpzD2: await testRider('reparto2.lpz@jota.test', '+59170000021', 'Ana Choque', D.LA_PAZ, 'La Paz', 'STANDARD', '4411LPZ'),
    sczD1: await testRider('reparto1.scz@jota.test', '+59170000022', 'Rubén Suárez', D.SANTA_CRUZ, 'Santa Cruz de la Sierra', 'STANDARD', '5210SCZ'),
    sczD2: await testRider('reparto2.scz@jota.test', '+59170000023', 'Carla Justiniano', D.SANTA_CRUZ, 'Santa Cruz de la Sierra', 'STANDARD', '5211SCZ'),
    sczM: await testRider('moto.scz@jota.test', '+59170000024', 'Diego Vaca', D.SANTA_CRUZ, 'Santa Cruz de la Sierra', 'PRIORITY', '5212SCZ'),
    cbbP: await testRider('recojo.cbb@jota.test', '+59170000025', 'Mario Rocha', D.COCHABAMBA, 'Cochabamba', 'STANDARD', '6310CBB'),
    cbbD1: await testRider('reparto1.cbb@jota.test', '+59170000026', 'Lucía Terrazas', D.COCHABAMBA, 'Cochabamba', 'STANDARD', '6311CBB'),
    cbbD2: await testRider('reparto2.cbb@jota.test', '+59170000027', 'Raúl Antezana', D.COCHABAMBA, 'Cochabamba', 'STANDARD', '6312CBB'),
    cbbM: await testRider('moto.cbb@jota.test', '+59170000028', 'Sofía Claros', D.COCHABAMBA, 'Cochabamba', 'PRIORITY', '6313CBB'),
  };

  // Turnos de ejemplo (en producción los arma el admin en /admin/delivery/shifts).
  // Las rutas de recojo / entrega se generan solas y se asignan a sus
  // repartidores; los prioritarios van a la moto libre más cercana.
  const profileOf = async (userId: string) => (await prisma.deliveryProfile.findUniqueOrThrow({ where: { userId } })).id;
  const [carlosId, jorgeId, luisId] = [await profileOf(carlos.id), await profileOf(jorge.id), await profileOf(luis.id)];
  const p: Record<keyof typeof more, string> = {} as any;
  for (const [k, u] of Object.entries(more)) p[k as keyof typeof more] = await profileOf(u.id);
  const ALL_WEEK = [1, 2, 3, 4, 5, 6, 7];
  const MON_SAT = [1, 2, 3, 4, 5, 6];
  const EVERY = 60; // el recojo vuelve a rutearse cada hora con lo que las tiendas dejaron listo
  // Turnos viejos del seed (recojo por zona) quedan inactivos
  await prisma.deliveryShift.updateMany({ where: { name: { in: ['Recojo Sopocachi', 'Recojo La Paz (resto de zonas)'] }, deletedAt: null }, data: { isActive: false } });
  await seedShift('Motos prioritarias La Paz', 'PRIORITY', D.LA_PAZ, 'La Paz', null, ALL_WEEK, '08:00', '22:00', [carlosId]);
  await seedShift('Recojo La Paz (todo el día)', 'PICKUP', D.LA_PAZ, 'La Paz', null, MON_SAT, '08:00', '18:00', [jorgeId], EVERY);
  await seedShift('Entregas La Paz', 'DELIVERY', D.LA_PAZ, 'La Paz', null, MON_SAT, '14:00', '19:00', [p.lpzD1, p.lpzD2]);
  await seedShift('Motos prioritarias Santa Cruz', 'PRIORITY', D.SANTA_CRUZ, 'Santa Cruz de la Sierra', null, ALL_WEEK, '08:00', '22:00', [p.sczM]);
  await seedShift('Recojo Santa Cruz', 'PICKUP', D.SANTA_CRUZ, 'Santa Cruz de la Sierra', null, MON_SAT, '08:00', '18:00', [luisId], EVERY);
  await seedShift('Entregas Santa Cruz', 'DELIVERY', D.SANTA_CRUZ, 'Santa Cruz de la Sierra', null, MON_SAT, '14:00', '19:00', [p.sczD1, p.sczD2]);
  await seedShift('Motos prioritarias Cochabamba', 'PRIORITY', D.COCHABAMBA, 'Cochabamba', null, ALL_WEEK, '08:00', '22:00', [p.cbbM]);
  await seedShift('Recojo Cochabamba', 'PICKUP', D.COCHABAMBA, 'Cochabamba', null, MON_SAT, '08:00', '18:00', [p.cbbP], EVERY);
  await seedShift('Entregas Cochabamba', 'DELIVERY', D.COCHABAMBA, 'Cochabamba', null, MON_SAT, '14:00', '19:00', [p.cbbD1, p.cbbD2]);

  // Lives (19-11): paquetes de monedas y regalos de ejemplo para staging (en producción los define el admin)
  if (!(await prisma.coinPackage.count())) {
    await prisma.coinPackage.createMany({
      data: [
        { name: '100 monedas', coins: 100, bonusCoins: 0, price: 10, sortOrder: 1 },
        { name: '550 monedas', coins: 500, bonusCoins: 50, price: 50, sortOrder: 2 },
        { name: '1200 monedas', coins: 1000, bonusCoins: 200, price: 100, sortOrder: 3 },
      ],
    });
  }
  if (!(await prisma.giftType.count())) {
    const gift = (name: string, coins: number, sortOrder: number) => ({
      name,
      coins,
      sortOrder,
      platformPercentage: 30,
      imageUrl: `https://placehold.co/128x128/png?text=${encodeURIComponent(name)}`,
    });
    await prisma.giftType.createMany({ data: [gift('Corazón', 1, 1), gift('Rosa', 10, 2), gift('Llama', 50, 3), gift('Corona', 200, 4)] });
  }

  // Pedidos de ejemplo del comprador +59170000002 con la tienda +59170000003, uno por estado
  const casa = await prisma.buyerAddress.findFirstOrThrow({ where: { buyerId: buyerProfile.id, label: 'Casa', deletedAt: null } });
  const rider = await prisma.deliveryProfile.findFirstOrThrow({ where: { user: { email: 'repartidor.lpz@jota.test' } } });
  await seedDemoOrders({ buyerProfileId: buyerProfile.id, store, products: [polera, jean], address: casa, riderId: rider.id, buyerUserId: buyer.id });

  console.log(`Cuentas de prueba listas (contraseña: ${process.env.SEED_TEST_PASSWORD ? 'SEED_TEST_PASSWORD' : TEST_PASSWORD})`);
}

// ============================================================== pedidos demo

/** PIN de entrega de todos los pedidos demo (el comprador también lo ve en la app). */
const DEMO_DELIVERY_PIN = '246810';
const DEMO_REF = 'SEED-DEMO';
const HOUR_MS = 60 * 60 * 1000;

type DemoStage = 'PAGADA' | 'LISTA' | 'EN_CAMINO' | 'ENTREGADA' | 'FINALIZADA' | 'DISPUTA';

/**
 * Un pedido por estado (pagada, lista, en camino, entregada en custodia,
 * finalizada con el pago liberado y con disputa por entrega fallida), con
 * delivery prioritario en La Paz y el repartidor +59170000006. Se escriben
 * directo en la base (sin pasarela). Idempotente: si ya existen, no se duplican.
 */
async function seedDemoOrders(input: {
  buyerProfileId: string;
  buyerUserId: string;
  store: { id: string; department: BolivianDepartment | null; city: string | null };
  products: Array<{ id: string; title: string; price: any; measurements: any }>;
  address: { id: string; zoneId: string | null; reference: string | null; lat: any; lng: any; phone: string; department: BolivianDepartment; city: string };
  riderId: string;
}) {
  const exists = await prisma.paymentIntent.count({ where: { buyerId: input.buyerProfileId, providerRef: { startsWith: DEMO_REF } } });
  if (exists) {
    console.log(`Pedidos demo del comprador ya existen (${exists}); no se duplican`);
    return;
  }
  const rate = await prisma.deliveryRate.findFirst({ where: { department: null, city: null } });
  const priorityFee = Number(rate?.priorityFee ?? 30);
  const now = Date.now();
  const stages: Array<{ stage: DemoStage; product: number; size: string; qty: number; ageH: number }> = [
    { stage: 'PAGADA', product: 0, size: 'M', qty: 1, ageH: 1 },
    { stage: 'LISTA', product: 1, size: '32', qty: 1, ageH: 3 },
    { stage: 'EN_CAMINO', product: 0, size: 'L', qty: 2, ageH: 5 },
    { stage: 'ENTREGADA', product: 1, size: '30', qty: 1, ageH: 8 },
    { stage: 'FINALIZADA', product: 0, size: 'S', qty: 1, ageH: 5 * 24 },
    { stage: 'DISPUTA', product: 1, size: '32', qty: 1, ageH: 26 },
  ];
  const zone = zoneKey(input.address.department, canonicalCity(input.address.city));
  const originCity = canonicalCity(input.store.city ?? 'La Paz');
  const originDepartment = input.store.department ?? D.LA_PAZ;
  const originZone = zoneKey(originDepartment, originCity);

  for (const d of stages) {
    const p = input.products[d.product];
    const created = now - d.ageH * HOUR_MS;
    const paidAt = created + 5 * 60 * 1000;
    const items = Number(p.price) * d.qty;
    const total = items + priorityFee + 1;
    const delivered = d.stage === 'ENTREGADA' || d.stage === 'FINALIZADA' || d.stage === 'DISPUTA';
    const shipStatus =
      d.stage === 'PAGADA' ? 'AWAITING_STORE'
      : d.stage === 'LISTA' ? 'READY_FOR_PICKUP'
      : d.stage === 'EN_CAMINO' ? 'IN_TRANSIT'
      : d.stage === 'DISPUTA' ? 'FAILED_DELIVERY'
      : 'DELIVERED';
    const payStatus = d.stage === 'FINALIZADA' ? 'RELEASED_TO_SELLER' : d.stage === 'DISPUTA' ? 'DISPUTED' : 'HELD_IN_ESCROW';
    const readyAt = d.stage === 'PAGADA' ? null : new Date(paidAt + 30 * 60 * 1000);
    const pickedUpAt = ['EN_CAMINO', 'ENTREGADA', 'FINALIZADA', 'DISPUTA'].includes(d.stage) ? new Date(paidAt + 60 * 60 * 1000) : null;
    const deliveredAt = d.stage === 'ENTREGADA' || d.stage === 'FINALIZADA' ? new Date(Math.min(now - 2 * HOUR_MS, paidAt + 2 * HOUR_MS)) : null;
    const withRider = pickedUpAt != null;

    await prisma.$transaction(async (tx) => {
      const intent = await tx.paymentIntent.create({
        data: {
          purpose: 'CHECKOUT',
          buyerId: input.buyerProfileId,
          itemsAmount: items,
          deliveryAmount: priorityFee,
          serviceFeeAmount: 1,
          totalAmount: total,
          status: 'PAID',
          qrCodeUrl: `https://api.qrserver.com/v1/create-qr-code/?size=400x400&data=${DEMO_REF}-${d.stage}`,
          qrExpiresAt: new Date(created + 15 * 60 * 1000),
          providerRef: `${DEMO_REF}-${d.stage}`,
          paidAt: new Date(paidAt),
          createdAt: new Date(created),
        },
      });
      const shipment = await tx.shipment.create({
        data: {
          paymentIntentId: intent.id,
          buyerId: input.buyerProfileId,
          status: shipStatus,
          deliveryType: 'PRIORITY',
          originDepartment,
          originCity,
          originZone,
          destDepartment: input.address.department,
          destCity: canonicalCity(input.address.city),
          destZone: zone,
          dropoffZoneId: input.address.zoneId,
          dropoffReference: input.address.reference,
          dropoffLat: input.address.lat,
          dropoffLng: input.address.lng,
          dropoffPhone: input.address.phone,
          deliveryFee: priorityFee,
          deliveryCodeEnc: encryptDeterministic(DEMO_DELIVERY_PIN),
          pickupDeliveryId: withRider ? input.riderId : null,
          dropoffDeliveryId: withRider ? input.riderId : null,
          assignedAt: withRider ? new Date(pickedUpAt!.getTime() - 20 * 60 * 1000) : null,
          pickedUpAt,
          dispatchedAt: pickedUpAt ? new Date(pickedUpAt.getTime() + 5 * 60 * 1000) : null,
          deliveredAt,
          failedReason: d.stage === 'DISPUTA' ? 'Nadie atendió en el domicilio' : null,
          createdAt: new Date(created),
        },
      });
      const order = await tx.orderTicket.create({
        data: {
          paymentIntentId: intent.id,
          shipmentId: shipment.id,
          buyerId: input.buyerProfileId,
          productId: p.id,
          quantity: d.qty,
          size: d.size,
          totalAmount: items,
          serviceFeeAmount: 1,
          commissionPercentage: 2,
          deliveryStatus: shipStatus,
          paymentStatus: payStatus,
          readyAt,
          pickedUpAt,
          confirmationDeadline: d.stage === 'ENTREGADA' ? new Date(deliveredAt!.getTime() + 24 * HOUR_MS) : null,
          createdAt: new Date(created),
        },
      });
      await tx.paymentLog.create({
        data: { orderId: order.id, paymentIntentId: intent.id, eventType: 'PAYMENT_RECEIVED', amount: total, providerRef: intent.providerRef, idempotencyKey: `${DEMO_REF}-pay-${intent.id}`, createdAt: new Date(paidAt) },
      });
      if (d.stage === 'FINALIZADA') {
        const net = Math.round(items * 0.98 * 100) / 100;
        await tx.paymentLog.create({ data: { orderId: order.id, eventType: 'PAYOUT_INITIATED', amount: net, idempotencyKey: `${DEMO_REF}-payout-${order.id}`, createdAt: new Date(deliveredAt!.getTime() + 24 * HOUR_MS) } });
        await tx.paymentLog.create({ data: { orderId: order.id, eventType: 'PAYOUT_COMPLETED', amount: net, idempotencyKey: `${DEMO_REF}-payout-ok-${order.id}`, createdAt: new Date(deliveredAt!.getTime() + 25 * HOUR_MS) } });
      }
      if (d.stage === 'DISPUTA') {
        await tx.supportTicket.create({
          data: {
            creatorId: input.buyerUserId,
            entityType: 'ORDER',
            relatedEntityId: order.id,
            reason: 'Entrega fallida (reportada por el repartidor): Nadie atendió en el domicilio',
            status: 'OPEN',
            createdAt: new Date(now - 2 * HOUR_MS),
          },
        });
      }
      // Lo vendido ya salió del stock
      await tx.product.update({ where: { id: p.id }, data: { stockAvailable: { decrement: d.qty } } });
    });
  }
  console.log(`Pedidos demo creados: ${stages.map((x) => x.stage).join(', ')} (PIN de entrega ${DEMO_DELIVERY_PIN})`);
}

main()
  .then(async () => {
    await fixSeedPhotos();
    const recolored = await dedupeZoneColors(prisma);
    if (recolored) console.log(`Colores de zona repetidos corregidos: ${recolored}`);
  })
  // Categorías y productos nuevos: reindexar la búsqueda y limpiar la caché HTTP
  .then(() => syncCatalogAfterDataLoad(prisma))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
