/**
 * Fotos de los seeds (BK5 del 04-11).
 *
 * Antes: LoremFlickr (no carga: el servicio responde con error) y picsum
 * (carga, pero son fotos al azar: un perro en «Short de jean verde»).
 *
 * Ahora: fotos REALES de producto del CDN público de DummyJSON, elegidas por
 * subcategoría, y para los rubros sin fotos acordes (jeans, shorts, botas,
 * juguetes…) una imagen lisa con el nombre del producto (placehold.co, PNG).
 * Nunca se muestra una foto que no tiene que ver con el producto.
 *
 * SEED_IMAGE_PROVIDER=picsum vuelve a las fotos genéricas de picsum.
 */

const DJ = 'https://cdn.dummyjson.com/product-images';

/** Productos de DummyJSON por rubro: `categoría/slug` (se usa su foto 1.webp). */
const PHOTOS: Record<string, string[]> = {
  tshirt: ['mens-shirts/gigabyte-aorus-men-tshirt', 'mens-shirts/man-short-sleeve-shirt'],
  shirt: ['mens-shirts/man-plaid-shirt', 'mens-shirts/men-check-shirt', 'mens-shirts/man-short-sleeve-shirt'],
  dress: ['tops/blue-frock', 'tops/gray-dress', 'tops/tartan-dress', 'tops/short-frock', 'tops/girl-summer-dress', 'womens-dresses/dress-pea'],
  skirt: ['womens-dresses/corset-with-black-skirt', 'womens-dresses/corset-leather-with-skirt'],
  sneakers: ['mens-shoes/puma-future-rider-trainers', 'mens-shoes/nike-air-jordan-1-red-and-black', 'mens-shoes/sports-sneakers-off-white-red'],
  shoes: ['womens-shoes/golden-shoes-woman', 'womens-shoes/pampi-shoes', 'womens-shoes/red-shoes', 'womens-shoes/calvin-klein-heel-shoes'],
  smartphone: [
    'smartphones/iphone-13-pro', 'smartphones/iphone-x', 'smartphones/samsung-galaxy-s10', 'smartphones/samsung-galaxy-s8',
    'smartphones/oppo-f19-pro-plus', 'smartphones/realme-xt', 'smartphones/vivo-x21', 'smartphones/oppo-a57',
  ],
  headphones: ['mobile-accessories/apple-airpods', 'mobile-accessories/apple-airpods-max-silver', 'mobile-accessories/beats-flex-wireless-earphones'],
  charger: [
    'mobile-accessories/apple-iphone-charger', 'mobile-accessories/apple-magsafe-battery-pack',
    'mobile-accessories/iphone-12-silicone-case-with-magsafe-plum', 'mobile-accessories/apple-airpower-wireless-charger',
  ],
  laptop: [
    'laptops/apple-macbook-pro-14-inch-space-grey', 'laptops/asus-zenbook-pro-dual-screen-laptop', 'laptops/huawei-matebook-x-pro',
    'laptops/lenovo-yoga-920', 'laptops/new-dell-xps-13-9300-laptop', 'tablets/ipad-mini-2021-starlight', 'tablets/samsung-galaxy-tab-s8-plus-grey',
  ],
  smartwatch: ['mobile-accessories/apple-watch-series-4-gold'],
  kitchenware: [
    'kitchen-accessories/pan', 'kitchen-accessories/boxed-blender', 'kitchen-accessories/carbon-steel-wok', 'kitchen-accessories/silver-pot-with-glass-cap',
    'kitchen-accessories/chopping-board', 'kitchen-accessories/electric-stove', 'kitchen-accessories/microwave-oven', 'kitchen-accessories/hand-blender',
  ],
  vase: ['home-decoration/plant-pot', 'home-decoration/table-lamp', 'home-decoration/house-showpiece-plant', 'home-decoration/family-tree-photo-frame', 'home-decoration/decoration-swing'],
  furniture: ['furniture/annibale-colombo-sofa', 'furniture/bedside-table-african-cherry', 'furniture/knoll-saarinen-executive-conference-chair', 'furniture/annibale-colombo-bed'],
  bedding: ['furniture/annibale-colombo-bed'],
  makeup: ['beauty/red-lipstick', 'beauty/eyeshadow-palette-with-mirror', 'beauty/essence-mascara-lash-princess', 'beauty/powder-canister', 'beauty/red-nail-polish'],
  skincare: ['skin-care/olay-ultra-moisture-shea-butter-body-wash', 'skin-care/vaseline-men-body-and-face-lotion', 'skin-care/attitude-super-leaves-hand-soap'],
  perfume: ['fragrances/calvin-klein-ck-one', 'fragrances/chanel-coco-noir-eau-de', 'fragrances/dolce-shine-eau-de', 'fragrances/gucci-bloom-eau-de'],
  dumbbell: ['groceries/protein-powder'],
  football: ['sports-accessories/football', 'sports-accessories/volleyball', 'sports-accessories/basketball'],
  sport: ['sports-accessories/tennis-racket', 'sports-accessories/basketball', 'sports-accessories/football', 'sports-accessories/volleyball', 'sports-accessories/baseball-glove'],
  dog: ['groceries/dog-food'],
  cat: ['groceries/cat-food'],
  pets: ['groceries/dog-food', 'groceries/cat-food'],
  backpack: ['womens-bags/white-faux-leather-backpack', 'womens-bags/prada-women-bag', 'womens-bags/women-handbag-black'],
  wristwatch: ['mens-watches/brown-leather-belt-watch', 'mens-watches/longines-master-collection', 'womens-watches/watch-gold-for-women', 'womens-watches/iwc-ingenieur-automatic-steel'],
  jewelry: ['womens-jewellery/green-crystal-earring', 'womens-jewellery/green-oval-earring', 'womens-jewellery/tropical-earring'],
  accessories: ['sunglasses/classic-sun-glasses', 'sunglasses/black-sun-glasses', 'sunglasses/green-and-black-glasses'],
  clothes: ['mens-shirts/man-plaid-shirt', 'tops/blue-frock', 'mens-shirts/men-check-shirt', 'tops/gray-dress'],
  technology: ['smartphones/iphone-13-pro', 'laptops/huawei-matebook-x-pro', 'tablets/samsung-galaxy-tab-white'],
  electronics: ['mobile-accessories/apple-homepod-mini-cosmic-grey', 'mobile-accessories/amazon-echo-plus', 'mobile-accessories/apple-airpods'],
  livingroom: ['furniture/annibale-colombo-sofa', 'home-decoration/table-lamp', 'home-decoration/plant-pot'],
  cosmetics: ['beauty/red-lipstick', 'beauty/eyeshadow-palette-with-mirror', 'fragrances/gucci-bloom-eau-de'],
};

