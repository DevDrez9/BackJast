import { createHash } from 'node:crypto';

/**
 * Enlaces públicos para compartir productos y tiendas (/p/:id, /t/:sellerId)
 * y archivos de verificación de App Links (Android) / Universal Links (iOS).
 *
 * Variables de entorno:
 * - PUBLIC_WEB_URL: dominio público donde el back sirve estas rutas (p. ej. https://jota.bo).
 *   Sin él, los enlaces se desactivan (`enabled: false`) para que el front no muestre "Compartir".
 * - ANDROID_APP_PACKAGE y ANDROID_SHA256_CERT_FINGERPRINTS (separados por coma) → assetlinks.json
 * - IOS_APP_IDS (TEAMID.bundle.id, separados por coma) → apple-app-site-association
 * - ANDROID_STORE_URL / IOS_STORE_URL: enlaces a las tiendas. IOS_STORE_URL
 *   usa https://apps.apple.com/app/id6844052607 por defecto.
 * - APP_DOWNLOADS_ENABLED: true activa las descargas en /app y /descargar.
 *   Por defecto es false y se muestra la página de próximo lanzamiento.
 */
export interface ShareConfig {
  enabled: boolean;
  baseUrl: string | null;
  productUrlTemplate: string | null;
  videoUrlTemplate: string | null;
  storeUrlTemplate: string | null;
  userUrlTemplate: string | null;
  androidPackage: string;
  androidStoreUrl: string;
  iosAppIds: string[];
  iosStoreUrl: string;
}

const list = (v: string | undefined) =>
  (v ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

export function shareConfig(env: NodeJS.ProcessEnv = process.env): ShareConfig {
  const base = (env.PUBLIC_WEB_URL ?? '').trim().replace(/\/+$/, '');
  const enabled = /^https?:\/\//.test(base);
  const androidPackage = env.ANDROID_APP_PACKAGE?.trim() || 'devdrez.jota_store';
  return {
    enabled,
    baseUrl: enabled ? base : null,
    productUrlTemplate: enabled ? `${base}/p/{productId}` : null,
    videoUrlTemplate: enabled ? base + '/v/{videoId}' : null,
    storeUrlTemplate: enabled ? `${base}/t/{sellerId}` : null,
    userUrlTemplate: enabled ? `${base}/u/{userId}` : null,
    androidPackage,
    androidStoreUrl: env.ANDROID_STORE_URL?.trim() ||
      `https://play.google.com/store/apps/details?id=${encodeURIComponent(androidPackage)}`,
    iosAppIds: list(env.IOS_APP_IDS),
    iosStoreUrl: env.IOS_STORE_URL?.trim() || 'https://apps.apple.com/app/id6844052607',
  };
}

/** /.well-known/assetlinks.json (Android App Links). [] si falta el paquete o la huella. */
export function assetLinks(env: NodeJS.ProcessEnv = process.env) {
  const pkg = env.ANDROID_APP_PACKAGE?.trim();
  const prints = list(env.ANDROID_SHA256_CERT_FINGERPRINTS).map((p) => p.toUpperCase());
  if (!pkg || !prints.length) return [];
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: prints },
    },
  ];
}

/** /.well-known/apple-app-site-association (Universal Links). */
export function appleAppSiteAssociation(env: NodeJS.ProcessEnv = process.env) {
  const ids = list(env.IOS_APP_IDS);
  return {
    applinks: {
      apps: [],
      details: ids.map((appID) => ({ appID, appIDs: [appID], paths: ['/p/*', '/t/*', '/l/*', '/v/*', '/u/*'], components: [{ '/': '/p/*' }, { '/': '/t/*' }, { '/': '/l/*' }, { '/': '/v/*' }, { '/': '/u/*' }] })),
    },
  };
}

