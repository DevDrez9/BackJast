import { Prisma } from '@prisma/client';
import { CoinsService, MSG_INSUFFICIENT_COINS } from './coins.service';
import { GiftsService, MSG_GIFT_OWN_LIVE } from './gifts.service';
import { GiftPayoutsService } from './gift-payouts.service';
import { MSG_LIVE_NOT_ON_AIR } from './lives.service';

/**
 * Flujo de dinero de los lives (19-11): recarga de monedas por QR, regalo que
 * descuenta monedas una sola vez y pago de regalos a la tienda.
 */
const D = (v: number) => new Prisma.Decimal(v);

function prismaMock() {
  const p: any = {
    paymentIntent: { findUnique: jest.fn(), findFirst: jest.fn().mockResolvedValue(null), create: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    coinTransaction: { create: jest.fn().mockResolvedValue({}) },
    paymentLog: { create: jest.fn().mockResolvedValue({}) },
    coinWallet: { findUnique: jest.fn().mockResolvedValue({ balance: 0 }) },
    coinPackage: { findFirst: jest.fn() },
    live: { findUnique: jest.fn(), update: jest.fn().mockResolvedValue({}) },
    giftType: { findFirst: jest.fn(), update: jest.fn() },
    liveGift: { findMany: jest.fn(), findUnique: jest.fn().mockResolvedValue(null), create: jest.fn(), groupBy: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 2 }), aggregate: jest.fn() },
    liveGiftPayout: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }), findUnique: jest.fn() },
    appSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    user: { findUnique: jest.fn().mockResolvedValue({ displayName: 'Ana', email: 'ana@x.bo', profilePictureUrl: null }) },
    $queryRaw: jest.fn(),
  };
  p.$transaction = jest.fn().mockImplementation(async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(p)));
  return p;
}

describe('CoinsService (recarga con QR)', () => {
  let prisma: any;
  let realtime: any;
  let service: CoinsService;
  const intent = { id: 'pi1', purpose: 'COINS', coinUserId: 'u1', coins: 110, totalAmount: D(10), status: 'AWAITING_PAYMENT' };

  beforeEach(() => {
    prisma = prismaMock();
    realtime = { emitToUser: jest.fn() };
    service = new CoinsService(prisma, { generateQr: jest.fn().mockResolvedValue({ qrCodeUrl: 'qr', qrExpiresAt: new Date(Date.now() + 600_000) }) } as any, { createNotification: jest.fn() } as any, realtime);
    prisma.paymentIntent.findUnique.mockResolvedValue(intent);
    prisma.$queryRaw.mockResolvedValue([{ balance: 110 }]);
  });

  it('acredita las monedas del paquete (con bono) y avisa por socket', async () => {
    await expect(service.handlePaid('pi1', { reference: 'ref', amount: '10' })).resolves.toBe('CREDITED');
    expect(prisma.paymentIntent.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'pi1', status: { in: ['AWAITING_PAYMENT', 'EXPIRED', 'CANCELLED'] } }) }));
    expect(prisma.coinTransaction.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'u1', type: 'PURCHASE', coins: 110, balanceAfter: 110, paymentIntentId: 'pi1' }) });
    expect(realtime.emitToUser).toHaveBeenCalledWith('u1', 'coins.credited', expect.objectContaining({ coins: 110, balance: 110 }));
  });

  it('un segundo webhook del mismo QR no acredita otra vez', async () => {
    prisma.paymentIntent.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.handlePaid('pi1', { amount: '10' })).resolves.toBe('NOT_AWAITING');
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.coinTransaction.create).not.toHaveBeenCalled();
  });

  it('monto distinto: no acredita', async () => {
    await expect(service.handlePaid('pi1', { amount: '9' })).resolves.toBe('AMOUNT_MISMATCH');
    expect(prisma.paymentIntent.updateMany).not.toHaveBeenCalled();
  });

  it('reusa el QR vigente del mismo paquete', async () => {
    prisma.coinPackage.findFirst.mockResolvedValue({ id: 'pk1', name: '100', coins: 100, bonusCoins: 10, price: D(10) });
    prisma.paymentIntent.findFirst.mockResolvedValue({ ...intent, qrCodeUrl: 'qr-old', qrExpiresAt: new Date(Date.now() + 300_000) });
    const r = await service.purchase('u1', 'pk1');
    expect(r.payment.qrCodeUrl).toBe('qr-old');
    expect(prisma.paymentIntent.create).not.toHaveBeenCalled();
  });
});

