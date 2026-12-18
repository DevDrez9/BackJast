/* eslint-disable */
// Catálogo de categorías del lanzamiento (v1). Idempotente: solo crea o
// actualiza por nombre, nunca borra. Uso en el contenedor del back:
//   node prisma/seed-categories.js
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');

// [categoría, requiere medidas, [[subcategoría, campos de medida]]]
const ROPA_SUP = ['largo', 'ancho_pecho', 'hombros', 'largo_manga'];
const PIE = ['largo_pie'];
const CATALOGO = [
  ['Ropa', true, [
    ['Poleras', ROPA_SUP],
    ['Camisas', ['largo', 'ancho_pecho', 'hombros', 'largo_manga', 'contorno_cuello']],
    ['Blusas', ['largo', 'busto', 'hombros', 'largo_manga']],
    ['Chamarras y abrigos', ROPA_SUP],
    ['Chompas y sudaderas', ROPA_SUP],
    ['Pantalones y jeans', ['largo', 'cintura', 'cadera', 'tiro', 'entrepierna', 'ancho_basta']],
    ['Shorts', ['largo', 'cintura', 'cadera', 'tiro']],
    ['Vestidos', ['largo', 'busto', 'cintura', 'cadera']],
    ['Faldas', ['largo', 'cintura', 'cadera']],
    ['Ropa deportiva', ['largo', 'ancho_pecho', 'cintura']],
    ['Ropa de bebé y niños', ['largo', 'ancho_pecho']],
    ['Ropa tradicional', ['largo', 'busto', 'cintura', 'cadera']],
  ]],
  ['Calzado', true, [
    ['Zapatillas', PIE],
    ['Zapatos', PIE],
    ['Botas y botines', PIE],
    ['Sandalias', PIE],
    ['Calzado deportivo', PIE],
    ['Calzado infantil', PIE],
  ]],
  ['Accesorios y joyería', false, ['Relojes', 'Joyería y bisutería', 'Lentes de sol', 'Gorras y sombreros', 'Cinturones', 'Billeteras']],
  ['Bolsos y mochilas', false, ['Carteras', 'Mochilas', 'Maletas de viaje', 'Bolsos deportivos']],
  ['Belleza y cuidado personal', false, ['Maquillaje', 'Cuidado de la piel', 'Cuidado del cabello', 'Perfumes', 'Uñas', 'Barbería']],
  ['Celulares y accesorios', false, ['Celulares', 'Fundas y protectores', 'Cargadores y cables', 'Audífonos', 'Smartwatches']],
  ['Computación', false, ['Laptops', 'Computadoras de escritorio', 'Monitores', 'Teclados y mouse', 'Impresoras', 'Componentes', 'Almacenamiento']],
  ['Electrónica', false, ['Televisores', 'Audio y parlantes', 'Cámaras', 'Consolas y videojuegos', 'Drones', 'Accesorios electrónicos']],
  ['Electrodomésticos', false, ['Cocina', 'Refrigeradores', 'Lavadoras', 'Pequeños electrodomésticos', 'Climatización']],
  ['Hogar y muebles', false, ['Muebles', 'Decoración', 'Cocina y vajilla', 'Ropa de cama y textiles', 'Iluminación', 'Organización', 'Jardín']],
  ['Deportes y fitness', false, ['Fútbol', 'Ciclismo', 'Gimnasio y fitness', 'Camping y montaña', 'Natación', 'Otros deportes']],
  ['Bebés y juguetes', false, ['Juguetes', 'Juegos de mesa', 'Coches y sillas de bebé', 'Accesorios para bebé', 'Peluches']],
  ['Mascotas', false, ['Accesorios para perros', 'Accesorios para gatos', 'Camas y casas', 'Juguetes para mascotas', 'Otras mascotas']],
  ['Herramientas y ferretería', false, ['Herramientas manuales', 'Herramientas eléctricas', 'Materiales de construcción', 'Electricidad', 'Plomería']],
  ['Autos y motos', false, ['Accesorios para autos', 'Repuestos de autos', 'Accesorios para motos', 'Repuestos de motos', 'Audio para autos']],
  ['Libros y papelería', false, ['Libros', 'Útiles escolares', 'Artículos de oficina', 'Arte y manualidades']],
  ['Instrumentos musicales', false, ['Guitarras', 'Teclados y pianos', 'Instrumentos andinos', 'Percusión', 'Audio profesional']],
  ['Artesanías', false, ['Textiles artesanales', 'Cerámica', 'Tallados en madera', 'Platería', 'Recuerdos de Bolivia']],
  ['Servicios', false, [
    'Belleza y estética', 'Reparación de celulares y computadoras', 'Reparaciones del hogar',
    'Limpieza', 'Clases y tutorías', 'Fotografía y video', 'Eventos y fiestas', 'Diseño e impresión',
    'Mecánica y lavado de autos', 'Salud y bienestar', 'Cuidado de mascotas', 'Mudanzas y fletes',
    'Costura y sastrería', 'Otros servicios',
  ]],
];

async function main() {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  let cats = 0;
  let subs = 0;
  try {
    for (const [name, requiresMeasurements, items] of CATALOGO) {
      const category = await prisma.category.upsert({
        where: { name },
        update: { requiresMeasurements, deletedAt: null },
        create: { name, requiresMeasurements },
      });
      cats++;
      for (const item of items) {
        const [subName, measurementFields] = Array.isArray(item) ? item : [item, []];
        await prisma.subcategory.upsert({
          where: { categoryId_name: { categoryId: category.id, name: subName } },
          update: { measurementFields, deletedAt: null },
          create: { name: subName, categoryId: category.id, measurementFields },
        });
        subs++;
      }
    }
    const total = await prisma.category.count({ where: { deletedAt: null } });
    console.log(`Categorías procesadas: ${cats}, subcategorías: ${subs}. Categorías activas en la base: ${total}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('ERROR', error.message);
  process.exit(1);
});
