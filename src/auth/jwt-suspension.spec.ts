import { ForbiddenException } from '@nestjs/common';
import { JwtStrategy } from './jwt.strategy';

describe('JwtStrategy y suspensión temporal', () => {
  const strategy = (suspendedUntil: string) => new JwtStrategy(
    { get: () => 'test-secret' } as never,
    {} as never,
    { get: jest.fn().mockResolvedValue({ id: 'user', status: 'SUSPENDED', suspendedUntil }) } as never,
  );

  it('acepta la sesión si ya pasó la fecha de suspensión', async () => {
    await expect(strategy('2020-01-01T00:00:00.000Z').validate({ sub: 'user' })).resolves.toMatchObject({ userId: 'user' });
  });

  it('devuelve la fecha cuando la cuenta sigue suspendida', async () => {
    const suspendedUntil = '2099-01-01T00:00:00.000Z';
    const error = await strategy(suspendedUntil).validate({ sub: 'user' }).catch((error: ForbiddenException) => error);
    expect(error).toBeInstanceOf(ForbiddenException);
    expect(error.getResponse()).toMatchObject({ statusCode: 403, suspendedUntil });
  });
});