export function escapeHtml(s: string | null | undefined): string {
  return (s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function renderDownloadPage(enabled: boolean, config: ShareConfig): string {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Descargar Jast</title>
<link rel="stylesheet" href="/estilo.css">
</head>
<body>
<header class="top"><div><a class="marca" href="https://buyjastsell.app">Jast</a></div></header>
<main>
<h1>${enabled ? 'Descargar Jast' : 'Jast llega muy pronto'}</h1>
<p>Compra y vende en Bolivia</p>
${enabled ? `<div class="botones-tienda">
<a href="${escapeHtml(config.iosStoreUrl)}">Descargar en App Store</a>
<a href="${escapeHtml(config.androidStoreUrl)}">Descargar en Google Play</a>
</div>` : '<p>Muy pronto en App Store y Google Play</p>'}
<footer><a href="mailto:soporte@buyjastsell.app">soporte@buyjastsell.app</a></footer>
</main>
</body>
</html>`;
}

export interface SharePageInput {
  route: 'p' | 't' | 'l' | 'v' | 'u';
  id: string;
  title: string;
  description: string;
  imageUrl: string | null;
  canonicalUrl: string | null;
  heading: string;
  subheading: string | null;
  config: ShareConfig;
}

export const PREVIEW_BOT = /WhatsApp|facebookexternalhit|Facebot|Twitterbot|TelegramBot|Slackbot|Discordbot|LinkedInBot|Googlebot/i;

// Al final del HTML se intenta abrir la app una sola vez. En iOS no hay
// segunda navegación si la página sigue visible.
const OPEN_APP_SCRIPT = `(() => {
  const ua = navigator.userAgent;
  if (${PREVIEW_BOT}.test(ua)) return;
  const link = document.getElementById('open-app');
  if (/Android/i.test(ua)) {
    link.href = link.dataset.androidIntent;
    location.assign(link.href);
  } else if (/iPhone|iPad|iPod/i.test(ua)) {
    location.assign(link.href);
  }
})();`;
export const OPEN_APP_SCRIPT_HASH = createHash('sha256').update(OPEN_APP_SCRIPT).digest('base64');

/** Página mínima con metadatos Open Graph y botones de la app. */
export function renderSharePage(p: SharePageInput): string {
  const t = escapeHtml(p.title);
  const d = escapeHtml(p.description.slice(0, 200));
  const img = p.imageUrl && /^https?:\/\//.test(p.imageUrl) ? escapeHtml(p.imageUrl) : null;
  const url = p.canonicalUrl ? escapeHtml(p.canonicalUrl) : null;
  const appPath = `open/${p.route}/${encodeURIComponent(p.id)}`;
  const intent = `intent://${appPath}#Intent;scheme=jast;package=${encodeURIComponent(p.config.androidPackage)};` +
    `S.browser_fallback_url=${encodeURIComponent(p.config.androidStoreUrl)};end`;
  const buttons = [
    `<a class="btn" id="open-app" href="${escapeHtml(`jast://${appPath}`)}" data-android-intent="${escapeHtml(intent)}">Abrir en la app Jast</a>`,
    `<a class="btn alt" href="${escapeHtml(p.config.androidStoreUrl)}">Descargar en Google Play</a>`,
    `<a class="btn alt" href="${escapeHtml(p.config.iosStoreUrl)}">Descargar en App Store</a>`,
  ].join('');
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t} · Jast</title>
<meta name="description" content="${d}">
<meta property="og:site_name" content="Jast">
<meta property="og:type" content="website">
<meta property="og:title" content="${t}">
<meta property="og:description" content="${d}">
${img ? `<meta property="og:image" content="${img}">` : ''}
${url ? `<meta property="og:url" content="${url}"><link rel="canonical" href="${url}">` : ''}
<meta name="twitter:card" content="${img ? 'summary_large_image' : 'summary'}">
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: #f6f6f4; color: #1b1b1b; }
  main { max-width: 480px; margin: 0 auto; padding: 24px 16px 40px; }
  img { width: 100%; border-radius: 12px; aspect-ratio: 1 / 1; object-fit: cover; background: #e9e9e6; }
  h1 { font-size: 22px; margin: 16px 0 4px; }
  p { margin: 4px 0 0; color: #555; }
  .btns { display: grid; gap: 10px; margin-top: 24px; }
  .btn { display: block; text-align: center; padding: 14px; border-radius: 10px; background: #1b1b1b; color: #fff; text-decoration: none; font-weight: 600; }
  .btn.alt { background: #fff; color: #1b1b1b; border: 1px solid #ccc; }
  @media (prefers-color-scheme: dark) { body { background: #121212; color: #eee; } p { color: #aaa; } .btn { background: #eee; color: #121212; } .btn.alt { background: #121212; color: #eee; border-color: #444; } }
</style>
</head>
<body>
<main>
${img ? `<img src="${img}" alt="">` : ''}
<h1>${escapeHtml(p.heading)}</h1>
${p.subheading ? `<p>${escapeHtml(p.subheading)}</p>` : ''}
<div class="btns">${buttons}</div>
</main>
<script>${OPEN_APP_SCRIPT}</script>
</body>
</html>`;
}