/** Texto de la imagen lisa para los rubros sin fotos acordes. */
const LABELS: Record<string, string> = {
  jeans: 'Jean', shorts: 'Short', jacket: 'Chamarra', boots: 'Botas', sandals: 'Sandalias', bicycle: 'Ciclismo',
  toys: 'Juguete', teddybear: 'Peluche', boardgame: 'Juego de mesa', storefront: 'Tienda', receipt: 'Comprobante',
  parcel: 'Paquete', document: 'Documento', portrait: 'Foto', shopping: 'Producto', product: 'Producto',
};

const hashOf = (seed: string) => {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
};

export const picsum = (seed: string, w = 800, h = 800) => `https://picsum.photos/seed/${encodeURIComponent(seed)}/${w}/${h}`;

/** Imagen lisa PNG con un texto (siempre carga y no confunde con una foto ajena). */
export function placeholderImage(text: string, w = 800, h = 800): string {
  const palette = ['E8EEF7/1F3A5F', 'F3ECE4/5A3E2B', 'E9F3EC/24533A', 'F4E9EE/6B2E4A', 'EEEAF6/3D3366'];
  const colors = palette[hashOf(text) % palette.length];
  return `https://placehold.co/${w}x${h}/${colors}/png?text=${encodeURIComponent(text).replace(/%20/g, '+')}`;
}

/**
 * `count` fotos para un producto del rubro `keyword` (las mismas palabras
 * clave que usaban los seeds). `seed` fija cuáles salen (mismo producto = mismas fotos).
 * `label` = texto de la imagen lisa si el rubro no tiene fotos (por defecto el del rubro).
 */
export function productPhotos(keyword: string, seed: string, count = 3, label?: string): string[] {
  if (process.env.SEED_IMAGE_PROVIDER === 'picsum') return Array.from({ length: count }, (_, k) => picsum(k ? `${seed}-${k}` : seed));
  const pool = PHOTOS[keyword];
  if (!pool?.length) return [placeholderImage(label ?? LABELS[keyword] ?? 'Producto')];
  const start = hashOf(seed) % pool.length;
  const n = Math.min(count, pool.length);
  return Array.from({ length: n }, (_, k) => `${DJ}/${pool[(start + k) % pool.length]}/1.webp`);
}

