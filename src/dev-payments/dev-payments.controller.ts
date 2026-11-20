import { Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { ApiEndpoint } from '../swagger';
import { DevPaymentsService } from './dev-payments.service';

@ApiTags('Dev · Pagos simulados')
@Controller('dev')
@UseGuards(JwtAuthGuard, RolesGuard)
export class DevPaymentsController {
  constructor(private readonly dev: DevPaymentsService) {}

  @Get('payments/mode')
  @Public()
  @ApiEndpoint({
    summary: 'Modo de la pasarela de pagos',
    description: '`{ provider: "fake" | "gateway" }`. Con `fake` la app puede mostrar el botón «Simular pago» que llama a `POST /dev/payments/:intentId/confirm`.',
  })
  mode() {
    return this.dev.mode();
  }

  @Post('payments/:intentId/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiEndpoint({
    summary: '[Solo desarrollo] Simular el pago de un QR',
    description:
      'Solo con `PAYMENT_PROVIDER=fake` (nunca en producción). Dispara el mismo flujo que el webhook `QR_PAYMENT_COMPLETED` con el monto exacto: ' +
      'checkout → órdenes HELD_IN_ESCROW y PIN de entrega; destacado → se activa; plan → se activa o renueva; QR vencido → pago tardío. ' +
      '`intentId` = `paymentIntent.id` de la respuesta del checkout, `POST /orders`, `POST /featured/placements` o del plan. ' +
      'Lo puede llamar el dueño del pago (comprador o tienda) o ADMIN/SUPPORT. Con la pasarela real responde 404.',
    auth: true,
    errors: { 403: 'Este pago no es tuyo', 404: ['Solo disponible con PAYMENT_PROVIDER=fake', 'Pago no encontrado'] },
  })
  confirm(@Param('intentId', ParseUUIDPipe) intentId: string, @CurrentUser() user: any) {
    return this.dev.confirmPayment(intentId, user);
  }

  @Post('payouts/:transactionId/accept')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.ADMIN)
  @ApiEndpoint({
    summary: '[Solo desarrollo] Aceptar un payout simulado',
    description: 'Simula `PAYOUT_ACCEPTED` para `payout-<orderId>` (o `-r<n>`). Normalmente no hace falta: con `FAKE_PAYOUT_RESULT=accept` (por defecto) se aceptan solos a los 3 s.',
    auth: ['ADMIN'],
    errors: { 404: ['Solo disponible con PAYMENT_PROVIDER=fake', 'Orden no encontrada'] },
  })
  accept(@Param('transactionId') transactionId: string) {
    return this.dev.settlePayout(transactionId, 'accept');
  }

  @Post('payouts/:transactionId/reject')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.ADMIN)
  @ApiEndpoint({
    summary: '[Solo desarrollo] Rechazar un payout simulado',
    description: 'Simula `PAYOUT_REJECTED`: la orden vuelve a HELD_IN_ESCROW marcada como fallida, como con un rechazo real del banco.',
    auth: ['ADMIN'],
    errors: { 404: ['Solo disponible con PAYMENT_PROVIDER=fake', 'Orden no encontrada'] },
  })
  reject(@Param('transactionId') transactionId: string) {
    return this.dev.settlePayout(transactionId, 'reject');
  }
}
