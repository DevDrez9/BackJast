import { UPLOAD_URL_OPTIONS } from '../common/validation/url-options';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiCreatedResponse, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsNotEmpty, IsNumber, IsOptional, IsString, IsUrl, MaxLength, Min } from 'class-validator';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import {
  ApiEndpoint,
  PaymentIntentDetailDto,
  LastExpiredIntentDto,
  ReportPaymentResponseDto,
  AdminPaymentIntentDetailDto,
  VerifyPaymentResponseDto,
  RejectReportResponseDto,
} from '../swagger';
import { OrdersService } from './orders.service';
import { LATE_PAYMENT_CLAIM_DAYS, LATE_PAYMENT_RECOVERY_HOURS, LatePaymentService } from './late-payment.service';

export class ReportPaymentDto {
  @ApiPropertyOptional({ example: 'BNB-889211', description: 'Número de operación / referencia del comprobante del banco' })
  @IsOptional() @IsString() @MaxLength(100)
  reference?: string;

  @ApiPropertyOptional({ description: 'Foto del comprobante (subir antes con POST /storage/upload)' })
  @IsOptional() @IsUrl(UPLOAD_URL_OPTIONS, { message: 'El comprobante de pago debe ser una URL válida' })
  receiptUrl?: string;

  @ApiPropertyOptional({ example: 'Pagué a las 15:02 desde mi app del banco' })
  @IsOptional() @IsString() @MaxLength(500)
  note?: string;
}

export class VerifyPaymentDto {
  @ApiProperty({ example: 'BNB-889211', description: 'Referencia del pago tal como figura en la pasarela' })
  @IsString() @IsNotEmpty() @MaxLength(100)
  reference: string;

  @ApiProperty({ example: 265, description: 'Monto que muestra la pasarela (Bs)' })
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01)
  amount: number;

  @ApiPropertyOptional({ example: 'Verificado en el panel de la pasarela' })
  @IsOptional() @IsString() @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({ default: false, description: 'true = no recuperar la compra: devolver el dinero directamente' })
  @IsOptional() @IsBoolean()
  refundOnly?: boolean;
}

export class RejectPaymentReportDto {
  @ApiProperty({ example: 'No hay ningún pago con esa referencia en la pasarela' })
  @IsString() @IsNotEmpty() @MaxLength(500)
  reason: string;
}

@ApiTags('Payments - QR vencidos')
@Controller('payment-intents')
@UseGuards(JwtAuthGuard)
export class PaymentIntentsController {
  constructor(
    private readonly latePayments: LatePaymentService,
    private readonly orders: OrdersService,
  ) {}

  @Get('me/last-expired')
  @ApiEndpoint({
    summary: 'Mi último QR vencido (compra o destacado)',
    description:
      'Devuelve el último PaymentIntent vencido o cancelado del usuario y si todavía puede reportar que lo pagó ' +
      `(\`canReport\`, con \`reason\` si no). Se puede reportar hasta ${LATE_PAYMENT_CLAIM_DAYS} días después del vencimiento.`,
    auth: true,
  })
  @ApiOkResponse({ type: LastExpiredIntentDto })
  lastExpired(@CurrentUser() user: any) {
    return this.latePayments.lastExpired(user.userId);
  }

