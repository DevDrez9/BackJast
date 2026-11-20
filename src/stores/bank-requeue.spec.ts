import { StoresService } from './stores.service';

describe('StoresService.updateBankDetails → reintenta los pagos que esperaban cuenta', () => {
  it('NO_BANK_ACCOUNT vuelve al cron con la misma clave; REJECTED abre un intento nuevo', async () => {
    const prisma: any = {
      sellerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 's1' }), update: jest.fn().mockResolvedValue({ id: 's1', bankName: 'BNB', bankAccount: 'x' }) },
      orderTicket: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    process.env.ENCRYPTION_SECRET = process.env.ENCRYPTION_SECRET || 'test-secret-test-secret-test-sec';
    const service = new StoresService(prisma, {} as any, {} as any, { del: jest.fn() } as any);
    const res = await service.updateBankDetails('u1', { bankName: 'BNB', bankAccount: '123', bankCode: '1', accountNumber: '123' } as any);
    expect(res).toMatchObject({ id: 's1' });
    const base = { product: { sellerId: 's1' }, paymentStatus: 'HELD_IN_ESCROW', payoutFailedAt: { not: null } };
    const clear = { payoutFailedAt: null, payoutFailureCode: null, payoutFailureReason: null };
    expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({ where: { ...base, payoutFailureCode: 'NO_BANK_ACCOUNT' }, data: clear });
    expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({ where: { ...base, payoutFailureCode: 'REJECTED' }, data: { ...clear, payoutAttempt: { increment: 1 } } });
    // Los errores técnicos de la pasarela quedan para el admin
    expect(prisma.orderTicket.updateMany).toHaveBeenCalledTimes(2);
  });
});
