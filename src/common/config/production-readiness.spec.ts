import { assertProductionReady, productionReadiness } from './production-readiness';

describe('Revisión de configuración para producción', () => {
  const ok = {
    NODE_ENV: 'production',
    JWT_SECRET: 'j'.repeat(40),
    ENCRYPTION_SECRET: 'e'.repeat(40),
    WEBHOOK_SECRET: 'w'.repeat(40),
    QR_ENCRYPTION_KEYS: `k1:${'a'.repeat(64)}`,
    QR_ENCRYPTION_KID: 'k1',
    IDENTITY_HASH_SECRET: 'i'.repeat(40),
    VERIFICATION_CODE_SECRET: 'v'.repeat(40),
    PAYMENT_GATEWAY_URL: 'https://pagos.banco.bo/api',
    PAYMENT_GATEWAY_API_KEY: 'key',
    DATABASE_URL: 'postgresql://jast:secreta@db:5432/jast',
    SEED_TEST_ACCOUNTS: 'false',
    FCM_SERVICE_ACCOUNT_JSON: '{}',
    RESEND_API_KEY: 're_x',
    EMAIL_FROM: 'Jast <no-responder@jast.bo>',
    FRONTEND_URL: 'https://jast.bo',
    REDIS_PASSWORD: 'r',
    LIVES_SERVICE_URL: 'http://lives:4000',
    LIVES_SERVICE_SECRET: 'l'.repeat(32),
    LIVES_TOKEN_SECRET: 't'.repeat(32),
    LIVES_PUBLIC_WS_URL: 'wss://lives.jota.bo',
  };
  const log = { warn: jest.fn(), error: jest.fn() };

  it('con todo configurado no hay faltantes', () => {
    expect(productionReadiness(ok)).toEqual({ blocking: [], warnings: [] });
  });

  it('en producción no arranca con pagos simulados, cuentas de prueba o secretos de ejemplo', () => {
    const env = { ...ok, PAYMENT_PROVIDER: 'fake', SEED_TEST_ACCOUNTS: 'true', QR_ENCRYPTION_KEYS: 'k1:<64 hex>' };
    expect(() => assertProductionReady(env, log)).toThrow('el back no arranca');
    expect(productionReadiness(env).blocking.map((i) => i.key)).toEqual(['QR_ENCRYPTION_KEYS', 'PAYMENT_PROVIDER', 'SEED_TEST_ACCOUNTS']);
  });

  it('el túnel de pruebas y la falta de push son avisos, no bloqueos', () => {
    const r = productionReadiness({ ...ok, FRONTEND_URL: 'https://82xmdjxm-4000.brs.devtunnels.ms', FCM_SERVICE_ACCOUNT_JSON: '' });
    expect(r.blocking).toEqual([]);
    expect(r.warnings.map((i) => i.key)).toEqual(['FCM_SERVICE_ACCOUNT_JSON', 'FRONTEND_URL']);
  });

  it('fuera de producción solo avisa', () => {
    expect(() => assertProductionReady({ NODE_ENV: 'development', PAYMENT_PROVIDER: 'fake' }, log)).not.toThrow();
    expect(log.warn).toHaveBeenCalled();
  });
  it('lives: con URL exige los secretos; sin URL solo avisa', () => {
    expect(productionReadiness({ ...ok, LIVES_SERVICE_SECRET: 'corto' }).blocking.map((i) => i.key)).toEqual(['LIVES_SERVICE_SECRET']);
    const r = productionReadiness({ ...ok, LIVES_SERVICE_URL: '' });
    expect(r.blocking).toEqual([]);
    expect(r.warnings.map((i) => i.key)).toEqual(['LIVES_SERVICE_URL']);
  });
});