  @Get(':id')
  @ApiEndpoint({
    summary: 'Ver un checkout completo por su QR (pago, envíos y órdenes)',
    description:
      'Mismo formato que la respuesta de `POST /cart/checkout` / `POST /orders`: `{ paymentIntent, qrData, shipments, orders }`. ' +
      'Sirve para reabrir la pantalla de pago, hacer polling del pago (`paymentIntent.status`) y agrupar «Mis compras» por checkout. ' +
      'Solo el dueño del QR (comprador; en destacados, la tienda). `qrData` y `paymentIntent.qrCodeUrl` vienen solo mientras el QR se puede pagar ' +
      '(AWAITING_PAYMENT y no vencido); si no, `qrData` es null. Cada envío trae sus repartidores (`pickupRider` / `dropoffRider`).',
    auth: true,
    errors: { 403: 'Este pago no es tuyo', 404: 'Pago no encontrado' },
  })
  @ApiOkResponse({ type: PaymentIntentDetailDto })
  detail(@CurrentUser() user: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.getPaymentIntentDetail(id, user.userId);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiEndpoint({
    summary: 'Anular un QR que todavía no pagué (compra, destacado o plan)',
    description:
      'Solo el dueño del QR (comprador en una compra; la tienda en un destacado o un plan) y solo mientras está `AWAITING_PAYMENT`. ' +
      'Compra: vuelve el stock reservado (igual que `POST /orders/:id/cancel`). Destacado: pasa a `CANCELLED` y libera el cupo. ' +
      'Plan: la suscripción pendiente se cancela (una renovación pendiente no toca la suscripción vigente). ' +
      'El intent queda `CANCELLED`; si igual llega un pago de ese QR, se devuelve.',
    auth: true,
    throttle: '10 solicitudes / minuto',
    errors: {
      400: ['Este QR ya se pagó: no se puede anular', 'Este QR ya venció o fue anulado', 'Este QR ya se pagó o venció mientras lo anulabas'],
      403: 'Este pago no es tuyo',
      404: 'Pago no encontrado',
    },
  })
  cancel(@CurrentUser() user: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.cancelPaymentIntent(id, user.userId);
  }

  @Post(':id/report-payment')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiEndpoint({
    summary: 'Reportar que pagué un QR que ya venció',
    description:
      'Para cuando el comprador pagó pero el QR venció sin confirmarse (la pasarela no avisó a tiempo). Solo para el ÚLTIMO QR ' +
      `vencido del usuario y hasta ${LATE_PAYMENT_CLAIM_DAYS} días después. Crea un ticket de soporte (entityType PAYMENT); ` +
      'un admin verifica el pago en la pasarela y, si entró, recupera la compra (o devuelve el dinero si ya no hay stock).',
    auth: true,
    validation: true,
    throttle: '5 solicitudes / minuto',
    errors: {
      400: [
        'Este pago ya fue confirmado',
        'El QR todavía está vigente: el pago se confirma solo en unos segundos',
        `Pasaron más de ${LATE_PAYMENT_CLAIM_DAYS} días desde que venció el QR. Escríbenos a soporte`,
        'Ya procesamos un pago para este QR',
        'Ya reportaste este pago; soporte lo está revisando',
        'Solo puedes reportar el pago de tu último QR vencido. Para pagos anteriores escríbenos a soporte',
      ],
      403: 'Este pago no es tuyo',
      404: 'Pago no encontrado',
    },
  })
  @ApiCreatedResponse({ type: ReportPaymentResponseDto })
  report(@CurrentUser() user: any, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReportPaymentDto) {
    return this.latePayments.reportPayment(user.userId, id, dto);
  }
}

@ApiTags('Admin - Pagos')
@Controller('admin/payment-intents')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminPaymentIntentsController {
  constructor(private readonly latePayments: LatePaymentService) {}

  @Get(':id')
  @ApiEndpoint({
    summary: 'Detalle de un pago (QR) para verificarlo',
    description: 'Órdenes, stock actual, destacado, logs de pago y reportes del usuario. `canRecover` indica si un pago verificado ahora recuperaría la compra.',
    auth: ['ADMIN'],
    errors: { 404: 'Pago no encontrado' },
  })
  @ApiOkResponse({ type: AdminPaymentIntentDetailDto })
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.latePayments.adminDetail(id);
  }

  @Post(':id/verify')
  @ApiEndpoint({
    summary: 'Verificación manual: el pago SÍ entró en la pasarela',
    description:
      'El admin comprobó el pago en la pasarela. Si el QR seguía vigente (webhook perdido) se confirma normal (`CONFIRMED`). ' +
      `Si venció hace menos de ${LATE_PAYMENT_RECOVERY_HOURS} h y los productos siguen disponibles se recupera la compra (\`RECOVERED\`); ` +
      'si no, o con `refundOnly`, se devuelve el dinero (`REFUNDED` / `REFUND_FAILED`). Cierra los reportes abiertos. Idempotente por referencia.',
    auth: ['ADMIN'],
    validation: true,
    errors: {
      400: [
        'Indica la referencia del pago en la pasarela',
        'El monto no coincide con el total del QR ({total})',
        'El QR todavía está vigente: para devolver primero debe vencer o cancelarse',
        'Este pago ya fue confirmado',
      ],
      404: 'Pago no encontrado',
    },
  })
  @ApiCreatedResponse({ type: VerifyPaymentResponseDto })
  verify(@CurrentUser() user: any, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VerifyPaymentDto) {
    return this.latePayments.verifyManually(user.userId, id, dto);
  }

  @Post(':id/reject-report')
  @ApiEndpoint({
    summary: 'Rechazar el reporte: el pago NO está en la pasarela',
    description: 'Cierra los tickets PAYMENT abiertos del QR y avisa al usuario con el motivo.',
    auth: ['ADMIN'],
    validation: true,
    errors: { 404: 'No hay reportes abiertos para este pago' },
  })
  @ApiCreatedResponse({ type: RejectReportResponseDto })
  reject(@CurrentUser() user: any, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectPaymentReportDto) {
    return this.latePayments.rejectReport(user.userId, id, dto.reason);
  }
}
