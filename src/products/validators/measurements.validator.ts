import { BadRequestException } from '@nestjs/common';

/**
 * Medidas de ropa por talla, guardadas en Product.measurements (JSON):
 *
 * {
 *   "unit": "cm",
 *   "sizes": {
 *     "S": { "largo": 68, "ancho_pecho": 48, "hombros": 42, "largo_manga": 20 },
 *     "M": { "largo": 70, "ancho_pecho": 51, "hombros": 44, "largo_manga": 21 }
 *   },
 *   "notes": "Medidas tomadas con la prenda plana"
 * }
 *
 * Las medidas obligatorias vienen de Subcategory.measurementFields; además se
 * aceptan las de COMMON_MEASUREMENT_FIELDS. Cualquier otra clave se rechaza
 * para no guardar JSON arbitrario.
 */
export interface ClothingMeasurements {
  unit: 'cm';
  sizes: Record<string, Record<string, number>>;
  notes?: string;
}

export const COMMON_MEASUREMENT_FIELDS = [
  'largo',
  'ancho',
  'ancho_pecho',
  'busto',
  'hombros',
  'largo_manga',
  'ancho_manga',
  'contorno_cuello',
  'cintura',
  'cadera',
  'tiro',
  'entrepierna',
  'ancho_pierna',
  'ancho_basta',
  'largo_pie',
] as const;

/** Si la subcategoría no define medidas, se exige al menos estas dos. */
export const DEFAULT_REQUIRED_FIELDS = ['largo', 'ancho'];

export const MAX_MEASUREMENTS_BYTES = 8 * 1024;
export const MAX_SIZES = 20;
export const MAX_MEASURE_CM = 300;

export const MSG_MEASUREMENTS_REQUIRED = 'Las especificaciones de talla son obligatorias: indica las medidas de cada talla (measurements)';

/**
 * ¿El producto debe traer las medidas de cada talla? Sí cuando su
 * subcategoría define medidas (prendas), cuando la categoría del producto lo
 * exige o cuando la categoría de la tienda lo exige (tiendas de ropa).
 */
export function measurementsRequired(opts: {
  subcategoryFields?: string[] | null;
  productCategoryRequires?: boolean | null;
  storeCategoryRequires?: boolean | null;
}): boolean {
  return !!(opts.subcategoryFields?.length || opts.productCategoryRequires || opts.storeCategoryRequires);
}

const SIZE_KEY = /^[A-Za-z0-9./\- ]{1,10}$/;

export interface MeasurementsRules {
  /** true si la categoría de la tienda exige medidas (Category.requiresMeasurements). */
  required: boolean;
  /** Subcategory.measurementFields del producto. */
  fields: string[];
  /** Tallas que deben estar presentes (p. ej. las de ProductVariant.size). */
  sizes?: string[];
}

function fail(msg: string): never {
  throw new BadRequestException(msg);
}

export function validateMeasurements(input: unknown, rules: MeasurementsRules): ClothingMeasurements | null {
  if (input === undefined || input === null) {
    if (rules.required) fail(MSG_MEASUREMENTS_REQUIRED);
    return null;
  }
  if (typeof input !== 'object' || Array.isArray(input)) fail('measurements debe ser un objeto');

  if (Buffer.byteLength(JSON.stringify(input), 'utf8') > MAX_MEASUREMENTS_BYTES) {
    fail('measurements es demasiado grande (máximo 8 KB)');
  }

  const raw = input as Record<string, unknown>;
  const allowedTop = new Set(['unit', 'sizes', 'notes']);
  for (const key of Object.keys(raw)) {
    if (!allowedTop.has(key)) fail(`Campo no permitido en measurements: "${key}"`);
  }

  const unit = raw.unit ?? 'cm';
  if (unit !== 'cm') fail('La unidad de las medidas debe ser "cm"');

  if (raw.notes !== undefined && (typeof raw.notes !== 'string' || raw.notes.length > 300)) {
    fail('measurements.notes debe ser texto de hasta 300 caracteres');
  }

  const sizes = raw.sizes;
  if (!sizes || typeof sizes !== 'object' || Array.isArray(sizes)) fail('measurements.sizes debe ser un objeto con una entrada por talla');
  const sizeEntries = Object.entries(sizes as Record<string, unknown>);
  if (rules.required && sizeEntries.length === 0) fail('Indica las medidas de al menos una talla');
  if (sizeEntries.length > MAX_SIZES) fail(`Máximo ${MAX_SIZES} tallas`);

  const requiredFields = rules.required ? (rules.fields.length ? rules.fields : DEFAULT_REQUIRED_FIELDS) : [];
  const allowedFields = new Set<string>([...COMMON_MEASUREMENT_FIELDS, ...rules.fields]);

  const result: ClothingMeasurements = { unit: 'cm', sizes: {} };
  for (const [size, measures] of sizeEntries) {
    if (!SIZE_KEY.test(size)) fail(`Talla inválida: "${size}"`);
    if (!measures || typeof measures !== 'object' || Array.isArray(measures)) fail(`Las medidas de la talla ${size} deben ser un objeto`);

    const clean: Record<string, number> = {};
    for (const [field, value] of Object.entries(measures as Record<string, unknown>)) {
      if (!allowedFields.has(field)) fail(`Medida no permitida en la talla ${size}: "${field}"`);
      if (!rules.required && (value == null || (typeof value === 'string' && !value.trim()))) continue;
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > MAX_MEASURE_CM) {
        fail(`La medida "${field}" de la talla ${size} debe ser un número mayor a 0 y hasta ${MAX_MEASURE_CM} cm`);
      }
      clean[field] = Math.round(value * 10) / 10;
    }
    for (const field of requiredFields) {
      if (clean[field] === undefined) fail(`Falta la medida "${field}" en la talla ${size}`);
    }
    result.sizes[size] = clean;
  }

  for (const size of rules.required ? rules.sizes ?? [] : []) {
    if (!result.sizes[size]) fail(`Faltan las medidas de la talla ${size}`);
  }

  if (typeof raw.notes === 'string' && raw.notes.trim()) result.notes = raw.notes.trim();
  return result;
}
