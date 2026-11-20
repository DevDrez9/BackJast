/**
 * Faltantes para producción (lista del front del 19-11, sección 5).
 *
 * Al arrancar el back revisa la configuración:
 * - Con NODE_ENV=production y algún BLOQUEANTE, NO arranca (mejor un error
 *   claro al desplegar que cobrar con secretos de prueba o sin pasarela).
 *   ALLOW_INCOMPLETE_PRODUCTION=true lo deja arrancar igual (solo para emergencias).
 * - Fuera de producción solo deja en el log qué faltaría, una vez.
 *
 * Funciones puras: se testean sin levantar Nest.
 */
export interface ReadinessIssue {
  key: string;
  message: string;
}

export interface Readiness {
  blocking: ReadinessIssue[];
  warnings: ReadinessIssue[];
}

type Env = Record<string, string | undefined>;

const blank = (v: string | undefined) => !v || !v.trim() || /^""$/.test(v.trim());
const placeholder = (v: string | undefined) => blank(v) || /<[^>]*>|tu-dominio|https:\/\/\.\.\.|changeme|cambiar/i.test(v ?? '');
const notPublic = (v: string | undefined) => !blank(v) && /localhost|127\.0\.0\.1|devtunnels\.ms|ngrok|trycloudflare|tu-dominio/i.test(v ?? '');

