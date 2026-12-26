import { ForbiddenException, Logger, UnauthorizedException } from '@nestjs/common';
import { AccessStatsService } from '../analytics/access-stats.service';
import { JwtStrategy } from './jwt.strategy';

describe('JwtStrategy y accesos diarios', () => {
  const config = { get: () => 'secreto-de-prueba' };
  const payload = { sub: 'cuenta', iat: 100 };
  const active = { id: 'cuenta', status: 'ACTIVE', roles: ['BUYER'] };

  function strategy(user: typeof active, stats: AccessStatsService) {
    const cache = { get: jest.fn().mockResolvedValue(user) };
    return new JwtStrategy(config as never, {} as never, cache as never, stats);
  }

  it('completa validate mientras la escritura está pendiente y reintenta si la BD falla', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      let rejectWrite!: (error: Error) => void;
      const pending = new Promise((_, reject) => { rejectWrite = reject; });
      const createMany = jest.fn().mockReturnValueOnce(pending).mockResolvedValue({ count: 1 });
      const stats = new AccessStatsService({ userAccessDaily: { createMany } } as never, config as never);
      const jwt = strategy(active, stats);

      await expect(jwt.validate(payload)).resolves.toMatchObject({ userId: 'cuenta' });
      expect(createMany).toHaveBeenCalledTimes(1);
      rejectWrite(new Error('dato privado'));
      await Promise.resolve();
      expect(warn.mock.calls).toEqual([['No se pudo registrar un acceso diario de cuenta']]);

      await expect(jwt.validate(payload)).resolves.toMatchObject({ userId: 'cuenta' });
      expect(createMany).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });

  it('excluye sesiones temporales, suspendidas, revocadas y cuentas ADMIN', async () => {
    const recordUser = jest.fn();
    const stats = { recordUser } as never;
    const revoked = { ...active, tokensValidAfter: 101_000 };
    await expect(strategy(active, stats).validate({ ...payload, temp: true })).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(strategy({ ...active, status: 'SUSPENDED' }, stats).validate(payload)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(strategy(revoked, stats).validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(strategy({ ...active, roles: ['BUYER', 'ADMIN'] }, stats).validate(payload)).resolves.toMatchObject({ userId: 'cuenta' });
    expect(recordUser).not.toHaveBeenCalled();
  });
});
