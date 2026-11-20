import { ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { OrdersService } from '../orders/orders.service';
import { parsePayoutKey } from '../escrow/payout-key.util';

/**
 * Pasarela simulada (PAYMENT_PROVIDER=fake). Dispara exactamente el mismo
 * flujo que el webhook real (OrdersService.handleWebhook), así checkout,
 * custodia, destacados, planes, payouts y pagos tardíos se prueban sin dinero.
 * Con la pasarela real activa todos los métodos responden 404.
 */
@Injectable()
export class DevPaymentsService implements OnModuleInit {
  private readonly logger = new Logger(DevPaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly orders: OrdersService,
  ) {}

  onModuleInit() {
    if (this.payments.fakeMode) {
      this.payments.registerFakeWebhookSink((event) => this.orders.handleWebhook(event));
    }
  }

  mode() {
    return { provider: this.payments.fakeMode ? 'fake' : 'gateway' };
  }

  private ensureFake() {
    if (!this.payments.fakeMode) throw new NotFoundException('Solo disponible con PAYMENT_PROVIDER=fake');
  }

  /** Simula que el comprador (o la tienda, en destacados y planes) pagó el QR. */
  async confirmPayment(intentId: string, user: { userId: string; roles: Role[] }) {
    this.ensureFake();
    const intent = await this.prisma.paymentIntent.findUnique({
      where: { id: intentId },
      include: {
        buyer: { select: { userId: true } },
        seller: { select: { userId: true } },
        subscription: { select: { seller: { select: { userId: true } } } },
      },
    });
    if (!intent) throw new NotFoundException('Pago no encontrado');

    const isStaff = user.roles?.some((r) => r === Role.ADMIN || r === Role.SUPPORT);
    const owners = [intent.buyer?.userId, intent.seller?.userId, intent.subscription?.seller?.userId].filter(Boolean);
    if (!isStaff && !owners.includes(user.userId)) throw new ForbiddenException('Este pago no es tuyo');

    const before = intent.status;
    this.logger.warn(`Pago SIMULADO del intent ${intent.id} (${intent.purpose}, ${intent.totalAmount} Bs) por ${user.userId}`);
    await this.orders.handleWebhook({
      eventType: 'QR_PAYMENT_COMPLETED',
      transactionId: intent.id,
      bankReference: `SIM-${Date.now()}`,
      status: 'EXITO',
      amount: Number(intent.totalAmount),
      details: { fake: true },
    });

    const after = await this.prisma.paymentIntent.findUnique({
      where: { id: intent.id },
      select: {
        id: true,
        purpose: true,
        status: true,
        totalAmount: true,
        paidAt: true,
        orders: { select: { id: true, paymentStatus: true, deliveryStatus: true } },
      },
    });
    return { simulated: true, previousStatus: before, paymentIntent: after };
  }

  /** Admin: fuerza la respuesta de la pasarela a un payout (para probar rechazos). */
  async settlePayout(transactionId: string, result: 'accept' | 'reject') {
    this.ensureFake();
    const parsed = parsePayoutKey(transactionId);
    if (!parsed) throw new NotFoundException('Clave de payout inválida (payout-<orderId> o payout-<orderId>-r<n>)');
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: parsed.orderId },
      select: { id: true, totalAmount: true },
    });
    if (!order) throw new NotFoundException('Orden no encontrada');
    await this.orders.handleWebhook({
      eventType: result === 'accept' ? 'PAYOUT_ACCEPTED' : 'PAYOUT_REJECTED',
      transactionId,
      bankReference: `SIM-${Date.now()}`,
      status: result === 'accept' ? 'EXITO' : 'RECHAZADO',
      amount: Number(order.totalAmount),
      details: { fake: true, ...(result === 'reject' && { code: 'SIMULATED', reason: 'Payout rechazado (simulado)' }) },
    });
    const fresh = await this.prisma.orderTicket.findUnique({
      where: { id: order.id },
      select: { id: true, paymentStatus: true, payoutFailureCode: true, payoutFailureReason: true },
    });
    return { simulated: true, order: fresh };
  }
}