/** Una sola foto (portada de categoría, banner, evidencia…). */
export function photoFor(keyword: string, seed: string, label?: string, w = 800, h = 800): string {
  if (process.env.SEED_IMAGE_PROVIDER === 'picsum') return picsum(seed, w, h);
  const pool = PHOTOS[keyword];
  if (!pool?.length) return placeholderImage(label ?? LABELS[keyword] ?? 'Producto', w, h);
  return `${DJ}/${pool[hashOf(seed) % pool.length]}/1.webp`;
}

// ------------------------------------------------------------------ B7 del 19-11
/**
 * Foto por PRODUCTO (no por rubro). Antes la foto salía al azar del rubro y
 * no coincidía con el producto: «Paleta de sombras» con un esmalte, «Arenero»
 * con comida de gato, «Falda de jean verde» con un vestido rojo.
 *
 * Regla: solo se usa una foto real si muestra ESE producto. Si no hay una
 * foto acorde, imagen lisa con el nombre del producto. En ropa y calzado el
 * color importa, así que van siempre con imagen lisa del color del título
 * («Falda de jean verde» → fondo verde con el nombre).
 */
const ITEM_PHOTOS: Record<string, string[]> = {
  // Belleza
  'Paleta de sombras': ['beauty/eyeshadow-palette-with-mirror'],
  'Labial mate': ['beauty/red-lipstick'],
  'Máscara de pestañas': ['beauty/essence-mascara-lash-princess'],
  'Crema hidratante': ['skin-care/vaseline-men-body-and-face-lotion'],
  'Perfume floral 100ml': ['fragrances/gucci-bloom-eau-de', 'fragrances/chanel-coco-noir-eau-de', 'fragrances/dolce-shine-eau-de'],
  'Colonia fresca 50ml': ['fragrances/calvin-klein-ck-one'],
  // Electrónica
  'Celular 128GB 6.5"': ['smartphones/samsung-galaxy-s10', 'smartphones/oppo-f19-pro-plus', 'smartphones/realme-xt'],
  'Celular 256GB cámara triple': ['smartphones/iphone-13-pro', 'smartphones/vivo-x21'],
  'Celular básico dual SIM': ['smartphones/oppo-a57', 'smartphones/samsung-galaxy-s8'],
  'Celular gama media 5G': ['smartphones/realme-xt', 'smartphones/oppo-f19-pro-plus', 'smartphones/vivo-x21'],
  'Audífonos inalámbricos': ['mobile-accessories/apple-airpods', 'mobile-accessories/beats-flex-wireless-earphones'],
  'Audífonos over-ear': ['mobile-accessories/apple-airpods-max-silver'],
  'Auriculares deportivos': ['mobile-accessories/beats-flex-wireless-earphones'],
  'Cargador rápido 30W': ['mobile-accessories/apple-iphone-charger'],
  'Funda antigolpes': ['mobile-accessories/iphone-12-silicone-case-with-magsafe-plum'],
  'Power bank 20000mAh': ['mobile-accessories/apple-magsafe-battery-pack'],
  'Laptop 15.6" 16GB': ['laptops/asus-zenbook-pro-dual-screen-laptop', 'laptops/huawei-matebook-x-pro', 'laptops/lenovo-yoga-920', 'laptops/new-dell-xps-13-9300-laptop'],
  'Reloj inteligente deportivo': ['mobile-accessories/apple-watch-series-4-gold'],
  'Smartwatch con GPS': ['mobile-accessories/apple-watch-series-4-gold'],
  // Hogar
  'Juego de ollas': ['kitchen-accessories/silver-pot-with-glass-cap'],
  'Licuadora 1.5L': ['kitchen-accessories/boxed-blender'],
  'Sartén antiadherente': ['kitchen-accessories/pan'],
  'Lámpara de mesa': ['home-decoration/table-lamp'],
  'Cuadro decorativo': ['home-decoration/family-tree-photo-frame'],
  'Silla de escritorio': ['furniture/knoll-saarinen-executive-conference-chair'],
  'Mesa de noche': ['furniture/bedside-table-african-cherry'],
  // Deportes: «Pelota de fútbol» sin foto real (N8 del 19-11: la foto
  // «football» de DummyJSON se ve como una pelota de básquet). Va la imagen lisa.
  // Accesorios
  'Mochila urbana': ['womens-bags/white-faux-leather-backpack'],
  'Bolso de cuero': ['womens-bags/women-handbag-black', 'womens-bags/prada-women-bag'],
  'Reloj analógico': ['mens-watches/brown-leather-belt-watch', 'mens-watches/longines-master-collection'],
  'Reloj de acero': ['womens-watches/iwc-ingenieur-automatic-steel'],
};

