import type { Request } from 'express';
import { HomeController } from './home.controller';

describe('GET /home/featured y accesos de invitados', () => {
  it('registra solo peticiones sin cabecera Authorization y devuelve los mismos destacados', async () => {
    const featured = { items: [], generatedAt: '2026-12-26' };
    const getFeatured = jest.fn().mockResolvedValue(featured);
    const recordGuest = jest.fn();
    const controller = new HomeController({ getFeatured } as never, { recordGuest } as never);
    const query = {} as never;
    const req = { ip: '192.0.2.10', headers: { 'user-agent': 'agente' } };

    await expect(controller.featured(query, req as Request)).resolves.toBe(featured);
    expect(recordGuest).toHaveBeenCalledWith(req.ip, 'agente');

    for (const authorization of ['Bearer token', '']) {
      const authorized = { ...req, headers: { ...req.headers, authorization } } as Request;
      await expect(controller.featured(query, authorized)).resolves.toBe(featured);
    }
    expect(recordGuest).toHaveBeenCalledTimes(1);
  });
});
