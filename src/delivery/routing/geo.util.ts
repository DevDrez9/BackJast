import { LatLng } from './routing.types';

const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

/** Distancia en metros (haversine). */
export function haversineM(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Ángulo (radianes) de `p` visto desde `origin`: sirve para agrupar paradas por sector. */
export function bearingFrom(origin: LatLng, p: LatLng): number {
  return Math.atan2(p.lat - origin.lat, (p.lng - origin.lng) * Math.cos(rad(origin.lat)));
}

export function toLatLng(lat: unknown, lng: unknown): LatLng | null {
  const la = Number(lat);
  const ln = Number(lng);
  if (lat == null || lng == null || !Number.isFinite(la) || !Number.isFinite(ln)) return null;
  if (Math.abs(la) > 90 || Math.abs(ln) > 180) return null;
  return { lat: la, lng: ln };
}

/**
 * Agrupa paradas en rutas por sectores alrededor del depósito (barrido por
 * ángulo), respetando máximo de paradas y de paquetes por ruta.
 */
export function sweepClusters<T extends LatLng & { size: number }>(depot: LatLng, stops: T[], maxStops: number, maxPackages: number): T[][] {
  const sorted = [...stops].sort((a, b) => bearingFrom(depot, a) - bearingFrom(depot, b));
  const clusters: T[][] = [];
  let current: T[] = [];
  let load = 0;
  for (const s of sorted) {
    const size = Math.max(1, s.size);
    if (current.length && (current.length >= maxStops || load + size > maxPackages)) {
      clusters.push(current);
      current = [];
      load = 0;
    }
    current.push(s);
    load += size;
  }
  if (current.length) clusters.push(current);
  return clusters;
}