export function productionReadiness(env: Env = process.env): Readiness {
  const blocking: ReadinessIssue[] = [];
  const warnings: ReadinessIssue[] = [];
  const need = (key: string, ok: boolean, message: string) => {
    if (!ok) blocking.push({ key, message });
  };
  const warn = (key: string, ok: boolean, message: string) => {
    if (!ok) warnings.push({ key, message });
  };

  // Secretos propios (no derivados de otros)
  need('JWT_SECRET', !placeholder(env.JWT_SECRET) && (env.JWT_SECRET ?? '').length >= 32, 'JWT_SECRET vacío o corto (mínimo 32 caracteres)');
  need('ENCRYPTION_SECRET', !placeholder(env.ENCRYPTION_SECRET) && (env.ENCRYPTION_SECRET ?? '').length >= 32, 'ENCRYPTION_SECRET vacío o corto (mínimo 32 caracteres)');
  need('WEBHOOK_SECRET', !placeholder(env.WEBHOOK_SECRET), 'WEBHOOK_SECRET vacío: el webhook de pagos no se puede verificar');
  need('QR_ENCRYPTION_KEYS', !placeholder(env.QR_ENCRYPTION_KEYS) && !placeholder(env.QR_ENCRYPTION_KID), 'QR_ENCRYPTION_KEYS / QR_ENCRYPTION_KID sin configurar (se derivarían de ENCRYPTION_SECRET)');
  need('IDENTITY_HASH_SECRET', !placeholder(env.IDENTITY_HASH_SECRET), 'IDENTITY_HASH_SECRET vacío (se derivaría de otro secreto)');
  need('VERIFICATION_CODE_SECRET', !placeholder(env.VERIFICATION_CODE_SECRET), 'VERIFICATION_CODE_SECRET vacío (se derivaría de otro secreto)');

  // Pasarela de pago real
  need('PAYMENT_PROVIDER', (env.PAYMENT_PROVIDER ?? '').trim().toLowerCase() !== 'fake', 'PAYMENT_PROVIDER=fake (pagos simulados)');
  need('PAYMENT_GATEWAY_URL', !placeholder(env.PAYMENT_GATEWAY_URL) && /^https:\/\//i.test(env.PAYMENT_GATEWAY_URL ?? ''), 'PAYMENT_GATEWAY_URL sin configurar (o sin https)');
  need('PAYMENT_GATEWAY_API_KEY', !placeholder(env.PAYMENT_GATEWAY_API_KEY), 'PAYMENT_GATEWAY_API_KEY vacío');

  // Datos y cuentas de prueba
  need('DATABASE_URL', !placeholder(env.DATABASE_URL) && !/usuario:clave@host/.test(env.DATABASE_URL ?? ''), 'DATABASE_URL sin configurar');
  need('SEED_TEST_ACCOUNTS', (env.SEED_TEST_ACCOUNTS ?? '').trim().toLowerCase() !== 'true', 'SEED_TEST_ACCOUNTS=true (cuentas de prueba con contraseña conocida)');
  need('EMAIL_LOG_CONTENT', (env.EMAIL_LOG_CONTENT ?? '').trim().toLowerCase() !== 'true', 'EMAIL_LOG_CONTENT=true (escribe códigos de verificación en el log)');

  // Recomendados
  warn('FCM_SERVICE_ACCOUNT_JSON', !blank(env.FCM_SERVICE_ACCOUNT_JSON) || (!blank(env.FCM_PROJECT_ID) && !blank(env.FCM_CLIENT_EMAIL) && !blank(env.FCM_PRIVATE_KEY)), 'Push sin configurar (FCM_SERVICE_ACCOUNT_JSON): no llegan notificaciones al celular');
  warn('RESEND_API_KEY', !blank(env.RESEND_API_KEY), 'RESEND_API_KEY vacío: no salen correos (recuperar contraseña, cambio de contacto)');
  warn('EMAIL_FROM', !blank(env.EMAIL_FROM) && !/tu-dominio|example\.com/i.test(env.EMAIL_FROM ?? ''), 'EMAIL_FROM sin un dominio propio verificado en Resend');
  for (const key of ['FRONTEND_URL', 'PUBLIC_WEB_URL', 'STORAGE_PUBLIC_URL']) {
    warn(key, !notPublic(env[key]), `${key} apunta a una dirección de prueba (${env[key]}): usar el dominio propio con https`);
  }
  warn('REDIS_PASSWORD', !blank(env.REDIS_PASSWORD), 'Redis sin contraseña');
  // Lives (19-11): opcional; si se configura la URL, los secretos son obligatorios
  if (!blank(env.LIVES_SERVICE_URL)) {
    need('LIVES_SERVICE_SECRET', !placeholder(env.LIVES_SERVICE_SECRET) && (env.LIVES_SERVICE_SECRET ?? '').length >= 32, 'LIVES_SERVICE_SECRET vacío o corto (mínimo 32): el microservicio de lives no se puede verificar');
    need('LIVES_TOKEN_SECRET', !placeholder(env.LIVES_TOKEN_SECRET) && (env.LIVES_TOKEN_SECRET ?? '').length >= 32, 'LIVES_TOKEN_SECRET vacío o corto (mínimo 32)');
    warn('LIVES_PUBLIC_WS_URL', /^wss:\/\//i.test(env.LIVES_PUBLIC_WS_URL ?? ''), 'LIVES_PUBLIC_WS_URL sin wss://: la app no puede conectarse al chat de los lives');
  } else {
    warn('LIVES_SERVICE_URL', false, 'LIVES_SERVICE_URL vacío: los lives se pueden programar pero no empezar (503)');
  }
  return { blocking, warnings };
}

/** Texto para el log: «JWT_SECRET vacío…; WEBHOOK_SECRET vacío…» */
export function describeIssues(issues: ReadinessIssue[]): string {
  return issues.map((i) => `- ${i.message}`).join('\n');
}

/**
 * Revisión de arranque. En producción con bloqueantes lanza un error (salvo
 * ALLOW_INCOMPLETE_PRODUCTION=true). Devuelve el resultado para el log.
 */
export function assertProductionReady(
  env: Env = process.env,
  log: { warn: (m: string) => void; error: (m: string) => void } = console,
): Readiness {
  const r = productionReadiness(env);
  const isProd = (env.NODE_ENV ?? '').trim() === 'production';
  if (!isProd) {
    if (r.blocking.length || r.warnings.length) {
      log.warn(`Modo ${env.NODE_ENV || 'desarrollo'}. Para pasar a producción falta:\n${describeIssues([...r.blocking, ...r.warnings])}`);
    }
    return r;
  }
  if (r.warnings.length) log.warn(`Producción: recomendados pendientes:\n${describeIssues(r.warnings)}`);
  if (r.blocking.length) {
    const msg = `Producción: configuración incompleta, el back no arranca:\n${describeIssues(r.blocking)}`;
    if ((env.ALLOW_INCOMPLETE_PRODUCTION ?? '').trim().toLowerCase() === 'true') {
      log.error(`${msg}\n(ALLOW_INCOMPLETE_PRODUCTION=true: arranca igual)`);
      return r;
    }
    throw new Error(msg);
  }
  return r;
}
