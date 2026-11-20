import { Controller, Get, UseGuards } from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { ApiTags, ApiOkResponse } from '@nestjs/swagger';
import {
  ApiEndpoint,
  PayoutLogDto,
} from '../swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('Payments')
@Controller('payments')
@UseGuards(JwtAuthGuard, RolesGuard)
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Get('my-payouts')
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Mis liquidaciones (payouts)',
    description:
      'Eventos PAYOUT_INITIATED (monto neto = total − comisión del plan), PAYOUT_COMPLETED y PAYOUT_FAILED de las órdenes del vendedor, más recientes primero.',
    auth: ['SELLER'],
    errors: { 400: 'Perfil de vendedor no encontrado' },
  })
  @ApiOkResponse({ type: [PayoutLogDto] })
  getSellerPayouts(@CurrentUser() user: any) {
    return this.paymentsService.getSellerPayouts(user.userId);
  }
}
