export interface LatLng {
  lat: number;
  lng: number;
}

export interface RoutePoint extends LatLng {
  id: string;
}

export interface RouteLeg {
  durationS: number;
  distanceM: number;
}

/** GeoJSON LineString ([lng, lat]). */
export interface LineString {
  type: 'LineString';
  coordinates: [number, number][];
}

export interface OptimizedRoute {
  /** ids de las paradas en el orden de visita */
  order: string[];
  /** legs[i] = tramo desde el punto anterior (inicio o parada i-1) hasta order[i] */
  legs: RouteLeg[];
  /** tramo de vuelta al final (roundtrip), o null */
  returnLeg: RouteLeg | null;
  geometry: LineString | null;
  distanceM: number;
  durationS: number;
}

export interface FleetVehicle {
  id: string;
  /** Paquetes que puede llevar */
  capacity: number;
}

export interface FleetStop extends RoutePoint {
  /** Paquetes que suma la parada */
  size: number;
}

export interface FleetPlan {
  /** Una ruta por vehículo usado */
  routes: { vehicleId: string; route: OptimizedRoute }[];
  /** Paradas que no entraron (quedan para la próxima generación) */
  dropped: string[];
  ref: string | null;
}

/**
 * Proveedor de rutas. MapboxRoutingProvider (con MAPBOX_SECRET_TOKEN) o
 * LocalRoutingProvider (sin token: distancia en línea recta).
 */
export interface RoutingProvider {
  readonly name: 'MAPBOX' | 'LOCAL';
  /** Orden óptimo de hasta ~11 paradas saliendo de `start` (roundtrip vuelve a `start`). */
  optimize(start: LatLng, stops: RoutePoint[], opts: { roundtrip: boolean }): Promise<OptimizedRoute>;
  /** Ruta siguiendo los puntos en el orden dado. */
  route(points: LatLng[]): Promise<{ legs: RouteLeg[]; geometry: LineString | null; distanceM: number; durationS: number }>;
  /** Tiempo y distancia de un punto a otro (ETA). */
  eta(from: LatLng, to: LatLng): Promise<RouteLeg>;
  /** Varias rutas a la vez (Optimization v2). null = no soportado: se agrupa localmente. */
  planFleet?(depot: LatLng, stops: FleetStop[], vehicles: FleetVehicle[], opts: { returnToDepot: boolean }): Promise<FleetPlan | null>;
}
