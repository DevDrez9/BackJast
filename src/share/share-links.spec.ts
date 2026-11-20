import { appleAppSiteAssociation, assetLinks, escapeHtml, renderSharePage, shareConfig } from './share-links.util';

describe('enlaces para compartir', () => {
  it('sin PUBLIC_WEB_URL está desactivado', () => {
    expect(shareConfig({} as any)).toMatchObject({ enabled: false, productUrlTemplate: null });
  });

  it('con PUBLIC_WEB_URL arma las plantillas', () => {
    const c = shareConfig({ PUBLIC_WEB_URL: 'https://jota.bo/', IOS_APP_IDS: 'T1.bo.jota, T2.bo.jota' } as any);
    expect(c).toMatchObject({ enabled: true, baseUrl: 'https://jota.bo', productUrlTemplate: 'https://jota.bo/p/{productId}', storeUrlTemplate: 'https://jota.bo/t/{sellerId}', iosAppIds: ['T1.bo.jota', 'T2.bo.jota'] });
  });

  it('assetlinks.json solo con paquete y huella', () => {
    expect(assetLinks({ ANDROID_APP_PACKAGE: 'bo.jota' } as any)).toEqual([]);
    const a = assetLinks({ ANDROID_APP_PACKAGE: 'bo.jota', ANDROID_SHA256_CERT_FINGERPRINTS: 'aa:bb, cc:dd' } as any);
    expect(a[0].target).toEqual({ namespace: 'android_app', package_name: 'bo.jota', sha256_cert_fingerprints: ['AA:BB', 'CC:DD'] });
  });

  it('apple-app-site-association cubre /p/* y /t/*', () => {
    const a = appleAppSiteAssociation({ IOS_APP_IDS: 'T1.bo.jota' } as any);
    expect(a.applinks.details[0]).toMatchObject({ appID: 'T1.bo.jota', paths: ['/p/*', '/t/*'] });
  });

  it('la página escapa el contenido (sin XSS) y trae Open Graph', () => {
    const html = renderSharePage({
      title: '<script>alert(1)</script>',
      description: 'desc "x"',
      imageUrl: 'javascript:alert(1)',
      canonicalUrl: 'https://jota.bo/p/1',
      heading: 'Polera',
      subheading: null,
      config: shareConfig({ PUBLIC_WEB_URL: 'https://jota.bo', ANDROID_STORE_URL: 'https://play.google.com/x' } as any),
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('javascript:alert');
    expect(html).toContain('og:title');
    expect(html).toContain('https://play.google.com/x');
    expect(escapeHtml(`a&b'`)).toBe('a&amp;b&#39;');
  });
});
