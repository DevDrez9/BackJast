import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { HealthController } from './health.controller';

jest.mock('@nestjs/terminus', () => ({
  HealthCheck: () => () => undefined,
  HealthCheckService: class {},
  PrismaHealthIndicator: class {},
}));
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
jest.mock('./redis.health', () => ({ RedisHealthIndicator: class {} }));
jest.mock('./meili.health', () => ({ MeiliHealthIndicator: class {} }));

describe('HealthController', () => {
  const check = jest.fn();
  const databasePing = jest.fn();
  const redisPing = jest.fn();
  const meiliCheck = jest.fn();
  const prisma = {};

  function createController() {
    return new HealthController(
      { check } as unknown as ConstructorParameters<typeof HealthController>[0],
      { pingCheck: databasePing } as unknown as ConstructorParameters<typeof HealthController>[1],
      { pingCheck: redisPing } as unknown as ConstructorParameters<typeof HealthController>[2],
      { check: meiliCheck } as unknown as ConstructorParameters<typeof HealthController>[3],
      prisma as ConstructorParameters<typeof HealthController>[4],
    );
  }

  it('exposes GET /health/live without throttling or dependency checks', () => {
    const controller = createController();

    expect(Reflect.getMetadata(PATH_METADATA, HealthController)).toBe('health');
    expect(Reflect.getMetadata(PATH_METADATA, controller.live)).toBe('live');
    expect(Reflect.getMetadata(METHOD_METADATA, controller.live)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata('THROTTLER:SKIPdefault', HealthController)).toBe(true);
    expect(controller.live()).toEqual({ status: 'ok' });
    expect(check).not.toHaveBeenCalled();
    expect(databasePing).not.toHaveBeenCalled();
    expect(redisPing).not.toHaveBeenCalled();
    expect(meiliCheck).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, 3_000],
    ['invalid', 3_000],
    ['4500', 4_500],
  ])('configures the readiness database timeout for %j', (value, expected) => {
    const env = { ...process.env, HEALTH_DB_TIMEOUT_MS: value };
    const replacedEnv = jest.replaceProperty(process, 'env', env);
    try {
      const withTimeout = jest.fn();
      databasePing.mockReturnValueOnce({ withTimeout });
      check.mockImplementationOnce(([databaseCheck]) => databaseCheck());

      createController().check();

      expect(databasePing).toHaveBeenLastCalledWith('database', prisma);
      expect(withTimeout).toHaveBeenCalledWith(expected);
    } finally {
      replacedEnv.restore();
    }
  });
});
