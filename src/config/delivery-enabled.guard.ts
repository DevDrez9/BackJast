import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';

export const isDeliveryEnabled = () => process.env.DELIVERY_ENABLED?.trim().toLowerCase() === 'true';

@Injectable()
export class DeliveryEnabledGuard implements CanActivate {
  canActivate() {
    if (!isDeliveryEnabled()) throw new NotFoundException({ message: 'Función no disponible' });
    return true;
  }
}
