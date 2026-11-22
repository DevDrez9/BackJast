import { DeliveryEnabledGuard } from '../config/delivery-enabled.guard';
import { Controller, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiEndpoint } from '../swagger/api-endpoint.decorator';
import { CARRIER_PICKUP_AUTO_CONFIRM_DAYS, CarrierPickupService } from './carrier-pickup.service';

@ApiTags('Pedidos (comprador)')
@Controller('shipments')
@UseGuards(DeliveryEnabledGuard, JwtAuthGuard, RolesGuard)
@Roles(Role.BUYER)
export class CarrierPickupController {
  constructor(private readonly carrier: CarrierPickupService) {}

  @Post(':id/collected')
  @ApiEndpoint({
    summary: 'Ya lo recogí en la transportadora (ciudad sin delivery)',
    description:
      'Solo envíos con `carrierPickup: true` en estado AT_DEST_CITY (llegó a la oficina). Pasa a DELIVERED y corren las 24 h para reclamar. ' +
      `Si el comprador no lo confirma, se da por recogido a los ${CARRIER_PICKUP_AUTO_CONFIRM_DAYS} días de llegar a la oficina (si no hay reclamo).`,
    auth: ['BUYER'],
    errors: {
      400: ['Este envío se entrega a domicilio con PIN o QR', 'El envío todavía no llegó a la oficina de la transportadora'],
      403: 'Este envío no es tuyo',
      404: 'Envío no encontrado',
    },
  })
  collected(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.carrier.buyerCollected(user.userId, id);
  }
}
