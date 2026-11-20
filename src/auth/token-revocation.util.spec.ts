import { isTokenRevoked, revocationInstant } from './token-revocation.util';
import { generateVerificationCode, hashVerificationCode, verificationCodeMatches } from '../common/utils/verification-code.util';

describe('revocación de sesiones (tokensValidAfter)', () => {
  it('sin tokensValidAfter ningún token está revocado', () => {
    expect(isTokenRevoked(1, null)).toBe(false);
    expect(isTokenRevoked(1, undefined)).toBe(false);
  });

  it('un token emitido antes del corte queda revocado; el emitido en el mismo segundo o después no', () => {
    const now = new Date('2026-10-15T20:00:00.750Z');
    const cut = revocationInstant(now);
    expect(cut.toISOString()).toBe('2026-10-15T20:00:00.000Z');
    const sec = Math.floor(now.getTime() / 1000);
    expect(isTokenRevoked(sec - 1, cut)).toBe(true);
    expect(isTokenRevoked(sec, cut)).toBe(false); // token nuevo emitido al confirmar
    expect(isTokenRevoked(sec + 60, cut.getTime())).toBe(false); // valor cacheado como número
  });

  it('un token sin iat con corte definido se considera revocado', () => {
    expect(isTokenRevoked(undefined, new Date())).toBe(true);
  });
});

describe('códigos de verificación', () => {
  it('genera 6 dígitos', () => {
    for (let i = 0; i < 50; i++) expect(generateVerificationCode()).toMatch(/^\d{6}$/);
  });

  it('el hash depende del uso y del registro', () => {
    const h = hashVerificationCode('contact-change', 'r1', '123456');
    expect(verificationCodeMatches('contact-change', 'r1', '123456', h)).toBe(true);
    expect(verificationCodeMatches('contact-change', 'r1', '123457', h)).toBe(false);
    expect(verificationCodeMatches('password-reset', 'r1', '123456', h)).toBe(false);
    expect(verificationCodeMatches('contact-change', 'r2', '123456', h)).toBe(false);
    expect(verificationCodeMatches('contact-change', 'r1', 'abc', h)).toBe(false);
  });
});
