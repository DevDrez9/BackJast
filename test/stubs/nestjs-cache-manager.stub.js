// Stub CommonJS de @nestjs/cache-manager para los tests unitarios.
// La v12 del paquete es ESM-only y Jest (CommonJS) no puede cargarla en
// Node < 24.9. En los unit tests el cache siempre se mockea, así que basta
// con exponer los mismos símbolos.
const CACHE_MANAGER = 'CACHE_MANAGER';
class CacheInterceptor {
  intercept(_ctx, next) {
    return next.handle();
  }
}
const noopDecorator = () => () => undefined;
class CacheModule {
  static register() {
    return { module: CacheModule };
  }
  static registerAsync() {
    return { module: CacheModule };
  }
}
module.exports = {
  CACHE_MANAGER,
  CacheInterceptor,
  CacheKey: noopDecorator,
  CacheTTL: noopDecorator,
  CacheModule,
};