describe('GiftsService.send (regalo en un live)', () => {
  let prisma: any;
  let client: any;
  let coins: CoinsService;
  let service: GiftsService;
  const dto = { giftTypeId: 'g1', quantity: 2, clientRequestId: 'tap-000001' };

  beforeEach(() => {
    prisma = prismaMock();
    client = { pushEvent: jest.fn().mockResolvedValue(true) };
    coins = new CoinsService(prisma, {} as any);
    service = new GiftsService(prisma, coins, client, { emitToStore: jest.fn(), emitToUser: jest.fn() } as any);
    prisma.live.findUnique.mockResolvedValue({ id: 'l1', status: 'LIVE', roomId: 'r1', sellerId: 's1', seller: { userId: 'seller-user' } });
    prisma.giftType.findFirst.mockResolvedValue({ id: 'g1', name: 'Rosa', imageUrl: 'rosa.png', animationUrl: null, coins: 50, platformPercentage: D(30) });
    prisma.liveGift.create.mockImplementation(async ({ data }: any) => ({ id: 'gift1', createdAt: new Date(), ...data }));
  });

  it('descuenta monedas × cantidad, congela el reparto en Bs y avisa a la sala', async () => {
    prisma.$queryRaw.mockResolvedValue([{ balance: 400 }]);
    const r = await service.send('u1', 'l1', dto);
    expect(r).toEqual(expect.objectContaining({ coinsTotal: 100, balance: 400, duplicate: false }));
    const data = prisma.liveGift.create.mock.calls[0][0].data;
    expect(data.amount.toNumber()).toBe(10); // 100 monedas × 0.10 Bs
    expect(data.platformAmount.toNumber()).toBe(3);
    expect(data.sellerAmount.toNumber()).toBe(7);
    expect(prisma.coinTransaction.create).toHaveBeenCalledWith({ data: expect.objectContaining({ type: 'GIFT_SENT', coins: -100, balanceAfter: 400, liveGiftId: 'gift1' }) });
    expect(client.pushEvent).toHaveBeenCalledWith('r1', 'gift.sent', expect.objectContaining({ quantity: 2, coinsTotal: 100 }));
  });

  it('applies an edited percentage only to subsequent gifts', async () => {
    prisma.$queryRaw.mockResolvedValue([{ balance: 400 }]);
    await service.send('u1', 'l1', dto);
    const giftType = await prisma.giftType.findFirst();
    prisma.giftType.update.mockImplementation(({ data }) => {
      const updated = { ...giftType, ...data };
      prisma.giftType.findFirst.mockResolvedValue(updated);
      return Promise.resolve(updated);
    });
    await service.update('g1', { platformPercentage: 50 });
    await service.send('u1', 'l1', { ...dto, clientRequestId: 'tap-000002' });
    expect(prisma.liveGift.create.mock.calls.map(([{ data }]) => data.sellerAmount.toNumber())).toEqual([7, 5]);
  });

  it('sin saldo: no registra el regalo', async () => {
    prisma.$queryRaw.mockResolvedValue([]);
    await expect(service.send('u1', 'l1', dto)).rejects.toThrow(MSG_INSUFFICIENT_COINS);
    expect(prisma.liveGift.create).not.toHaveBeenCalled();
  });

  it('el mismo toque (clientRequestId) no descuenta dos veces', async () => {
    prisma.liveGift.findUnique.mockResolvedValue({ id: 'gift1', liveId: 'l1', senderUserId: 'u1', quantity: 2, coinsTotal: 100, clientRequestId: 'tap-000001', createdAt: new Date() });
    prisma.coinWallet.findUnique.mockResolvedValue({ balance: 400 });
    const r = await service.send('u1', 'l1', dto);
    expect(r.duplicate).toBe(true);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('carrera con el mismo id (P2002): devuelve el regalo que ganó', async () => {
    prisma.$queryRaw.mockResolvedValue([{ balance: 400 }]);
    prisma.liveGift.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'gift1', liveId: 'l1', senderUserId: 'u1', quantity: 2, coinsTotal: 100, clientRequestId: 'tap-000001', createdAt: new Date() });
    prisma.liveGift.create.mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' }));
    const r = await service.send('u1', 'l1', dto);
    expect(r.duplicate).toBe(true);
  });

  it('solo en vivo y no a uno mismo', async () => {
    prisma.live.findUnique.mockResolvedValueOnce({ id: 'l1', status: 'ENDED', roomId: 'r1', sellerId: 's1', seller: { userId: 'seller-user' } });
    await expect(service.send('u1', 'l1', dto)).rejects.toThrow(MSG_LIVE_NOT_ON_AIR);
    await expect(service.send('seller-user', 'l1', dto)).rejects.toThrow(MSG_GIFT_OWN_LIVE);
  });

  it('el valor de la moneda lo define el admin (AppSetting)', async () => {
    prisma.appSetting.findUnique.mockResolvedValue({ key: 'lives.coinValueBs', value: { value: 0.2 } });
    prisma.$queryRaw.mockResolvedValue([{ balance: 0 }]);
    await service.send('u1', 'l1', dto);
    expect(prisma.liveGift.create.mock.calls[0][0].data.amount.toNumber()).toBe(20);
  });
});

