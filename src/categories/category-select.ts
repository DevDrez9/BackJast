/** Campos públicos de categoría y subcategoría (catálogo y detalle de producto): sin fechas internas. */
export const PUBLIC_CATEGORY_SELECT = { id: true, name: true, imageUrl: true, requiresMeasurements: true } as const;
export const PUBLIC_SUBCATEGORY_SELECT = { id: true, name: true, imageUrl: true, measurementFields: true, categoryId: true } as const;
