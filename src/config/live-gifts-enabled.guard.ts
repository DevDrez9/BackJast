import { CanActivate, ForbiddenException, Injectable } from '@nestjs/common';

export const isLiveGiftsEnabled = () =>
  process.env.LIVE_GIFTS_ENABLED === 'true';

@Injectable()
export class LiveGiftsEnabledGuard implements CanActivate {
  canActivate() {
    if (!isLiveGiftsEnabled()) {
      throw new ForbiddenException({
        code: 'LIVE_GIFTS_DISABLED',
        message: 'Los regalos no están disponibles por ahora.',
      });
    }
    return true;
  }
}
