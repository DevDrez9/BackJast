import { runInNewContext } from 'node:vm';
import { appleAppSiteAssociation, assetLinks, escapeHtml, renderSharePage, shareConfig } from './share-links.util';

describe('enlaces para compartir', () => {
  it('sin PUBLIC_WEB_URL está desactivado', () => {
    expect(shareConfig({})).toMatchObject({
      enabled: false,
      productUrlTemplate: null,
      userUrlTemplate: null,
      androidPackage: 'devdrez.jota_store',
      androidStoreUrl: 'https://play.google.com/store/apps/details?id=devdrez.jota_store',
      iosStoreUrl: 'https://apps.apple.com/app/id6844052607',
    });
    expect(shareConfig({ ANDROID_APP_PACKAGE: ' bo.jota ' }).androidStoreUrl)
      .toBe('https://play.google.com/store/apps/details?id=bo.jota');
  });

  it('con PUBLIC_WEB_URL arma las plantillas', () => {
    const c = shareConfig({ PUBLIC_WEB_URL: 'https://jota.bo/', IOS_APP_IDS: 'T1.bo.jota, T2.bo.jota' } as any);
    expect(c).toMatchObject({ enabled: true, baseUrl: 'https://jota.bo', productUrlTemplate: 'https://jota.bo/p/{productId}', storeUrlTemplate: 'https://jota.bo/t/{sellerId}', iosAppIds: ['T1.bo.jota', 'T2.bo.jota'] });
    expect(c.userUrlTemplate).toBe('https://jota.bo/u/{userId}');
  });

  it('assetlinks.json solo con paquete y huella', () => {
    expect(assetLinks({})).toEqual([]);
    expect(assetLinks({ ANDROID_APP_PACKAGE: 'bo.jota' } as any)).toEqual([]);
    const a = assetLinks({ ANDROID_APP_PACKAGE: 'bo.jota', ANDROID_SHA256_CERT_FINGERPRINTS: 'aa:bb, cc:dd' } as any);
    expect(a[0].target).toEqual({ namespace: 'android_app', package_name: 'bo.jota', sha256_cert_fingerprints: ['AA:BB', 'CC:DD'] });
  });

  it('apple-app-site-association incluye perfiles de videos', () => {
    const a = appleAppSiteAssociation({ IOS_APP_IDS: 'T1.bo.jota' } as any);
    expect(a.applinks.details[0]).toMatchObject({
      appID: 'T1.bo.jota',
      paths: ['/p/*', '/t/*', '/l/*', '/v/*', '/u/*'],
      components: [{ '/': '/p/*' }, { '/': '/t/*' }, { '/': '/l/*' }, { '/': '/v/*' }, { '/': '/u/*' }],
    });
  });

  it('la página escapa el contenido (sin XSS) y trae Open Graph', () => {
    const html = renderSharePage({
      route: 'p',
      id: '1',
      title: '<script>alert(1)</script>',
      description: 'desc "x"',
      imageUrl: 'javascript:alert(1)',
      canonicalUrl: 'https://jota.bo/p/1',
      heading: 'Polera',
      subheading: null,
      config: shareConfig({ PUBLIC_WEB_URL: 'https://jota.bo', ANDROID_STORE_URL: 'https://play.google.com/x' } as any),
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('javascript:alert');
    expect(html).toContain('og:title');
    expect(html).toContain('https://play.google.com/x');
    expect(escapeHtml(`a&b'`)).toBe('a&amp;b&#39;');
  });

  it.each(['t', 'p', 'l', 'v', 'u'] as const)('abre la ruta /%s según la plataforma', (route) => {
    const html = renderSharePage({
      route,
      id: 'a/b?#',
      title: 'Jast',
      description: '',
      imageUrl: null,
      canonicalUrl: null,
      heading: 'Jast',
      subheading: null,
      config: shareConfig({}),
    });
    const deepLink = `jast://open/${route}/a%2Fb%3F%23`;
    const intent = `intent://open/${route}/a%2Fb%3F%23#Intent;scheme=jast;package=devdrez.jota_store;` +
      'S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Ddevdrez.jota_store;end';
    expect(html).toContain(`href="${deepLink}" data-android-intent="${intent}">Abrir en la app Jast`);
    expect(html).toContain('Descargar en Google Play');
    expect(html).toContain('Descargar en App Store');

    const script = html.match(/<script>([\s\S]*?)<\/script>/)![1];
    for (const [userAgent, href] of [['Android', intent], ['iPhone', deepLink], ['Desktop', deepLink], ['Android WhatsApp', deepLink]]) {
      const link = { href: deepLink, dataset: { androidIntent: intent } };
      const assign = jest.fn();
      runInNewContext(script, { location: { assign }, navigator: { userAgent }, document: { getElementById: () => link } });
      if (userAgent === 'Android' || userAgent === 'iPhone') {
        expect(assign).toHaveBeenCalledTimes(1);
        expect(assign).toHaveBeenCalledWith(href);
      } else {
        expect(assign).not.toHaveBeenCalled();
      }
      expect(link.href).toBe(href);
    }
  });
});