/** Productos de los seeds en los que el color del título manda (siempre imagen lisa de ese color). */
const COLOR_ITEMS = [
  // Ropa
  'Polera oversize', 'Polera básica', 'Polera estampada', 'Polera manga larga', 'Polera cuello V',
  'Camisa de lino', 'Camisa a cuadros', 'Camisa formal', 'Camisa jean',
  'Chamarra de cuero sintético', 'Chamarra inflable', 'Abrigo de lana', 'Rompevientos', 'Chamarra de alpaca',
  'Jean recto', 'Jean skinny', 'Pantalón cargo', 'Pantalón de vestir', 'Jogger',
  'Short de jean', 'Short deportivo', 'Bermuda',
  'Vestido floral', 'Vestido de fiesta', 'Vestido casual', 'Vestido largo',
  'Falda plisada', 'Falda de jean', 'Falda midi',
  // Calzado
  'Zapatillas urbanas', 'Zapatillas running', 'Zapatillas de lona', 'Zapatillas de cuero',
  'Botas de trekking', 'Botines de cuero', 'Botas de lluvia',
  'Sandalias de cuero', 'Ojotas', 'Sandalias plataforma',
];

/** Fondo / texto de la imagen lisa según el color del título. */
const COLOR_HEX: Record<string, string> = {
  negro: '222222/FFFFFF', negra: '222222/FFFFFF',
  blanco: 'F4F4F4/333333', blanca: 'F4F4F4/333333',
  azul: '1E4E8C/FFFFFF',
  rojo: 'B3261E/FFFFFF', roja: 'B3261E/FFFFFF',
  verde: '2E7D32/FFFFFF',
  gris: '8A8F98/FFFFFF',
  beige: 'E8DCC4/4A3B28',
  café: '6D4C41/FFFFFF',
  rosado: 'F4B6C8/5A1F33', rosada: 'F4B6C8/5A1F33',
  mostaza: 'D4A017/2B2100',
  vino: '6D1A36/FFFFFF',
};

/** Imagen lisa con el nombre del producto y el fondo del color de su título (si dice uno). */
export function colorPlaceholder(title: string, w = 800, h = 800): string {
  const words = title.toLowerCase().split(/\s+/);
  const color = words.map((x) => COLOR_HEX[x]).find(Boolean);
  if (!color) return placeholderImage(title, w, h);
  return `https://placehold.co/${w}x${h}/${color}/png?text=${encodeURIComponent(title).replace(/%20/g, '+')}`;
}

/** Producto base del título («Falda de jean verde premium» → «Falda de jean»). */
export function seedItemOf(title: string): string | null {
  const known = [...Object.keys(ITEM_PHOTOS), ...COLOR_ITEMS].sort((a, b) => b.length - a.length);
  return known.find((k) => title === k || title.startsWith(`${k} `)) ?? null;
}

/**
 * Fotos de un producto de los seeds a partir de su título: fotos reales solo
 * si muestran ese producto; si no, la imagen lisa con su nombre (y su color).
 */
export function itemPhotos(title: string, seed: string, count = 3): string[] {
  if (process.env.SEED_IMAGE_PROVIDER === 'picsum') return Array.from({ length: count }, (_, k) => picsum(k ? `${seed}-${k}` : seed));
  const item = seedItemOf(title);
  const pool = item ? ITEM_PHOTOS[item] : undefined;
  if (!pool?.length) return [colorPlaceholder(title)];
  const start = hashOf(seed) % pool.length;
  const n = Math.min(count, pool.length);
  return Array.from({ length: n }, (_, k) => `${DJ}/${pool[(start + k) % pool.length]}/1.webp`);
}

/** ¿La foto la puso un seed? (DummyJSON, placehold.co, picsum o LoremFlickr) */
export function isSeedPhoto(url: string): boolean {
  return /cdn\.dummyjson\.com|placehold\.co|picsum\.photos|loremflickr\.com/i.test(url);
}
