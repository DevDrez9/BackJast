import { BolivianDepartment } from '@prisma/client';

/**
 * Ciudades y zonas de reparto.
 *
 * - `canonicalCity()` corrige variantes comunes del nombre de una ciudad
 *   ("sta cruz", "Santa Cruz de la Sierra", "LA PAZ ") a un nombre único
 *   ("Santa Cruz", "La Paz"). Se aplica al guardar direcciones, tiendas,
 *   productos y repartidores (ver `CanonicalCity` en los DTO).
 * - `zoneKey()` agrupa las ciudades de un área metropolitana en una sola
 *   zona de reparto: La Paz y El Alto son la MISMA zona, así que un envío
 *   entre ellas es local (sin transporte interciudad) y los repartidores de
 *   cualquiera de las dos ven los envíos de ambas.
 *
 * Para agregar una ciudad a un área metropolitana basta con sumarla a
 * `METRO_AREAS`; para corregir un nombre, a `CITY_ALIASES`.
 */

/** Áreas metropolitanas por departamento (nombres canónicos). */
export const METRO_AREAS: Partial<Record<BolivianDepartment, { name: string; cities: string[] }[]>> = {
  LA_PAZ: [{ name: 'La Paz - El Alto', cities: ['La Paz', 'El Alto', 'Viacha', 'Achocalla', 'Mecapaca', 'Palca'] }],
  COCHABAMBA: [
    { name: 'Cochabamba metropolitana', cities: ['Cochabamba', 'Sacaba', 'Quillacollo', 'Tiquipaya', 'Colcapirhua', 'Vinto', 'Sipe Sipe'] },
  ],
  SANTA_CRUZ: [
    { name: 'Santa Cruz metropolitana', cities: ['Santa Cruz', 'Warnes', 'La Guardia', 'Cotoca', 'El Torno', 'Porongo'] },
  ],
  CHUQUISACA: [{ name: 'Sucre', cities: ['Sucre', 'Yotala'] }],
  TARIJA: [{ name: 'Tarija', cities: ['Tarija', 'San Lorenzo'] }],
};

/** Variantes escritas por los usuarios → nombre canónico (claves ya normalizadas). */
export const CITY_ALIASES: Record<string, string> = {
  'santa cruz de la sierra': 'Santa Cruz',
  'sta cruz': 'Santa Cruz',
  'sta. cruz': 'Santa Cruz',
  scz: 'Santa Cruz',
  'nuestra senora de la paz': 'La Paz',
  lpz: 'La Paz',
  'ciudad de el alto': 'El Alto',
  cbba: 'Cochabamba',
  'la plata': 'Sucre',
  'villa imperial de potosi': 'Potosi',
  'santisima trinidad': 'Trinidad',
};

/** Ciudades conocidas (capitales y ciudades de áreas metropolitanas). */
const KNOWN_CITIES = [
  ...Object.values(METRO_AREAS).flatMap((areas) => areas!.flatMap((a) => a.cities)),
  'Oruro',
  'Potosi',
  'Trinidad',
  'Cobija',
  'Montero',
  'Riberalta',
  'Yacuiba',
];

/** Minúsculas, sin tildes, sin signos y con espacios simples ("  Sta. Cruz " → "sta cruz"). */
export function normalizeCity(city: string | null | undefined): string {
  return (city ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[.,;:'"`´()\-_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const CANONICAL_BY_KEY = new Map<string, string>();
for (const name of KNOWN_CITIES) CANONICAL_BY_KEY.set(normalizeCity(name), name);
for (const [alias, name] of Object.entries(CITY_ALIASES)) CANONICAL_BY_KEY.set(normalizeCity(alias), name);

/**
 * Nombre canónico de la ciudad. Si no es una ciudad conocida, devuelve el
 * texto recortado y con espacios simples (no se rechaza: Bolivia tiene muchos
 * municipios y la lista no pretende ser completa).
 */
export function canonicalCity<T extends string | null | undefined>(city: T): T {
  if (typeof city !== 'string') return city;
  const key = normalizeCity(city);
  if (!key) return city.trim() as T;
  return (CANONICAL_BY_KEY.get(key) ?? city.trim().replace(/\s+/g, ' ')) as T;
}

/** Clave de comparación de una ciudad (canónica + normalizada). */
export function cityKey(city: string | null | undefined): string {
  return normalizeCity(canonicalCity(city ?? ''));
}

/**
 * Zona de reparto: "<DEPARTAMENTO>:<área o ciudad>". Dos puntos con la misma
 * zona son un envío local; con zonas distintas, interciudad.
 */
export function zoneKey(department: BolivianDepartment | null | undefined, city: string | null | undefined): string {
  const key = cityKey(city);
  const areas = department ? METRO_AREAS[department] ?? [] : [];
  const area = areas.find((a) => a.cities.some((c) => normalizeCity(c) === key));
  return `${department ?? ''}:${area ? normalizeCity(area.name) : key}`;
}
