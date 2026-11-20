import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { LocalRoutingProvider } from './local-routing.provider';
import { MapboxRoutingProvider } from './mapbox-routing.provider';
import { LatLng, OptimizedRoute, RouteLeg, RoutePoint, RoutingProvider } from './routing.types';

/**
 * Elige el proveedor de rutas al arrancar:
 * - MAPBOX_SECRET_TOKEN definido → Mapbox (v2 si MAPBOX_OPTIMIZATION_V2=true).
 * - Sin token → LocalRoutingProvider (línea recta + velocidad promedio).
 * Si Mapbox falla en una llamada, se responde con el proveedor local para no
 * frenar la operación (queda registrado en el log).
 */
@Injectable()
export class RoutingService implements OnModuleInit {
  private readonly logger = new Logger(RoutingService.name);
  readonly local = new LocalRoutingProvider();
  private primary: RoutingProvider;

  constructor() {
    this.primary = RoutingService.fromEnv(this.local);
  }

  static fromEnv(local: RoutingProvider, env: NodeJS.ProcessEnv = process.env): RoutingProvider {
    const token = env.MAPBOX_SECRET_TOKEN?.trim();
    if (!token) return local;
    return new MapboxRoutingProvider(token, { v2: env.MAPBOX_OPTIMIZATION_V2 === 'true', profile: env.MAPBOX_PROFILE });
  }

  onModuleInit() {
    this.logger.log(
      this.primary.name === 'MAPBOX'
        ? `Rutas: Mapbox${process.env.MAPBOX_OPTIMIZATION_V2 === 'true' ? ' (Optimization v2)' : ' (Optimization v1)'}`
        : 'Rutas: proveedor LOCAL (sin MAPBOX_SECRET_TOKEN: línea recta + velocidad promedio)',
    );
  }

  get provider(): RoutingProvider {
    return this.primary;
  }

  get providerName(): 'MAPBOX' | 'LOCAL' {
    return this.primary.name;
  }

  /** Para tests. */
  setProvider(p: RoutingProvider) {
    this.primary = p;
  }

  private async withFallback<T>(what: string, fn: (p: RoutingProvider) => Promise<T>): Promise<{ value: T; provider: 'MAPBOX' | 'LOCAL' }> {
    if (this.primary === this.local) return { value: await fn(this.local), provider: 'LOCAL' };
    try {
      return { value: await fn(this.primary), provider: this.primary.name };
    } catch (err) {
      this.logger.warn(`Mapbox falló en ${what}, se usa el proveedor local: ${(err as Error).message}`);
      return { value: await fn(this.local), provider: 'LOCAL' };
    }
  }

  optimize(start: LatLng, stops: RoutePoint[], roundtrip: boolean): Promise<{ value: OptimizedRoute; provider: 'MAPBOX' | 'LOCAL' }> {
    return this.withFallback('optimize', (p) => p.optimize(start, stops, { roundtrip }));
  }

  route(points: LatLng[]) {
    return this.withFallback('route', (p) => p.route(points));
  }

  async eta(from: LatLng, to: LatLng): Promise<RouteLeg> {
    return (await this.withFallback('eta', (p) => p.eta(from, to))).value;
  }

  /** Configuración que ve el front para los mapas (token público restringido). */
  publicConfig() {
    const token = process.env.MAPBOX_PUBLIC_TOKEN || null;
    const styleUrl = process.env.MAPBOX_STYLE_URL || 'mapbox://styles/mapbox/streets-v12';
    // BK6 del 04-11: plantilla de teselas lista para flutter_map. Con token,
    // las de Mapbox (mismo estilo); sin token, OpenStreetMap (el front debe
    // mandar su userAgentPackageName y mostrar la atribución).
    const style = /^mapbox:\/\/styles\/(.+)$/.exec(styleUrl)?.[1];
    const tileUrlTemplate =
      token && style
        ? `https://api.mapbox.com/styles/v1/${style}/tiles/256/{z}/{x}/{y}@2x?access_token=${token}`
        : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
    return {
      provider: this.primary.name,
      mapboxPublicToken: token,
      styleUrl,
      tileProvider: token && style ? 'MAPBOX' : 'OSM',
      tileUrlTemplate,
      attribution: token && style ? '© Mapbox © OpenStreetMap' : '© OpenStreetMap contributors',
      optimizationV2: this.primary.name === 'MAPBOX' && process.env.MAPBOX_OPTIMIZATION_V2 === 'true',
    };
  }
}
