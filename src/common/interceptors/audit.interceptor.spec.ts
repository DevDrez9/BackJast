import { of, throwError, lastValueFrom } from 'rxjs';
import { BadRequestException, BadGatewayException, UnauthorizedException } from '@nestjs/common';
import { AuditInterceptor, auditActionName, isAuditNoise } from './audit.interceptor';

describe('Auditoría (BN5, 30-10)', () => {
  it('nombra la acción por la ruta', () => {
    expect(auditActionName('POST', '/delivery/shipments/:id/claim', '/delivery/shipments/x/claim')).toBe('CLAIM');
    expect(auditActionName('POST', '/delivery/orders/:orderId/pickup', '/delivery/orders/x/pickup')).toBe('PICKUP');
    expect(auditActionName('PATCH', '/support/ticket/:id/resolve', '/support/ticket/x/resolve')).toBe('RESOLVE');
    expect(auditActionName('POST', '/auth/login', '/auth/login')).toBe('LOGIN');
    expect(auditActionName('POST', '/auth/reset-password', '/auth/reset-password')).toBe('RESET_PASSWORD');
    expect(auditActionName('POST', '/products', '/products')).toBe('CREATE');
    expect(auditActionName('PATCH', '/products/:id', '/products/x')).toBe('UPDATE');
    expect(auditActionName('DELETE', '/cart/items/:id', '/cart/items/x')).toBe('DELETE');
  });

  const run = async (req: any, result: any) => {
    const prisma: any = { auditLog: { create: jest.fn().mockResolvedValue({}) } };
    const interceptor = new AuditInterceptor(prisma);
    const ctx: any = { switchToHttp: () => ({ getRequest: () => req }) };
    const obs = await interceptor.intercept(ctx, { handle: () => result } as any);
    await lastValueFrom(obs).catch(() => undefined);
    return prisma.auditLog.create;
  };

  it('login exitoso: acción LOGIN a nombre de quien entró (no «Sistema»)', async () => {
    const create = await run(
      { method: 'POST', url: '/auth/login', route: { path: '/auth/login' }, body: { phone: '+59170000002', password: 'x' }, params: {} },
      of({ accessToken: 't', user: { id: 'u1' } }),
    );
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'LOGIN', changedBy: 'u1', entity: 'AUTH', entityId: 'u1', newData: expect.objectContaining({ password: '***' }) }) });
  });

  it('login fallido: LOGIN_FAILED', async () => {
    const create = await run(
      { method: 'POST', url: '/auth/login', route: { path: '/auth/login' }, body: { phone: '+59170000002', password: 'x' }, params: {} },
      throwError(() => new UnauthorizedException('Credenciales inválidas')),
    );
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'LOGIN_FAILED', changedBy: null }) });
  });

  it('una acción que falló (400 / 502) no se registra', async () => {
    const pickup = await run(
      { method: 'POST', url: '/delivery/orders/o1/pickup', route: { path: '/delivery/orders/:orderId/pickup' }, user: { userId: 'r1' }, body: {}, params: { orderId: 'o1' } },
      throwError(() => new BadRequestException('La orden ya fue recogida')),
    );
    expect(pickup).not.toHaveBeenCalled();
    const featured = await run(
      { method: 'POST', url: '/featured/placements', route: { path: '/featured/placements' }, user: { userId: 's1' }, body: {}, params: {} },
      throwError(() => new BadGatewayException('pasarela')),
    );
    expect(featured).not.toHaveBeenCalled();
  });

  it('acción completada: nombre de la acción y usuario', async () => {
    const create = await run(
      { method: 'POST', url: '/delivery/shipments/sh1/claim', route: { path: '/delivery/shipments/:id/claim' }, user: { userId: 'r1' }, body: {}, params: { id: 'sh1' } },
      of({ id: 'sh1' }),
    );
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'CLAIM', changedBy: 'r1', entity: 'DELIVERY', entityId: 'sh1' }) });
  });

  it('registra la eliminación administrativa con el motivo y el ID del producto', async () => {
    const create = await run(
      { method: 'DELETE', url: '/admin/products/p1', route: { path: '/admin/products/:id' }, user: { userId: 'admin' }, body: { reason: 'Infracción comprobada' }, params: { id: 'p1' } },
      of({ id: 'p1', deletedAt: new Date() }),
    );
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({
      action: 'DELETE', changedBy: 'admin', entity: 'PRODUCTS', entityId: 'p1', newData: { reason: 'Infracción comprobada' },
    }) });
  });

  it('no audita el GPS del repartidor ni «marcar como leído» (BN5, 04-11)', () => {
    expect(isAuditNoise('/delivery/location')).toBe(true);
    expect(isAuditNoise('/notifications/read-all')).toBe(true);
    expect(isAuditNoise('/notifications/:id/read')).toBe(true);
    expect(isAuditNoise('/chat/sessions/:sessionId/read')).toBe(true);
    expect(isAuditNoise('/delivery/shipments/:id/deliver')).toBe(false);
    expect(isAuditNoise('/delivery/shipments/:id/claim')).toBe(false);
  });
});