describe('GiftPayoutsService (pago de regalos a la tienda)', () => {
  let prisma: any;
  let payments: any;
  let service: GiftPayoutsService;

  beforeEach(() => {
    prisma = prismaMock();
    payments = { createPayout: jest.fn().mockResolvedValue({}) };
    service = new GiftPayoutsService(prisma, payments, { createNotification: jest.fn() } as any);
  });

  it.each([999.99, 1000])('applies the minimum to %s Bs after retention', async (balance) => {
    prisma.$queryRaw.mockResolvedValue([{ id: 's1', accountNumber: 'bank' }]);
    prisma.liveGift.findMany.mockResolvedValue([{ id: 'g1', sellerAmount: D(balance) }]);
    prisma.liveGiftPayout.create.mockResolvedValue({ id: 'p1', amount: D(balance) });
    const send = jest.spyOn(service, 'send').mockResolvedValue('PROCESSING');

    if (balance < 1000) {
      await expect(service.withdraw('su')).rejects.toThrow('Necesitas al menos 1.000 Bs para retirar');
      expect(prisma.liveGiftPayout.create).not.toHaveBeenCalled();
    } else {
      await expect(service.withdraw('su')).resolves.toMatchObject({ id: 'p1', amount: D(1000), status: 'PROCESSING' });
      expect(prisma.liveGift.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['g1'] } }, data: { payoutId: 'p1' } });
      expect(send).toHaveBeenCalledWith('p1');
    }
  });

  it('serializes withdrawals against the active payout check', async () => {
    let transaction = Promise.resolve();
    prisma.$transaction.mockImplementation((callback: (tx: unknown) => Promise<unknown>) => {
      const result = transaction.then(() => callback(prisma));
      transaction = result.then(() => undefined, () => undefined);
      return result;
    });
    prisma.$queryRaw.mockResolvedValue([{ id: 's1', accountNumber: 'bank' }]);
    prisma.liveGift.findMany.mockResolvedValue([{ id: 'g1', sellerAmount: D(1000) }]);
    prisma.liveGiftPayout.create.mockImplementation(() => {
      const payout = { id: 'p1', amount: D(1000), status: 'PENDING' };
      prisma.liveGiftPayout.findFirst.mockResolvedValue(payout);
      return Promise.resolve(payout);
    });
    jest.spyOn(service, 'send').mockResolvedValue('PROCESSING');

    const results = await Promise.allSettled([service.withdraw('su'), service.withdraw('su')]);
    expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
    expect(prisma.liveGiftPayout.create).toHaveBeenCalledTimes(1);
    expect(prisma.$queryRaw.mock.calls[0][0].join('')).toContain('FOR UPDATE');
  });

  it('requires a bank account before assigning gifts', async () => {
    prisma.$queryRaw.mockResolvedValue([{ id: 's1', accountNumber: null }]);
    await expect(service.withdraw('su')).rejects.toThrow('La tienda no tiene cuenta bancaria');
    expect(prisma.liveGiftPayout.create).not.toHaveBeenCalled();
  });

  it('releases gifts when the gateway rejects a current payout', async () => {
    prisma.liveGiftPayout.findUnique.mockResolvedValue({ id: 'p1', amount: D(1000), attempt: 1, seller: { userId: 'su' } });
    await expect(service.handleWebhook('giftpayout-p1', false)).resolves.toBe(true);
    expect(prisma.liveGift.updateMany).toHaveBeenCalledWith({ where: { payoutId: 'p1' }, data: { payoutId: null } });
  });

  it('has no weekly payout job', () => {
    expect(service).not.toHaveProperty('weeklyJob');
    expect(service).not.toHaveProperty('run');
  });

  it('webhook: acepta giftpayout-… y deja pasar los payout-… de ventas', async () => {
    prisma.liveGiftPayout.findUnique.mockResolvedValue({ id: 'p1', amount: D(70), attempt: 1, seller: { userId: 'su' } });
    await expect(service.handleWebhook('payout-order1', true)).resolves.toBe(false);
    await expect(service.handleWebhook('giftpayout-p1', true)).resolves.toBe(true);
    expect(prisma.liveGiftPayout.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'PAID' }) }));
  });

  it('rechazo de un intento viejo no toca el actual', async () => {
    prisma.liveGiftPayout.findUnique.mockResolvedValue({ id: 'p1', amount: D(70), attempt: 2, seller: { userId: 'su' } });
    await service.handleWebhook('giftpayout-p1', false, { message: 'cuenta cerrada' });
    expect(prisma.liveGiftPayout.updateMany).not.toHaveBeenCalled();
  });
});
